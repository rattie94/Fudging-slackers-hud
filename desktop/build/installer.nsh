!macro customInit
  ; Automatically close any running HUD process so in-place overwrite never hits a file lock or prompt
  nsExec::ExecToLog 'taskkill /F /IM "Fudging Slacker Hud.exe" /T'
  Sleep 350
!macroend

!macro customInstall
  Push $0
  Push $1
  Push $2

  ; Force current-user shell folders so $DESKTOP always resolves to the user's real Desktop
  ; (including Windows 10/11 OneDrive Desktop redirection) rather than restricted Public Desktop
  SetShellVarContext current

  ; Remove legacy duplicate uninstall entry from earlier standalone NSIS builds if present
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FudgingSlackerHud"

  ; Determine icon path (dedicated fs-app-icon.ico with safe fallback to main .exe icon 0)
  StrCpy $0 "$INSTDIR\resources\fs-app-icon.ico"
  IfFileExists "$0" +2 0
    StrCpy $0 "$INSTDIR\Fudging Slacker Hud.exe"

  ; Always recreate Desktop & Start Menu shortcuts on every install, reinstall, and update
  Delete "$DESKTOP\Fudging Slacker Hud.lnk"
  CreateShortCut "$DESKTOP\Fudging Slacker Hud.lnk" "$INSTDIR\Fudging Slacker Hud.exe" "" "$0" 0
  Delete "$SMPROGRAMS\Fudging Slacker Hud.lnk"
  CreateShortCut "$SMPROGRAMS\Fudging Slacker Hud.lnk" "$INSTDIR\Fudging Slacker Hud.exe" "" "$0" 0

  ; Remove cached ~150MB updater installer copy & temp update staging directory
  RMDir /r "$LOCALAPPDATA\fudging-slacker-hud-updater"
  RMDir /r "$TEMP\fudging-slacker-hud-update"

  ; Remove older Fudging-Slacker-Hud-Setup-*.exe files in the folder where this setup ran ($EXEDIR)
  FindFirst $1 $2 "$EXEDIR\Fudging-Slacker-Hud-Setup-*.exe"
  fsCleanExeDirLoop:
    StrCmp $2 "" fsCleanExeDirDone
    StrCmp $2 "$EXEFILE" fsCleanExeDirNext
    StrCmp $2 "Fudging-Slacker-Hud-Setup-${VERSION}.exe" fsCleanExeDirNext
    Delete "$EXEDIR\$2"
  fsCleanExeDirNext:
    FindNext $1 $2
    Goto fsCleanExeDirLoop
  fsCleanExeDirDone:
  FindClose $1

  ; Also remove older Fudging-Slacker-Hud-Setup-*.exe files in user's Downloads folder
  FindFirst $1 $2 "$PROFILE\Downloads\Fudging-Slacker-Hud-Setup-*.exe"
  fsCleanDownloadsLoop:
    StrCmp $2 "" fsCleanDownloadsDone
    StrCmp $2 "$EXEFILE" fsCleanDownloadsNext
    StrCmp $2 "Fudging-Slacker-Hud-Setup-${VERSION}.exe" fsCleanDownloadsNext
    Delete "$PROFILE\Downloads\$2"
  fsCleanDownloadsNext:
    FindNext $1 $2
    Goto fsCleanDownloadsLoop
  fsCleanDownloadsDone:
  FindClose $1

  ; Refresh Windows Explorer Desktop & icon cache immediately
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  Pop $2
  Pop $1
  Pop $0
!macroend
