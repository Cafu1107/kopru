; Köprü starts its own adb server; stop it so files in tools\ can be replaced
; or removed. (This stops whichever adb server is running; tools such as
; Android Studio start theirs again when they need it.)
!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$INSTDIR\tools\adb.exe" 0 +2
    nsExec::Exec '"$INSTDIR\tools\adb.exe" kill-server'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  IfFileExists "$INSTDIR\tools\adb.exe" 0 +2
    nsExec::Exec '"$INSTDIR\tools\adb.exe" kill-server'
!macroend
