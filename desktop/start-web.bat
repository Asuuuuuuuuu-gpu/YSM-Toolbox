@echo off
setlocal
cd /d "%~dp0"
echo Open http://127.0.0.1:17841 in your browser after startup. Press Ctrl+C to stop.
"runtime\bin\java.exe" -Dfile.encoding=UTF-8 -cp "lib\*" vibeview.core.PreviewServer "native\ysm.dll" "web" 17841
if errorlevel 1 pause
