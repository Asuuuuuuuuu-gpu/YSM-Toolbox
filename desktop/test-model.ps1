#Requires -Version 7.2
param(
    [Parameter(Mandatory)][string] $Model,
    [string] $Package = (Join-Path (Split-Path -Parent $PSScriptRoot) 'releases\YSMToolbox-Windows-x64'),
    [switch] $ExpectMxcPhysics,
    [switch] $CheckV3
)
$ErrorActionPreference = 'Stop'
if (!$PSBoundParameters.ContainsKey('Package') -and (Test-Path -LiteralPath "$(Split-Path -Parent $Package)\YSMToolbox-v0.1.7-r2-Windows-x64\YSMToolbox.exe")) {
    $Package = "$(Split-Path -Parent $Package)\YSMToolbox-v0.1.7-r2-Windows-x64"
}
$root = (Resolve-Path -LiteralPath $Package).Path
$sample = (Resolve-Path -LiteralPath $Model).Path
$work = Join-Path (Split-Path -Parent $PSScriptRoot) ('.build-tools\desktop\打包自检-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -Path $work -ItemType Directory -Force | Out-Null
$java = Join-Path $root 'runtime\bin\java.exe'
$handler = [Net.Http.HttpClientHandler]::new()
$handler.UseProxy = $false
$handler.AllowAutoRedirect = $false
$client = [Net.Http.HttpClient]::new($handler)
$client.Timeout = [TimeSpan]::FromSeconds(120)
function Invoke-ModelPost([string]$Route,[byte[]]$Data,[string]$Confirmation) {
    $content = [Net.Http.ByteArrayContent]::new($Data)
    $content.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new('application/octet-stream')
    if ($Confirmation) { $content.Headers.Add('X-YSM-Accept-Loss',$Confirmation) }
    try {
        $res = $client.PostAsync($Route,$content).GetAwaiter().GetResult()
        if (!$res.IsSuccessStatusCode) {
            $description = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            throw "请求 $Route 失败，$($res.StatusCode) $description"
        }
        return ,$res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
    } finally {
        if ($res) { $res.Dispose() }
        $content.Dispose()
    }
}
function Read-ModelJson([byte[]]$Data) {
    return [Text.Encoding]::UTF8.GetString($Data) | ConvertFrom-Json -AsHashtable -Depth 256
}
function New-ModelRequest {
    $target = [IO.MemoryStream]::new()
    $source = [IO.Compression.ZipFile]::OpenRead($sample)
    $zip = [IO.Compression.ZipArchive]::new($target,[IO.Compression.ZipArchiveMode]::Create,$true)
    try {
        $manifests = @($source.Entries | Where-Object { $_.Name -eq 'ysm.json' })
        if ($manifests.Count -ne 1) { throw '请使用只包含一个 ysm.json 的新物理测试模型。' }
        $manifest = $manifests[0]
        $prefix = $manifest.FullName.Substring(0,$manifest.FullName.Length-$manifest.Name.Length)
        $total = 0
        foreach ($item in $source.Entries) {
            if (!$item.Name -or !$item.FullName.StartsWith($prefix,[StringComparison]::Ordinal)) { continue }
            $total += $item.Length
            if ($total -gt 256MB) { throw '测试文件展开后超过 256 MiB。' }
            $name = 'model/' + $item.FullName.Substring($prefix.Length)
            $output = $zip.CreateEntry($name,[IO.Compression.CompressionLevel]::Fastest).Open()
            $inputStream = $item.Open()
            try { $inputStream.CopyTo($output) }
            finally { $inputStream.Dispose(); $output.Dispose() }
        }
        # Add a fixed test thumbnail in case the model does not declare one.
        Add-Type -AssemblyName System.Drawing
        $image = [System.Drawing.Bitmap]::new(156,270)
        $graphics = [System.Drawing.Graphics]::FromImage($image)
        $graphics.Clear([Drawing.Color]::FromArgb(255,54,120,237))
        $stream = [IO.MemoryStream]::new()
        $image.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
        $output = $zip.CreateEntry('preview.png').Open()
        $stream.WriteTo($output)
        $output.Dispose()
        $stream.Dispose()
        $graphics.Dispose()
        $image.Dispose()
    } finally {
        $source.Dispose()
        $zip.Dispose()
    }
    $result = $target.ToArray()
    $target.Dispose()
    return ,$result
}
function Test-PackagedPhysics($Player) {
    $bones = @($Player.geometry.main | ForEach-Object {
        @{name=$_.name;parent=$_.parent;pivot=$_.pivot;rotation=$_.rotation}
    })
    $body = @{bones=$bones;json=$Player.physics.json;compiled=$Player.physics.compiled} | ConvertTo-Json -Compress -Depth 20
    $world = Read-ModelJson (Invoke-ModelPost 'physics/open' ([Text.Encoding]::UTF8.GetBytes($body)))
    try {
        if ($world.dynamic.Count -lt 1) { throw '测试模型未产生动态骨骼。' }
        $frame = [single[]]::new(5 + 14*$world.names.Count)
        for ($n=0; $n -lt $world.names.Count; $n++) {
            $offset = 5 + 14*$n
            $frame[$offset+6] = $frame[$offset+7] = $frame[$offset+8] = 1
        }
        $binary = [byte[]]::new(4*$frame.Length)
        for ($n=0; $n -lt 8; $n++) {
            $frame[0] = 1.0/60
            $frame[1] = 0.02*$n
            [Buffer]::BlockCopy($frame,0,$binary,0,$binary.Length)
            $output = Invoke-ModelPost "physics/step/$($world.id)" $binary
            if ($output.Length -ne $world.dynamic.Count*7*4) { throw '物理返回帧长度与动态骨骼数量不匹配。' }
            for ($i=0; $i -lt $output.Length; $i+=4) {
                if (![single]::IsFinite([BitConverter]::ToSingle($output,$i))) { throw '物理结果含有非有限值。' }
            }
        }
        Write-Host "  Jolt $($world.dynamic.Count) 根动态骨骼，$($world.bodies) 个刚体，$($world.joints) 个关节，8 帧通过。"
    } finally {
        Invoke-ModelPost "physics/close/$($world.id)" ([byte[]]::new(0)) | Out-Null
    }
}

$upload = New-ModelRequest
$stdout = Join-Path $work 'server.out'
$stderr = Join-Path $work 'server.err'
$arguments = @('-Dfile.encoding=UTF-8','-Djava.awt.headless=true',('"-Djava.io.tmpdir=' + $work + '"'),
    '-cp','lib\*','vibeview.core.PreviewServer','native\ysm.dll','web','0')
$path = $env:Path
$homeJava = $env:JAVA_HOME
$node = $env:NODE_PATH
try {
    $env:Path = "$env:WINDIR\System32;$env:WINDIR"
    $env:JAVA_HOME = $null
    $env:NODE_PATH = $null
    $service = Start-Process -FilePath $java -ArgumentList $arguments -WorkingDirectory $root -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    $end = [DateTime]::UtcNow.AddSeconds(30)
    do {
        if ($service.HasExited) { throw (Get-Content -LiteralPath $stderr -Raw) }
        $ready = (Get-Content -LiteralPath $stdout -Raw) -match 'YSM Toolbox (http://127\.0\.0\.1:\d+)'
        if ($ready) { break }
        if ([DateTime]::UtcNow -gt $end) { throw '随包 Java 未能启动。' }
        Start-Sleep -Milliseconds 100
    } while ($true)
    $client.BaseAddress = [Uri]::new($Matches[1]+'/api/')
    $formats = @('ysm-v1','ysm-v2','mxc')
    $approval = ''
    if ($CheckV3) {
        # Test only the expected in-memory conversion of a Jolt model.
        # Never authorize unknown losses in a new test input.
        $review = Read-ModelJson (Invoke-ModelPost 'export/check' $upload)
        if ($review.mxc.issues.Count -ne 0 -or $review.v3.issues.Count -ne 1 -or
            $review.v3.issues[0].code -ne 'physics' -or $review.v3.confirmation -notmatch '^[a-f0-9]{64}$') {
            throw '测试模型需能完整写入 MXC，V3 只允许舍弃 Jolt。请核对模型和检查结果。'
        }
        $approval = $review.v3.confirmation
        Write-Host "格式检查通过，V3 测试副本仅舍弃 Jolt · $($review.v3.issues[0].path)"
        $formats += 'ysm-v3'
    }
    foreach ($format in $formats) {
        $confirmation = if ($format -eq 'ysm-v3') { $approval } else { '' }
        $packed = Invoke-ModelPost "export/$format" $upload $confirmation
        $parsed = Read-ModelJson (Invoke-ModelPost 'normalize' $packed)
        $player = @($parsed.targets | Where-Object { $_.id -eq 'player' })[0]
        if (!$player.geometry.main.Count -or !$player.animations.Count) { throw "导出回读 $format 时缺少几何或动画。" }
        Write-Host "$format $($packed.Length) 字节，$($player.geometry.main.Count) 根骨骼，$($player.animations.Count) 个动作。"
        if ($format -eq 'ysm-v3') {
            if ($player.physics) { throw 'V3 回读出现未预期的 Jolt 物理。' }
            if ($parsed.legacyInnerVersion -ne 32 -or !$parsed.originVersion) { throw 'v3 内部版本或行为版本缺失。' }
            $end = [Array]::IndexOf($packed,[byte]0)
            if ($end -lt 8 -or [BitConverter]::ToUInt32($packed,$end + 1) -ne 3) { throw 'v3 头部校验失败。' }
            $header = [Text.Encoding]::UTF8.GetString($packed,0,$end)
            if ($header -notmatch '<model-main> [a-f0-9]{64}' -or $header -notmatch '<animation-main> [a-f0-9]{64}') {
                throw 'v3 主模型或动画摘要缺失。'
            }
            Write-Host "  YSM v3 内部版本 32，行为版本 $($parsed.originVersion)，原生回读通过。该格式不保存 Jolt。"
        }
        elseif ($player.physics.json -or $player.physics.compiled) { Test-PackagedPhysics $player }
        elseif ($format -ne 'mxc' -or $ExpectMxcPhysics) { throw "导出回读 $format 时缺少物理定义。" }
        else { Write-Warning '此构建的 MXC 中未检测到新物理定义。' }
    }
} catch {
    if (Test-Path -LiteralPath $stderr) { Get-Content -LiteralPath $stderr -Tail 15 | Write-Host }
    throw
} finally {
    $env:Path = $path
    $env:JAVA_HOME = $homeJava
    $env:NODE_PATH = $node
    $client.Dispose()
    if ($service -and !$service.HasExited) { $service.Kill($true); $service.WaitForExit() }
}
