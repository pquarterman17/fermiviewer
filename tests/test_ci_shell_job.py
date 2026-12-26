"""The Tauri shell (src-tauri/) is checked on every PR, not only at release.

Before this guard, .github/workflows/ci.yml never ran cargo: the shell was
compiled only by release.yml, so a formatting, lint or compile break (and the
unit tests in main.rs) surfaced when cutting an installer. Ported from
quantized's ``shell-checks`` job (TAURI_NATIVE_BRIDGE_PLAN PR 1).

These tests read the workflow the way GitHub does (parsed YAML), so deleting
a step, dropping ``--locked`` or losing the Windows leg fails here.
"""

from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent.parent
TAURI = ROOT / "src-tauri"


def _workflow(name: str) -> dict[str, Any]:
    text = (ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8")
    loaded = yaml.safe_load(text)
    assert isinstance(loaded, dict)
    return loaded


def _shell_job() -> dict[str, Any]:
    jobs = _workflow("ci.yml")["jobs"]
    assert "shell" in jobs, "ci.yml has no `shell` job: the Rust shell is unchecked"
    job = jobs["shell"]
    assert isinstance(job, dict)
    return job


def _runs(job: dict[str, Any]) -> list[str]:
    return [str(step["run"]) for step in job["steps"] if "run" in step]


def _apt_packages(job: dict[str, Any]) -> set[str]:
    """Packages of the job's `apt-get install` step (line continuations joined)."""
    for step in job["steps"]:
        run = str(step.get("run", "")).replace("\\\n", " ")
        found = re.search(r"apt-get install -y([^\n]*)", run)
        if found:
            return set(found.group(1).split())
    return set()


def test_shell_job_runs_fmt_clippy_and_tests_locked() -> None:
    job = _shell_job()
    assert job["defaults"]["run"]["working-directory"] == "src-tauri"
    runs = [r.strip() for r in _runs(job)]
    assert "cargo fmt --check" in runs
    # --all-targets lints the #[cfg(test)] module too; -D warnings makes a
    # lint a failure; --locked refuses a Cargo.lock that drifted from
    # Cargo.toml instead of silently re-resolving.
    assert "cargo clippy --all-targets --locked -- -D warnings" in runs
    assert "cargo test --locked" in runs


def test_shell_job_matrix_expression_keeps_ubuntu_and_windows() -> None:
    """main.rs has Windows-only code (auto-update, hidden console) that a
    Linux compile never sees, so the Windows leg is not optional. The matrix
    is an expression (PR legs vs nightly breadth); both branches are JSON
    lists inside it."""
    os_expr = str(_shell_job()["strategy"]["matrix"]["os"])
    lists = [json.loads(m) for m in re.findall(r"'(\[[^']*\])'", os_expr)]
    assert len(lists) == 2, f"expected a nightly list and a PR list: {os_expr!r}"
    for legs in lists:
        assert {"ubuntu-latest", "windows-latest"} <= set(legs), legs
    assert any("macos-latest" in legs for legs in lists), (
        "the nightly/manual branch should add macOS (a release target)"
    )
    assert _shell_job()["strategy"]["fail-fast"] is False


def test_shell_job_installs_the_same_linux_packages_as_the_release_build() -> None:
    """One list in two workflows: a package added for the release build and
    not here would leave CI green on a shell that no longer compiles there
    (or the reverse)."""
    ci = _apt_packages(_shell_job())
    release = _apt_packages(_workflow("release.yml")["jobs"]["installers"])
    assert release, "release.yml no longer has an apt-get install step"
    assert ci == release


def test_shell_job_stubs_the_configured_frontend_dist() -> None:
    """`tauri::generate_context!` fails to compile unless tauri.conf.json's
    `frontendDist` exists. It is gitignored build output, so the job creates
    it empty; the path must track the config."""
    conf = json.loads((TAURI / "tauri.conf.json").read_text(encoding="utf-8"))
    dist = conf["build"]["frontendDist"]
    assert f"mkdir -p {dist}" in [r.strip() for r in _runs(_shell_job())]


def test_shell_job_has_no_externalbin_to_stub() -> None:
    """The job compiles without the PyInstaller sidecar because the sidecar
    is a bundle resource added by release.yml's config override. If it ever
    becomes an `externalBin`, tauri-build needs the file at compile time and
    this job needs a stub step."""
    conf = json.loads((TAURI / "tauri.conf.json").read_text(encoding="utf-8"))
    assert "externalBin" not in conf.get("bundle", {})


def test_cargo_lock_is_committed_and_names_the_shell() -> None:
    """`--locked` needs a tracked Cargo.lock that matches Cargo.toml."""
    lock = tomllib.loads((TAURI / "Cargo.lock").read_text(encoding="utf-8"))
    name = tomllib.loads((TAURI / "Cargo.toml").read_text(encoding="utf-8"))[
        "package"
    ]["name"]
    assert any(p["name"] == name for p in lock["package"])
