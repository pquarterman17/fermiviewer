"""Every way out of the desktop shell asks the server to stop first.

The stopping itself is tested in Rust (``server_proc_tests.rs``,
``shutdown_tests.rs``) and against a real sidecar in ``test_shell_sidecar.py``.
What cannot be run here is the Windows updater, which starts the installer and
calls ``std::process::exit`` from inside the plugin with no run event; this
pins the one line that makes it stop the server first, and the two entry
points that Rust's tests do not reach either.
"""

from __future__ import annotations

import re
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "src-tauri" / "src"


def _code(name: str) -> str:
    """The file without its ``//`` comments."""
    text = (SRC / name).read_text(encoding="utf-8")
    return re.sub(r"//[^\n]*", "", text)


def test_the_updater_stops_the_server_before_the_installer_takes_over() -> None:
    code = _code("updater.rs")
    hook = re.search(r"\.on_before_exit\(move \|\| \{(.*?)\}\)", code, re.S)
    assert hook, "the updater has no on_before_exit hook"
    body = hook.group(1)
    assert "kill_server(" in body
    # the hook replaces the plugin's own, which does this
    assert "cleanup_before_exit()" in body
    assert body.index("kill_server(") < body.index("cleanup_before_exit()")
    # the builder with the hook is the one that checks and installs
    assert "app.updater()" not in code


def test_the_exit_event_and_the_window_close_stop_the_server() -> None:
    code = _code("main.rs")
    exit_arm = re.search(r"RunEvent::Exit\) \{(.*?)\}", code, re.S)
    assert exit_arm and "kill_server(app)" in exit_arm.group(1)
    assert "api.prevent_close();" in code
    assert "mod updater;" in code
