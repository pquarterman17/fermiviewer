"""A real server, a real socket: which lost sockets stop an armed server.

quantized BUG-037 (its PR #2084). The policy itself is tested with a fake clock
in ``test_presence.py``; this file checks the path a browser takes, through
``/api/ws`` on a running uvicorn.
"""

from __future__ import annotations

import socket
import threading
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
import uvicorn
from websockets.sync.client import ClientConnection, connect

import fermiviewer.server as srv
from fermiviewer import auth
from fermiviewer.server import create_app

pytestmark = pytest.mark.api

TOKEN = "t" * 43
GRACE = 0.05  # the short grace, shortened
# Long enough for many short graces to pass, so "did not stop" means something.
MANY_GRACES = 10 * GRACE


class _Live:
    def __init__(self, port: int, stopped: threading.Event) -> None:
        self.port = port
        self.stopped = stopped

    def open(self) -> ClientConnection:
        return connect(
            f"ws://127.0.0.1:{self.port}/api/ws",
            additional_headers={auth.TOKEN_HEADER: TOKEN},
        )

    def wait_clients(self, n: int) -> None:
        deadline = time.monotonic() + 5
        while srv.presence.clients != n:
            assert time.monotonic() < deadline, f"never reached {n} client(s)"
            time.sleep(0.005)


@pytest.fixture
def live(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[_Live]:
    """An armed server on a free port; ``stopped`` is set when it asks to stop."""
    (tmp_path / "index.html").write_text("<!doctype html><title>FermiViewer</title>")
    monkeypatch.setattr(srv, "_frontend_dist", lambda: tmp_path)
    stopped = threading.Event()
    monkeypatch.setattr(srv, "_request_shutdown", stopped.set)
    monkeypatch.setattr(srv, "presence", srv._new_presence(armed=True, short_grace_s=GRACE))

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    server = uvicorn.Server(
        uvicorn.Config(create_app(api_token=TOKEN), log_level="warning", ws="websockets-sansio")
    )
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not server.started:
        assert time.monotonic() < deadline, "the server never started"
        time.sleep(0.01)
    try:
        yield _Live(sock.getsockname()[1], stopped)
    finally:
        server.should_exit = True
        thread.join(10)
        sock.close()


def test_a_socket_closed_without_a_goodbye_does_not_stop_the_server(live: _Live) -> None:
    """A discarded or frozen tab: the browser closes the socket, the page says
    nothing."""
    ws = live.open()
    live.wait_clients(1)
    ws.close()
    live.wait_clients(0)
    assert not live.stopped.wait(MANY_GRACES)


def test_a_connection_cut_without_a_goodbye_does_not_stop_the_server(live: _Live) -> None:
    """Sleep, a crash, the network: no close frame at all."""
    ws = live.open()
    live.wait_clients(1)
    ws.socket.shutdown(socket.SHUT_RDWR)
    live.wait_clients(0)
    try:
        assert not live.stopped.wait(MANY_GRACES)
    finally:
        ws.close()


def test_a_page_that_says_goodbye_stops_the_server_promptly(live: _Live) -> None:
    ws = live.open()
    ws.send("hello page-1")
    ws.send("closing")
    ws.close()
    assert live.stopped.wait(5)


def test_a_returning_page_keeps_the_server_and_can_then_close_it(live: _Live) -> None:
    """A discarded tab opened again names the page it replaced; closing it then
    stops the server as for any last tab."""
    first = live.open()
    first.send("hello page-1")
    live.wait_clients(1)
    first.close()  # discarded: no goodbye
    live.wait_clients(0)
    assert not live.stopped.wait(MANY_GRACES)
    again = live.open()
    again.send("hello page-2 page-1")
    live.wait_clients(1)
    assert not live.stopped.wait(MANY_GRACES)
    again.send("closing")
    again.close()
    assert live.stopped.wait(5)
