"""No symlink is tracked in the repository.

A tracked link points at a path on the machine that made it: it dangles on
every other checkout, arrives as a plain text file on Windows without
symlink support, and publishes a local path. ``frontend/node_modules`` was
committed that way once (a link into another checkout, picked up because
``node_modules/`` in .gitignore matches directories only).
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


def _git(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        ["git", "-C", str(ROOT), *args],  # noqa: S607
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.fixture(scope="module")
def tracked() -> list[str]:
    if shutil.which("git") is None:
        pytest.skip("git is not installed")
    listing = _git("ls-files", "-s")
    if listing.returncode != 0:
        pytest.skip("not a git checkout")
    return listing.stdout.splitlines()


def test_no_symlink_is_tracked(tracked: list[str]) -> None:
    links = [line.split("\t", 1)[1] for line in tracked if line.startswith("120000 ")]
    assert links == [], f"tracked symlinks: {links}"


def test_a_node_modules_link_is_ignored() -> None:
    """The pattern has no trailing slash, so it also matches a link or a file."""
    patterns = (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
    assert "node_modules" in patterns
    assert "node_modules/" not in patterns
