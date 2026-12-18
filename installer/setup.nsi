; Sky Piano 安装程序（NSIS 3.13 Unicode）
; 编译：makensis /DSRC=<dist 目录绝对路径> setup.nsi
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define APPNAME     "Sky Piano"
!define APPID       "SkyPiano"
!define PUBLISHER   "Tloml-Starry"
!define APPVER      "1.16.0"
!define APPEXE      "SkyPiano.exe"
!define REGKEY      "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPID}"
!define APPKEY      "Software\${APPID}"

!ifndef SRC
  !define SRC "..\release\stage\SkyPiano"
!endif
!ifndef OUTDIR
  !define OUTDIR "..\release"
!endif

Name "${APPNAME} ${APPVER}"
OutFile "${OUTDIR}\SkyPiano-Setup-${APPVER}.exe"
InstallDir "$PROGRAMFILES64\${APPNAME}"
InstallDirRegKey HKLM "${APPKEY}" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APPNAME} ${APPVER}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "1.16.0.0"
VIAddVersionKey "ProductName"     "${APPNAME}"
VIAddVersionKey "CompanyName"     "${PUBLISHER}"
VIAddVersionKey "FileVersion"     "${APPVER}"
VIAddVersionKey "ProductVersion"  "${APPVER}"
VIAddVersionKey "FileDescription" "${APPNAME} 安装程序"
VIAddVersionKey "LegalCopyright"  "MIT License"

!define MUI_ICON   "..\assets\icon.ico"
!define MUI_UNICON "..\assets\icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APPEXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 ${APPNAME}"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!define MUI_WELCOMEPAGE_TITLE "欢迎安装 ${APPNAME}"
!define MUI_WELCOMEPAGE_TEXT "这是一款光遇自动弹琴工具，装上就能用。$\r$\n$\r$\n程序运行时会请求管理员权限——这是必须的：游戏以管理员身份运行时，普通权限发出的按键会被系统静默丢弃，表现为进度条在走但游戏没有声音。$\r$\n$\r$\n点「下一步」继续。"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "..\LICENSE"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

; 安装前先关掉正在运行的实例，否则文件被占用会写不进去
Function .onInit
  nsExec::Exec 'taskkill /F /IM ${APPEXE}'
  Pop $0
FunctionEnd

Section "Sky Piano 主程序" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"

  ; 1.14.0 起改用散文件部署，旧版留下的 app.asar 必须删掉，
  ; 否则 Electron 仍然优先加载它，源码更新写了也不生效
  Delete "$INSTDIR\resources\app.asar"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked"

  SetOverwrite on
  File /r "${SRC}\*.*"

  ; 开始菜单
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0
  CreateShortCut "$SMPROGRAMS\${APPNAME}\卸载 ${APPNAME}.lnk" "$INSTDIR\Uninstall.exe"

  ; 桌面快捷方式
  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKLM "${APPKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${APPKEY}" "Version" "${APPVER}"

  WriteRegStr HKLM "${REGKEY}" "DisplayName"     "${APPNAME}"
  WriteRegStr HKLM "${REGKEY}" "DisplayVersion"  "${APPVER}"
  WriteRegStr HKLM "${REGKEY}" "Publisher"       "${PUBLISHER}"
  WriteRegStr HKLM "${REGKEY}" "DisplayIcon"     "$INSTDIR\${APPEXE}"
  WriteRegStr HKLM "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "${REGKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKLM "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${REGKEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKLM "${REGKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM ${APPEXE}'
  Pop $0

  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}\卸载 ${APPNAME}.lnk"
  RMDir "$SMPROGRAMS\${APPNAME}"

  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${REGKEY}"
  DeleteRegKey HKLM "${APPKEY}"
SectionEnd
