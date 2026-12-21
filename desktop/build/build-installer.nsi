!include "MUI2.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "1.1.6"
!endif

!define APP_NAME "Fudging Slacker Hud"
!define APP_EXE "Fudging Slacker Hud.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FudgingSlackerHud"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\release\Fudging-Slacker-Hud-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\fudging-slacker-hud"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user
Unicode true
SetCompressor zlib

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APP_NAME}"

!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetShellVarContext current

  ; Close any running instance cleanly before overwriting files
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}" /T'
  Sleep 400

  ; Clean previous unpacked resources before overwriting in place
  RMDir /r "$INSTDIR\resources"

  SetOutPath "$INSTDIR"
  File /r "..\release\win-unpacked\*.*"

  WriteUninstaller "$INSTDIR\Uninstall ${APP_NAME}.exe"

  ; Always recreate Desktop & Start Menu shortcuts on current user's Desktop
  StrCpy $0 "$INSTDIR\resources\fs-app-icon.ico"
  IfFileExists "$0" +2 0
    StrCpy $0 "$INSTDIR\${APP_EXE}"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$0" 0
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$0" 0

  ; Remove old setup files
  RMDir /r "$LOCALAPPDATA\fudging-slacker-hud-updater"
  RMDir /r "$TEMP\fudging-slacker-hud-update"

  ; Register in Windows Apps & Features
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Fudging Slackers"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall ${APP_NAME}.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1

  ; Refresh Windows Explorer icon cache immediately
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  IfSilent 0 +2
    Exec '"$INSTDIR\${APP_EXE}" --updated'
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}" /T'
  Sleep 400

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  RMDir /r "$INSTDIR"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd
