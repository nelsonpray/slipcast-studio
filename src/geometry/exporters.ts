import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { RawMeshZUp, Vec3 } from '../types/project';
import { packItemsOntoPlates, type PlacedItem } from './bedPacking';
import { computeBoundsZUp, validateRawMesh } from './validator';

export class MeshValidationError extends Error {
  public readonly pieceName: string;
  public readonly reasons: string[];

  constructor(pieceName: string, reasons: string[]) {
    super(`Export blocked for "${pieceName}": ${reasons.join('; ')}`);
    this.name = 'MeshValidationError';
    this.pieceName = pieceName;
    this.reasons = reasons;
  }
}

/**
 * Returns a copy of the mesh shifted in Z-up space so minZ === 0 (grounded on printer bed)
 * and optionally centered in X/Y around (offsetX, offsetY).
 */
export function groundMeshZUp(
  mesh: RawMeshZUp,
  centerXY = false,
  offsetX = 0,
  offsetY = 0
): RawMeshZUp {
  const bounds = computeBoundsZUp(mesh.positions);
  const dx = centerXY ? -0.5 * (bounds.min[0] + bounds.max[0]) + offsetX : offsetX;
  const dy = centerXY ? -0.5 * (bounds.min[1] + bounds.max[1]) + offsetY : offsetY;
  const dz = -bounds.min[2];

  const positions = new Float32Array(mesh.positions.length);
  for (let i = 0; i < mesh.positions.length; i += 3) {
    positions[i] = mesh.positions[i] + dx;
    positions[i + 1] = mesh.positions[i + 1] + dy;
    positions[i + 2] = mesh.positions[i + 2] + dz;
  }

  return {
    positions,
    indices: new Uint32Array(mesh.indices),
  };
}

/**
 * Rotates a Z-up mesh +90° around +Z: (x, y, z) -> (-y, x, z).
 * Determinant is +1, preserving outward CCW winding.
 */
export function rotateMeshZ90(mesh: RawMeshZUp): RawMeshZUp {
  const positions = new Float32Array(mesh.positions.length);
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i];
    const y = mesh.positions[i + 1];
    const z = mesh.positions[i + 2];
    positions[i] = -y;
    positions[i + 1] = x;
    positions[i + 2] = z;
  }
  return {
    positions,
    indices: new Uint32Array(mesh.indices),
  };
}

function assertValid(mesh: RawMeshZUp, name: string): void {
  const report = validateRawMesh(mesh);
  if (!report.isValid) {
    throw new MeshValidationError(name, report.errors);
  }
}

/**
 * Exports a single validated Z-up millimeter mesh as a Binary STL buffer (grounded at minZ = 0).
 */
export function exportBinarySTL(mesh: RawMeshZUp, name: string): Uint8Array {
  assertValid(mesh, name);
  const grounded = groundMeshZUp(mesh, true);
  const { positions, indices } = grounded;
  const triCount = Math.floor(indices.length / 3);

  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const headerText = `SlipCast Studio Binary STL (unit=mm, Z-up) - ${name}`.slice(0, 80);
  for (let i = 0; i < headerText.length; i++) {
    bytes[i] = headerText.charCodeAt(i) & 0x7f;
  }

  view.setUint32(80, triCount, true);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;

    const x0 = positions[i0];
    const y0 = positions[i0 + 1];
    const z0 = positions[i0 + 2];
    const x1 = positions[i1];
    const y1 = positions[i1 + 1];
    const z1 = positions[i1 + 2];
    const x2 = positions[i2];
    const y2 = positions[i2 + 1];
    const z2 = positions[i2 + 2];

    const ax = x1 - x0;
    const ay = y1 - y0;
    const az = z1 - z0;
    const bx = x2 - x0;
    const by = y2 - y0;
    const bz = z2 - z0;

    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      nx /= len;
      ny /= len;
      nz /= len;
    }

    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);

    view.setFloat32(offset + 12, x0, true);
    view.setFloat32(offset + 16, y0, true);
    view.setFloat32(offset + 20, z0, true);

    view.setFloat32(offset + 24, x1, true);
    view.setFloat32(offset + 28, y1, true);
    view.setFloat32(offset + 32, z1, true);

    view.setFloat32(offset + 36, x2, true);
    view.setFloat32(offset + 40, y2, true);
    view.setFloat32(offset + 44, z2, true);

    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
}

/**
 * Parses a Binary STL buffer back into an indexed RawMeshZUp by welding exact float32 vertices.
 * Used for round-trip watertight validation tests.
 */
export function parseBinarySTL(bytes: Uint8Array): RawMeshZUp {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 84) {
    throw new Error('Invalid Binary STL: fewer than 84 bytes.');
  }
  const triCount = view.getUint32(80, true);
  const expectedLength = 84 + triCount * 50;
  if (bytes.byteLength !== expectedLength) {
    throw new Error(
      `Invalid Binary STL length: expected ${expectedLength} bytes, got ${bytes.byteLength}.`
    );
  }

  const vertexMap = new Map<string, number>();
  const positionsArr: number[] = [];
  const indicesArr: number[] = [];

  const f32Buf = new ArrayBuffer(4);
  const f32View = new DataView(f32Buf);
  const f32Key = (v: number): number => {
    f32View.setFloat32(0, v === 0 ? 0 : v, true);
    return f32View.getUint32(0, true);
  };

  const getOrAdd = (x: number, y: number, z: number): number => {
    const key = `${f32Key(x)}_${f32Key(y)}_${f32Key(z)}`;
    const existing = vertexMap.get(key);
    if (existing !== undefined) return existing;
    const id = positionsArr.length / 3;
    positionsArr.push(x, y, z);
    vertexMap.set(key, id);
    return id;
  };

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    offset += 12;
    const v0 = getOrAdd(
      view.getFloat32(offset, true),
      view.getFloat32(offset + 4, true),
      view.getFloat32(offset + 8, true)
    );
    const v1 = getOrAdd(
      view.getFloat32(offset + 12, true),
      view.getFloat32(offset + 16, true),
      view.getFloat32(offset + 20, true)
    );
    const v2 = getOrAdd(
      view.getFloat32(offset + 24, true),
      view.getFloat32(offset + 28, true),
      view.getFloat32(offset + 32, true)
    );
    indicesArr.push(v0, v1, v2);
    offset += 38;
  }

  return {
    positions: new Float32Array(positionsArr),
    indices: new Uint32Array(indicesArr),
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmtCoord(n: number): string {
  return (Math.abs(n) < 1e-6 ? 0 : n).toFixed(4);
}

export interface ExportMeshEntry {
  id?: string;
  name: string;
  mesh: RawMeshZUp;
}

export interface Export3MFOptions {
  title?: string;
  bedWidthMm: number;
  bedDepthMm?: number;
  marginMm?: number;
  gapMm?: number;
  filenamePrefix?: string;
}

export interface ExportedPlate3MF {
  plateNumber: number;
  totalPlates: number;
  filename: string;
  bedWidthMm: number;
  bedDepthMm: number;
  placements: PlacedItem[];
  bytes: Uint8Array;
}

function encode3MFZip(
  title: string,
  items: Array<{ name: string; mesh: RawMeshZUp; centerX: number; centerY: number }>
): Uint8Array {
  const objectsXml: string[] = [];
  const buildItemsXml: string[] = [];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const objId = idx + 1;
    const { positions, indices } = item.mesh;

    const verts: string[] = [];
    for (let i = 0; i < positions.length; i += 3) {
      verts.push(
        `          <vertex x="${fmtCoord(positions[i])}" y="${fmtCoord(positions[i + 1])}" z="${fmtCoord(positions[i + 2])}" />`
      );
    }

    const tris: string[] = [];
    for (let t = 0; t < indices.length; t += 3) {
      tris.push(
        `          <triangle v1="${indices[t]}" v2="${indices[t + 1]}" v3="${indices[t + 2]}" />`
      );
    }

    objectsXml.push(
      `    <object id="${objId}" name="${escapeXml(item.name)}" type="model">`,
      `      <mesh>`,
      `        <vertices>`,
      ...verts,
      `        </vertices>`,
      `        <triangles>`,
      ...tris,
      `        </triangles>`,
      `      </mesh>`,
      `    </object>`
    );

    const tx = fmtCoord(item.centerX);
    const ty = fmtCoord(item.centerY);
    buildItemsXml.push(
      `    <item objectid="${objId}" transform="1 0 0 0 1 0 0 0 1 ${tx} ${ty} 0" />`
    );
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>
`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>
`;

  const modelXml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">`,
    `  <metadata name="Title">${escapeXml(title)}</metadata>`,
    `  <metadata name="Application">SlipCast Studio</metadata>`,
    `  <resources>`,
    ...objectsXml,
    `  </resources>`,
    `  <build>`,
    ...buildItemsXml,
    `  </build>`,
    `</model>`,
    '',
  ].join('\n');

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypesXml),
      '_rels/.rels': strToU8(relsXml),
      '3D/3dmodel.model': strToU8(modelXml),
    },
    { level: 6 }
  );
}

/**
 * Packs validated Z-up millimeter meshes onto one or more printer beds using
 * 2D MaxRects bin packing (default 8 mm part spacing, 6 mm perimeter margin),
 * centered inside `[0..bedWidthMm, 0..bedDepthMm]` with every object grounded at `minZ = 0`.
 * Returns one Bambu Studio–compatible `.3mf` archive per plate.
 */
export function export3MFPlates(
  pieces: ExportMeshEntry[],
  options: Export3MFOptions
): ExportedPlate3MF[] {
  if (pieces.length === 0) {
    throw new Error('Cannot export 3MF with zero pieces.');
  }

  const bedWidthMm = options.bedWidthMm;
  const bedDepthMm = options.bedDepthMm ?? bedWidthMm;
  const marginMm = options.marginMm ?? 6;
  const gapMm = options.gapMm ?? 8;
  const prefix = options.filenamePrefix ?? 'plate';
  const baseTitle = options.title ?? 'SlipCast Studio Export';

  const preparedMap = new Map<string, { name: string; mesh: RawMeshZUp }>();
  const packable = pieces.map((entry, idx) => {
    assertValid(entry.mesh, entry.name);
    const grounded = groundMeshZUp(entry.mesh, true);
    const bounds = computeBoundsZUp(grounded.positions);
    const id = entry.id ?? `item_${idx}`;
    preparedMap.set(id, { name: entry.name, mesh: grounded });
    return {
      id,
      name: entry.name,
      widthMm: bounds.size[0],
      depthMm: bounds.size[1],
      heightMm: bounds.size[2],
    };
  });

  const plates = packItemsOntoPlates(packable, {
    bedWidthMm,
    bedDepthMm,
    marginMm,
    gapMm,
    allowRotate90: true,
  });

  const totalPlates = plates.length;
  return plates.map((plate) => {
    const items = plate.placements.map((placement) => {
      const src = preparedMap.get(placement.id)!;
      // Bake any 90° Z packing rotation directly into vertex coordinates so transform stays pure translation
      const oriented = placement.rotated90
        ? groundMeshZUp(rotateMeshZ90(src.mesh), true)
        : src.mesh;
      return {
        name: src.name,
        mesh: oriented,
        centerX: placement.centerX,
        centerY: placement.centerY,
      };
    });

    const title = totalPlates > 1 ? `${baseTitle} (Plate ${plate.plateNumber}/${totalPlates})` : baseTitle;
    const filename = `${prefix}_plate_${plate.plateNumber}.3mf`;

    return {
      plateNumber: plate.plateNumber,
      totalPlates,
      filename,
      bedWidthMm,
      bedDepthMm,
      placements: plate.placements,
      bytes: encode3MFZip(title, items),
    };
  });
}

/**
 * Convenience single-buffer 3MF exporter (returns Plate 1 packed to `bedSizeMm × bedSizeMm`).
 */
export function export3MF(
  pieces: ExportMeshEntry[],
  title = 'SlipCast Studio Export',
  bedSizeMm = 256
): Uint8Array {
  return export3MFPlates(pieces, { title, bedWidthMm: bedSizeMm })[0].bytes;
}

export interface Parsed3MFBuildItem {
  objectId: number;
  name: string;
  mesh: RawMeshZUp;
  worldMin: Vec3;
  worldMax: Vec3;
}

/**
 * Parses a SlipCast Studio 3MF archive back into world-space objects and bounding boxes.
 * Used by tests to verify bed fit, non-overlap, minZ === 0 grounding, and unit="millimeter".
 */
export function parse3MFBuildItems(bytes: Uint8Array): {
  modelXml: string;
  unit: string | null;
  items: Parsed3MFBuildItem[];
} {
  const files = unzipSync(bytes);
  if (!files['3D/3dmodel.model']) {
    throw new Error('3MF archive missing 3D/3dmodel.model');
  }
  const modelXml = strFromU8(files['3D/3dmodel.model']);
  const unitMatch = modelXml.match(/\bunit="([^"]+)"/);
  const unit = unitMatch ? unitMatch[1] : null;

  const objects = new Map<number, { name: string; mesh: RawMeshZUp }>();
  const objRegex = /<object\s+id="(\d+)"\s+name="([^"]*)"[^>]*>([\s\S]*?)<\/object>/g;
  let om: RegExpExecArray | null;
  while ((om = objRegex.exec(modelXml)) !== null) {
    const id = Number(om[1]);
    const name = om[2];
    const body = om[3];

    const pos: number[] = [];
    const vRegex = /<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"\s*\/>/g;
    let vm: RegExpExecArray | null;
    while ((vm = vRegex.exec(body)) !== null) {
      pos.push(Number(vm[1]), Number(vm[2]), Number(vm[3]));
    }

    const idx: number[] = [];
    const tRegex = /<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"\s*\/>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(body)) !== null) {
      idx.push(Number(tm[1]), Number(tm[2]), Number(tm[3]));
    }

    objects.set(id, {
      name,
      mesh: {
        positions: new Float32Array(pos),
        indices: new Uint32Array(idx),
      },
    });
  }

  const items: Parsed3MFBuildItem[] = [];
  const itemRegex = /<item\s+objectid="(\d+)"\s+transform="([^"]+)"\s*\/>/g;
  let im: RegExpExecArray | null;
  while ((im = itemRegex.exec(modelXml)) !== null) {
    const objectId = Number(im[1]);
    const vals = im[2].trim().split(/\s+/).map(Number);
    const obj = objects.get(objectId);
    if (!obj || vals.length !== 12) continue;

    // 3MF 3x4 affine transform: [m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz]
    const [m00, m01, m02, m10, m11, m12, m20, m21, m22, tx, ty, tz] = vals;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < obj.mesh.positions.length; i += 3) {
      const vx = obj.mesh.positions[i];
      const vy = obj.mesh.positions[i + 1];
      const vz = obj.mesh.positions[i + 2];
      const wx = m00 * vx + m10 * vy + m20 * vz + tx;
      const wy = m01 * vx + m11 * vy + m21 * vz + ty;
      const wz = m02 * vx + m12 * vy + m22 * vz + tz;
      if (wx < minX) minX = wx;
      if (wy < minY) minY = wy;
      if (wz < minZ) minZ = wz;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
      if (wz > maxZ) maxZ = wz;
    }

    items.push({
      objectId,
      name: obj.name,
      mesh: obj.mesh,
      worldMin: [minX, minY, minZ],
      worldMax: [maxX, maxY, maxZ],
    });
  }

  return { modelXml, unit, items };
}

export interface ZipBundleOptions {
  /** Reference-only plaster mould pieces (NOT intended to be 3D printed). */
  mouldPieces: { filename: string; name: string; mesh: RawMeshZUp }[];
  /** Print-oriented case pieces intended for FDM printing. */
  casePieces: { id?: string; filename: string; name: string; mesh: RawMeshZUp }[];
  pourSheetMarkdown: string;
  pourSheetHtml?: string;
  pourSheetJson: string;
  projectJson: string;
  include3mf?: boolean;
  projectName?: string;
  bedSizeMm?: number;
  bedDepthMm?: number;
}

/**
 * Bundles print-oriented case STLs + 2D-packed multi-plate Bambu Studio 3MFs,
 * clearly separated reference-only plaster mould previews, pour sheet (MD + JSON),
 * and project.json into a single ZIP archive.
 */
export function exportProjectZip(options: ZipBundleOptions): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const bedSizeMm = options.bedSizeMm ?? 256;
  const bedDepthMm = options.bedDepthMm ?? bedSizeMm;

  for (const piece of options.casePieces) {
    files[`case_stl_print_these/${piece.filename}`] = exportBinarySTL(piece.mesh, piece.name);
  }
  for (const piece of options.mouldPieces) {
    files[`mould_stl_reference_only/${piece.filename}`] = exportBinarySTL(piece.mesh, piece.name);
  }

  if (options.include3mf !== false) {
    if (options.casePieces.length > 0) {
      const casePlates = export3MFPlates(
        options.casePieces.map((p) => ({ id: p.id, name: p.name, mesh: p.mesh })),
        {
          title: `${options.projectName ?? 'SlipCast'} Case (Print These)`,
          bedWidthMm: bedSizeMm,
          bedDepthMm,
          filenamePrefix: 'case',
        }
      );
      for (const plate of casePlates) {
        files[`case_3mf_print_these/${plate.filename}`] = plate.bytes;
      }
    }
    if (options.mouldPieces.length > 0) {
      const mouldPlates = export3MFPlates(
        options.mouldPieces.map((p) => ({ name: p.name, mesh: p.mesh })),
        {
          title: `${options.projectName ?? 'SlipCast'} Mould (Reference Only)`,
          bedWidthMm: bedSizeMm,
          bedDepthMm,
          filenamePrefix: 'mould_reference',
        }
      );
      for (const plate of mouldPlates) {
        files[`mould_3mf_reference_only/${plate.filename}`] = plate.bytes;
      }
    }
  }

  files['pour-sheet.md'] = strToU8(options.pourSheetMarkdown);
  if (options.pourSheetHtml) {
    files['pour_sheet.html'] = strToU8(options.pourSheetHtml);
  }
  files['pour-sheet.json'] = strToU8(options.pourSheetJson);
  files['project.json'] = strToU8(options.projectJson);

  return zipSync(files, { level: 6 });
}
