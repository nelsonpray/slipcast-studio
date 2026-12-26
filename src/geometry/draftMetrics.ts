import type { GeneratedMouldPiece, MouldSummary, Vec3 } from '../types/project';

export interface PieceDraftMetrics {
  pieceId: string;
  pieceName: string;
  role: GeneratedMouldPiece['role'];
  cavityAreaMm2: number;
  clearPct: number;
  tightPct: number;
  undercutPct: number;
  undercutAreaMm2: number;
  worstUndercutDeg: number;
  pullLabel: string;
  pullDirectionZUp: Vec3;
}

export interface CavityDraftReport {
  totalCavityAreaMm2: number;
  clearPct: number;
  tightPct: number;
  undercutPct: number;
  undercutAreaMm2: number;
  worstUndercutDeg: number;
  tightDraftDeg: number;
  pieces: PieceDraftMetrics[];
}

/**
 * Translates a piece's Z-up pull direction vector into a calm, plain-English workshop label.
 */
export function describePullDirection(
  role: GeneratedMouldPiece['role'],
  pullDirectionZUp: Vec3
): string {
  if (role === 'base' || pullDirectionZUp[2] < -0.7) {
    return 'Pulls Straight Down';
  }
  if (role === 'drop' || pullDirectionZUp[2] > 0.7) {
    return 'Pulls Straight Up';
  }

  const deg = (Math.atan2(pullDirectionZUp[1], pullDirectionZUp[0]) * 180) / Math.PI;
  // Normalize to [-180, 180]. In Z-up -> Y-up, +Y maps to -Z (back) and -Y maps to +Z (front).
  if (deg >= -22.5 && deg < 22.5) return 'Pulls Outward (Right)';
  if (deg >= 22.5 && deg < 67.5) return 'Pulls Outward (Back-Right)';
  if (deg >= 67.5 && deg < 112.5) return 'Pulls Outward (Back)';
  if (deg >= 112.5 && deg < 157.5) return 'Pulls Outward (Back-Left)';
  if (deg >= -67.5 && deg < -22.5) return 'Pulls Outward (Front-Right)';
  if (deg >= -112.5 && deg < -67.5) return 'Pulls Outward (Front)';
  if (deg >= -157.5 && deg < -112.5) return 'Pulls Outward (Front-Left)';
  return 'Pulls Outward (Left)';
}

function isNearSphere(
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  maxRadius: number
): boolean {
  const dx = cx - sx;
  const dy = cy - sy;
  const dz = cz - sz;
  return dx * dx + dy * dy + dz * dz <= maxRadius * maxRadius;
}

/**
 * Computes exact area-weighted draft-angle metrics across PURE cavity surfaces only,
 * matching DraftAngleMaterial.ts's formula 1:1 (`asin(clamp(dot(-n, pull), -1, 1))`)
 * while strictly excluding outer plaster walls, flat radial/horizontal/planar parting faces,
 * and registration key/socket hemispheres so percentages reflect real vessel demoulding.
 */
export function computeCavityDraftReport(
  mould: MouldSummary,
  tightDraftDeg: number
): CavityDraftReport {
  const tightDeg = Math.max(0.5, Math.min(20, tightDraftDeg));
  const tightRad = (tightDeg * Math.PI) / 180;
  const wallCount = mould.pieces.filter((p) => p.role === 'wall').length;
  const sector = wallCount > 0 ? (Math.PI * 2) / wallCount : Math.PI * 2;
  const hasBase = mould.pieces.some((p) => p.role === 'base');

  // Precompute world-space planar key centers (inverse-rotating from canonical frame)
  const planarKeyCentersWorld: Array<{ x: number; y: number; z: number; maxR: number }> = [];
  if (mould.planarKeyLayout && mould.partingPlane) {
    const angleRad = (mould.partingPlane.angleDeg * Math.PI) / 180;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const planeOffset = mould.partingPlane.offsetMm;
    for (const pk of mould.planarKeyLayout) {
      const wx = pk.x * cosA - planeOffset * sinA;
      const wy = pk.x * sinA + planeOffset * cosA;
      planarKeyCentersWorld.push({ x: wx, y: wy, z: pk.z, maxR: pk.socketRadiusMm + 1.0 });
    }
  }

  let totalClear = 0;
  let totalTight = 0;
  let totalUndercut = 0;
  let globalWorstDeg = 90;
  const pieces: PieceDraftMetrics[] = [];

  for (const piece of mould.pieces) {
    const raw = piece.rawMeshZUp;
    const pos = raw.positions;
    const idx = raw.indices;
    const mask = piece.surfaceMask;
    const triCount = Math.floor(idx.length / 3);

    const plen = Math.hypot(
      piece.pullDirectionZUp[0],
      piece.pullDirectionZUp[1],
      piece.pullDirectionZUp[2]
    );
    const px = plen > 1e-8 ? piece.pullDirectionZUp[0] / plen : 0;
    const py = plen > 1e-8 ? piece.pullDirectionZUp[1] / plen : 0;
    const pz = plen > 1e-8 ? piece.pullDirectionZUp[2] / plen : 1;

    // Radial seam angles for wall pieces
    const startA = piece.role === 'wall' ? (piece.index - 1) * sector : 0;
    const endA = piece.role === 'wall' ? piece.index * sector : 0;
    const startNx = -Math.sin(startA);
    const startNy = Math.cos(startA);
    const endNx = -Math.sin(endA);
    const endNy = Math.cos(endA);

    let pieceClear = 0;
    let pieceTight = 0;
    let pieceUndercut = 0;
    let pieceWorstDeg = 90;

    for (let t = 0; t < triCount; t++) {
      // 1. Exclude outer non-contact plaster faces classified by mould/planarMould
      if (mask && mask[t] < 0.5) continue;

      const i0 = idx[t * 3] * 3;
      const i1 = idx[t * 3 + 1] * 3;
      const i2 = idx[t * 3 + 2] * 3;

      const x0 = pos[i0];
      const y0 = pos[i0 + 1];
      const z0 = pos[i0 + 2];
      const ax = pos[i1] - x0;
      const ay = pos[i1 + 1] - y0;
      const az = pos[i1 + 2] - z0;
      const bx = pos[i2] - x0;
      const by = pos[i2 + 1] - y0;
      const bz = pos[i2 + 2] - z0;

      const rawNx = ay * bz - az * by;
      const rawNy = az * bx - ax * bz;
      const rawNz = ax * by - ay * bx;
      const len = Math.hypot(rawNx, rawNy, rawNz);
      if (len < 1e-9) continue;

      const area = 0.5 * len;
      const nx = rawNx / len;
      const ny = rawNy / len;
      const nz = rawNz / len;

      const cx = (x0 + pos[i1] + pos[i2]) / 3;
      const cy = (y0 + pos[i1 + 1] + pos[i2 + 1]) / 3;
      const cz = (z0 + pos[i1 + 2] + pos[i2 + 2]) / 3;

      // 2. Role-specific strict parting face & registration key exclusions
      if (piece.role === 'wall') {
        // Horizontal base seam / top rim / bottom faces
        if (hasBase && Math.abs(cz - mould.baseHeightMm) < 0.9 && Math.abs(nz) > 0.92) continue;
        if ((cz < 0.9 || cz > mould.totalHeightMm - 0.9) && Math.abs(nz) > 0.92) continue;

        // Flat radial parting seam faces along startA and endA
        const distStart = Math.abs(cx * startNx + cy * startNy);
        const dotStart = Math.abs(nx * startNx + ny * startNy);
        if (distStart < 0.95 && dotStart > 0.9) continue;

        const distEnd = Math.abs(cx * endNx + cy * endNy);
        const dotEnd = Math.abs(nx * endNx + ny * endNy);
        if (distEnd < 0.95 && dotEnd > 0.9) continue;

        // Vertical registration key / socket hemispheres along both seam edges
        let onKey = false;
        for (const k of mould.keyLayout.verticalKeys) {
          const rCut = k.socketRadiusMm + 1.0;
          if (
            isNearSphere(cx, cy, cz, k.rMid * Math.cos(startA), k.rMid * Math.sin(startA), k.zGlobal, rCut) ||
            isNearSphere(cx, cy, cz, k.rMid * Math.cos(endA), k.rMid * Math.sin(endA), k.zGlobal, rCut)
          ) {
            onKey = true;
            break;
          }
        }
        if (onKey) continue;

        // Base socket hemispheres on bottom of wall pieces
        for (const bk of mould.keyLayout.baseKeys) {
          if (
            isNearSphere(
              cx,
              cy,
              cz,
              bk.rMid * Math.cos(bk.angleRad),
              bk.rMid * Math.sin(bk.angleRad),
              mould.baseHeightMm,
              bk.socketRadiusMm + 1.0
            )
          ) {
            onKey = true;
            break;
          }
        }
        if (onKey) continue;
      } else if (piece.role === 'base') {
        let onKey = false;
        for (const bk of mould.keyLayout.baseKeys) {
          if (
            isNearSphere(
              cx,
              cy,
              cz,
              bk.rMid * Math.cos(bk.angleRad),
              bk.rMid * Math.sin(bk.angleRad),
              mould.baseHeightMm,
              bk.socketRadiusMm + 1.0
            )
          ) {
            onKey = true;
            break;
          }
        }
        if (onKey) continue;

        // Exclude outer flat parting shelf ring outside vessel foot so base reports pure foot seat
        if (
          Math.abs(cz - mould.baseHeightMm) < 0.9 &&
          Math.abs(nz) > 0.92 &&
          mould.keyLayout.baseKeys.length > 0
        ) {
          const innerKeyR = mould.keyLayout.baseKeys[0].rMid - mould.keyLayout.baseKeys[0].socketRadiusMm - 1.5;
          if (Math.hypot(cx, cy) > Math.max(0, innerKeyR)) continue;
        }
      } else if (piece.role === 'drop') {
        if ((cz < 0.9 || cz > mould.totalHeightMm - 0.9) && Math.abs(nz) > 0.92) continue;
      } else if (piece.role === 'planar-a' || piece.role === 'planar-b') {
        if (mould.partingPlane) {
          const pn = mould.partingPlane.normalZUp;
          const dotP = Math.abs(nx * pn[0] + ny * pn[1] + nz * pn[2]);
          const distP = Math.abs(cx * pn[0] + cy * pn[1] + cz * pn[2] - mould.partingPlane.offsetMm);
          if (dotP > 0.9 && distP < 1.0) continue;
        }
        let onKey = false;
        for (const pk of planarKeyCentersWorld) {
          if (isNearSphere(cx, cy, cz, pk.x, pk.y, pk.z, pk.maxR)) {
            onKey = true;
            break;
          }
        }
        if (onKey) continue;
      }

      // 3. Exact DraftAngleMaterial formula: alpha = asin(clamp(dot(-n, pull), -1, 1))
      const sinAlpha = Math.max(-1, Math.min(1, -(nx * px + ny * py + nz * pz)));
      const alphaRad = Math.asin(sinAlpha);
      const alphaDeg = (alphaRad * 180) / Math.PI;

      if (alphaRad < -0.002) {
        pieceUndercut += area;
        if (alphaDeg < pieceWorstDeg) pieceWorstDeg = alphaDeg;
      } else if (alphaRad < tightRad) {
        pieceTight += area;
      } else {
        pieceClear += area;
      }
    }

    const pieceTotal = pieceClear + pieceTight + pieceUndercut;
    const clearPct = pieceTotal > 0 ? (pieceClear / pieceTotal) * 100 : 100;
    const tightPct = pieceTotal > 0 ? (pieceTight / pieceTotal) * 100 : 0;
    const undercutPct = pieceTotal > 0 ? (pieceUndercut / pieceTotal) * 100 : 0;

    pieces.push({
      pieceId: piece.id,
      pieceName: piece.name,
      role: piece.role,
      cavityAreaMm2: pieceTotal,
      clearPct,
      tightPct,
      undercutPct,
      undercutAreaMm2: pieceUndercut,
      worstUndercutDeg: pieceUndercut > 0 ? pieceWorstDeg : 0,
      pullLabel: describePullDirection(piece.role, piece.pullDirectionZUp),
      pullDirectionZUp: piece.pullDirectionZUp,
    });

    totalClear += pieceClear;
    totalTight += pieceTight;
    totalUndercut += pieceUndercut;
    if (pieceUndercut > 0 && pieceWorstDeg < globalWorstDeg) {
      globalWorstDeg = pieceWorstDeg;
    }
  }

  const grandTotal = totalClear + totalTight + totalUndercut;
  return {
    totalCavityAreaMm2: grandTotal,
    clearPct: grandTotal > 0 ? (totalClear / grandTotal) * 100 : 100,
    tightPct: grandTotal > 0 ? (totalTight / grandTotal) * 100 : 0,
    undercutPct: grandTotal > 0 ? (totalUndercut / grandTotal) * 100 : 0,
    undercutAreaMm2: totalUndercut,
    worstUndercutDeg: totalUndercut > 0 ? globalWorstDeg : 0,
    tightDraftDeg: tightDeg,
    pieces,
  };
}
