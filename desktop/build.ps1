#Requires -Version 7.2
param(
    [switch] $Offline,
    [switch] $StageOnly,
    [switch] $SkipZip,
    [string] $JavaHome,
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$')]
    [string] $Name = 'YSMToolbox-Windows-x64'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $root '.build-tools\desktop'
$library = Join-Path $root 'vibeview-core\build\install\vibeview-core\lib'
$web = Join-Path $root 'vibeview-web\dist'
$native = Join-Path $root 'vibeview-core\native'
foreach ($item in @("$library\vibeview-core.jar","$library\ysm-jolt-physics.jar","$native\ysm.dll","$native\toolbox-physics.dll","$web\index.html")) {
    if (!(Test-Path -LiteralPath $item -PathType Leaf)) { throw "缺少 $item，请先构建最新的 Java 服务和前端。" }
}
if (!$JavaHome) {
    $JavaHome = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Zulu\zulu-17'
    if (!(Test-Path -LiteralPath "$JavaHome\bin\jlink.exe")) { $JavaHome = $env:JAVA_HOME }
}
$jdk = Get-Content -Raw -LiteralPath "$JavaHome\release"
if ($jdk -notmatch 'OS_ARCH="(x86_64|amd64)"' -or $jdk -notmatch 'JAVA_VERSION="(17[.0-9]*)"') {
    throw '请通过 -JavaHome 提供 Windows x64 JDK 17。'
}
$version = $Matches[1]
$runtime = Join-Path $cache "runtime-$version-1"
New-Item -Path $cache -ItemType Directory -Force | Out-Null
if ($StageOnly) {
    $release = Join-Path $cache ('测试包 ' + [guid]::NewGuid().ToString('N').Substring(0,8))
} else {
    $release = Join-Path $root 'releases'
}
$package = Join-Path $release $Name
$zip = "$package.zip"
if ((Test-Path -LiteralPath $package) -or (Test-Path -LiteralPath $zip)) {
    throw '同名发行包已存在。请用 -Name 指定新版本名，之前的构建会保留。'
}

$sdk = '1.0.2903.40'
$expected = 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'
$archive = Join-Path $cache "Microsoft.Web.WebView2.$sdk.complete.nupkg"
if (!(Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive).Hash -ne $expected) {
    if ($Offline) { throw "需要已校验的本地 WebView2 SDK 包 $archive" }
    Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdk/microsoft.web.webview2.$sdk.nupkg" -OutFile $archive -TimeoutSec 1200
    if ((Get-FileHash -LiteralPath $archive).Hash -ne $expected) { throw 'WebView2 SDK 校验失败。' }
}
$sdkDir = Join-Path $cache 'WebView2'
[System.IO.Compression.ZipFile]::ExtractToDirectory($archive,$sdkDir,$true)
& (Join-Path $PSScriptRoot 'compile.ps1') -Cache $cache
if (!(Test-Path -LiteralPath "$runtime\bin\java.exe")) {
    $modules = 'java.base,java.desktop,java.instrument,java.logging,java.management,java.naming,java.net.http,java.prefs,java.sql,java.security.jgss,java.xml,jdk.charsets,jdk.crypto.ec,jdk.crypto.mscapi,jdk.httpserver,jdk.jfr,jdk.management,jdk.naming.dns,jdk.unsupported,jdk.zipfs'
    & "$JavaHome\bin\jlink.exe" --add-modules $modules --strip-debug --no-header-files --no-man-pages --compress=2 --output $runtime
    if ($LASTEXITCODE -ne 0) { throw '打包 Java 运行时失败。' }
}
& "$runtime\bin\java.exe" --list-modules | Out-Null
if ($LASTEXITCODE -ne 0) { throw '随附运行时自检失败。' }

# Only copy release inputs. No personal models, browser profile, build tools or source trees.
New-Item -Path "$package\lib","$package\native","$package\licenses" -ItemType Directory -Force | Out-Null
Copy-Item -LiteralPath "$cache\YSMToolbox.exe" -Destination $package
Copy-Item -LiteralPath $runtime -Destination "$package\runtime" -Recurse
New-Item -ItemType Directory -Path "$package\web\portraits" -Force | Out-Null
Copy-Item -LiteralPath "$web\index.html" -Destination "$package\web"
Copy-Item -LiteralPath "$web\assets" -Destination "$package\web" -Recurse
Copy-Item -LiteralPath "$web\portraits\使用说明.txt" -Destination "$package\web\portraits"
$ysmJar = 'ysm-3.0-snap2.jar'
Get-ChildItem -LiteralPath $library -File -Filter '*.jar' | Where-Object Name -ne $ysmJar | Copy-Item -Destination "$package\lib"
& "$PSScriptRoot\prepare-runtime.ps1" -Source "$library\$ysmJar" -Destination "$package\lib\$ysmJar"
Copy-Item -LiteralPath "$native\ysm.dll","$native\toolbox-physics.dll" -Destination "$package\native"
Copy-Item -LiteralPath "$sdkDir\LICENSE.txt" -Destination "$package\licenses\WebView2-LICENSE.txt"
Copy-Item -LiteralPath "$sdkDir\NOTICE.txt" -Destination "$package\licenses\WebView2-NOTICE.txt"
Copy-Item -LiteralPath "$PSScriptRoot\使用说明.txt" -Destination $package
Copy-Item -LiteralPath "$PSScriptRoot\start-web.bat" -Destination $package
# Ship the notices alongside the compiled browser and physics artifacts.
foreach ($module in @('three','fflate','react','react-dom','scheduler')) {
    Copy-Item -LiteralPath "$root\vibeview-web\node_modules\$module\LICENSE" -Destination "$package\licenses\$module.txt"
}
Get-ChildItem -LiteralPath "$root\physics\licenses" -File -Filter '*.txt' | Copy-Item -Destination "$package\licenses"
Copy-Item -LiteralPath "$root\THIRD_PARTY.md" -Destination "$package\licenses"
if (Test-Path -LiteralPath "$PSScriptRoot\licenses") {
    Get-ChildItem -LiteralPath "$PSScriptRoot\licenses" -File | Copy-Item -Destination "$package\licenses"
}
foreach ($extra in @('DISCLAIMER','readme.txt')) {
    if (Test-Path -LiteralPath "$JavaHome\$extra") { Copy-Item -LiteralPath "$JavaHome\$extra" -Destination "$package\licenses\JDK-$extra" }
}
$hashes = Get-ChildItem -LiteralPath $package -File -Recurse | Sort-Object FullName | ForEach-Object {
    $path = [IO.Path]::GetRelativePath($package,$_.FullName).Replace('\','/')
    '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(),$path
}
$hashes | Set-Content -LiteralPath "$package\SHA256SUMS.txt" -Encoding utf8NoBOM
if (!$StageOnly -and !$SkipZip) {
    [System.IO.Compression.ZipFile]::CreateFromDirectory($package,$zip,[System.IO.Compression.CompressionLevel]::Optimal,$true)
    $digest = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    "$digest  $Name.zip" | Set-Content -LiteralPath "$zip.sha256" -Encoding ascii
    Write-Host "ZIP  $zip"
    Write-Host "SHA256  $digest"
}
Write-Host "EXE  $package\YSMToolbox.exe"
