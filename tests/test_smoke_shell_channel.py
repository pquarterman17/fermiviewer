"""tools/bundle/smoke_shell_channel.py, the release step that plays the shell
against the frozen sidecar. Run here against ``python -m fermiviewer``: it must
pass on a working server and FAIL, not hang, on one that refuses the dialog."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "bundle" / "smoke_shell_channel.py"
# Far above a normal run (a few seconds), far below a CI job's patience.
LIMIT_S = 240.0

# A server whose dialog route is switched off (404): the request the smoke
# test waits for never reaches the pipe.
REFUSING = """
import os, runpy
os.environ["FV_NATIVE_BRIDGE"] = "0"
runpy.run_module("fermiviewer", run_name="__main__", alter_sys=True)
"""


def _smoke(command: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ, PYTHONPATH=str(ROOT / "src"))
    return subprocess.run(
        [sys.executable, str(SCRIPT), *command],
        capture_output=True,
        text=True,
        timeout=LIMIT_S,
        cwd=cwd,
        env=env,
        check=False,
    )


def test_it_passes_against_a_working_server(tmp_path: Path) -> None:
    done = _smoke([sys.executable, "-m", "fermiviewer"], tmp_path)
    assert done.returncode == 0, done.stderr
    assert "one dialog round trip, clean exit" in done.stdout


def test_a_refused_dialog_fails_the_step_instead_of_hanging_it(tmp_path: Path) -> None:
    wrapper = tmp_path / "refusing.py"
    wrapper.write_text(REFUSING, encoding="utf-8")
    done = _smoke([sys.executable, str(wrapper)], tmp_path)  # TimeoutExpired = hang
    assert done.returncode not in (0, None)
    assert "404" in done.stderr
    assert "never reached the protocol pipe" in done.stderr
