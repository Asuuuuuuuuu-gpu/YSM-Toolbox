Unicode true
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS all
SetCompressor zlib
SetCompress force
CRCCheck force
OutFile "${WORK}\YSMToolbox-Setup.exe"
!define APP_DIR "YSMToolbox"
!define APP_LABEL "YSM工具箱"
!define REG_VIEW 64
Name "${APP_LABEL}"
InstallDir "$LOCALAPPDATA\Programs\${APP_DIR}"
VIProductVersion "${FILE_VERSION}"
VIAddVersionKey /LANG=2052 "ProductName" "${APP_LABEL}"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP_LABEL} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${FILE_VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "YSM Toolbox contributors"

!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
Var Plan
Var Expected
Var Result
Var Reason
!define MUI_ICON "${APPICON}"
!define MUI_UNICON "${APPICON}"
!define MUI_ABORTWARNING
!ifdef ARM64_HOST
  !define MUI_WELCOMEPAGE_TITLE "安装 YSM工具箱 v${VERSION} · ARM64 兼容版"
  !define MUI_WELCOMEPAGE_TEXT "$Plan$\r$\n$\r$\n安装位置$\r$\n$INSTDIR$\r$\n$\r$\n请先关闭工具箱。需要 WebView2 和 WebGL 2，ARM64 版本的模型服务使用 x64 仿真。"
!else
!define MUI_WELCOMEPAGE_TITLE "安装 YSM工具箱 v${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "$Plan$\r$\n$\r$\n安装位置$\r$\n$INSTDIR$\r$\n$\r$\n请先关闭工具箱。需要 WebView2 和 WebGL 2，ARM64 版本的模型服务使用 x64 仿真。"
!endif
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!ifndef ISOLATED_TEST
  !define MUI_FINISHPAGE_RUN "$INSTDIR\YSMToolbox.exe"
!endif
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "将移除 ${APP_LABEL} 的程序文件和开始菜单快捷方式。用户配置、自行添加的立绘和模型会保留。请先关闭正在运行的工具箱。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "SimpChinese"

!macro RunTransaction operation
  retry_${operation}:
    Delete "$PLUGINSDIR\status.ini"
    ClearErrors
    ExecWait '"$PLUGINSDIR\InstallFiles.exe" "${operation}" "$INSTDIR" "$Expected"' $Result
    IfErrors missing_${operation}
    IfFileExists "$PLUGINSDIR\status.ini" +2
    Goto missing_${operation}
    ReadINIStr $Reason "$PLUGINSDIR\status.ini" Result Message
    StrCmp $Result 0 ready_${operation}
    StrCmp $Result 4 0 +3
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$Reason" /SD IDCANCEL IDRETRY retry_${operation}
      Abort
    StrCmp $Result 2 0 +3
      MessageBox MB_OK|MB_ICONINFORMATION "$Reason" /SD IDOK
      Abort
    MessageBox MB_OK|MB_ICONSTOP "$Reason" /SD IDOK
    Abort
  missing_${operation}:
    MessageBox MB_OK|MB_ICONSTOP "安装助手未能运行。请确认系统支持 .NET Framework 4.5 或更高版本并重新启动安装包。" /SD IDOK
    Abort
  ready_${operation}:
!macroend

Function .onInit
  !ifdef ARM64_HOST
  ${IfNot} ${AtLeastWin11}
  ${OrIfNot} ${IsNativeARM64}
    MessageBox MB_OK|MB_ICONSTOP "此版本需要 Windows 11 ARM64 及 x64 仿真支持。" /SD IDOK
    Abort
  ${EndIf}
  !else
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${IsNativeAMD64}
    MessageBox MB_OK|MB_ICONSTOP "此版本需要 Windows 10 或更新版本的 x64 系统。" /SD IDOK
    Abort
  ${EndIf}
  !endif
  !ifdef ISOLATED_TEST
    StrCpy $INSTDIR "$EXEDIR\isolated"
  !else
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_DIR}"
    SetShellVarContext current
    SetRegView ${REG_VIEW}
  !endif
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${WORK}\InstallFiles.exe"
  !insertmacro RunTransaction probe
  ReadINIStr $Plan "$PLUGINSDIR\status.ini" Result Plan
  ReadINIStr $Expected "$PLUGINSDIR\status.ini" Result Expected
FunctionEnd

Section "${APP_LABEL}"
  SetOutPath "$PLUGINSDIR\payload"
  WriteUninstaller "$PLUGINSDIR\payload\Uninstall.exe"
  !include "${WORK}\install.nsh"
  SetOutPath "$PLUGINSDIR"
  !insertmacro RunTransaction install
SectionEnd

Function un.onInit
  !ifndef ISOLATED_TEST
    SetShellVarContext current
    SetRegView ${REG_VIEW}
    ${If} $INSTDIR != "$LOCALAPPDATA\Programs\${APP_DIR}"
      MessageBox MB_OK|MB_ICONSTOP "请从原安装目录执行卸载。" /SD IDOK
      Abort
    ${EndIf}
  !else
    IfFileExists "$INSTDIR\.ysm-test-marker" +2
    Abort
  !endif
FunctionEnd

Section "Uninstall"
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${WORK}\InstallFiles.exe"
  !insertmacro RunTransaction uninstall
SectionEnd
