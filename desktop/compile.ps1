param([Parameter(Mandatory)][string] $Cache)
$ErrorActionPreference = 'Stop'
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw '需要 Visual Studio 的 C++ 桌面开发组件与 Windows 10 或 11 SDK。' }
Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll') -DisableNameChecking
$env:VSCMD_SKIP_SENDTELEMETRY = '1'
$env:VSCMD_SKIP_LOGO = '1'
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=amd64 -host_arch=amd64' | Out-Null
$native = Join-Path $Cache 'WebView2\build\native'
$include = Join-Path $native 'include'
$loader = Join-Path $native 'x64\WebView2LoaderStatic.lib'
$manifest = Join-Path $PSScriptRoot 'app.manifest'
$main = Join-Path $PSScriptRoot 'Main.cpp'
$resource = Join-Path $PSScriptRoot 'App.rc'
Push-Location -LiteralPath $Cache
try {
    & (Join-Path $PSScriptRoot 'icon.ps1') -Destination (Join-Path $Cache 'YSMToolbox.ico')
    & rc.exe /nologo /I $Cache /fo App.res $resource
    if ($LASTEXITCODE -ne 0) { throw '资源编译失败。' }
    $libraries = @('windowsapp.lib','ole32.lib','oleaut32.lib','user32.lib','shell32.lib','shlwapi.lib',
        'advapi32.lib','gdi32.lib','version.lib','winhttp.lib','dwmapi.lib','bcrypt.lib','comdlg32.lib','uuid.lib')
    $relativeMain = [IO.Path]::GetRelativePath($Cache, $main)
    & cl.exe /nologo /std:c++20 /utf-8 /W4 /MT /EHsc /O2 /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00 /Zc:__cplusplus /I $include $relativeMain /Fe:YSMToolbox.exe /link /SUBSYSTEM:WINDOWS /MANIFEST:EMBED "/MANIFESTINPUT:$manifest" /DYNAMICBASE /NXCOMPAT /HIGHENTROPYVA /OPT:REF /OPT:ICF App.res $loader $libraries
    if ($LASTEXITCODE -ne 0) { throw '桌面宿主编译失败。' }
} finally { Pop-Location }
