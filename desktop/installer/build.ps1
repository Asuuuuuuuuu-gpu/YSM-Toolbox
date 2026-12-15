#Requires -Version 7.2
param(
    [Parameter(Mandatory)] [string] $Package,
    [Parameter(Mandatory)] [string] $Output,
    [switch] $Offline,
    [switch] $TestMode
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw '需要 Windows、PowerShell 7.2 或更高版本。' }
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$cache = Join-Path $root '.build-tools\installer'
$source = (Resolve-Path -LiteralPath $Package).Path
. "$PSScriptRoot\..\architecture.ps1"
$architecture = Get-ToolboxArchitecture "$source\YSMToolbox.exe"
if ($architecture -notin 'x64','arm64','x86') { throw "暂不支持的宿主架构 $architecture" }
Assert-ToolboxPackageName ([IO.Path]::GetFileName($Output)) $architecture
if ($architecture -ne 'x86') {
    foreach ($binary in 'runtime\bin\java.exe','runtime\bin\server\jvm.dll','native\ysm.dll','native\toolbox-physics.dll') {
        if ((Get-ToolboxArchitecture (Join-Path $source $binary)) -ne 'x64') { throw "模型服务组件必须统一为 x64 架构 $binary" }
    }
}
if (![IO.Path]::IsPathFullyQualified($Output) -or [IO.Path]::GetExtension($Output) -ne '.exe') {
    throw '请用 -Output 指定安装程序的绝对路径，扩展名为 .exe。'
}
$Output = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $Output) { throw "已存在同名文件，请另选路径 $Output" }
if ($Output.StartsWith("$source\",[StringComparison]::OrdinalIgnoreCase)) { throw '安装程序应放在待打包目录之外。' }
if ($TestMode -and !$Output.StartsWith("$cache\",[StringComparison]::OrdinalIgnoreCase)) {
    throw '隔离测试包只能写入 .build-tools\installer 内。'
}
$manifest = Join-Path $source 'SHA256SUMS.txt'
$info = (Get-Item -LiteralPath "$source\YSMToolbox.exe").VersionInfo
$version = $info.ProductVersion
$fileVersion = $info.FileVersion
if ($fileVersion -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw '无效的 Windows 文件版本。' }
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "主程序产品版本无效 $version" }

# Use the desktop build's manifest as an allowlist. Never compile File /r over a working installation.
$files = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($line in [IO.File]::ReadLines($manifest)) {
    if ($line -notmatch '^([0-9a-f]{64})  (.+)$') { throw "无法识别的校验记录 $line" }
    $name = $Matches[2]
    $hash = $Matches[1]
    if ($name -match '[\\:$"*?<>|!]|(^|/)\.{1,2}(/|$)|^/|//|[. ](/|$)' -or $name -eq 'Uninstall.exe') {
        throw "清单路径无效 $name"
    }
    if ($name -like 'web/portraits/*' -and $name -ne 'web/portraits/使用说明.txt') {
        throw "不能打包个人立绘 $name"
    }
    $files.Add($name.Replace('/','\'), $hash)
}
$files.Add('SHA256SUMS.txt', (Get-FileHash -LiteralPath $manifest).Hash)
$requiredFiles = @('YSMToolbox.exe','web\index.html')
if ($architecture -ne 'x86') { $requiredFiles += 'lib\vibeview-core.jar','native\ysm.dll','runtime\bin\java.exe' }
foreach ($required in $requiredFiles) {
    if (!$files.ContainsKey($required)) { throw "清单缺少 $required" }
}

# Generate the installation and removal instructions from exactly the same names.
$install = [Collections.Generic.List[string]]::new()
$remove = [Collections.Generic.List[string]]::new()
$guard = [Collections.Generic.List[string]]::new()
$paths = [Collections.Generic.List[string]]::new()
$paths.Add('!insertmacro CheckDirectory "$INSTDIR"')
$folders = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$size = 0L
$last = $null
foreach ($name in ($files.Keys | Sort-Object)) {
    $path = Join-Path $source $name
    if ((Get-FileHash -LiteralPath $path).Hash -ne $files[$name]) { throw "校验失败 $name" }
    $size += (Get-Item -LiteralPath $path).Length
    $dir = [IO.Path]::GetDirectoryName($name)
    if ($dir -ne $last) {
        $suffix = if ($dir) { "\$dir" } else { '' }
        $install.Add('SetOutPath "$INSTDIR' + $suffix + '"')
        $last = $dir
    }
    while ($dir -and $folders.Add($dir)) { $dir = [IO.Path]::GetDirectoryName($dir) }
    $install.Add('File "${PACKAGE}\' + $name + '"')
    $guard.Add('IfFileExists "$INSTDIR\' + $name + '" occupied')
    if ($name -ne 'YSMToolbox.exe') { $remove.Add('Delete "$INSTDIR\' + $name + '"') }
}
foreach ($dir in ($folders | Sort-Object Length -Descending)) {
    $paths.Insert(1, '!insertmacro CheckDirectory "$INSTDIR\' + $dir + '"')
    $remove.Add('RMDir "$INSTDIR\' + $dir + '"')
}
$work = Join-Path $cache ([guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work) | Out-Null
$install | Set-Content -LiteralPath "$work\install.nsh" -Encoding utf8BOM
$remove | Set-Content -LiteralPath "$work\remove.nsh" -Encoding utf8BOM
$guard | Set-Content -LiteralPath "$work\check.nsh" -Encoding utf8BOM
$paths | Set-Content -LiteralPath "$work\directories.nsh" -Encoding utf8BOM

# NSIS portable ZIP, cross-checked with ScoopInstaller/Extras bucket/nsis.json for 3.13.
$zip = Join-Path $cache 'nsis-3.13.zip'
$expected = 'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8'
if (!(Test-Path -LiteralPath $zip)) {
    if ($Offline) { throw "离线构建缺少 $zip" }
    $url = 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip'
    & curl.exe --fail --location --proto '=https' --proto-redir '=https' --output "$work\nsis.zip" $url
    if ($LASTEXITCODE -or (Get-FileHash -LiteralPath "$work\nsis.zip").Hash -ne $expected) {
        throw 'NSIS 下载或校验失败。'
    }
    [IO.File]::Copy("$work\nsis.zip", $zip)
}
if ((Get-FileHash -LiteralPath $zip).Hash -ne $expected) { throw 'NSIS 校验失败。' }
[IO.Compression.ZipFile]::ExtractToDirectory($zip, $work)
$icon = Join-Path $root '.build-tools\desktop\YSMToolbox.ico'
if (!(Test-Path -LiteralPath $icon)) {
    $icon = Join-Path $work 'YSMToolbox.ico'
    & "$PSScriptRoot\..\icon.ps1" -Destination $icon
}
$options = @('/NOCD','/NOCONFIG','/INPUTCHARSET','UTF8','/V2','/WX',
    "/DVERSION=$version", "/DFILE_VERSION=$fileVersion", "/DPACKAGE=$source", "/DAPPICON=$icon", "/DWORK=$work",
    "/DSIZE_KIB=$([Math]::Ceiling($size/1024))")
if ($architecture -eq 'x86') { $options += '/DX86_LITE' }
if ($TestMode) { $options += '/DISOLATED_TEST' }
if ($architecture -eq 'arm64') { $options += '/DARM64_HOST' }
& "$work\nsis-3.13\Bin\makensis.exe" @options "$PSScriptRoot\setup.nsi"
if ($LASTEXITCODE -ne 0) { throw "NSIS 编译失败 $LASTEXITCODE" }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Output)) | Out-Null
[IO.File]::Copy("$work\YSMToolbox-Setup.exe", $Output)
$digest = (Get-FileHash -LiteralPath $Output).Hash.ToLowerInvariant()
Write-Host "EXE     $Output"
Write-Host "SHA256  $digest"
