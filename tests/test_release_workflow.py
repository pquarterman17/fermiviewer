"""The release workflow publishes ``latest.json`` even when one installer leg fails.

Auto-update is Windows-only, but ``updater-manifest`` needed EVERY installer leg
to succeed: a job whose ``if`` has no status function is skipped when a needed
job failed. One failed or never-assigned leg (quantized lost two releases to a
macOS runner GitHub never assigned) then left the "latest" release without
``latest.json``, which breaks the update check of every installed Windows app.

The first half pins the job conditions. The second half runs the manifest
script itself against a stub ``gh`` to show it still fails when the Windows
installer or its signature is missing, so the looser condition cannot publish
a manifest for a release that has no Windows build.
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
import yaml

WORKFLOW = Path(__file__).resolve().parents[1] / ".github" / "workflows" / "release.yml"
TAG_GATE = "startsWith(github.ref, 'refs/tags/')"


def _jobs() -> dict[str, Any]:
    jobs: dict[str, Any] = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"]
    return jobs


def _needs(job: dict[str, Any]) -> list[str]:
    needs = job.get("needs", [])
    return [needs] if isinstance(needs, str) else list(needs)


def test_one_failed_installer_does_not_skip_the_update_file() -> None:
    jobs = _jobs()
    # the legs are independent: a failed macOS build must not cancel Windows
    assert jobs["installers"]["strategy"]["fail-fast"] is False
    manifest = jobs["updater-manifest"]
    assert _needs(manifest) == ["installers"]
    assert "!cancelled()" in manifest["if"]
    assert TAG_GATE in manifest["if"]


def test_a_pypi_only_dispatch_does_not_republish_the_update_file() -> None:
    jobs = _jobs()
    # a `publish_pypi` dispatch skips the installers (it means "PyPI only")...
    assert jobs["installers"]["if"] == "${{ !inputs.publish_pypi }}"
    # ...and a status function drops the implicit skip-when-a-need-was-skipped,
    # so from a tag ref the manifest job would re-upload latest.json (new
    # pub_date) and SHA256SUMS, or go red on a tag without a Windows installer
    assert "needs.installers.result != 'skipped'" in jobs["updater-manifest"]["if"]
    # checksums follows through its explicit need for the manifest's success
    assert "needs.updater-manifest.result == 'success'" in jobs["checksums"]["if"]


def test_checksums_wait_for_the_update_file() -> None:
    checksums = _jobs()["checksums"]
    assert "updater-manifest" in _needs(checksums)
    cond = checksums["if"]
    # with a status function the implicit "all needs succeeded" is gone, so
    # the dependency on latest.json has to be spelled out
    assert "!cancelled()" in cond
    assert "needs.updater-manifest.result == 'success'" in cond
    assert TAG_GATE in cond


def test_every_job_downstream_of_installers_survives_a_failed_leg() -> None:
    """A new job added after ``installers`` must decide this on purpose."""
    for name, job in _jobs().items():
        if "installers" not in _needs(job):
            continue
        cond = str(job.get("if", ""))
        assert "!cancelled()" in cond or "always()" in cond, (
            f"release.yml job {name!r} needs installers but has no status "
            "function in its `if`: one failed installer leg would skip it"
        )
        assert TAG_GATE in cond, f"release.yml job {name!r} is not tag-gated"


def test_pypi_does_not_wait_for_the_installers() -> None:
    # the wheel has its own smoke test; a broken installer must not block it
    assert "installers" not in _needs(_jobs()["pypi"])


# --- the manifest script itself, run against a stub `gh` ---------------------

_FAKE_GH = r"""#!/usr/bin/env bash
# Stub for the three `gh release` calls the manifest step makes.
set -eu
[ "$1" = "release" ] || { echo "unexpected gh $*" >&2; exit 2; }
case "$2" in
  view)
    [ -n "${FAKE_NO_RELEASE:-}" ] && { echo "release not found" >&2; exit 1; }
    printf '%s' "$FAKE_ASSETS"
    ;;
  download)
    pattern=""; dir="."
    while [ $# -gt 0 ]; do
      case "$1" in
        --pattern) pattern="$2"; shift ;;
        --dir) dir="$2"; shift ;;
      esac
      shift
    done
    if ! printf '%s' "$FAKE_ASSETS" | grep -qxF -- "$pattern"; then
      echo "no assets match the file pattern" >&2; exit 1
    fi
    mkdir -p "$dir"; printf '%s' "FAKE-SIGNATURE" > "$dir/$pattern"
    ;;
  upload)
    cp latest.json "$FAKE_OUT/latest.json"
    ;;
  *) echo "unexpected gh $*" >&2; exit 2 ;;
esac
"""

needs_bash = pytest.mark.skipif(
    sys.platform == "win32" or shutil.which("bash") is None or shutil.which("jq") is None,
    reason="runs the workflow's bash step; needs bash and jq",
)


def _run_manifest_step(
    tmp_path: Path, assets: list[str], *, no_release: bool = False
) -> tuple[subprocess.CompletedProcess[str], Path]:
    step = _jobs()["updater-manifest"]["steps"][0]
    script: str = step["run"]
    # the step takes everything from `env`, so it can run outside Actions
    assert "${{" not in script
    assert set(step["env"]) == {"GH_TOKEN", "TAG", "REPO"}

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    gh = bin_dir / "gh"
    gh.write_text(_FAKE_GH, encoding="utf-8")
    gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
    work = tmp_path / "work"
    work.mkdir()
    out = tmp_path / "uploaded"
    out.mkdir()

    env = {
        **os.environ,
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "GH_TOKEN": "x",
        "TAG": "v1.2.3",
        "REPO": "owner/repo",
        "FAKE_ASSETS": "".join(f"{a}\n" for a in assets),
        "FAKE_OUT": str(out),
    }
    if no_release:
        env["FAKE_NO_RELEASE"] = "1"
    # GitHub runs a `run:` step as `bash -e {0}`
    proc = subprocess.run(
        ["bash", "-e", "-c", script],
        cwd=work,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    return proc, out / "latest.json"


@needs_bash
def test_manifest_is_published_without_the_macos_and_linux_assets(tmp_path: Path) -> None:
    exe = "FermiViewer_1.2.3_x64-setup.exe"
    proc, uploaded = _run_manifest_step(tmp_path, [exe, f"{exe}.sig", "fv-server-win64.zip"])
    assert proc.returncode == 0, proc.stderr
    manifest = json.loads(uploaded.read_text(encoding="utf-8"))
    assert manifest["version"] == "1.2.3"
    assert manifest["platforms"] == {
        "windows-x86_64": {
            "signature": "FAKE-SIGNATURE",
            "url": f"https://github.com/owner/repo/releases/download/v1.2.3/{exe}",
        }
    }


@needs_bash
def test_manifest_fails_when_the_windows_installer_is_missing(tmp_path: Path) -> None:
    proc, uploaded = _run_manifest_step(
        tmp_path, ["FermiViewer_1.2.3_aarch64.dmg", "FermiViewer_1.2.3_amd64.deb"]
    )
    assert proc.returncode != 0
    assert "::error::no -setup.exe found on v1.2.3" in proc.stdout
    assert not uploaded.exists()


@needs_bash
def test_manifest_fails_when_the_signature_is_missing(tmp_path: Path) -> None:
    proc, uploaded = _run_manifest_step(tmp_path, ["FermiViewer_1.2.3_x64-setup.exe"])
    assert proc.returncode != 0
    assert not uploaded.exists()


@needs_bash
def test_manifest_fails_when_no_leg_created_the_release(tmp_path: Path) -> None:
    proc, uploaded = _run_manifest_step(tmp_path, [], no_release=True)
    assert proc.returncode != 0
    assert not uploaded.exists()
