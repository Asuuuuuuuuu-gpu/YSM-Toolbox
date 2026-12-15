#Requires -Version 7.2
param(
    [Parameter(Mandatory)][string] $Site,
    [switch] $Publish
)
$ErrorActionPreference = 'Stop'
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$repo = 'repos/2428591372asu-cpu/YSM-Toolbox'
$root = (Resolve-Path -LiteralPath $Site).Path
$base = (Resolve-Path -LiteralPath "$PSScriptRoot\..\.build-tools\pages").Path
if ((Split-Path -Parent $root) -ne $base -or (Split-Path -Leaf $root) -notmatch '^site-[\w-]+$') {
    throw '请使用 node pages/build.mjs 输出的站点目录。'
}
$allowed = '^(\.nojekyll|index\.html|site\.css|mark\.svg|viewer/(index\.html|licenses\.txt|assets/[\w-]+\.(css|svg|js)))$'
$files = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object {
    $path = [IO.Path]::GetRelativePath($root,$_.FullName).Replace('\','/')
    if ($path -cnotmatch $allowed -or $_.LinkType) { throw "意外文件 $path" }
    $content = [IO.File]::ReadAllText($_.FullName,[Text.UTF8Encoding]::new($false,$true))
    if ($content -match '(?:[A-Z]:[\\/](?:Users|Asu)[\\/]|-----BEGIN .{0,12}PRIVATE KEY-----)') {
        throw "文件包含本机路径或密钥标记 $path"
    }
    @{path=$path;mode='100644';type='blob';content=$content}
})
foreach ($name in '.nojekyll','index.html','site.css','mark.svg','viewer/index.html','viewer/licenses.txt') {
    if ($name -cnotin $files.path) { throw "缺少 $name" }
}
$viewer = [Net.WebUtility]::HtmlDecode([IO.File]::ReadAllText("$root\viewer\index.html"))
if ($viewer -notmatch "connect-src 'none';") { throw '网页缺少本地读取限制。' }
Write-Host "已检查 $($files.Count) 个公开静态文件。"
if (!$Publish) { return }

# Never put links to preview builds or missing assets on the public site.
$html = [IO.File]::ReadAllText("$root\index.html")
$links = [regex]::Matches($html,'/releases/download/(v[\d.]+(?:-r\d+)?)/([^"]+)')
$tags = @($links | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
if ($tags.Count -ne 1) { throw '下载链接的版本不一致。' }
$release = gh api "$repo/releases/tags/$($tags[0])" | ConvertFrom-Json
if ($LASTEXITCODE -or $release.draft -or $release.prerelease) { throw '请先公开正式发行版。' }
$uploaded = @($release.assets | Where-Object { $_.state -eq 'uploaded' -and $_.size -gt 0 } | ForEach-Object name)
foreach ($link in $links) {
    $name = $link.Groups[2].Value
    if ($name -match 'Preview' -or $name -cnotin $uploaded) { throw "发行版缺少正式下载文件 $name" }
}

function Invoke-RepositoryApi([string] $Path, [string] $Method='GET', $Data) {
    if ($null -eq $Data) {
        $json = gh api "$repo/$Path" --method $Method
    } else {
        $json = $Data | ConvertTo-Json -Depth 8 -Compress | gh api "$repo/$Path" --method $Method --input -
    }
    if ($LASTEXITCODE -ne 0) { throw "GitHub 请求失败 $Method $Path" }
    if ($json) { $json | ConvertFrom-Json }
}
$branch = 'gh-pages'
$current = Invoke-RepositoryApi "git/matching-refs/heads/$branch" | Where-Object { $_.ref -eq "refs/heads/$branch" }
$parents = @()
if ($current) {
    $parents = @($current.object.sha)
    $previous = Invoke-RepositoryApi "git/trees/$($parents[0])?recursive=1"
    if ($previous.truncated -or ($previous.tree | Where-Object { $_.type -ne 'tree' -and $_.path -cnotmatch $allowed })) {
        throw '远程站点含其他资源，请先核对分支内容。'
    }
}
$tree = Invoke-RepositoryApi 'git/trees' POST @{tree=$files}
if ($tree.sha -notmatch '^[0-9a-f]{40}$' -or $tree.truncated) { throw 'GitHub 目录创建失败。' }
if (!$current -or $previous.sha -ne $tree.sha) {
    $commit = Invoke-RepositoryApi 'git/commits' POST @{tree=$tree.sha;parents=$parents;message='Publish YSM Toolbox website and local model viewer'}
    if ($commit.sha -notmatch '^[0-9a-f]{40}$') { throw 'GitHub 提交创建失败。' }
    if ($current) {
        $null = Invoke-RepositoryApi "git/refs/heads/$branch" PATCH @{sha=$commit.sha;force=$false}
    } else {
        $null = Invoke-RepositoryApi 'git/refs' POST @{ref="refs/heads/$branch";sha=$commit.sha}
    }
    Write-Host "$branch $($commit.sha)"
}
$enabled = gh api $repo --jq '.has_pages'
if ($LASTEXITCODE -ne 0) { throw '无法检查 Pages 状态。' }
if ($enabled -eq 'false') {
    $pages = Invoke-RepositoryApi 'pages' POST @{source=@{branch=$branch;path='/'}}
} else {
    $pages = Invoke-RepositoryApi 'pages'
}
if ($pages.source.branch -ne $branch -or $pages.source.path -ne '/') {throw '请核对 Pages 的发布来源。'}
Write-Host $pages.html_url
