; FermiViewer custom NSIS installer hooks (wired via tauri.conf.json
; bundle.windows.nsis.installerHooks). Ported from quantized.
;
; Force-kill the bundled fv-server sidecar (and any child processes) before the
; installer overwrites or removes its files. FermiViewer ships the Python
; backend as a PyInstaller "fv-server.exe" beside the shell exe; an in-place
; upgrade (or an uninstall) while that sidecar is still running -- the current
; version's, or an orphan left by a crash or a uvicorn grandchild the shell's
; kill() did not reach -- fails with:
;
;   Error opening file for writing:
;   ...\FermiViewer\fv-server\_internal\...\_imaging.cp313-win_amd64.pyd
;
; because the live process holds those bundled binaries open. taskkill /T also
; takes down any children; the short sleep lets Windows release the file
; handles before the copy step runs. taskkill returning "not found" (nothing
; to kill) is harmless -- the return code is popped and ignored.

!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /T /IM fv-server.exe'
  Pop $0
  Sleep 1000
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /T /IM fv-server.exe'
  Pop $0
  Sleep 1000
!macroend
