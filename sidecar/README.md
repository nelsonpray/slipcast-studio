# SlipCast Repair Sidecar (Optional)

High-poly Meshmixer/sculpted STLs (>300k triangles, non-manifold edges, micro-holes) can be repaired cleanly with `trimesh`, `pymeshfix`, and `fast-simplification` before entering SlipCast Studio's Tier 1 `rim_cap` hollow-fill pipeline.

## Run Locally

From the workspace root:

```bash
npm run sidecar
```

Or directly with `uv`:

```bash
uv --directory sidecar run uvicorn app:app --host 127.0.0.1 --port 8765
```

SlipCast Studio automatically detects `http://127.0.0.1:8765/health` (1.2 s timeout) and routes non-manifold imports through `POST /repair` (60 s timeout).
