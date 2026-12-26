import io
import time
from pathlib import Path

import pytest
import trimesh
from fastapi.testclient import TestClient

from app import app

client = TestClient(app)
TEETH_CUP_PATH = Path(__file__).resolve().parent.parent / "test_models" / "Teeth Cup (no handle).stl"


def test_health() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert "pymeshfix" in body["engine"]

    prefixed = client.get("/api/sidecar/health")
    assert prefixed.status_code == 200
    assert prefixed.json()["status"] == "ok"


def test_repair_non_manifold_stl_with_hole_and_dust() -> None:
    # Build a closed box, punch an open hole by deleting 2 faces, and attach a stray dust tetrahedron
    box = trimesh.creation.box(extents=[40, 40, 60])
    broken_faces = box.faces[:-2]
    broken = trimesh.Trimesh(vertices=box.vertices, faces=broken_faces, process=False)

    dust = trimesh.creation.box(extents=[2, 2, 2]).apply_translation([80, 0, 0])
    combined = trimesh.util.concatenate([broken, dust])
    assert not combined.is_watertight

    raw_stl = combined.export(file_type="stl")
    res = client.post(
        "/repair?target_faces=120000&keep_largest=true",
        content=raw_stl,
        headers={"Content-Type": "application/octet-stream"},
    )
    assert res.status_code == 200, res.text
    assert res.headers.get("x-watertight") == "true"

    repaired = trimesh.load(io.BytesIO(res.content), file_type="stl", force="mesh")
    assert repaired.is_watertight
    assert repaired.volume > 80_000  # ~40*40*60 = 96,000 mm³
    assert len(repaired.split(only_watertight=False)) == 1

    # Verify same-origin /api/sidecar/repair route alias
    res_prefixed = client.post(
        "/api/sidecar/repair?target_faces=120000&keep_largest=true",
        content=raw_stl,
        headers={"Content-Type": "application/octet-stream"},
    )
    assert res_prefixed.status_code == 200, res_prefixed.text
    assert res_prefixed.headers.get("x-watertight") == "true"


@pytest.mark.skipif(not TEETH_CUP_PATH.exists(), reason="Teeth Cup STL fixture not present")
def test_repair_real_teeth_cup_fast_and_watertight() -> None:
    raw_stl = TEETH_CUP_PATH.read_bytes()
    t0 = time.perf_counter()
    res = client.post(
        "/repair?target_faces=120000&keep_largest=true",
        content=raw_stl,
        headers={"Content-Type": "application/octet-stream"},
    )
    elapsed = time.perf_counter() - t0
    assert res.status_code == 200, res.text
    assert res.headers.get("x-watertight") == "true"
    assert elapsed < 30.0, f"Sidecar repair took too long: {elapsed:.2f}s"

    repaired = trimesh.load(io.BytesIO(res.content), file_type="stl", force="mesh")
    assert repaired.is_watertight
    assert 80_000 <= len(repaired.faces) <= 140_000, f"Unexpected face count: {len(repaired.faces)}"
    assert len(repaired.split(only_watertight=False)) == 1


def test_studio_shelf_crud_traversal_and_size_limit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    shelf_dir = tmp_path / "nested_shelf"
    monkeypatch.setenv("SLIPCAST_SHELF_DIR", str(shelf_dir))

    # Empty auto-created shelf + ignores non-.json temp files
    r_empty = client.get("/api/projects")
    assert r_empty.status_code == 200
    assert shelf_dir.is_dir()
    (shelf_dir / "partial.tmp").write_text("{not finished", encoding="utf-8")
    (shelf_dir / "notes.txt").write_text("ignore me", encoding="utf-8")
    assert client.get("/api/projects").json()["projects"] == []

    # Save first lathe project (including a compact wallPattern.heightmap payload < 150 KB)
    sample_heightmap = {
        "dataUrl": "data:image/png;base64,iVBORw0KGgo=",
        "gridBase64": "eJxjYGBgAAAABAAB",
        "width": 4,
        "height": 4,
        "filename": "wave_tile.png",
        "invert": False,
        "tileU": 3,
        "tileV": 2,
    }
    proj_a = {
        "schemaVersion": 1,
        "name": "Morning Tumbler",
        "source": {"kind": "lathe"},
        "profile": {"presetId": "tumbler", "points": [{"id": "p0", "r": 25, "y": 0}, {"id": "p1", "r": 32, "y": 100}]},
        "surfaceModifiers": {
            "enabled": False,
            "symmetryLock": True,
            "facetCount": 0,
            "fluteCount": 12,
            "fluteDepthMm": 2.2,
            "fluteStyle": "sine",
            "twistDeg": 0,
            "bottomFadeRatio": 0.12,
            "topFadeRatio": 0.12,
            "wallPattern": {
                "type": "heightmap",
                "depthMm": 1.5,
                "radialRepeats": 12,
                "verticalRepeats": 6,
                "twistDeg": 0,
                "phaseDeg": 0,
                "sharpness": 1.0,
                "topFadeMm": 12,
                "bottomFadeMm": 10,
                "alignToMouldParts": True,
                "seamFeatherDeg": 6,
                "heightmap": sample_heightmap,
            },
        },
    }
    r1 = client.post(
        "/api/projects",
        json={"id": "morning-tumbler", "name": "Morning Tumbler", "summary": "Lathe · 100 × Ø64 mm · heightmap", "project": proj_a},
    )
    assert r1.status_code == 200, r1.text
    assert r1.json()["id"] == "morning-tumbler"
    assert r1.json()["needsSourceStl"] is False

    fetched_a = client.get("/api/projects/morning-tumbler")
    assert fetched_a.status_code == 200
    assert fetched_a.json()["project"]["surfaceModifiers"]["wallPattern"]["heightmap"] == sample_heightmap

    time.sleep(0.02)

    # Save second imported STL project (verifies binary keys stripped & needsSourceStl set)
    proj_b = {
        "schemaVersion": 1,
        "name": "Teeth Cup",
        "source": {"kind": "imported_mesh", "filename": "teeth_cup.stl", "format": "stl"},
        "profile": {"presetId": "vase", "points": [{"id": "p0", "r": 25, "y": 0}, {"id": "p1", "r": 32, "y": 100}]},
        "rawMeshZUp": {"positions": [1, 2, 3]},
    }
    r2 = client.post(
        "/api/projects",
        json={"id": "teeth-cup", "name": "Teeth Cup", "summary": "Imported STL · teeth_cup.stl", "project": proj_b},
    )
    assert r2.status_code == 200, r2.text
    assert r2.json()["needsSourceStl"] is True

    # List returns newest-first and ignores .tmp / .txt files
    listed = client.get("/api/projects").json()["projects"]
    assert [p["id"] for p in listed] == ["teeth-cup", "morning-tumbler"]

    # Fetch individual project confirms rawMeshZUp was stripped
    fetched = client.get("/api/projects/teeth-cup")
    assert fetched.status_code == 200
    assert "rawMeshZUp" not in fetched.json()["project"]
    assert fetched.json()["sourceFilename"] == "teeth_cup.stl"

    # Reject path traversal IDs
    assert client.post("/api/projects", json={"id": "../escape", "name": "Bad", "project": proj_a}).status_code == 400
    assert client.post("/api/projects", json={"id": "foo/bar", "name": "Bad", "project": proj_a}).status_code == 400
    assert client.get("/api/projects/..%2Fescape").status_code in (400, 404)
    assert client.delete("/api/projects/foo_invalid!").status_code == 400
    assert not (tmp_path / "escape.json").exists()

    # Reject payloads exceeding 2 MB
    huge = {"id": "huge", "name": "Huge", "project": {"blob": "x" * (2 * 1024 * 1024 + 100)}}
    r_big = client.post("/api/projects", json=huge)
    assert r_big.status_code == 413

    # Delete and confirm 404
    r_del = client.delete("/api/projects/morning-tumbler")
    assert r_del.status_code == 200
    assert r_del.json()["deleted"] is True
    assert client.get("/api/projects/morning-tumbler").status_code == 404
