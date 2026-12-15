#Requires -Version 7.2
param(
    [switch]$Offline,
    [switch]$Release,
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$KeyStore,
    [string]$Alias,
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,50}$')][string]$Batch,
    [int]$VersionCode
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$cache=(New-Item -ItemType Directory -Force -Path "$root\.build-tools\android").FullName
$work=(New-Item -ItemType Directory -Path (Join-Path $cache ([guid]::NewGuid().ToString('N')))).FullName
$web="$root\vibeview-web\dist-android"
$version=(Get-Content -LiteralPath "$root\vibeview-web\package.json" -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw '无效版本号。' }
if (!$VersionCode) {
    $v=[version]$version
    $VersionCode=1000000*$v.Major+1000*$v.Minor+$v.Build
}
if ($VersionCode -le 0) {throw '版本代码必须大于零。'}
if (!(Test-Path -LiteralPath "$JavaHome\bin\javac.exe")) {throw '需要 JDK 17，请指定 -JavaHome。'}
if (!(Test-Path -LiteralPath "$web\index.html")) {throw '请先在 vibeview-web 运行 npm run build:android。'}
$package='io.github.asu.ysmtoolbox'
$suffix='Android-Lite'
if ($Release) {
    if (!$KeyStore -or !$Alias -or !$env:YSM_APK_PASSWORD) {throw '正式版需要 PKCS12 签名库、别名和 YSM_APK_PASSWORD 环境变量。'}
    $KeyStore=(Resolve-Path -LiteralPath $KeyStore).Path
    if ($KeyStore.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)) {throw '正式签名库请保存在项目外。'}
} else {
    $package+='.preview'
    $suffix+='-Preview'
    $KeyStore="$cache\preview.p12"
    $Alias='preview'
}
$destination=Join-Path $root 'releases'
if ($Batch) { $destination=Join-Path $destination $Batch }
$out=Join-Path (New-Item -ItemType Directory -Force -Path $destination).FullName "YSMToolbox-v$version-$suffix.apk"
if (Test-Path -LiteralPath $out) {throw "已存在同名文件 $out"}

function Get-AndroidTool([string] $Name,[string] $Url,[string] $Digest) {
    $path="$cache\$Name.jar"
    if (!(Test-Path -LiteralPath $path)) {
        if ($Offline) {throw "缺少离线构建依赖 $Name"}
        Invoke-WebRequest -Uri $Url -OutFile $path -TimeoutSec 300
    }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $Digest) {throw "$Name 校验失败"}
}
$google='https://dl.google.com/dl/android/maven2/com/android/tools'
Get-AndroidTool 'aapt2' "$google/build/aapt2/8.7.3-12006047/aapt2-8.7.3-12006047-windows.jar" '9406AF8E4742DA01E4CE65773E23BDA40ED5F599917B38CACC261C9BA0952331'
Get-AndroidTool 'r8' "$google/r8/8.7.18/r8-8.7.18.jar" '58366F77067207C39A17D469DE7B05701D2877212A9C55201BCB0AF43E59E903'
Get-AndroidTool 'apksig' "$google/build/apksig/8.7.3/apksig-8.7.3.jar" 'C070ED1394629D74641AA0906F60B2FFA1EE77E6366A1F93437F59717B1AEB89'
# API 28 classes/resources are a compile-time interface only. Do not dex or ship this archive.
Get-AndroidTool 'android' 'https://repo.maven.apache.org/maven2/org/robolectric/android-all/9-robolectric-4913185-2/android-all-9-robolectric-4913185-2.jar' 'CF4AED5E458DEB48DDC0CA92FC25156E6F478D9D5C1D948CDD1817A67EE11B32'
[IO.Compression.ZipFile]::ExtractToDirectory("$cache\aapt2.jar",$work)
function Invoke-AndroidTool([string]$Program,[string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {throw "构建失败 $Program ($LASTEXITCODE)"}
}
$aapt="$work\aapt2.exe"
$java="$JavaHome\bin\java.exe"
$api="$cache\android.jar"
New-Item -ItemType Directory -Path "$work\classes" | Out-Null
Invoke-AndroidTool $aapt @('compile','--dir',"$PSScriptRoot\res",'-o',"$work\res.zip")
Invoke-AndroidTool $aapt @('link','-I',$api,'--manifest',"$PSScriptRoot\AndroidManifest.xml",'--rename-manifest-package',$package,
    '--version-code',"$VersionCode",'--version-name',$version,'-o',"$work\unsigned.apk","$work\res.zip")
Invoke-AndroidTool "$JavaHome\bin\javac.exe" @('--release','8','-encoding','UTF-8','-classpath',$api,'-d',"$work\classes","$PSScriptRoot\src\MainActivity.java")
Invoke-AndroidTool "$JavaHome\bin\jar.exe" @('cf',"$work\app.jar",'-C',"$work\classes",'.')
Invoke-AndroidTool $java @('-cp',"$cache\r8.jar",'com.android.tools.r8.D8','--release','--min-api','28','--lib',$api,'--output',$work,"$work\app.jar")
$zip=[IO.Compression.ZipFile]::Open("$work\unsigned.apk",'Update')
try {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$work\classes.dex",'classes.dex') | Out-Null
    $notices = foreach ($module in 'three','fflate','react','react-dom','scheduler','@noble/hashes') {
        $module
        Get-Content -LiteralPath "$root\vibeview-web\node_modules\$module\LICENSE" -Raw -Encoding utf8
    }
    $project = @('YSM Toolbox · Copyright 2026 YSM Toolbox contributors · Apache-2.0',
        (Get-Content -LiteralPath "$root\LICENSE" -Raw -Encoding utf8))
    ($project + $notices) | Set-Content -LiteralPath "$work\licenses.txt" -Encoding utf8NoBOM
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$work\licenses.txt",'assets/licenses.txt') | Out-Null
    # AAPT2 on Windows can preserve backslashes under nested -A paths.
    foreach ($asset in (Get-ChildItem -LiteralPath $web -Recurse -File)) {
        $name=[IO.Path]::GetRelativePath($web,$asset.FullName).Replace('\','/')
        if ($name -cnotmatch '^(index\.html|assets/[a-zA-Z0-9_-]+\.(css|svg|js))$') {throw "意外资源 $name"}
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$asset.FullName,"assets/$name") | Out-Null
    }
}
finally { $zip.Dispose() }
$previous=$env:YSM_APK_PASSWORD
try {
    if (!$Release) {
        $env:YSM_APK_PASSWORD='android'
        if (!(Test-Path -LiteralPath $KeyStore)) {
            Invoke-AndroidTool "$JavaHome\bin\keytool.exe" @('-genkeypair','-keystore',$KeyStore,'-storetype','PKCS12','-alias',$Alias,
                '-keyalg','RSA','-keysize','3072','-storepass:env','YSM_APK_PASSWORD','-dname','CN=YSM Toolbox Local Preview','-validity','3650')
        }
    }
    Invoke-AndroidTool $java @('-cp',"$cache\apksig.jar","$PSScriptRoot\SignApk.java","$work\unsigned.apk","$work\signed.apk",$KeyStore,$Alias)
} finally { $env:YSM_APK_PASSWORD=$previous }
Invoke-AndroidTool $aapt @('dump','badging',"$work\signed.apk")
$zip=[IO.Compression.ZipFile]::OpenRead("$work\signed.apk")
try {
    if (!$zip.GetEntry('assets/licenses.txt')) {throw '缺少前端依赖许可。'}
    foreach ($asset in (Get-ChildItem -LiteralPath $web -Recurse -File)) {
        $name='assets/'+[IO.Path]::GetRelativePath($web,$asset.FullName).Replace('\','/')
        $entry=$zip.GetEntry($name)
        if (!$entry) {throw "APK 内缺少 $name"}
        $stream=$entry.Open()
        try { if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $asset.FullName).Hash) {throw "APK 资源不符 $name"} }
        finally { $stream.Dispose() }
    }
} finally { $zip.Dispose() }
[IO.File]::Copy("$work\signed.apk",$out)
Write-Host "APK $out"
Write-Host "SHA256 $((Get-FileHash -LiteralPath $out).Hash)"
