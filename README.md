<div align="center">

# SlipCast Studio

**Design parametric or imported vessels, split watertight plaster moulds, and export 3D-printable casting cases directly in the browser.**

<p>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" />
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-R3F-000000?style=flat-square&logo=threedotjs&logoColor=white" />
  <img alt="manifold-3d WASM" src="https://img.shields.io/badge/manifold--3d-WASM-6E4AFF?style=flat-square" />
  <img alt="Vite 6" src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" />
  <img alt="FastAPI Sidecar" src="https://img.shields.io/badge/Sidecar-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white" />
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square" /></a>
</p>

</div>

---

## Visual Showcase

<p align="center">
  <img src="docs/images/app-preview.png" alt="SlipCast Studio desktop workspace displaying a sculptural vessel in the 3D viewport" width="100%" />
  <br />
  <em>SlipCast Studio desktop workspace (1440×900) — Zen Ripple sculptural preset rendered live in Three.js with Atelier controls and Preflight status.</em>
</p>

<!--
Add a real print/casting photo as docs/images/physical-result.jpg and uncomment below:

<p align="center">
  <img src="docs/images/physical-result.jpg" alt="3D-printed casting case, plaster mould, and slip-cast ceramic piece" width="100%" />
  <br />
  <em>3D-printed casting case, plaster mould, and finished slip-cast ceramic vessel.</em>
</p>
-->

> Screenshot and photo dimension recommendations live in [`docs/images/README.md`](docs/images/README.md).

---

## Overview

SlipCast Studio is a local-first web application for ceramicists and makers building plaster slip-casting moulds with 3D-printed FDM casting cases. All core CAD geometry runs client-side in WebAssembly via `manifold-3d`, producing closed, watertight meshes ready for slicing without cloud accounts or external APIs.

### Key Features

- **Lathe & Sculptural Designer**
  - 2D mirrored spline profile editor with live fired-size readouts and optional SVG/PNG silhouette tracing.
  - Wet clay shrinkage scaling (default 12%) plus a printable 50 mm **Shrinkage Gauge** STL for measuring your actual clay body.
  - 6 cross-section shapes (`Circle`, `Squircle`, `Oval`, `Polygon`, `Cusped`, `Blade`), `Smooth` vs `Origami` faceted crystal loft with alternating ring stagger, full-body twist (`-360°` to `+360°`), and shape-matched slip-well collars.
- **Wall Pattern & Heightmap Studio**
  - 12 built-in procedural patterns (`Flutes`, `Scallops`, `Twist Ribs`, `Throwing Rings`, `Diamond Quilt`, `Chevron`, `Organic Wave`, `Hammered`, `Honeycomb`, `Zen Ripple`, `Sharp Blade`, `Flowing Bark`).
  - Custom offline grayscale heightmap upload (PNG/JPG/SVG, downsampled to ≤256 px) with invert and tiling controls.
  - Smooth rim/foot fade margins, radial and planar seam feathering, and Pour N× symmetry locking so parting seams land cleanly in valleys.
- **STL / 3MF Import & Mesh Repair**
  - Client-side cleanup (vertex welding, degenerate/duplicate removal, largest-component filtering) and two-tier hollow-fill (`Rim Cap` and Narrow-Band SDF Web Worker).
  - Optional local Python FastAPI sidecar (`trimesh` + `pymeshfix` + `fast-simplification`) for repairing messy sculpted STLs.
- **Mould Splitting & Draft Analyser**
  - Radial 1–4 part splits (with optional separate base) and Planar 2-Part splits, complete with hemispherical registration keys/natches.
  - 3-band cavity **Draft & Undercut Analyser** enabled by default, reporting area-weighted Clear / Tight / Undercut percentages (cavity faces only) and plain-English pull directions.
- **FDM Casting Cases & Hardware-Free Clips**
  - Reusable side-piece cases (`Pour N×`) for radial moulds and horizontal-pour boxes for planar 2-part moulds with inverse registration keys.
  - 3D-printed C-clips (`0.15 mm` default clearance) plus a printable 3MF **Clip Fit Calibration Kit** (`[0.15, 0.20, 0.25] mm`).
  - Automatic dovetail splitting and multi-plate bed packing for `180`, `220`, `256`, `320`, `H2S 340×320`, and `350 mm` printers.
- **Studio Preflight & Workshop Delivery**
  - Live top-bar Preflight status pill across all 4 tabs (`Shape`, `Mould`, `Case`, `Export`) with plain-English explanations and 1-click fixes.
  - Safe-zone sliders with inline warnings and `?` Studio Notes on key ceramic/FDM parameters.
  - Plaster-to-water calculator (default `100:70` + `10%` waste), Binary STL / multi-plate 3MF / ZIP bundle export, and printable Pour Recipe (HTML/JSON/Markdown).
  - **Atelier Daylight** and **Kiln Dusk** themes, responsive mobile bottom-sheet layout (`390×844`), and single-port LAN server (`npm run studio:lan`) with terminal QR code.

### Built-in Presets

All 8 built-in presets are paired with castable mould topologies and pass Studio Preflight with zero blockers and zero cautions out of the box.

| Preset | Category | Profile / Cross-Section | Wall Pattern | Paired Mould |
| --- | --- | --- | --- | --- |
| **Bellied Vase** | Classic | Circular spline lathe | None | 3-Part Radial + Base |
| **Tumbler** | Classic | Circular spline lathe | None | 3-Part Radial + Base |
| **Tapered Mug** | Classic | Circular spline lathe | None | 3-Part Radial + Base |
| **Footed Bowl** | Classic | Circular spline lathe | None | 3-Part Radial + Base |
| **Kryos Crystal** | Sculptural | 5-side Polygon, Origami loft | None | Planar 2-Part |
| **Zen Ripple** | Sculptural | Squircle (45° corner aligned) | Concentric Ripple | 4-Part Radial + Base |
| **Twisted Blade** | Sculptural | 8-blade Sawtooth, 50° S-curve twist | Sawtooth Blade | 4-Part Radial + Base |
| **Flowing Bark** | Sculptural | Circular spline lathe | Flowing Bark | 4-Part Radial + Base |

---

## Workflow

1. **Shape** — Sketch a lathe profile, trace an SVG/PNG outline, pick a classic or sculptural preset, or import an STL/3MF. Apply cross-sections, wall patterns, heightmaps, and wet clay shrinkage scaling.
2. **Mould** — Split the vessel into a 1–4 part radial mould (with optional separate base) or a planar 2-part mould. Review the Draft & Undercut Analyser, registration keys, and slip-well spare collar.
3. **Case** — Generate thin-walled FDM casting cases around each plaster piece, pick your printer bed size, verify automatic dovetail splits and C-clip clearances, and preview plate packing.
4. **Export & Pour** — Check the Pre-Print Preflight card, review per-piece plaster/water weights in the Pour Recipe, and download individual Binary STLs, multi-plate 3MF files, or a complete ZIP bundle.

---

## Quick Start

### Prerequisites

- **Node.js 20+** and `npm`
- **Optional:** Python `3.11–3.13` and [`uv`](https://docs.astral.sh/uv/) (for the mesh-repair sidecar and LAN Studio Shelf server)

### Install & Run (Browser App)

```bash
git clone https://github.com/nelsonpray/slipcast-studio.git
cd slipcast-studio
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

### Optional: Local Mesh-Repair Sidecar

Used only when you want Python-based repair/decimation for complex imported STLs or disk-backed Studio Shelf saves:

```bash
uv --directory sidecar sync
npm run sidecar
```

Runs on `http://127.0.0.1:8765`. See [`sidecar/README.md`](sidecar/README.md) for API details.

### Single-Port LAN Mode (Desktop + Phone / Tablet)

Builds `dist/` and serves both the app and sidecar API from one port with a scannable terminal QR code on your local Wi-Fi:

```bash
npm run studio:lan
```

Use a custom port if `8765` is busy:

```bash
PORT=8766 npm run studio:lan
```

### Build & Tests

```bash
npm run typecheck
npm test
npm run build

# Optional sidecar tests
uv --directory sidecar run pytest
```

> `npm run test:real` runs opt-in tests against local STL fixtures placed under `test_models/` (ignored by Git).

---

## Project Structure

```text
slipcast-studio/
├── docs/images/                # README showcase images & dimension guide
├── scripts/
│   └── studio-lan.mjs          # Single-port build + LAN server launcher
├── sidecar/                    # Optional Python FastAPI repair & shelf service
│   ├── app.py
│   ├── pyproject.toml
│   ├── test_sidecar.py
│   └── uv.lock
└── src/
    ├── components/
    │   ├── ShapeTab/           # Spline editor, presets, patterns, trace, import
    │   ├── MouldTab/           # Split controls, draft metrics & pull vectors
    │   ├── CaseTab/            # Casting cases, clips, bed presets & packing
    │   ├── ExportTab/          # STL/3MF/ZIP exports & pour recipe sheet
    │   ├── Viewport/           # R3F scene, draft shader & procedural textures
    │   ├── Guardrails/         # Studio Preflight popover & 1-click fixes
    │   ├── Shelf/              # Local Studio Shelf save/load modal
    │   └── ui/                 # Shared Atelier controls (sliders, toggles, tabs)
    ├── geometry/               # Pure TypeScript CAD, pattern, draft & export modules
    │   └── __tests__/          # Vitest unit & integration suites
    ├── kernel/                 # manifold-3d WASM loader & Y-up/Z-up transforms
    ├── services/               # Studio Shelf API client
    ├── state/                  # Project store, defaults, serialization & theme
    └── types/                  # Shared project & build result interfaces
```

### Tech Stack

| Layer | Libraries |
| --- | --- |
| Frontend | React 19, TypeScript 5.7, Vite 6, Tailwind CSS 4 |
| 3D Viewport | Three.js, `@react-three/fiber`, `@react-three/drei` |
| Geometry Kernel | `manifold-3d` (WASM CSG), `fflate` (3MF / ZIP / heightmap compression) |
| Typography & Icons | Fraunces, Plus Jakarta Sans, IBM Plex Mono (`@fontsource`), `lucide-react` |
| Testing | Vitest 3, pytest + httpx (sidecar) |
| Optional Sidecar | Python 3.11–3.13, FastAPI, Uvicorn, `trimesh`, `pymeshfix`, `fast-simplification`, `numpy`, `scipy` |

---

## Roadmap

- Multi-part planar cuts for complex overhangs and asymmetric handles
- User-defined custom printer bed dimensions and clip tolerances
- Additional glaze and clay body surface previews
- Curated example `.json` project files under `examples/`

---

## Built With / Acknowledgments

SlipCast Studio was designed and directed by **Nelson Pray** and built collaboratively with **Google Antigravity** and **Gemini**.

---

## License

SlipCast Studio is licensed under the **GNU Affero General Public License v3.0** — see [LICENSE](LICENSE) for full terms.

Copyright © 2026 Nelson Pray.
