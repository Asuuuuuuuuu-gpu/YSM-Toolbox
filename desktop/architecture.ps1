function Get-ToolboxPackageSuffix([ValidateSet('x86','x64','arm64')][string] $Architecture) {
    if ($Architecture -eq 'x86') { return '32bit-Compat' }
    return $Architecture
}

function Assert-ToolboxPackageName([string] $Name, [string] $Architecture) {
    $suffix = Get-ToolboxPackageSuffix $Architecture
    if ($Name -match '(?:^|[-_])(arm64|x64|x86|32bit-Compat)(?:$|[-_.])' -and $Matches[1] -notin $Architecture,$suffix) {
        throw "文件名与目标架构不符 $Name"
    }
}

function Get-ToolboxArchitecture([string] $Path) {
    $file = [IO.BinaryReader]::new([IO.File]::OpenRead((Resolve-Path -LiteralPath $Path).Path))
    try {
        if ($file.ReadUInt16() -ne 0x5a4d) { throw "无效的 Windows 程序 $Path" }
        $file.BaseStream.Position = 0x3c
        $file.BaseStream.Position = $file.ReadUInt32()
        if ($file.ReadUInt32() -ne 0x4550) { throw "无效的 PE 文件 $Path" }
        switch ($file.ReadUInt16()) {
            0x8664 { return 'x64' }
            0xaa64 { return 'arm64' }
            0x014c { return 'x86' }
            default { throw "无法识别程序架构 $Path" }
        }
    } finally { $file.Dispose() }
}
