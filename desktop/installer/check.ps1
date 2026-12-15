#Requires -Version 7.2
param([Parameter(Mandatory)] [string] $Package, [switch] $Offline)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$work = Join-Path $root ('.build-tools\installer\隔离 验收-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$setup = Join-Path $work 'YSMToolbox-Check.exe'
& "$PSScriptRoot\build.ps1" -Package $Package -Output $setup -Offline:$Offline -TestMode
$target = Join-Path $work 'isolated'
[IO.Directory]::CreateDirectory("$target\web\portraits") | Out-Null
[IO.File]::WriteAllText("$target\.ysm-test-marker", 'isolated')
$custom = Join-Path $target 'web\portraits\用户测试文件.txt'
[IO.File]::WriteAllText($custom, 'keep')

function Invoke-IsolatedSetup([string] $File) {
    $process = Start-Process -FilePath $File -ArgumentList '/S' -WindowStyle Hidden -WorkingDirectory $work -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "进程退出码 $($process.ExitCode)  $File" }
}
Invoke-IsolatedSetup $setup
$files = Get-ChildItem -LiteralPath $target -File -Recurse -Force
$count = 0
foreach ($line in [IO.File]::ReadLines((Resolve-Path -LiteralPath "$Package\SHA256SUMS.txt").Path)) {
    if ($line -notmatch '^([0-9a-f]{64})  (.+)$') { throw '清单格式错误。' }
    $name = $Matches[2]
    if ((Get-FileHash -LiteralPath "$target\$name").Hash -ne $Matches[1]) { throw "安装后文件不一致 $name" }
    $count++
}
# Plus the manifest, uninstaller and two test files.
if ($files.Count -ne $count + 4) { throw "安装文件数量异常 $($files.Count)" }
Write-Host "隔离安装校验通过，共 $count 个载荷文件。"
Invoke-IsolatedSetup "$target\Uninstall.exe"
if ((Get-ChildItem -LiteralPath $target -File -Recurse -Force).Count -ne 2 -or
    [IO.File]::ReadAllText($custom) -ne 'keep' -or !(Test-Path -LiteralPath "$target\.ysm-test-marker")) {
    throw "卸载残留或用户文件被修改，请检查 $target"
}
Write-Host "隔离卸载通过，原有文件和立绘目录均保留。测试目录 $target"
