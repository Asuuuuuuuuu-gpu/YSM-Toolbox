#Requires -Version 7.2
param(
    [string] $Package = (Join-Path (Split-Path -Parent $PSScriptRoot) 'releases\YSMToolbox-Windows-x64'),
    [switch] $Registration,
    [switch] $Recovery
)
$ErrorActionPreference = 'Stop'
if (!$PSBoundParameters.ContainsKey('Package') -and (Test-Path -LiteralPath "$(Split-Path -Parent $Package)\YSMToolbox-v0.1.7-r2-Windows-x64\YSMToolbox.exe")) {
    $Package = "$(Split-Path -Parent $Package)\YSMToolbox-v0.1.7-r2-Windows-x64"
}
$packagePath = (Resolve-Path -LiteralPath $Package).Path
$exe = Join-Path $packagePath 'YSMToolbox.exe'
. "$PSScriptRoot\architecture.ps1"
$lite = (Get-ToolboxArchitecture $exe) -eq 'x86'
if ($lite -and ($Registration -or $Recovery)) { throw '32位兼容版使用网页设置，不支持桌面注册或恢复测试。' }
$checksums = Get-Content -LiteralPath "$packagePath\SHA256SUMS.txt"
foreach ($line in $checksums) {
    if ($line -notmatch '^([0-9a-f]{64})  (.+)$') { throw '校验清单无效。' }
    $item = [IO.Path]::GetFullPath((Join-Path $packagePath $Matches[2]))
    if (!$item.StartsWith($packagePath+'\',[StringComparison]::OrdinalIgnoreCase) -or (Get-FileHash -LiteralPath $item).Hash -ne $Matches[1]) {
        throw "文件校验失败 $item"
    }
}
$work = Join-Path (Split-Path -Parent $PSScriptRoot) ('.build-tools\desktop\离线 自检-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -Path $work -ItemType Directory -Force | Out-Null
Write-Host "已校验 $($checksums.Count) 个文件，测试配置目录 $work"
if ($Registration) {
    # The hidden WebView uses a disposable model and profile. Never access the user's library.
    $fixture = Join-Path $work 'test-profile\授权测试 · 目录\离线预览'
    New-Item -Path $fixture -ItemType Directory -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $fixture 'ysm.json'),'{"metadata":{"name":"离线预览"},"files":{"player":{"model":"m.json","animation":"a.json"}}}')
    [IO.File]::WriteAllText((Join-Path $fixture 'm.json'),'{"minecraft:geometry":[{"bones":[{"name":"root","cubes":[{"origin":[-2,0,-2],"size":[4,6,4],"uv":[0,0]}]}]}]}')
    [IO.File]::WriteAllText((Join-Path $fixture 'a.json'),'{"animations":{"idle":{"loop":true,"animation_length":1,"bones":{"root":{"rotation":[0,0,0]}}}}}')
}
$path = $env:Path
$java = $env:JAVA_HOME
$node = $env:NODE_PATH
try {
    $env:Path = "$env:WINDIR\System32;$env:WINDIR"
    $env:JAVA_HOME = $null
    $env:NODE_PATH = $null
    $rounds = if ($lite) { 1 } elseif ($Recovery) { 3 } else { 2 }
    foreach ($round in (1..$rounds)) {
        if ($round -eq 3) {
            # Only corrupt the disposable isolated profile created in this run.
            [IO.File]::WriteAllText("$work\test-profile\settings.json",'{"schema":1,"broken":')
        }
        $command = @('--self-test')
        if ($round -eq 2) { $command += '--restore' }
        if ($Registration) { $command += '--registration' }
        $process = Start-Process -FilePath $exe -ArgumentList $command -WorkingDirectory $work -WindowStyle Hidden -PassThru
        if (!$process.WaitForExit(90000)) {
            $process.Kill($true)
            throw '桌面自检超时。'
        }
        if ($process.ExitCode -ne 0) {
            if (Test-Path -LiteralPath "$work\test-profile\last-service-error.log") {
                Get-Content -LiteralPath "$work\test-profile\last-service-error.log" -Tail 24 | Write-Host
            }
            if (Test-Path -LiteralPath "$work\selftest-error.txt") {
                throw (Get-Content -LiteralPath "$work\selftest-error.txt" -Raw)
            }
            throw "宿主退出码 $($process.ExitCode)"
        }
        $receipt = Get-Content -LiteralPath "$work\selftest.json" -Raw | ConvertFrom-Json
        if ($lite) {
            if (!$receipt.ok -or $receipt.pid -or $receipt.port) { throw '32位兼容版离线自检失败。' }
            Write-Host '32位兼容版已启动，本地网页、模型选择器、Web Crypto、解压流与 WebGL 2 检查通过。'
            continue
        }
        if (!$receipt.ok -or ($Registration -and !$receipt.registered) -or ($round -eq 2 -and !$receipt.restored)) {
            throw '自检报告未通过。'
        }
        if ($Registration -and !$receipt.preview) { throw '桌面预览检查缺失。' }
        if ($Registration) { Write-Host "已通过最近目录、总览卡片、模型详情与游戏模式自检。" }
        if ($round -eq 3) {
            $backup = @(Get-ChildItem -LiteralPath "$work\test-profile" -Filter 'settings-damaged-*.json')
            if ($backup.Count -ne 1 -or [IO.File]::ReadAllText($backup[0].FullName) -ne '{"schema":1,"broken":') {
                throw '损坏配置未被正确备份。'
            }
            Write-Host '损坏配置已保留，隔离测试配置已恢复可用。'
        }
        if (Get-Process -Id $receipt.pid -ErrorAction SilentlyContinue) { throw '窗口退出后 Java 服务仍在运行。' }
        if (@(Get-ChildItem -LiteralPath "$work\test-profile\temp" -Force).Count -ne 0) {
            throw '退出后仍有未释放的模型处理目录。'
        }
        $client = [Net.Sockets.TcpClient]::new()
        try {
            $client.Connect('127.0.0.1',[int]$receipt.port)
            throw '窗口退出后本机服务端口仍可访问。'
        } catch [Net.Sockets.SocketException] {
            if ($_.Exception.SocketErrorCode -ne [Net.Sockets.SocketError]::ConnectionRefused) { throw }
        } finally { $client.Dispose() }
        Write-Host "第 $round 次正常退出，WebGL 2 与设置通过，Java PID $($receipt.pid)，端口 $($receipt.port) 已释放。"
    }
} finally {
    $env:Path = $path
    $env:JAVA_HOME = $java
    $env:NODE_PATH = $node
}
