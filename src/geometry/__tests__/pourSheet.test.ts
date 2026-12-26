import { describe, expect, it } from 'vitest';
import {
  calculatePourSheet,
  exportPourSheetHTML,
  formatPourSheetJson,
  formatPourSheetMarkdown,
} from '../pourSheet';
import { PROFILE_PRESETS } from '../spline';
import { createDefaultProjectState } from '../../state/useProjectStore';

describe('pour sheet plaster/water calculator', () => {
  it('computes exact weights and volumes for 100:70 + 10% waste', () => {
    // 1,000,000 mm³ = 1,000 cm³ net -> 1,100 cm³ with 10% waste
    const sheet = calculatePourSheet(
      [{ id: 'p1', name: 'Wall Piece 1', role: 'wall', volumeMm3: 1_000_000 }],
      {
        plasterParts: 100,
        waterParts: 70,
        wastePercent: 10,
        plasterDensityGPerCm3: 2.65,
      },
      'Test Vase'
    );

    const row = sheet.rows[0];
    const expectedPlaster = 1100 / (1 / 2.65 + 0.7);
    const expectedWater = expectedPlaster * 0.7;

    expect(row.volumeCm3).toBeCloseTo(1000, 6);
    expect(row.effectiveVolumeCm3).toBeCloseTo(1100, 6);
    expect(row.plasterGrams).toBeCloseTo(expectedPlaster, 6);
    expect(row.waterMl).toBeCloseTo(expectedWater, 6);
    expect(row.totalSlurryGrams).toBeCloseTo(expectedPlaster + expectedWater, 6);
  });

  it('supports custom ratios and sums multi-piece totals accurately', () => {
    const sheet = calculatePourSheet(
      [
        { id: 'b', name: 'Mould Base', role: 'base', volumeMm3: 250_000 },
        { id: 'w1', name: 'Wall Piece 1', role: 'wall', volumeMm3: 400_000 },
        { id: 'w2', name: 'Wall Piece 2', role: 'wall', volumeMm3: 400_000 },
        { id: 'w3', name: 'Wall Piece 3', role: 'wall', volumeMm3: 400_000 },
      ],
      {
        plasterParts: 100,
        waterParts: 65,
        wastePercent: 0,
        plasterDensityGPerCm3: 2.65,
      },
      'Custom Ratio Set'
    );

    expect(sheet.ratioLabel).toBe('100:65');
    const sumPlaster = sheet.rows.reduce((s, r) => s + r.plasterGrams, 0);
    const sumWater = sheet.rows.reduce((s, r) => s + r.waterMl, 0);
    const sumVol = sheet.rows.reduce((s, r) => s + r.volumeCm3, 0);

    expect(sheet.totals.plasterGrams).toBeCloseTo(sumPlaster, 6);
    expect(sheet.totals.waterMl).toBeCloseTo(sumWater, 6);
    expect(sheet.totals.volumeCm3).toBeCloseTo(sumVol, 6);
  });

  it('formats printable Markdown and valid JSON outputs', () => {
    const sheet = calculatePourSheet(
      [{ id: 'w1', name: 'Wall Piece 1', role: 'wall', volumeMm3: 500_000 }],
      {
        plasterParts: 100,
        waterParts: 70,
        wastePercent: 10,
        plasterDensityGPerCm3: 2.65,
      },
      'Studio Mug'
    );

    const md = formatPourSheetMarkdown(sheet);
    expect(md).toContain('# Pour Sheet — Studio Mug');
    expect(md).toContain('100:70');
    expect(md).toContain('Wall Piece 1');
    expect(md).toContain('TOTAL');

    const parsed = JSON.parse(formatPourSheetJson(sheet));
    expect(parsed.projectName).toBe('Studio Mug');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.totals.plasterGrams).toBeCloseTo(sheet.totals.plasterGrams, 6);
  });

  it('exports a self-contained Atelier HTML Pour Recipe with zero external URLs and escaped strings', () => {
    const sheet = calculatePourSheet(
      [
        { id: 'b', name: 'Mould Base', role: 'base', volumeMm3: 320_000 },
        { id: 'w1', name: 'Wall Piece A | Left', role: 'wall', volumeMm3: 680_000 },
      ],
      {
        plasterParts: 100,
        waterParts: 70,
        wastePercent: 10,
        plasterDensityGPerCm3: 2.65,
      },
      'Studio <script>alert(1)</script> & Cup'
    );

    const html = exportPourSheetHTML(sheet, {
      isLathe: true,
      profilePoints: PROFILE_PRESETS[0].points,
      mould: createDefaultProjectState().mould,
    });

    // Valid standalone HTML5 structure
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html.trim().endsWith('</html>')).toBe(true);
    expect(html).toContain('<table>');
    expect(html).toContain('</table>');

    // Escapes user-supplied strings safely
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('Studio &lt;script&gt;alert(1)&lt;/script&gt; &amp; Cup');

    // Zero external http(s):// links (100% offline-first)
    expect(html).not.toMatch(/https?:\/\//i);

    // Contains required piece names & rounded weights
    expect(html).toContain('Mould Base');
    expect(html).toContain('Wall Piece A | Left');
    expect(html).toContain(`${Math.round(sheet.totals.plasterGrams)} g`);
    expect(html).toContain(`${Math.round(sheet.totals.waterMl)} mL`);
    expect(html).toContain(`${Math.round(sheet.totals.totalSlurryGrams)} g`);

    // Atelier Daylight palette, kiln seal, vessel silhouette SVG, pure-CSS checklist, A4 print CSS
    expect(html).toContain('#F6F1E9');
    expect(html).toContain('#221E1B');
    expect(html).toContain('#C2593A');
    expect(html).toContain('class="silhouette-svg"');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('input[type="checkbox"]:checked + span');
    expect(html).toContain('text-decoration: line-through');
    expect(html).toContain('@page { size: A4; margin: 14mm; }');
  });
});
