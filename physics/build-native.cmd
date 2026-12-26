@echo off
setlocal
set "VSLANG=1033"
cd /d "%~dp0.."
if not defined JAVA_HOME set "JAVA_HOME=%ProgramFiles%\Zulu\zulu-17"
if not defined VSCMD_VER (
    for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do call "%%i\VC\Auxiliary\Build\vcvars64.bat"
)
if not defined VSCMD_VER exit /b 1
cmake -S physics -B native-cache/win-jolt-main -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_TRY_COMPILE_CONFIGURATION=Release -DCMAKE_INSTALL_PREFIX="%CD%\vibeview-core" || exit /b 1
cmake --build native-cache/win-jolt-main --parallel 10 >native-cache\jolt.log 2>&1
if errorlevel 1 (
    findstr /i /c:"error " /c:"fatal " /c:"FAILED:" native-cache\jolt.log
    exit /b 1
)
cmake --install native-cache/win-jolt-main
