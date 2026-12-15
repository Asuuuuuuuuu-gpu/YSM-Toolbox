Unicode true
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS all
SetCompressor zlib
SetCompress force
CRCCheck force
OutFile "${WORK}\YSMToolbox-Setup.exe"
!ifdef X86_LITE
  !define APP_DIR "YSMToolboxLite"
  !define APP_LABEL "YSM工具箱 32位兼容版"
  !define REG_VIEW 32
!else
  !define APP_DIR "YSMToolbox"
  !define APP_LABEL "YSM工具箱"
  !define REG_VIEW 64
!endif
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
!include "FileFunc.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_DIR}"
!define MUI_ICON "${APPICON}"
!define MUI_UNICON "${APPICON}"
!define MUI_ABORTWARNING
!ifdef X86_LITE
  !define MUI_WELCOMEPAGE_TITLE "安装 YSM工具箱 v${VERSION} · 32位兼容版"
  !define MUI_WELCOMEPAGE_TEXT "此版本支持含 ysm.json 的源模型文件夹、ZIP 和 YSM v1/v2。读取 YSM v3、MXC、使用 Jolt 或导出请选桌面完整版。$\r$\n$\r$\n安装位置$\r$\n$INSTDIR$\r$\n$\r$\n需要 WebView2 和 WebGL 2。"
!else ifdef ARM64_HOST
  !define MUI_WELCOMEPAGE_TITLE "安装 YSM工具箱 v${VERSION} · ARM64 兼容版"
  !define MUI_WELCOMEPAGE_TEXT "适用于 Windows 11 ARM64。界面使用 ARM64 原生程序，模型服务依赖系统的 x64 仿真。$\r$\n$\r$\n安装位置$\r$\n$INSTDIR$\r$\n$\r$\n请先关闭工具箱。需要 WebView2 和 WebGL 2。"
!else
!define MUI_WELCOMEPAGE_TITLE "安装 YSM工具箱 v${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "安装程序将为当前用户安装 YSM工具箱，并在开始菜单中创建快捷方式。$\r$\n$\r$\n安装位置$\r$\n$INSTDIR$\r$\n$\r$\n请先关闭工具箱。运行需要 WebView2 和支持 WebGL 2 的显卡，已包含 Java 运行环境。"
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

; A directory may have been replaced by a junction between install and uninstall.
!macro CheckDirectory path
  ${GetFileAttributes} "${path}" "REPARSE_POINT" $0
  ${If} $0 = 1
    MessageBox MB_OK|MB_ICONSTOP "检测到链接目录，为保护原始文件，操作已停止。$\r$\n${path}" /SD IDOK
    Abort
  ${EndIf}
  ClearErrors
!macroend

Function .onInit
  !ifdef X86_LITE
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "此版本需要 Windows 10 或更新系统。" /SD IDOK
    Abort
  ${EndIf}
  !else ifdef ARM64_HOST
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
FunctionEnd

Section "${APP_LABEL}"
  !include "${WORK}\directories.nsh"
  IfFileExists "$INSTDIR\Uninstall.exe" occupied
  !include "${WORK}\check.nsh"
  Goto ready
  occupied:
    MessageBox MB_OK|MB_ICONSTOP "目标目录已有同名文件。请先在 Windows 设置的应用列表中卸载旧版，或将同名文件移到其他目录。$\r$\n$INSTDIR" /SD IDOK
    Abort
  ready:
  SetOverwrite off
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  !include "${WORK}\install.nsh"
  SetOutPath "$INSTDIR"
  !ifndef ISOLATED_TEST
    CreateShortcut "$SMPROGRAMS\${APP_LABEL}.lnk" "$INSTDIR\YSMToolbox.exe"
    WriteRegStr HKCU "${KEY}" "DisplayName" "${APP_LABEL}"
    WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\YSMToolbox.exe"
    WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegDWORD HKCU "${KEY}" "EstimatedSize" ${SIZE_KIB}
    WriteRegDWORD HKCU "${KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  !endif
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
  !include "${WORK}\directories.nsh"
  SetOutPath "$TEMP"
  ClearErrors
  Delete "$INSTDIR\YSMToolbox.exe"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "无法移除主程序。请关闭 YSM工具箱后再卸载。" /SD IDOK
    Abort
  ${EndIf}
  !include "${WORK}\remove.nsh"
  !ifndef ISOLATED_TEST
    Delete "$SMPROGRAMS\${APP_LABEL}.lnk"
    DeleteRegKey HKCU "${KEY}"
  !endif
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
