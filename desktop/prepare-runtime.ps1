#Requires -Version 7.2
# Build a tool-only JAR without modifying the upstream JAR in the developer's workspace.
param(
    [Parameter(Mandatory)] [string]$Source,
    [Parameter(Mandatory)] [string]$Destination
)
$ErrorActionPreference = 'Stop'
$notice = 'META-INF/YSM-Toolbox-changes.txt'
$exclude = '^(assets/|data/|META-INF/(native|jarjar)/|ysm\.png$|pack\.mcmeta$)'
$changes = @'
YSM Toolbox redistributes a reduced copy of Yes Steve Model 3.0-snap2.
The game assets (including all built-in models), data, mod icon, pack metadata,
embedded platform libraries and game-only nested JARs were removed.
Class files were not edited. See LICENSE, NOTICE.md, META-INF/LICENSE and licenses/.
Windows x64 ysm.dll is supplied separately in the application's native directory.
'@
$jar = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Source).Path)
try {
    foreach ($required in @('LICENSE','NOTICE.md','META-INF/LICENSE','licenses/cityhash','licenses/legacy-chacha')) {
        if (!$jar.GetEntry($required)) { throw "缺少上游许可或来源说明 $required" }
    }
    if ($jar.Entries.FullName -match '^META-INF/[^/]+\.(SF|RSA|DSA|EC)$') {
        throw '此脚本不处理已签名的 JAR。'
    }
    if ($jar.GetEntry($notice) -and !($jar.Entries.FullName -match $exclude)) {
        [IO.File]::Copy($Source, $Destination, $false)
        return
    }
    $out = [IO.Compression.ZipFile]::Open($Destination, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $jar.Entries) {
            if (!$file.Name -or $file.FullName -match $exclude -or $file.FullName -eq $notice) { continue }
            $copy = $out.CreateEntry($file.FullName)
            $copy.LastWriteTime = $file.LastWriteTime
            $inputStream = $file.Open()
            try {
                $stream = $copy.Open()
                try { $inputStream.CopyTo($stream) } finally { $stream.Dispose() }
            } finally { $inputStream.Dispose() }
        }
        $entry = $out.CreateEntry($notice)
        $entry.LastWriteTime = $jar.GetEntry('LICENSE').LastWriteTime
        $stream = $entry.Open()
        try { $stream.Write([Text.Encoding]::UTF8.GetBytes($changes)) } finally { $stream.Dispose() }
    } finally { $out.Dispose() }
} finally { $jar.Dispose() }
