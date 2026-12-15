#Requires -Version 7.2
# Run from a clean source checkout with the extracted Windows archive, or the installed folder.
param([Parameter(Mandatory)] [string]$Package)
$ErrorActionPreference = 'Stop'
$release = (Resolve-Path -LiteralPath $Package).Path
$core = Join-Path (Split-Path -Parent $PSScriptRoot) 'vibeview-core'
$checksums = [ordered]@{
    'lib/ysm-3.0-snap2.jar'     = 'D76CADADCFBAF54F7DBC9B6D8C2D322393016D2CBA4E59486B214E0101B66511'
    'lib/ysm-jolt-physics.jar'  = '4886B623FAD5BBCE97C1AD48A85A8E0E5393DF91A8AF8FCBD53A937596B985B2'
    'native/ysm.dll'            = '47C4C89E2FE6BF484EF5C40BC8F246B4B46DECE3BF8991B2AFD8DAB48594D711'
    'native/toolbox-physics.dll'= '7062F0859C92EA00A7D3918F063BF4ECCDD97F212E07099910320FDB56E0B28B'
}
$pending = foreach ($path in $checksums.Keys) {
    $source = Join-Path $release $path
    $destination = Join-Path $core ($path -replace '^lib/', 'libs/')
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne $checksums[$path]) {
        throw "$path 与 v0.1.7 公开发行包不匹配。请核对版本和下载来源。"
    }
    if (Test-Path -LiteralPath $destination) {
        if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -ne $checksums[$path]) {
            throw "已存在不同版本的 $destination。请先备份或在干净的源码目录中恢复。"
        }
    } else {
        [PSCustomObject]@{ Source=$source; Destination=$destination }
    }
}
foreach ($item in $pending) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.Destination)) | Out-Null
    [IO.File]::Copy($item.Source, $item.Destination, $false)
}
Write-Host 'YSM Toolbox v0.1.7 的四个运行库已通过 SHA-256 校验。'
