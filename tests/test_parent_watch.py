"""parent_watch: pid liveness + the watchdog that stops an orphaned sidecar."""

from __future__ import annotations

import os
import subprocess
import sys
import threading

from fermiviewer.parent_watch import pid_alive, watch_parent


def _reaped_child_pid() -> int:
    proc = subprocess.Popen([sys.executable, "-c", "pass"])
    proc.wait()
    return proc.pid


def test_current_pid_is_alive() -> None:
    assert pid_alive(os.getpid())


def test_reaped_child_pid_is_dead() -> None:
    assert not pid_alive(_reaped_child_pid())


def test_invalid_pid_is_dead() -> None:
    assert not pid_alive(0)
    assert not pid_alive(-1)


def test_watchdog_calls_back_when_pid_dies() -> None:
    proc = subprocess.Popen(
        [sys.executable, "-c", "import sys; sys.stdin.read()"],
        stdin=subprocess.PIPE,
    )
    fired = threading.Event()
    thread = watch_parent(proc.pid, fired.set, interval=0.01)
    assert not fired.wait(0.1)  # still alive: no shutdown
    assert proc.stdin is not None
    proc.stdin.close()  # child sees EOF and exits
    proc.wait()
    assert fired.wait(10)
    thread.join(5)
    assert not thread.is_alive()


def test_watchdog_fires_immediately_for_dead_pid() -> None:
    fired = threading.Event()
    watch_parent(_reaped_child_pid(), fired.set, interval=0.01)
    assert fired.wait(10)
