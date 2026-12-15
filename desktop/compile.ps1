param(
    [Parameter(Mandatory)][string] $Cache,
    [ValidateSet('x64','arm64','x86')][string] $Architecture = 'x64',
    [string] $Arm64Toolchain
)
$ErrorActionPreference = 'Stop'
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw '需要 Visual Studio 的 C++ 桌面开发组件与 Windows 10 或 11 SDK。' }
Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll') -DisableNameChecking
$env:VSCMD_SKIP_SENDTELEMETRY = '1'
$env:VSCMD_SKIP_LOGO = '1'
$target = if ($Architecture -eq 'x86') {'x86'} elseif ($Architecture -eq 'arm64' -and !$Arm64Toolchain) {'arm64'} else {'amd64'}
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments "-arch=$target -host_arch=amd64" | Out-Null
if ($Architecture -eq 'arm64' -and $Arm64Toolchain) {
    # Optional matching MSVC tools extracted outside the installed Visual Studio tree.
    $tools = (Resolve-Path -LiteralPath $Arm64Toolchain).Path
    if ((Split-Path -Leaf $tools) -ne $env:VCToolsVersion.TrimEnd('\') -or
        !(Test-Path -LiteralPath "$tools\bin\Hostx64\arm64\cl.exe") -or !(Test-Path -LiteralPath "$tools\lib\arm64\libcmt.lib")) {
        throw '请匹配当前 Visual Studio 工具集版本和 ARM64 桌面运行库。'
    }
    $env:PATH = "$tools\bin\Hostx64\arm64;$env:PATH"
    $env:LIB = "$tools\lib\arm64;" + ($env:LIB -replace '\\x64(?=;|$)','\arm64')
}
$native = Join-Path $Cache 'WebView2\build\native'
$include = Join-Path $native 'include'
$loader = Join-Path $native "$Architecture\WebView2LoaderStatic.lib"
$manifest = Join-Path $PSScriptRoot 'app.manifest'
if ($Architecture -ne 'x64') {
    $xml = (Get-Content -LiteralPath $manifest -Raw -Encoding UTF8).Replace('processorArchitecture="amd64"',('processorArchitecture="{0}"' -f $Architecture))
    $manifest = Join-Path $Cache "$Architecture.manifest"
    Set-Content -LiteralPath $manifest -Value $xml -Encoding utf8NoBOM
}
$main = Join-Path $PSScriptRoot 'Main.cpp'
$resource = Join-Path $PSScriptRoot 'App.rc'
Push-Location -LiteralPath $Cache
try {
    & (Join-Path $PSScriptRoot 'icon.ps1') -Destination (Join-Path $Cache 'YSMToolbox.ico')
    $resourceFlags = @()
    if ($Architecture -eq 'x86') { $resourceFlags += '/d','TOOLBOX_WIN32_COMPAT' }
    & rc.exe /nologo @resourceFlags /I $Cache /fo App.res $resource
    if ($LASTEXITCODE -ne 0) { throw '资源编译失败。' }
    $libraries = @('windowsapp.lib','ole32.lib','oleaut32.lib','user32.lib','shell32.lib','shlwapi.lib',
        'advapi32.lib','gdi32.lib','version.lib','winhttp.lib','dwmapi.lib','bcrypt.lib','comdlg32.lib','uuid.lib')
    $relativeMain = [IO.Path]::GetRelativePath($Cache, $main)
    $addressSpace = if ($Architecture -eq 'x86') { '/LARGEADDRESSAWARE' } else { '/HIGHENTROPYVA' }
    & cl.exe /nologo /std:c++20 /utf-8 /W4 /MT /EHsc /O2 /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00 /Zc:__cplusplus /I $include $relativeMain /Fe:YSMToolbox.exe /link /SUBSYSTEM:WINDOWS /MANIFEST:EMBED "/MANIFESTINPUT:$manifest" /DYNAMICBASE /NXCOMPAT $addressSpace /OPT:REF /OPT:ICF App.res $loader $libraries
    if ($LASTEXITCODE -ne 0) { throw '桌面宿主编译失败。' }
} finally { Pop-Location }
