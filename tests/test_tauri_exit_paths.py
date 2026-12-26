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


def test_a_failed_update_install_starts_the_app_over() -> None:
    """The plugin runs the hook (windows hidden, server stopped) and THEN
    starts the installer; if that start fails, ``install`` returns an error to
    a process with no window and no server, which a second launch cannot
    bring back (single-instance focuses nothing while stopping). So the app
    starts over whatever ``install`` returned, as quantized's does."""
    code = _code("updater.rs")
    closure = re.search(r"request_install\(&app, move \|\| \{(.*?)\n    \}\);", code, re.S)
    assert closure, "updater.rs no longer installs where this looks"
    body = closure.group(1)
    # the restart is the closure's own last statement, under no condition
    assert re.search(r"\n        restart\.restart\(\);\s*$", body), body
    # and the server is stopped first unless the hook already did it
    stop = re.search(r"if (.*?) \{\s*kill_server\(&restart\);\s*\}", body, re.S)
    assert stop, body
    assert "!installed" in stop.group(1)
    assert "hook_ran" in stop.group(1)
    assert body.index("kill_server(&restart)") < body.rindex("restart.restart()")


def test_the_exit_event_and_the_window_close_stop_the_server() -> None:
    code = _code("main.rs")
    exit_arm = re.search(r"RunEvent::Exit\) \{(.*?)\}", code, re.S)
    assert exit_arm and "kill_server(app)" in exit_arm.group(1)
    assert "api.prevent_close();" in code
    assert "mod updater;" in code


def test_a_window_close_goes_through_the_close_guard() -> None:
    code = _code("main.rs")
    close = re.search(
        r"WindowEvent::CloseRequested \{ api, \.\. \} = event \{(.*?)\n            \}", code, re.S
    )
    assert close, "main.rs no longer handles CloseRequested where this looks"
    body = close.group(1)
    # held first, then the guard decides: unarmed it approves at once
    assert body.index("api.prevent_close();") < body.index("close_flow::request(")
    assert "close_flow::shut_down(" in body
    # the guard exists before the sidecar can report to it, and a page that
    # is replaced takes its guard with it
    assert code.index("app.manage(CloseGuard::default())") < code.index("Sidecar::attach(")
    assert "Event::PageGone" in code


def test_the_shell_and_the_page_agree_on_the_close_request_event() -> None:
    """The shell asks the page with a DOM event; the name and the field are
    the only things the two sides share outside the HTTP routes."""
    frontend = SRC.parents[1] / "frontend" / "src"
    page = (frontend / "lib" / "closeGuard.ts").read_text(encoding="utf-8")
    name = re.search(r'export const CLOSE_REQUESTED = "([^"]+)";', page)
    assert name, "closeGuard.ts no longer names the event where this looks"
    script = re.search(r'format!\(\s*"([^"]+)"\s*\)', _code("close_flow.rs"))
    assert script, "close_flow.rs no longer formats the script where this looks"
    # as written in the Rust format string, braces doubled
    want = "window.dispatchEvent(new CustomEvent('NAME',{{detail:{{seq:{seq}}}}}))"
    want = want.replace("NAME", name.group(1))
    assert script.group(1) == want
    assert "detail?.seq" in page
    # the model shell the page's tests run against dispatches the same event
    fake = (frontend / "test" / "fakeShell.ts").read_text(encoding="utf-8")
    assert f'new CustomEvent("{name.group(1)}"' in fake
