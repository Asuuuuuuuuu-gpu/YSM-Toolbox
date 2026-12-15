@echo off
setlocal
cd /d "%~dp0"
if not defined JAVA_HOME if exist "%ProgramFiles%\Zulu\zulu-17\bin\javac.exe" set "JAVA_HOME=%ProgramFiles%\Zulu\zulu-17"
if not exist "%JAVA_HOME%\bin\javac.exe" (
    echo Set JAVA_HOME to a JDK 17 installation.
    exit /b 1
)
if not exist "vibeview-core\build\install\vibeview-core\lib\vibeview-core.jar" (
    call vibeview-core\gradlew.bat -p vibeview-core installDist || exit /b 1
)
if not exist "vibeview-web\dist\index.html" (
    pushd vibeview-web
    call npm ci || exit /b 1
    call npm run build || exit /b 1
    popd
)
"%JAVA_HOME%\bin\java.exe" -Dfile.encoding=UTF-8 -cp "vibeview-core\build\install\vibeview-core\lib\*" vibeview.core.PreviewServer "vibeview-core\native\ysm.dll" "vibeview-web\dist" 17841
