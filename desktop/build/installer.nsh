!macro customInstall
  ; Recreate Desktop & Start Menu shortcuts pointing explicitly to our dedicated fs-app-icon.ico
  ; so Windows Explorer NEVER shows a stale cached Electron atom icon from earlier installs!
  IfFileExists "$INSTDIR\resources\fs-app-icon.ico" 0 fsIconDone
    Delete "$DESKTOP\Fudging Slacker Hud.lnk"
    CreateShortCut "$DESKTOP\Fudging Slacker Hud.lnk" "$INSTDIR\Fudging Slacker Hud.exe" "" "$INSTDIR\resources\fs-app-icon.ico" 0
    Delete "$SMPROGRAMS\Fudging Slacker Hud.lnk"
    CreateShortCut "$SMPROGRAMS\Fudging Slacker Hud.lnk" "$INSTDIR\Fudging Slacker Hud.exe" "" "$INSTDIR\resources\fs-app-icon.ico" 0
  fsIconDone:
  ; Refresh Windows Explorer icon cache immediately
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
