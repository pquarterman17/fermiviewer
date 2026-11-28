"""The GUI prefs file (io/prefs_store.py) and its route (routes/prefs.py).

Every test isolates ``FV_CONFIG_DIR`` to a ``tmp_path`` (autouse), so nothing
touches the real user config directory."""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from fermiviewer.io import prefs_store
from fermiviewer.server import create_app

pytestmark = pytest.mark.api


@pytest.fixture(autouse=True)
def _cfg(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    d = tmp_path / "fvconfig"
    monkeypatch.setenv("FV_CONFIG_DIR", str(d))
    return d


client = TestClient(create_app(), raise_server_exceptions=False)
SLOTS = {"fv_prefs": {"accent": "teal", "exportScale": 2}, "fv_fitprefs": {"bootstrapCap": 500}}


# ── pure store ───────────────────────────────────────────────────────────────


def test_missing_file_loads_empty() -> None:
    res = prefs_store.load_prefs()
    assert res.slots == {}
    assert res.moved_aside is None


def test_round_trip(_cfg: Path) -> None:
    merged = prefs_store.apply_update(SLOTS)
    assert merged == SLOTS
    assert prefs_store.load_prefs().slots == SLOTS
    on_disk = json.loads((_cfg / "prefs.json").read_text(encoding="utf-8"))
    assert on_disk == {"version": 1, "slots": SLOTS}


def test_update_merges_and_null_deletes() -> None:
    prefs_store.apply_update(SLOTS)
    merged = prefs_store.apply_update(
        {"fv_fitprefs": None, "fv_interactionprefs": {"persistentTool": True}}
    )
    assert merged == {
        "fv_prefs": SLOTS["fv_prefs"],
        "fv_interactionprefs": {"persistentTool": True},
    }


def test_atomic_write_keeps_old_file_when_replace_fails(
    monkeypatch: pytest.MonkeyPatch, _cfg: Path
) -> None:
    prefs_store.apply_update(SLOTS)
    before = (_cfg / "prefs.json").read_bytes()

    def boom(src: object, dst: object) -> None:
        raise OSError("disk gone")

    monkeypatch.setattr(prefs_store.os, "replace", boom)
    with pytest.raises(OSError):
        prefs_store.apply_update({"fv_prefs": {"accent": "rose"}})
    assert (_cfg / "prefs.json").read_bytes() == before
    # no temp file left behind (the StoreLock sibling .lock file is expected)
    assert sorted(p.name for p in _cfg.iterdir()) == ["prefs.json", "prefs.json.lock"]


def test_save_goes_through_a_temp_file_and_replace(
    monkeypatch: pytest.MonkeyPatch, _cfg: Path
) -> None:
    seen: list[tuple[str, str]] = []
    real = os.replace

    def spy(src: str, dst: str) -> None:
        seen.append((Path(src).name, Path(dst).name))
        real(src, dst)

    monkeypatch.setattr(prefs_store.os, "replace", spy)
    prefs_store.apply_update(SLOTS)
    assert len(seen) == 1
    tmp, dst = seen[0]
    assert tmp.startswith(".prefs-") and tmp.endswith(".tmp")
    assert dst == "prefs.json"


@pytest.mark.parametrize("text", ["{not json", "[1, 2]", '{"slots": [1]}', "\udcff"])
def test_corrupt_file_is_moved_aside_not_fatal(_cfg: Path, text: str) -> None:
    _cfg.mkdir(parents=True, exist_ok=True)
    path = _cfg / "prefs.json"
    path.write_bytes(text.encode("utf-8", "surrogateescape"))
    res = prefs_store.load_prefs()
    assert res.slots == {}
    assert res.moved_aside is not None
    assert res.moved_aside.name.startswith("prefs.json.corrupt-")
    assert res.moved_aside.read_bytes() == text.encode(
        "utf-8", "surrogateescape"
    )  # kept, never deleted
    assert not path.exists()
    # and the next write starts a fresh, valid file
    assert prefs_store.apply_update(SLOTS) == SLOTS


def test_bad_entries_in_a_valid_file_are_dropped(_cfg: Path) -> None:
    _cfg.mkdir(parents=True, exist_ok=True)
    (_cfg / "prefs.json").write_text(
        json.dumps({"version": 1, "slots": {"fv_prefs": {"a": 1}, "bad key": {}, "fv_x": 3}}),
        encoding="utf-8",
    )
    assert prefs_store.load_prefs().slots == {"fv_prefs": {"a": 1}}


@pytest.mark.parametrize(
    "update",
    [
        [1, 2],
        "fv_prefs",
        {"prefs": {}},  # no fv_ prefix
        {"fv_": {}},
        {"fv_prefs": [1]},
        {"fv_prefs": 3},
        {f"fv_s{i}": {} for i in range(prefs_store.MAX_SLOTS + 1)},
    ],
)
def test_validate_refuses(update: object) -> None:
    with pytest.raises(prefs_store.PrefsError):
        prefs_store.apply_update(update)
    assert not prefs_store.prefs_path().exists()  # nothing written


def test_oversized_merge_is_refused_and_writes_nothing() -> None:
    prefs_store.apply_update(SLOTS)
    big = {"fv_big": {"x": "a" * prefs_store.MAX_PREFS_BYTES}}
    with pytest.raises(prefs_store.PrefsError, match="KiB"):
        prefs_store.apply_update(big)
    assert prefs_store.load_prefs().slots == SLOTS


# ── route ────────────────────────────────────────────────────────────────────


def test_route_get_empty_then_put_then_get() -> None:
    r = client.get("/api/prefs")
    assert r.status_code == 200
    assert r.json() == {"slots": {}, "notice": None}
    r = client.put("/api/prefs", json={"slots": SLOTS})
    assert r.status_code == 200
    assert r.json()["slots"] == SLOTS
    assert client.get("/api/prefs").json()["slots"] == SLOTS


def test_route_get_reports_a_moved_aside_file(_cfg: Path) -> None:
    _cfg.mkdir(parents=True, exist_ok=True)
    (_cfg / "prefs.json").write_text("{oops", encoding="utf-8")
    body = client.get("/api/prefs").json()
    assert body["slots"] == {}
    assert "set aside" in body["notice"]


@pytest.mark.parametrize(
    "content",
    [
        b"[1, 2]",
        b'"slots"',
        b"not json",
        b'{"nope": {}}',
        b'{"slots": [1]}',
        b'{"slots": {"fv_prefs": 3}}',
        b'{"slots": {"evil": {}}}',
    ],
)
def test_route_refuses_bad_bodies_with_422(content: bytes) -> None:
    r = client.put("/api/prefs", content=content, headers={"Content-Type": "application/json"})
    assert r.status_code == 422
    assert not prefs_store.prefs_path().exists()


def test_route_refuses_oversized_body_with_422() -> None:
    big = json.dumps({"slots": {"fv_big": {"x": "a" * (prefs_store.MAX_PREFS_BYTES + 4096)}}})
    r = client.put("/api/prefs", content=big.encode(), headers={"Content-Type": "application/json"})
    assert r.status_code == 422
    assert "KiB" in r.json()["detail"]
    assert not prefs_store.prefs_path().exists()


def test_route_applies_origin_guard() -> None:
    h = {"Host": "127.0.0.1:8000", "Origin": "http://localhost:9999"}
    assert client.put("/api/prefs", json={"slots": SLOTS}, headers=h).status_code == 403
    assert not prefs_store.prefs_path().exists()


# ── bug fixes: GET lock, 503, key-level merge ───────────────────────────────


def test_load_waits_for_the_lock_and_does_not_move_a_valid_file_aside(_cfg: Path) -> None:
    """A GET racing a PUT must not see the writer's intermediate state as corrupt."""
    import threading

    _cfg.mkdir(parents=True, exist_ok=True)
    path = _cfg / "prefs.json"
    path.write_text("{half-written", encoding="utf-8")
    result: list[prefs_store.LoadResult] = []
    started = threading.Event()

    def reader() -> None:
        started.set()
        result.append(prefs_store.load_prefs())

    with prefs_store._LOCK:
        t = threading.Thread(target=reader)
        t.start()
        started.wait(2)
        t.join(0.3)
        assert t.is_alive(), "load_prefs must block while a writer holds the lock"
        path.write_text(json.dumps({"version": 1, "slots": SLOTS}), encoding="utf-8")
    t.join(5)
    assert result[0].slots == SLOTS
    assert result[0].moved_aside is None
    assert path.exists()


def test_key_merge_touches_only_the_named_keys() -> None:
    prefs_store.apply_update({"fv_prefs": {"accent": "teal", "density": "compact"}})
    merged = prefs_store.apply_update(None, merge={"fv_prefs": {"theme": "light"}})
    assert merged["fv_prefs"] == {"accent": "teal", "density": "compact", "theme": "light"}
    merged = prefs_store.apply_update(None, merge={"fv_new": {"a": 1}})
    assert merged["fv_new"] == {"a": 1}
    assert merged["fv_prefs"]["theme"] == "light"


@pytest.mark.parametrize(
    "merge", [[1], {"prefs": {}}, {"fv_prefs": 3}, {"fv_prefs": None}, {"fv_prefs": [1]}]
)
def test_key_merge_refuses_bad_entries(merge: object) -> None:
    with pytest.raises(prefs_store.PrefsError):
        prefs_store.apply_update(None, merge=merge)
    assert not prefs_store.prefs_path().exists()


def test_route_merge_does_not_clobber_another_origins_keys() -> None:
    client.put("/api/prefs", json={"slots": {"fv_prefs": {"accent": "teal", "theme": "dark"}}})
    # a second origin only changed density; its stale accent/theme are never sent
    r = client.put("/api/prefs", json={"merge": {"fv_prefs": {"density": "compact"}}})
    assert r.status_code == 200
    assert client.get("/api/prefs").json()["slots"]["fv_prefs"] == {
        "accent": "teal",
        "theme": "dark",
        "density": "compact",
    }


def test_route_merge_with_invalid_entries_is_422_and_writes_nothing() -> None:
    for body in ({"merge": {"fv_prefs": 3}}, {"merge": {"bad": {}}}, {"merge": [1]}):
        assert client.put("/api/prefs", json=body).status_code == 422
    assert not prefs_store.prefs_path().exists()


def test_route_full_slot_put_still_replaces_the_slot() -> None:
    client.put("/api/prefs", json={"slots": {"fv_prefs": {"a": 1, "b": 2}}})
    client.put("/api/prefs", json={"slots": {"fv_prefs": {"a": 9}}})
    assert client.get("/api/prefs").json()["slots"]["fv_prefs"] == {"a": 9}


def test_route_invalid_slot_entries_are_422_not_dropped() -> None:
    client.put("/api/prefs", json={"slots": {"fv_prefs": {"a": 1}}})
    r = client.put("/api/prefs", json={"slots": {"fv_prefs": {"a": 2}, "bad key": {}}})
    assert r.status_code == 422
    assert client.get("/api/prefs").json()["slots"] == {"fv_prefs": {"a": 1}}


def test_route_lock_timeout_is_503(monkeypatch: pytest.MonkeyPatch) -> None:
    from fermiviewer.storelock import StoreLockTimeoutError

    def stuck(*a: object, **k: object) -> object:
        raise StoreLockTimeoutError("peer holds the lock")

    monkeypatch.setattr(prefs_store, "load_prefs", stuck)
    assert client.get("/api/prefs").status_code == 503
    monkeypatch.setattr(prefs_store, "apply_update", stuck)
    assert client.put("/api/prefs", json={"slots": SLOTS}).status_code == 503
