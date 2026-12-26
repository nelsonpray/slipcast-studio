import type {
  MouldConfig,
  PourConfig,
  PourPieceRow,
  PourSheet,
  ProfilePoint,
} from '../types/project';
import { computeSpareTopRadius, sampleProfileCurve } from './spline';

export interface PourInputPiece {
  id: string;
  name: string;
  role: 'base' | 'wall' | 'drop' | 'planar-a' | 'planar-b';
  volumeMm3: number;
}

export interface PourSheetHtmlOptions {
  profilePoints?: ProfilePoint[];
  mould?: MouldConfig;
  isLathe?: boolean;
  notes?: string[];
}

/**
 * Escapes user-supplied text safely for HTML element content and attributes.
 */
export function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMarkdownCell(str: string): string {
  return String(str).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/**
 * Calculates per-piece and total plaster/water quantities using plaster specific gravity.
 *
 * Volume balance:
 *   V_mix (cm³) = W_plaster / rho_plaster + W_water / rho_water
 *   where W_water = W_plaster * (waterParts / plasterParts) and rho_water = 1.0 g/cm³.
 *   Therefore:
 *     W_plaster = V_effective_cm3 / (1 / rho_plaster + ratio)
 *     W_water   = W_plaster * ratio
 */
export function calculatePourSheet(
  pieces: PourInputPiece[],
  config: PourConfig,
  projectName: string
): PourSheet {
  if (config.plasterParts <= 0 || config.waterParts <= 0) {
    throw new Error('Plaster and water ratio parts must be greater than zero.');
  }
  if (config.plasterDensityGPerCm3 <= 0) {
    throw new Error('Plaster density must be greater than zero.');
  }
  if (config.wastePercent < 0) {
    throw new Error('Waste percent cannot be negative.');
  }

  const ratio = config.waterParts / config.plasterParts;
  const wasteFactor = 1 + config.wastePercent / 100;
  const volumePerGramPlaster = 1 / config.plasterDensityGPerCm3 + ratio;

  const rows: PourPieceRow[] = pieces.map((piece) => {
    const safeVolMm3 = Math.max(0, piece.volumeMm3);
    const volumeCm3 = safeVolMm3 / 1000;
    const effectiveVolumeCm3 = volumeCm3 * wasteFactor;
    const plasterGrams = effectiveVolumeCm3 / volumePerGramPlaster;
    const waterMl = plasterGrams * ratio;
    const totalSlurryGrams = plasterGrams + waterMl;

    return {
      id: piece.id,
      name: piece.name,
      role: piece.role,
      volumeMm3: safeVolMm3,
      volumeCm3,
      effectiveVolumeCm3,
      plasterGrams,
      waterMl,
      totalSlurryGrams,
    };
  });

  const totals = rows.reduce(
    (acc, r) => ({
      volumeMm3: acc.volumeMm3 + r.volumeMm3,
      volumeCm3: acc.volumeCm3 + r.volumeCm3,
      effectiveVolumeCm3: acc.effectiveVolumeCm3 + r.effectiveVolumeCm3,
      plasterGrams: acc.plasterGrams + r.plasterGrams,
      waterMl: acc.waterMl + r.waterMl,
      totalSlurryGrams: acc.totalSlurryGrams + r.totalSlurryGrams,
    }),
    {
      volumeMm3: 0,
      volumeCm3: 0,
      effectiveVolumeCm3: 0,
      plasterGrams: 0,
      waterMl: 0,
      totalSlurryGrams: 0,
    }
  );

  return {
    projectName,
    generatedAtIso: new Date().toISOString(),
    plasterParts: config.plasterParts,
    waterParts: config.waterParts,
    ratioLabel: `${config.plasterParts}:${config.waterParts}`,
    wastePercent: config.wastePercent,
    plasterDensityGPerCm3: config.plasterDensityGPerCm3,
    rows,
    totals,
  };
}

function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

export function formatPourSheetMarkdown(sheet: PourSheet): string {
  const safeTitle = String(sheet.projectName).replace(/\r?\n/g, ' ').trim();
  const lines: string[] = [
    `# Pour Sheet — ${safeTitle}`,
    '',
    `- **Generated:** ${sheet.generatedAtIso.slice(0, 19).replace('T', ' ')} UTC`,
    `- **Plaster : Water Ratio:** ${sheet.ratioLabel} (by weight)`,
    `- **Waste Margin:** +${fmt(sheet.wastePercent, 0)}%`,
    `- **Plaster Density:** ${fmt(sheet.plasterDensityGPerCm3, 2)} g/cm³`,
    '',
    '| Piece | Net Volume (cm³) | +Waste (cm³) | Dry Plaster (g) | Water (mL) | Total Slurry (g) |',
    '| :--- | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const row of sheet.rows) {
    lines.push(
      `| ${escapeMarkdownCell(row.name)} | ${fmt(row.volumeCm3)} | ${fmt(row.effectiveVolumeCm3)} | ${fmt(row.plasterGrams, 0)} | ${fmt(row.waterMl, 0)} | ${fmt(row.totalSlurryGrams, 0)} |`
    );
  }

  lines.push(
    `| **TOTAL** | **${fmt(sheet.totals.volumeCm3)}** | **${fmt(sheet.totals.effectiveVolumeCm3)}** | **${fmt(sheet.totals.plasterGrams, 0)}** | **${fmt(sheet.totals.waterMl, 0)}** | **${fmt(sheet.totals.totalSlurryGrams, 0)}** |`,
    '',
    '## Studio Mixing Notes',
    '',
    '1. Weigh cool, clean water into a mixing bucket first.',
    '2. Sift dry pottery plaster evenly over the water surface over 1–2 minutes; let slake undisturbed for 2–3 minutes.',
    '3. Mix slowly (avoid entrapping air) until smooth and creamy, tap bucket to release bubbles, and pour steadily into the clamped casing.',
    ''
  );

  return lines.join('\n');
}

export function formatPourSheetJson(sheet: PourSheet): string {
  return JSON.stringify(sheet, null, 2);
}

function buildSilhouetteSvg(options?: PourSheetHtmlOptions): string {
  if (!options?.isLathe || !options.profilePoints || options.profilePoints.length < 2) {
    return '';
  }
  const samples = sampleProfileCurve(options.profilePoints, 8);
  if (samples.length < 2) return '';

  const rim = samples[samples.length - 1];
  const spareHeight = options.mould?.spareHeightMm ?? 0;
  const spareTaper = options.mould?.spareTaperDeg ?? 0;
  const showSpare = spareHeight > 0.5;
  const spareTopR = showSpare ? computeSpareTopRadius(rim[0], spareHeight, spareTaper) : rim[0];
  const spareTopY = showSpare ? rim[1] + spareHeight : rim[1];

  const maxR = Math.max(
    18,
    spareTopR,
    ...samples.map(([r]) => r)
  );
  const maxY = Math.max(30, spareTopY);

  const svgW = 148;
  const svgH = 160;
  const padX = 24;
  const padTop = 18;
  const padBottom = 22;
  const cx = svgW / 2;
  const scale = Math.min((svgW - padX * 2) / (maxR * 2), (svgH - padTop - padBottom) / maxY);

  const toXRight = (r: number) => cx + r * scale;
  const toXLeft = (r: number) => cx - r * scale;
  const toY = (y: number) => svgH - padBottom - y * scale;

  const rightPts = samples.map(([r, y]) => `${toXRight(r).toFixed(1)},${toY(y).toFixed(1)}`);
  const leftPts = [...samples]
    .reverse()
    .map(([r, y]) => `${toXLeft(r).toFixed(1)},${toY(y).toFixed(1)}`);
  const vesselPoly = [...rightPts, ...leftPts].join(' ');

  const spareMarkup = showSpare
    ? `<polygon points="${toXLeft(rim[0]).toFixed(1)},${toY(rim[1]).toFixed(1)} ${toXRight(rim[0]).toFixed(1)},${toY(rim[1]).toFixed(1)} ${toXRight(spareTopR).toFixed(1)},${toY(spareTopY).toFixed(1)} ${toXLeft(spareTopR).toFixed(1)},${toY(spareTopY).toFixed(1)}" fill="rgba(166,110,40,0.12)" stroke="#A66E28" stroke-width="1.1" stroke-dasharray="3 2" />`
    : '';

  const maxDiameterMm = Math.max(...samples.map(([r]) => r)) * 2;
  const rimDiameterMm = rim[0] * 2;
  const heightMm = rim[1];

  return `
      <aside class="silhouette-card" aria-label="Vessel silhouette preview">
        <svg viewBox="0 0 ${svgW} ${svgH}" class="silhouette-svg" role="img" aria-label="Symmetrical fired vessel silhouette">
          <line x1="${cx.toFixed(1)}" y1="${padTop - 8}" x2="${cx.toFixed(1)}" y2="${svgH - padBottom + 6}" stroke="rgba(34,30,27,0.28)" stroke-width="1" stroke-dasharray="3 3" />
          <line x1="16" y1="${svgH - padBottom}" x2="${svgW - 16}" y2="${svgH - padBottom}" stroke="rgba(34,30,27,0.22)" stroke-width="1" />
          ${spareMarkup}
          <polygon points="${vesselPoly}" fill="rgba(194,89,58,0.14)" stroke="#C2593A" stroke-width="1.6" stroke-linejoin="round" />
        </svg>
        <div class="silhouette-stats">
          <div><span>Height</span><strong>${heightMm.toFixed(1)} mm</strong></div>
          <div><span>Max Ø</span><strong>${maxDiameterMm.toFixed(1)} mm</strong></div>
          <div><span>Rim Ø</span><strong>${rimDiameterMm.toFixed(1)} mm</strong></div>
        </div>
      </aside>`;
}

const DEFAULT_CHECKLIST = [
  'Coat all parting faces and vessel positive lightly with mould soap; wipe away excess suds.',
  'Assemble case walls flat on a level bench and lock every seam with Universal C-Clips.',
  'Check seam gaps and confirm slip-well collar rests centered above the rim.',
  'Weigh cool, clean water into a clean mixing bucket first.',
  'Sift dry pottery plaster evenly over the water surface over 1–2 min; slake undisturbed 2–3 min.',
  'Mix slowly to minimize entrapped air, tap bucket to release bubbles, and pour steadily.',
  'Clean tools promptly; wait for full exothermic cure (~45–60 min) before demoulding.',
];

/**
 * Generates a 100% self-contained Atelier Daylight HTML Pour Recipe with inline CSS,
 * bespoke kiln seal SVG, optional symmetrical vessel silhouette, pure-CSS interactive
 * checklist (works with JS disabled), and crisp black-on-white @media print A4 layout.
 * Contains zero external http(s):// links or remote resources.
 */
export function exportPourSheetHTML(
  sheet: PourSheet,
  options?: PourSheetHtmlOptions
): string {
  const safeName = escapeHtml(sheet.projectName);
  const safeRatio = escapeHtml(sheet.ratioLabel);
  const timestamp = escapeHtml(`${sheet.generatedAtIso.slice(0, 19).replace('T', ' ')} UTC`);
  const silhouette = buildSilhouetteSvg(options);
  const checklistItems = options?.notes && options.notes.length > 0 ? options.notes : DEFAULT_CHECKLIST;

  const rowsHtml = sheet.rows
    .map(
      (row) => `
          <tr>
            <td class="col-piece">${escapeHtml(row.name)}</td>
            <td class="num muted">${fmt(row.volumeCm3)}</td>
            <td class="num">${fmt(row.effectiveVolumeCm3)}</td>
            <td class="num plaster">${Math.round(row.plasterGrams)}</td>
            <td class="num water">${Math.round(row.waterMl)}</td>
            <td class="num total-col">${Math.round(row.totalSlurryGrams)}</td>
          </tr>`
    )
    .join('');

  const checklistHtml = checklistItems
    .map(
      (item, idx) => `
          <li>
            <label class="check-step" for="step-${idx + 1}">
              <input id="step-${idx + 1}" type="checkbox" />
              <span>${escapeHtml(item)}</span>
            </label>
          </li>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Pour Recipe — ${safeName}</title>
  <style>
    :root {
      --linen: #F6F1E9;
      --paper: #FAF7F2;
      --recessed: #EFE9DE;
      --ink: #221E1B;
      --ink-soft: #433C36;
      --muted: #6E655D;
      --border: rgba(34, 30, 27, 0.14);
      --border-strong: rgba(34, 30, 27, 0.28);
      --terracotta: #C2593A;
      --water: #3B6B8A;
      --sage: #4F7366;
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      padding: 24px 16px 40px;
      background: var(--linen);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }

    .card {
      max-width: 820px;
      margin: 0 auto;
      background: var(--paper);
      border: 1px solid var(--border-strong);
      border-radius: 16px;
      padding: 28px 28px 24px;
      box-shadow: 0 12px 30px rgba(34, 30, 27, 0.08);
    }

    .header {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 18px;
      border-bottom: 1.5px solid var(--border-strong);
    }

    .brand-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 10px;
    }

    .seal {
      width: 34px;
      height: 34px;
      color: var(--terracotta);
      flex-shrink: 0;
    }

    .eyebrow {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--terracotta);
    }

    .badge {
      display: inline-block;
      margin-left: 8px;
      padding: 2px 7px;
      border: 1px solid rgba(194, 89, 58, 0.45);
      border-radius: 5px;
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: var(--terracotta);
      background: rgba(194, 89, 58, 0.08);
    }

    h1 {
      margin: 2px 0 0;
      font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
      font-size: 28px;
      font-weight: 600;
      line-height: 1.15;
      letter-spacing: -0.02em;
      color: var(--ink);
    }

    .meta {
      margin: 8px 0 0;
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      font-size: 11.5px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    .meta strong {
      color: var(--ink);
      font-weight: 600;
    }

    .hero-grid {
      display: grid;
      grid-template-columns: ${silhouette ? '1fr 188px' : '1fr'};
      gap: 20px;
      align-items: start;
      margin-top: 20px;
    }

    .table-wrap {
      overflow-x: auto;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }

    thead th {
      padding: 10px 8px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--muted);
      border-top: 1px solid var(--border-strong);
      border-bottom: 1.5px solid var(--border-strong);
      text-align: left;
      white-space: nowrap;
    }

    thead th.num { text-align: right; }

    tbody td {
      padding: 10px 8px;
      border-bottom: 1px solid var(--border);
    }

    .col-piece {
      font-weight: 600;
      color: var(--ink);
    }

    .num {
      text-align: right;
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .muted { color: var(--muted); }
    .plaster { color: var(--terracotta); font-weight: 700; }
    .water { color: var(--water); font-weight: 700; }
    .total-col { color: var(--ink); font-weight: 600; }

    tfoot td {
      padding: 11px 8px;
      background: var(--recessed);
      border-top: 1.5px solid var(--border-strong);
      border-bottom: 1.5px solid var(--border-strong);
      font-weight: 700;
    }

    tfoot .total-label {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 14px;
    }

    .silhouette-card {
      background: var(--recessed);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px;
      text-align: center;
    }

    .silhouette-svg {
      width: 100%;
      max-width: 148px;
      height: auto;
      display: block;
      margin: 0 auto;
    }

    .silhouette-stats {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--border);
      display: grid;
      gap: 4px;
      font-size: 10.5px;
    }

    .silhouette-stats div {
      display: flex;
      justify-content: space-between;
      align-items: center;
      color: var(--muted);
    }

    .silhouette-stats strong {
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      color: var(--ink);
    }

    .checklist {
      margin-top: 22px;
      padding-top: 18px;
      border-top: 1px solid var(--border);
    }

    .checklist h2 {
      margin: 0 0 12px;
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--ink);
    }

    .checklist ul {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 8px;
    }

    .check-step {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 6px 8px;
      border-radius: 8px;
      font-size: 12.5px;
      color: var(--ink-soft);
      cursor: pointer;
    }

    .check-step:hover {
      background: rgba(34, 30, 27, 0.04);
    }

    .check-step input[type="checkbox"] {
      margin: 3px 0 0;
      width: 16px;
      height: 16px;
      flex-shrink: 0;
      accent-color: var(--sage);
      cursor: pointer;
    }

    /* Pure CSS interactive strikethrough (works even with JS disabled) */
    .check-step input[type="checkbox"]:checked + span {
      text-decoration: line-through;
      opacity: 0.52;
      color: var(--muted);
    }

    .footer {
      margin-top: 20px;
      padding-top: 12px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
      font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
      font-size: 10px;
      color: var(--muted);
    }

    @media (max-width: 680px) {
      body { padding: 12px 10px 28px; }
      .card { padding: 18px 14px; border-radius: 12px; }
      h1 { font-size: 23px; }
      .hero-grid { grid-template-columns: 1fr; }
    }

    @media print {
      @page { size: A4; margin: 14mm; }
      body { background: #FFFFFF; color: #111111; padding: 0; }
      .card {
        max-width: none;
        background: #FFFFFF;
        border: none;
        border-radius: 0;
        padding: 0;
        box-shadow: none;
      }
      .header, thead th, tfoot td, .silhouette-card, .checklist, .footer {
        border-color: #111111 !important;
      }
      tfoot td, .silhouette-card, .badge {
        background: transparent !important;
      }
      .plaster, .water, .eyebrow, .badge, .seal, .meta strong, .col-piece {
        color: #111111 !important;
      }
      .check-step:hover { background: transparent; }
    }
  </style>
</head>
<body>
  <article class="card">
    <header class="header">
      <div>
        <div class="brand-row">
          <svg class="seal" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="25" height="25" rx="6" stroke="currentColor" stroke-width="1.5" />
            <rect x="4" y="4" width="20" height="20" rx="3.5" stroke="currentColor" stroke-width="0.7" stroke-opacity="0.45" />
            <path d="M11 7.2h6M12 7.2l-.2 2.4C9.5 11 8.5 13.4 9 16c.4 2.1 1.7 3.7 2.8 4.4v1.1h4.4v-1.1c1.1-.7 2.4-2.3 2.8-4.4.5-2.6-.5-5-2.8-6.4L16 7.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M10.4 10.6c-1.7.2-2.2 1.7-1.4 3.2M17.6 10.6c1.7.2 2.2 1.7 1.4 3.2" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" />
          </svg>
          <div>
            <span class="eyebrow">SlipCast Atelier Pour Recipe</span>
            <span class="badge">BATCH · ${safeRatio}</span>
          </div>
        </div>
        <h1>${safeName}</h1>
        <p class="meta">
          Ratio <strong>${safeRatio}</strong> · Waste <strong>+${fmt(sheet.wastePercent, 0)}%</strong> · Density <strong>${fmt(sheet.plasterDensityGPerCm3, 2)} g/cm³</strong>
        </p>
      </div>
    </header>

    <section class="hero-grid">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Mould Piece</th>
              <th class="num">Net cm³</th>
              <th class="num">+Waste</th>
              <th class="num">Plaster (g)</th>
              <th class="num">Water (mL)</th>
              <th class="num">Slurry (g)</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}
          </tbody>
          <tfoot>
            <tr>
              <td class="total-label">Total Batch</td>
              <td class="num">${fmt(sheet.totals.volumeCm3)}</td>
              <td class="num">${fmt(sheet.totals.effectiveVolumeCm3)}</td>
              <td class="num plaster">${Math.round(sheet.totals.plasterGrams)} g</td>
              <td class="num water">${Math.round(sheet.totals.waterMl)} mL</td>
              <td class="num total-col">${Math.round(sheet.totals.totalSlurryGrams)} g</td>
            </tr>
          </tfoot>
        </table>
      </div>${silhouette}
    </section>

    <section class="checklist">
      <h2>Pour-Day Studio Checklist</h2>
      <ul>${checklistHtml}
      </ul>
    </section>

    <footer class="footer">
      <span>Generated ${timestamp}</span>
      <span>SlipCast Studio · Offline Recipe Card</span>
    </footer>
  </article>
</body>
</html>
`;
}
