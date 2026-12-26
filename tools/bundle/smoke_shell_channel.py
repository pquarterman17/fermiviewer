"""Release smoke: the frozen sidecar as the desktop shell runs it.

``python tools/bundle/smoke_shell_channel.py <server command...>``

Starts the server with ``--shell-channel stdio`` on an explicit port and plays
the shell over its pipes: waits for ``/api/health``, asks for one native
dialog through ``POST /api/desktop/dialog`` and cancels it, then closes the
server's stdin (what a shell that died looks like) and requires a clean exit
with nothing but the one request on the protocol pipe. Every wait is bounded:
a refused dialog or a dead pipe fails the step instead of hanging it. Stdlib
only. Ported from quantized's script of the same name.
"""

from __future__ import annotations

import json
import os
import queue
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

START_S = 90.0
# From a healthy server to its dialog request on the pipe (normally instant).
DIALOG_S = 30.0
# The server's own exit watchdog is 5 s.
EXIT_S = 30.0


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_healthy(proc: subprocess.Popen[bytes], port: int) -> None:
    url = f"http://127.0.0.1:{port}/api/health"
    deadline = time.monotonic() + START_S
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            sys.exit(f"the server exited during start-up (code {proc.returncode})")
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if json.load(response).get("app") == "fermiviewer":
                    return
        except OSError:
            pass
        time.sleep(0.2)
    sys.exit(f"the server never answered {url}")


def _ask_for_a_dialog(port: int, token: str, out: list[object]) -> threading.Thread:
    def run() -> None:
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/desktop/dialog",
            data=b'{"kind": "pick-folder"}',
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Origin": f"http://127.0.0.1:{port}",
                "X-FermiViewer-Token": token,
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=START_S) as response:
                out.append(json.load(response))
        except urllib.error.HTTPError as exc:
            out.append(f"HTTP {exc.code}: {exc.read(300)!r}")
        except OSError as exc:
            out.append(exc)

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread


def _protocol_line(proc: subprocess.Popen[bytes], answer: list[object]) -> bytes:
    """The first line the server writes to the protocol pipe. Exits when the
    dialog request was answered without one, the pipe closed, or nothing came
    in ``DIALOG_S``: a blocking read here would never return in those cases."""
    lines: queue.Queue[bytes] = queue.Queue()
    stdout = proc.stdout
    assert stdout is not None
    threading.Thread(target=lambda: lines.put(stdout.readline()), daemon=True).start()
    deadline = time.monotonic() + DIALOG_S
    while time.monotonic() < deadline:
        try:
            line = lines.get(timeout=0.1)
        except queue.Empty:
            if answer:
                sys.exit(
                    "the dialog request never reached the protocol pipe; "
                    f"the route answered {answer[0]!r}"
                )
            continue
        if not line:
            sys.exit("the server closed the protocol pipe without asking for a dialog")
        return line
    sys.exit(f"no dialog request on the protocol pipe after {DIALOG_S:.0f} s")


def main(command: list[str]) -> None:
    if not command:
        sys.exit("usage: smoke_shell_channel.py <server command...>")
    port = _free_port()
    token = secrets.token_hex(32)
    env = dict(os.environ, FV_API_TOKEN=token)
    env.pop("FV_NATIVE_BRIDGE", None)
    args = ["--no-browser", "--no-auto-shutdown", "--shell-channel", "stdio"]
    proc = subprocess.Popen(
        [*command, *args, "--port", str(port)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        env=env,
    )
    assert proc.stdin is not None and proc.stdout is not None
    try:
        _wait_healthy(proc, port)
        answer: list[object] = []
        asking = _ask_for_a_dialog(port, token, answer)
        line = _protocol_line(proc, answer)  # the only thing the server may write
        try:
            request = json.loads(line)
        except ValueError:
            sys.exit(f"the protocol pipe carried something else: {line[:200]!r}")
        if request.get("op") != "dialog" or request.get("kind") != "folder":
            sys.exit(f"unexpected request on the protocol pipe: {request!r}")
        reply = json.dumps({"id": request["id"], "paths": None}).encode("utf-8") + b"\n"
        proc.stdin.write(reply)
        proc.stdin.flush()
        asking.join(timeout=EXIT_S)
        if answer != [{"paths": None}]:
            sys.exit(f"the cancelled dialog came back as {answer!r}")
        proc.stdin.close()
        try:
            code = proc.wait(timeout=EXIT_S)
        except subprocess.TimeoutExpired:
            sys.exit(f"the server was still running {EXIT_S:.0f} s after its stdin closed")
        rest = proc.stdout.read()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
    if code != 0:
        sys.exit(f"the server exited with code {code}")
    if rest:
        sys.exit(f"the server wrote more to the protocol pipe: {rest[:200]!r}")
    print("shell-channel sidecar: healthy, one dialog round trip, clean exit on stdin close")


if __name__ == "__main__":
    main(sys.argv[1:])
