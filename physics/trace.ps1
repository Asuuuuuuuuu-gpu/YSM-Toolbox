param(
    [string] $Sample = (Join-Path $env:USERPROFILE 'Downloads\homewool_phys.zip'),
    [string] $OutputPath,
    [string] $JavaHome = $env:JAVA_HOME
)
$ErrorActionPreference = 'Stop'

# Use the same test classes and native library as the Gradle checkJolt task.
# No HTTP server, WebGL renderer or frame scheduler participates in the trace.
$core = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\vibeview-core')).Path
$classes = Join-Path $core 'build\classes\java\test'
$main = Join-Path $core 'build\classes\java\main'
$libs = Join-Path $core 'build\install\vibeview-core\lib'
if (!(Test-Path -LiteralPath "$classes\vibeview\core\JoltTraceCheck.class") -or
    !(Test-Path -LiteralPath "$libs\vibeview-core.jar")) {
    throw 'Run gradlew.bat -p vibeview-core testClasses installDist first.'
}

$zip = (Resolve-Path -LiteralPath $Sample).Path
$java = if ($JavaHome) { Join-Path $JavaHome 'bin\java.exe' } else { 'java.exe' }
if (!$OutputPath) {
    $folder = Join-Path $PSScriptRoot 'build'
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    $OutputPath = Join-Path $folder ("jolt-{0:yyyyMMdd-HHmmss-fff}.csv" -f (Get-Date))
}
if (Test-Path -LiteralPath $OutputPath) { throw "File already exists: $OutputPath" }
$csv = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
& $java -cp "$classes;$main;$libs\*" vibeview.core.JoltWorldCheck "$core\native\toolbox-physics.dll" $zip $csv
if ($LASTEXITCODE) { throw "Jolt validation failed with exit code $LASTEXITCODE" }
Write-Output "CSV: $csv"
