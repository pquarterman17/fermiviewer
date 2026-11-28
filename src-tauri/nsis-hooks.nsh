; FermiViewer custom NSIS installer hooks (wired via tauri.conf.json
; bundle.windows.nsis.installerHooks). Ported from quantized.
;
; Force-kill the bundled fv-server sidecar (and any child processes) before the
; installer overwrites or removes its files. FermiViewer ships the Python
; backend as a PyInstaller one-dir bundle: tauri.conf.json maps
; ../dist-sidecar/fv-server (release.yml) to the resource dir "fv-server", so
; the sidecar is $INSTDIR\fv-server\fv-server.exe -- it is a bundle resource,
; NOT an externalBin, so there is no target-triple-suffixed name. An in-place
; upgrade (or an uninstall) while that sidecar is still running -- the current
; version's, or an orphan left by a crash or a child the shell's kill() did not
; reach -- fails with:
;
;   Error opening file for writing:
;   ...\FermiViewer\fv-server\_internal\...\_imaging.cp313-win_amd64.pyd
;
; because the live process holds those bundled binaries open.
;
; The kill is scoped to THIS install: only processes named fv-server.exe whose
; ExecutablePath lives under $INSTDIR\ are stopped. (A bare
; "taskkill /IM fv-server.exe" would also take down a second copy the same
; user runs from a portable zip or another install.) PyInstaller children
; share the same exe path, so they match too. The install dir is handed to
; PowerShell through an environment variable (FV_INSTDIR) rather than spliced
; into the command line, so a path with quotes or spaces cannot break it. The
; command ends with "exit 0": finding nothing to stop is the normal case and is
; never an error. The return code is popped and ignored either way, and the
; short sleep lets Windows release the file handles before the copy step.
;
; NSIS notes: "$$" is a literal "$" (PowerShell's $_ and $env: must be
; escaped); the backtick-quoted string lets the command hold both " and '.

!macro NSIS_HOOK_PREINSTALL
  System::Call 'Kernel32::SetEnvironmentVariable(t, t) i ("FV_INSTDIR", "$INSTDIR").r0'
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.Name -eq 'fv-server.exe' -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:FV_INSTDIR + [char]92, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0"`
  Pop $0
  Sleep 1000
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  System::Call 'Kernel32::SetEnvironmentVariable(t, t) i ("FV_INSTDIR", "$INSTDIR").r0'
  nsExec::Exec `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.Name -eq 'fv-server.exe' -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:FV_INSTDIR + [char]92, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0"`
  Pop $0
  Sleep 1000
!macroend
