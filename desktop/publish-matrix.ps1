#Requires -Version 7.2
param(
    [Parameter(Mandatory)][string] $BatchDirectory,
    [string] $NotesFile,
    [switch] $Publish
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\architecture.ps1"
$root = Split-Path -Parent $PSScriptRoot
$dir = (Resolve-Path -LiteralPath $BatchDirectory).Path
$version = (Get-Content -Raw -LiteralPath "$root\vibeview-web\package.json" | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw '版本号无效。' }
$tag = "v$version"
$folder = Split-Path -Leaf $dir
$preview = $folder -match '^v[\d.]+-preview-\d{8}-\d{6}$'
if ($preview -and $Publish) { throw '预览签名与测试包不能公开发版。' }
if ((!$preview -and $folder -cne $tag) -or !$folder.StartsWith($tag)) { throw '请使用本版本的批次目录。' }
$prefix = "YSMToolbox-$tag"
$android = "$prefix-Android-Lite"
if ($preview) { $prefix += '-Preview'; $android += '-Preview' }
$expected = @("$android.apk")
foreach ($arch in 'x86','x64','arm64') {
    $package = "$prefix-Windows-" + (Get-ToolboxPackageSuffix $arch)
    $expected += "$package-Setup.exe","$package.zip"
    $binary = "$dir\$package\YSMToolbox.exe"
    if ((Get-ToolboxArchitecture $binary) -ne $arch -or (Get-Item -LiteralPath $binary).VersionInfo.ProductVersion -ne $version) {
        throw "主程序架构或版本不符 $package"
    }
    $archive = [IO.Compression.ZipFile]::OpenRead("$dir\$package.zip")
    try {
        $entries = @($archive.Entries | Where-Object Name)
        $manifest = "$dir\$package\SHA256SUMS.txt"
        $lines = [IO.File]::ReadAllLines($manifest)
        if ($entries.Count -ne ($lines.Length + 1)) { throw "ZIP 文件数异常 $package" }
        $lines += (Get-FileHash -LiteralPath $manifest).Hash + '  SHA256SUMS.txt'
        foreach ($line in $lines) {
            if ($line -notmatch '^([a-f0-9]{64})  (.+)$') { throw '包内清单格式错误。' }
            $digest = $Matches[1]
            $name = $Matches[2]
            $entry = $archive.GetEntry("$package/$name")
            if (!$entry -or $name -match '(^|/)\.\.(/|$)|[:\\]|^/') { throw "ZIP 路径异常 $name" }
            $stream = $entry.Open()
            try {
                if ((Get-FileHash -InputStream $stream).Hash -ne $digest -or
                    (Get-FileHash -LiteralPath "$dir\$package\$name").Hash -ne $digest) { throw "ZIP 内容不符 $name" }
            } finally { $stream.Dispose() }
        }
        Write-Host "$arch 版本与 ZIP 通过，校验 $($entries.Count) 个文件。"
    } finally { $archive.Dispose() }
}
$checksums = Join-Path $dir 'SHA256SUMS.txt'
$actual = @([IO.File]::ReadAllLines($checksums))
$required = @($expected | Sort-Object | ForEach-Object {
    '{0}  {1}' -f (Get-FileHash -LiteralPath (Join-Path $dir $_)).Hash.ToLowerInvariant(),$_
})
if (Compare-Object $actual $required -CaseSensitive) { throw '缺少文件，或发行包与清单不一致。' }
Write-Host '7 个发行文件的 SHA-256 全部通过。'
if (!$Publish) { return }

# Only the seven named binaries and their checksum list may leave this directory.
if (!$NotesFile -or !(Test-Path -LiteralPath $NotesFile -PathType Leaf)) { throw '请提供发行说明。' }
$repo = '2428591372asu-cpu/YSM-Toolbox'
$assets = @($expected | ForEach-Object { Join-Path $dir $_ }) + $checksums
gh release create $tag --repo $repo --verify-tag --draft --title "YSM 工具箱 $tag" --notes-file $NotesFile @assets
if ($LASTEXITCODE) { throw '发行草稿创建或上传失败，未公开。' }
$id = gh release view $tag --repo $repo --json databaseId --jq '.databaseId'
if ($LASTEXITCODE -or $id -notmatch '^\d+$') { throw '无法核对发行草稿。' }
$draft = gh api "repos/$repo/releases/$id" | ConvertFrom-Json
if ($LASTEXITCODE -or !$draft.draft -or $draft.tag_name -cne $tag -or $draft.assets.Count -ne $assets.Count) {
    throw '发行草稿的标签或文件数量不符，未公开。'
}
foreach ($file in $assets) {
    $local = Get-Item -LiteralPath $file
    $remote = $draft.assets | Where-Object name -CEQ $local.Name
    $sha = (Get-FileHash -LiteralPath $file).Hash
    if ($remote.state -ne 'uploaded' -or $remote.size -ne $local.Length -or $remote.digest -ne "sha256:$sha") {
        throw "上传校验未通过，保留草稿 $($local.Name)"
    }
}
gh release edit $tag --repo $repo --draft=false --latest
if ($LASTEXITCODE) { throw '请检查发行草稿状态。' }
