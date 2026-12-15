#Requires -Version 7.2
param(
    [switch] $Offline,
    [switch] $Release,
    [string] $JavaHome = $env:JAVA_HOME,
    [string] $Arm64Toolchain,
    [string] $KeyStore,
    [string] $Alias
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\architecture.ps1"
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw -LiteralPath "$root\vibeview-web\package.json" | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw '请使用三段版本号。' }
if ($Release -and (!$KeyStore -or !$Alias -or !$env:YSM_APK_PASSWORD)) {
    throw '正式构建需要项目外的 Android 签名库、别名和签名环境变量。'
}
if (!(Test-Path -LiteralPath "$JavaHome\bin\jlink.exe")) { throw '请指定 Windows x64 JDK 17 的 -JavaHome。' }
if ($Arm64Toolchain) { $Arm64Toolchain = (Resolve-Path -LiteralPath $Arm64Toolchain).Path }
if ($Release) { $KeyStore = (Resolve-Path -LiteralPath $KeyStore).Path }
$batch = "v$version"
$prefix = "YSMToolbox-v$version"
$android = "$prefix-Android-Lite"
if (!$Release) {
    $batch += '-preview-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    $prefix += '-Preview'
    $android += '-Preview'
}
$dir = Join-Path "$root\releases" $batch
if (Test-Path -LiteralPath $dir) { throw "同名批次已存在 $dir" }
$offlineFlag = @()
if ($Offline) { $offlineFlag += '-Offline' }
function Invoke-BuildStep([string] $File, [string[]] $Parameters) {
    & $File @Parameters
    if ($LASTEXITCODE -ne 0) { throw "$File 执行失败，退出码 $LASTEXITCODE" }
}
$artifacts = [Collections.Generic.List[string]]::new()
$oldJava = $env:JAVA_HOME
Push-Location -LiteralPath $root
try {
    $env:JAVA_HOME = $JavaHome
    $gradle = @('-p','vibeview-core','check','installDist')
    if ($Offline) { $gradle += '--offline' }
    Invoke-BuildStep '.\vibeview-core\gradlew.bat' $gradle
    Invoke-BuildStep 'npm.cmd' @('--prefix','vibeview-web','test')
    foreach ($task in 'build','build:win32','build:android','build:pages') {
        Invoke-BuildStep 'npm.cmd' @('--prefix','vibeview-web','run',$task)
    }
    $site = @('pages/build.mjs')
    if ($Release) { $site += '--matrix' }
    Invoke-BuildStep 'node.exe' $site
    $apk = @('-NoProfile','-File','android/build.ps1','-Batch',$batch) + $offlineFlag
    if ($Release) { $apk += '-Release','-KeyStore',$KeyStore,'-Alias',$Alias }
    Invoke-BuildStep 'pwsh.exe' $apk
    $artifacts.Add("$android.apk")

    # Keep the Visual Studio developer shell for each architecture in a separate process.
    foreach ($arch in 'x86','x64','arm64') {
        $name = "$prefix-Windows-" + (Get-ToolboxPackageSuffix $arch)
        $package = Join-Path $dir $name
        $build = @('-NoProfile','-File','desktop/build.ps1','-Batch',$batch,'-Name',$name,
            '-Architecture',$arch,'-JavaHome',$JavaHome) + $offlineFlag
        if ($arch -eq 'arm64' -and $Arm64Toolchain) { $build += '-Arm64Toolchain',$Arm64Toolchain }
        Invoke-BuildStep 'pwsh.exe' $build
        if ((Get-Item -LiteralPath "$package\YSMToolbox.exe").VersionInfo.ProductVersion -ne $version) {
            throw "请统一 Windows 文件版本和前端版本 $version。"
        }
        Invoke-BuildStep 'pwsh.exe' (@('-NoProfile','-File','desktop/installer/build.ps1',
            '-Package',$package,'-Output',"$package-Setup.exe") + $offlineFlag)
        $artifacts.Add("$name-Setup.exe")
        $artifacts.Add("$name.zip")
    }
    $checksums = foreach ($name in ($artifacts | Sort-Object)) {
        $file = Get-Item -LiteralPath (Join-Path $dir $name)
        if (!$file.Length) { throw "空的发行文件 $name" }
        '{0}  {1}' -f (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant(),$name
    }
    $checksums | Set-Content -LiteralPath "$dir\SHA256SUMS.txt" -Encoding ascii
    Write-Host "已准备 $($artifacts.Count) 个发行文件和 SHA256SUMS.txt，未上传。目录 $dir"
} finally {
    $env:JAVA_HOME = $oldJava
    Pop-Location
}
