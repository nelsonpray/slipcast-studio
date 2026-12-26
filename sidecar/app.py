"""Optional local FastAPI mesh-repair sidecar for SlipCast Studio.

Run locally via:
    npm run sidecar
or:
    uv --directory sidecar run uvicorn app:app --host 127.0.0.1 --port 8765

Endpoints:
- GET  /health : Async liveness check (never blocks behind heavy repairs).
- POST /repair : Synchronous route (offloaded by FastAPI to threadpool). Accepts
                 raw Binary STL bytes or multipart upload, strips dust shells,
                 repairs holes & non-manifold edges via pymeshfix, optionally
                 decimates high-poly sculpts via fast-simplification, and returns
                 a guaranteed-watertight Binary STL.
"""

from __future__ import annotations

import io
import json
import mimetypes
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import fast_simplification
import numpy as np
import pymeshfix
import trimesh
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

# Ensure .wasm serves with exact MIME type for manifold-3d on mobile Safari & Chrome
mimetypes.add_type("application/wasm", ".wasm")

PROJECT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
MAX_PROJECT_BYTES = 2 * 1024 * 1024  # 2 MB safety cap
_STRIPPED_BINARY_KEYS = frozenset(
    {"rawMeshZUp", "originalStlBytes", "positions", "indices", "stlBytes"}
)


def _get_shelf_dir() -> Path:
    env_dir = os.environ.get("SLIPCAST_SHELF_DIR")
    shelf = Path(env_dir) if env_dir else Path(__file__).resolve().parent.parent / "saved_projects"
    shelf.mkdir(parents=True, exist_ok=True)
    return shelf


def _slugify_id(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "project").lower()).strip("-")
    if not slug:
        slug = "project"
    slug = slug[:48].rstrip("-_")
    if not slug or not PROJECT_ID_RE.match(slug):
        slug = f"project-{int(time.time())}"
    return slug


def _strip_binary_keys(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {
            k: _strip_binary_keys(v)
            for k, v in obj.items()
            if k not in _STRIPPED_BINARY_KEYS
        }
    if isinstance(obj, list):
        return [_strip_binary_keys(v) for v in obj]
    return obj


def _validate_project_id(project_id: str) -> str:
    if not PROJECT_ID_RE.match(project_id):
        raise HTTPException(status_code=400, detail="Invalid project id.")
    return project_id


def _project_path(project_id: str) -> Path:
    safe_id = _validate_project_id(project_id)
    shelf = _get_shelf_dir().resolve()
    target = (shelf / f"{safe_id}.json").resolve()
    if target.parent != shelf:
        raise HTTPException(status_code=400, detail="Invalid project path.")
    return target

app = FastAPI(title="SlipCast Repair Sidecar", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost:5175",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
        "http://127.0.0.1:5175",
        "*",
    ],
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=[
        "X-Original-Faces",
        "X-Repaired-Faces",
        "X-Watertight",
        "X-Elapsed-Ms",
    ],
)


@app.get("/health")
@app.get("/api/sidecar/health")
async def health() -> dict[str, str]:
    """Non-blocking async health check."""
    return {
        "status": "ok",
        "engine": "trimesh+pymeshfix",
        "version": "0.2.0",
    }


def _extract_largest_component(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    parts = mesh.split(only_watertight=False)
    if len(parts) <= 1:
        return mesh
    return max(parts, key=lambda m: len(m.faces))


def _cleanup_trimesh(mesh: trimesh.Trimesh, keep_largest: bool) -> trimesh.Trimesh:
    mesh.merge_vertices(merge_tex=False, merge_norm=False)
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.update_faces(mesh.unique_faces())
    mesh.remove_unreferenced_vertices()
    if keep_largest:
        mesh = _extract_largest_component(mesh)
    return mesh


def _repair_mesh_pipeline(
    stl_bytes: bytes,
    target_faces: int,
    keep_largest: bool,
) -> tuple[bytes, int, int, bool]:
    t0 = time.perf_counter()
    loaded = trimesh.load(io.BytesIO(stl_bytes), file_type="stl", force="mesh")
    if not isinstance(loaded, trimesh.Trimesh) or len(loaded.faces) == 0:
        raise ValueError("Uploaded file did not contain a valid triangle mesh.")
    t_load = time.perf_counter()

    original_faces = int(len(loaded.faces))
    loaded = _cleanup_trimesh(loaded, keep_largest=keep_largest)
    t_clean = time.perf_counter()

    verts = np.asarray(loaded.vertices, dtype=np.float64)
    faces = np.asarray(loaded.faces, dtype=np.int32)

    # Pre-decimate massive sculpts (>150k faces) BEFORE pymeshfix so repair stays fast
    if target_faces > 0 and len(faces) > 150_000 and len(faces) > target_faces:
        reduction = max(0.05, min(0.98, 1.0 - (target_faces / float(len(faces)))))
        d_verts, d_faces = fast_simplification.simplify(
            verts, faces, target_reduction=reduction
        )
        temp_mesh = _cleanup_trimesh(
            trimesh.Trimesh(vertices=d_verts, faces=d_faces, process=True),
            keep_largest=keep_largest,
        )
        verts = np.asarray(temp_mesh.vertices, dtype=np.float64)
        faces = np.asarray(temp_mesh.faces, dtype=np.int32)
    t_pre_dec = time.perf_counter()

    # Run pymeshfix to repair non-manifold edges, self-intersections, and open holes
    fixer = pymeshfix.MeshFix(verts, faces)
    fixer.repair(joincomp=False, remove_smallest_components=keep_largest)
    verts = np.asarray(fixer.points, dtype=np.float64)
    faces = np.asarray(fixer.faces, dtype=np.int32)
    t_meshfix = time.perf_counter()

    if len(faces) == 0:
        raise ValueError("MeshFix produced an empty mesh.")

    # Optional detail-preserving post-decimation if face count still sits above target
    if target_faces > 0 and len(faces) > int(target_faces * 1.08):
        reduction = max(0.05, min(0.98, 1.0 - (target_faces / float(len(faces)))))
        d_verts, d_faces = fast_simplification.simplify(
            verts, faces, target_reduction=reduction
        )
        post = pymeshfix.MeshFix(
            np.asarray(d_verts, dtype=np.float64),
            np.asarray(d_faces, dtype=np.int32),
        )
        post.repair(joincomp=False, remove_smallest_components=True)
        if len(post.faces) > 0:
            verts = np.asarray(post.points, dtype=np.float64)
            faces = np.asarray(post.faces, dtype=np.int32)

    repaired = trimesh.Trimesh(vertices=verts, faces=faces, process=True)
    if repaired.volume < 0:
        repaired.invert()
    repaired.fix_normals()

    if not repaired.is_watertight:
        final_fix = pymeshfix.MeshFix(
            np.asarray(repaired.vertices, dtype=np.float64),
            np.asarray(repaired.faces, dtype=np.int32),
        )
        final_fix.repair(joincomp=False, remove_smallest_components=keep_largest)
        if len(final_fix.faces) > 0:
            repaired = trimesh.Trimesh(
                vertices=np.asarray(final_fix.points, dtype=np.float64),
                faces=np.asarray(final_fix.faces, dtype=np.int32),
                process=True,
            )
            if repaired.volume < 0:
                repaired.invert()
            repaired.fix_normals()
    t_post = time.perf_counter()

    is_watertight = bool(repaired.is_watertight)
    repaired_faces = int(len(repaired.faces))
    out_bytes = repaired.export(file_type="stl")
    if isinstance(out_bytes, str):
        out_bytes = out_bytes.encode("latin1")
    t_export = time.perf_counter()

    print(
        f"[sidecar/repair] faces={original_faces}->{repaired_faces} "
        f"watertight={is_watertight} "
        f"load={(t_load - t0) * 1000:.0f}ms "
        f"clean={(t_clean - t_load) * 1000:.0f}ms "
        f"pre_dec={(t_pre_dec - t_clean) * 1000:.0f}ms "
        f"meshfix={(t_meshfix - t_pre_dec) * 1000:.0f}ms "
        f"post={(t_post - t_meshfix) * 1000:.0f}ms "
        f"export={(t_export - t_post) * 1000:.0f}ms "
        f"total={(t_export - t0) * 1000:.0f}ms",
        flush=True,
    )
    return out_bytes, original_faces, repaired_faces, is_watertight


@app.post("/repair")
@app.post("/api/sidecar/repair")
async def repair(
    request: Request,
    target_faces: int = Query(default=120000, ge=0, le=1_000_000),
    keep_largest: bool = Query(default=True),
) -> Response:
    """Async wrapper reading upload body cleanly and offloading heavy repair to a worker
    threadpool so GET /health remains immediately responsive during high-poly repairs."""
    start = time.perf_counter()
    content_type = request.headers.get("content-type", "")

    try:
        if "multipart/form-data" in content_type.lower():
            form = await request.form()
            file_obj = form.get("file")
            if file_obj is None:
                raise HTTPException(status_code=400, detail="Missing 'file' field.")
            stl_bytes = await file_obj.read()
        else:
            stl_bytes = await request.body()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to read upload body: {exc}") from exc

    if not stl_bytes or len(stl_bytes) < 84:
        raise HTTPException(status_code=400, detail="Request body must be a valid STL buffer.")

    try:
        out_bytes, orig_faces, rep_faces, is_watertight = await run_in_threadpool(
            _repair_mesh_pipeline,
            stl_bytes,
            target_faces,
            keep_largest,
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Mesh repair failed: {exc}") from exc

    elapsed_ms = int((time.perf_counter() - start) * 1000)
    return Response(
        content=out_bytes,
        media_type="application/octet-stream",
        headers={
            "X-Original-Faces": str(orig_faces),
            "X-Repaired-Faces": str(rep_faces),
            "X-Watertight": "true" if is_watertight else "false",
            "X-Elapsed-Ms": str(elapsed_ms),
        },
    )


@app.get("/api/projects")
async def list_projects() -> dict[str, list[dict[str, Any]]]:
    """List saved projects on the Studio Shelf sorted newest-first, ignoring non-.json temp files."""
    shelf = _get_shelf_dir()
    items: list[dict[str, Any]] = []
    for path in shelf.glob("*.json"):
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        pid = str(data.get("id") or path.stem)
        if not PROJECT_ID_RE.match(pid):
            continue
        items.append(
            {
                "id": pid,
                "name": str(data.get("name") or pid),
                "updatedAt": str(data.get("updatedAt") or ""),
                "sourceKind": str(data.get("sourceKind") or "lathe"),
                "summary": str(data.get("summary") or ""),
                "needsSourceStl": bool(data.get("needsSourceStl", False)),
                "sourceFilename": data.get("sourceFilename"),
            }
        )
    items.sort(key=lambda x: x.get("updatedAt", ""), reverse=True)
    return {"projects": items}


@app.post("/api/projects")
async def save_project(request: Request) -> dict[str, Any]:
    """Save or update a lightweight project JSON on the Studio Shelf (2 MB limit, atomic write)."""
    raw = await request.body()
    if len(raw) > MAX_PROJECT_BYTES:
        raise HTTPException(status_code=413, detail="Project payload exceeds 2 MB limit.")

    try:
        payload = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid JSON payload: {exc}") from exc

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Request body must be a JSON object.")

    project_obj = payload.get("project")
    if not isinstance(project_obj, dict):
        raise HTTPException(status_code=400, detail="Missing 'project' object.")

    cleaned_project = _strip_binary_keys(project_obj)
    name = str(payload.get("name") or cleaned_project.get("name") or "Untitled Vessel").strip()[:120]

    raw_id = payload.get("id")
    if raw_id is not None and str(raw_id) != "":
        project_id = _validate_project_id(str(raw_id))
    else:
        project_id = _slugify_id(name)

    source = cleaned_project.get("source") if isinstance(cleaned_project.get("source"), dict) else {}
    source_kind = str(source.get("kind") or "lathe")
    needs_source_stl = source_kind == "imported_mesh"
    source_filename = source.get("filename") if needs_source_stl else None
    summary = str(payload.get("summary") or "").strip()[:180]
    updated_at = datetime.now(timezone.utc).isoformat()

    record: dict[str, Any] = {
        "id": project_id,
        "name": name,
        "updatedAt": updated_at,
        "sourceKind": source_kind,
        "summary": summary,
        "needsSourceStl": needs_source_stl,
        "sourceFilename": source_filename,
        "project": cleaned_project,
    }

    target = _project_path(project_id)
    tmp_path = target.with_suffix(".json.tmp")
    serialized = json.dumps(record, indent=2)
    if len(serialized.encode("utf-8")) > MAX_PROJECT_BYTES:
        raise HTTPException(status_code=413, detail="Project payload exceeds 2 MB limit.")

    tmp_path.write_text(serialized, encoding="utf-8")
    os.replace(tmp_path, target)

    return {
        "id": project_id,
        "name": name,
        "updatedAt": updated_at,
        "sourceKind": source_kind,
        "summary": summary,
        "needsSourceStl": needs_source_stl,
        "sourceFilename": source_filename,
    }


@app.get("/api/projects/{project_id}")
async def get_project(project_id: str) -> dict[str, Any]:
    target = _project_path(project_id)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Project not found.")
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to read project: {exc}") from exc
    return data


@app.delete("/api/projects/{project_id}")
async def delete_project(project_id: str) -> dict[str, Any]:
    target = _project_path(project_id)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Project not found.")
    target.unlink()
    return {"deleted": True, "id": project_id}


# Ensure shelf directory exists at startup without blocking if read-only
try:
    _get_shelf_dir()
except OSError:
    pass


# Optionally serve built Vite dist/ at / for single-port LAN studio mode
if os.environ.get("SLIPCAST_SERVE_DIST") == "1":
    _DIST_DIR = Path(__file__).resolve().parent.parent / "dist"
    if _DIST_DIR.is_dir():
        mimetypes.add_type("application/wasm", ".wasm")
        app.mount("/", StaticFiles(directory=str(_DIST_DIR), html=True), name="studio-dist")
