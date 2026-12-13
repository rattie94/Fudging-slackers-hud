!macro customInstall
  ; Refresh Windows Explorer icon cache so Desktop & Start Menu immediately display the FS logo
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
