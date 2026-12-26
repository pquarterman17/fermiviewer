"""Attach a desktop shell's private pipe to the server (``--shell-channel stdio``).

The installed app's shell (Tauri) starts the sidecar with that flag.
:func:`attach_shell` puts :class:`~fermiviewer.shell_channel.ShellDialogs` at
``app.state.desktop_dialogs`` (which opens ``POST /api/desktop/dialog`` and
sets the page's ``fv_shell_<port>`` marker), a
:class:`~fermiviewer.shell_channel.ShellWindow` at ``app.state.desktop_window``
(the close guard, ``POST /api/desktop/window/*``), and ends the server when
the shell sends ``shutdown`` or closes the pipe. The last part complements
``parent_watch``: the OS closes a crashed shell's pipes at once, where the pid
poll needs up to two seconds.

``FV_NATIVE_BRIDGE=0`` is the off switch: neither is attached (the routes
answer 404 and the page is told of no shell), so the installed app asks for
paths the way a browser tab does and closes without asking. The pipe still ends the process.

Stdlib only at import, like ``shell_channel``.
"""

from __future__ import annotations

import argparse
import os
import threading
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from typing import Any, BinaryIO

from fermiviewer.shell_channel import (
    CHANNEL_FLAG,
    ShellChannel,
    ShellDialogs,
    ShellWindow,
    claimed_stdio,
)

__all__ = [
    "BRIDGE_ENV",
    "EXIT_GRACE_S",
    "add_shell_channel_argument",
    "attach_shell",
    "bridge_enabled",
    "claim_shell_channel",
    "shell_session",
]

BRIDGE_ENV = "FV_NATIVE_BRIDGE"

# Longest a shutdown asked for by the shell may take (open requests, a running
# job's thread) before the process is ended regardless. Without it a long job
# could keep an orphaned sidecar, and its port, alive.
EXIT_GRACE_S = 5.0


def bridge_enabled(environ: Mapping[str, str] | None = None) -> bool:
    """False only for ``FV_NATIVE_BRIDGE=0``."""
    env = os.environ if environ is None else environ
    return env.get(BRIDGE_ENV, "").strip() != "0"


def add_shell_channel_argument(parser: argparse.ArgumentParser) -> None:
    """The hidden flag. Set only by the desktop shell that spawns this server:
    a flag, not an environment variable, so child processes do not inherit it."""
    parser.add_argument(CHANNEL_FLAG, choices=("stdio",), help=argparse.SUPPRESS)


def claim_shell_channel(
    parser: argparse.ArgumentParser, args: argparse.Namespace
) -> tuple[BinaryIO, BinaryIO] | None:
    """The protocol streams when ``--shell-channel stdio`` was given, else None.

    From here stdout belongs to the protocol: fds 0 and 1 point at devnull, so
    nothing printed later (the banner, a stray debug print, a child process)
    can reach the shell. The entry points have usually claimed them already
    (``shell_channel.claim_from_argv``)."""
    if not args.shell_channel:
        return None
    if args.dev or args.desktop or args.script:
        parser.error(f"{CHANNEL_FLAG} cannot be combined with --dev, --desktop or --script")
    return claimed_stdio()


def attach_shell(
    app: Any,
    reader: BinaryIO,
    writer: BinaryIO,
    request_shutdown: Callable[[], None],
    *,
    exit_grace_s: float = EXIT_GRACE_S,
) -> ShellChannel:
    """Wire the channel to ``app``; the caller starts it once the heavy
    imports are done (a thread blocked reading a pipe during a DLL load can
    hang on Windows) and closes it when the server has stopped
    (:func:`shell_session` does both)."""
    channel = ShellChannel(reader, writer)
    app.state.desktop_dialogs = ShellDialogs(channel) if bridge_enabled() else None
    app.state.desktop_window = ShellWindow(channel) if bridge_enabled() else None

    def _stop(_reason: str) -> None:
        watchdog = threading.Timer(exit_grace_s, os._exit, args=(0,))
        watchdog.daemon = True
        watchdog.start()
        request_shutdown()

    channel.on_close = _stop
    return channel


@contextmanager
def shell_session(
    app: Any,
    streams: tuple[BinaryIO, BinaryIO] | None,
    request_shutdown: Callable[[], None],
) -> Iterator[None]:
    """Serve inside this: with ``streams`` the shell is attached and listened
    to for the block, and the channel is closed after it; without, a no-op."""
    if streams is None:
        yield
        return
    channel = attach_shell(app, *streams, request_shutdown)
    channel.start()
    try:
        yield
    finally:
        channel.close()
