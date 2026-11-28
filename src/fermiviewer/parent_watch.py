"""Exit the sidecar when the shell that launched it dies.

The Tauri shell starts the headless server with ``--no-auto-shutdown`` and
``--parent-pid <shell pid>``. If the shell crashes (or is killed) nothing
closes the last tab, so without this watchdog the orphaned sidecar would
hold its port forever. A daemon thread polls the parent's liveness and
requests the server's ordinary graceful shutdown once it is gone.

No psutil dependency: POSIX uses ``os.kill(pid, 0)``, Windows uses
``OpenProcess`` + ``GetExitCodeProcess``.
"""

from __future__ import annotations

import os
import sys
import threading
from collections.abc import Callable

_STILL_ACTIVE = 259
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
_POLL_INTERVAL_S = 2.0


def pid_alive(pid: int) -> bool:
    """True if a process with ``pid`` exists (and has not exited)."""
    if pid <= 0:
        return False
    if sys.platform == "win32":
        return _pid_alive_windows(pid)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True  # exists, just not ours to signal
    except OSError:
        return False
    return True


def _pid_alive_windows(pid: int) -> bool:  # pragma: no cover — Windows only
    if sys.platform != "win32":
        return False
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    handle = kernel32.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        # ERROR_ACCESS_DENIED (5) means it exists; anything else, it does not
        return bool(ctypes.get_last_error() == 5)
    try:
        code = wintypes.DWORD()
        if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            return True  # cannot tell; do not kill a healthy server on doubt
        return bool(code.value == _STILL_ACTIVE)
    finally:
        kernel32.CloseHandle(handle)


def watch_parent(
    pid: int,
    on_parent_gone: Callable[[], None],
    *,
    interval: float = _POLL_INTERVAL_S,
) -> threading.Thread:
    """Start a daemon thread that calls ``on_parent_gone`` once ``pid`` dies.

    On POSIX, when ``pid`` is our actual parent, a changed ``os.getppid()``
    (we were re-parented) also counts as death — this guards against the
    pid being recycled by an unrelated process.
    """
    is_parent = sys.platform != "win32" and pid == os.getppid()

    def gone() -> bool:
        if is_parent and os.getppid() != pid:
            return True
        return not pid_alive(pid)

    def run() -> None:
        tick = threading.Event()  # never set: just an interruptible sleep
        while not gone():
            tick.wait(interval)
        on_parent_gone()

    thread = threading.Thread(target=run, name="parent-watch", daemon=True)
    thread.start()
    return thread
