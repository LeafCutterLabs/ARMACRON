// Dynamic Bill of Materials (BOM), GT2 Belt/Bearing Calculator, Print Schedule,
// CSV/Markdown Exporters, and Zero-Dependency PKZIP Build Pack Bundler.

import { ArmParams, PlatformBand } from './kinematics';
import { DXF_PART_LIST, DxfExportOptions, generateLinkageDXF } from './dxfExport';
import { generateCADBlueprintSVG, generateSideViewCADSVG } from './cadDrawing';
import { BoundaryPoint, FKResult } from './kinematics';

export interface BomLine {
  category: '3D Printed (PETG)' | 'Motion & Drivetrain' | 'Bearings & Shafts' | 'Fasteners' | 'Electronics';
  item: string;
  spec: string;
  qty: number | string;
  notes: string;
}

export interface BuildBOM {
  lines: BomLine[];
  beltPitchMm: number;
  recommendedGt2Belt: string;
  drivenTeeth: number;
  shoulderShaftLenMm: number;
  elbowShaftLenMm: number;
  mainBearingLabel: string;
  rodFastenerLabel: string;
}

const STANDARD_GT2_BELTS = [200, 220, 240, 260, 280, 300, 320, 340, 360, 380, 400, 420, 440, 480, 500, 560, 600];

function nearestStandardBelt(mm: number): number {
  let best = STANDARD_GT2_BELTS[0];
  let bestDiff = Infinity;
  for (const b of STANDARD_GT2_BELTS) {
    const diff = Math.abs(b - mm);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = b;
    }
  }
  return best;
}

function inferBearingName(boreMm: number): string {
  if (Math.abs(boreMm - 22.2) <= 0.6) return '608ZZ (8×22×7 mm)';
  if (Math.abs(boreMm - 16.2) <= 0.6) return '688ZZ (8×16×5 mm)';
  if (Math.abs(boreMm - 10.2) <= 0.6) return 'MR105ZZ (5×10×4 mm)';
  return `Custom Ø${boreMm.toFixed(1)} mm bearing/bushing`;
}

function inferRodFastener(boreMm: number): string {
  if (Math.abs(boreMm - 10.2) <= 0.6) return 'MR105ZZ bearing + M5 bolt';
  if (Math.abs(boreMm - 5.2) <= 0.4) return 'M5 shoulder bolt / pin + locknut';
  if (Math.abs(boreMm - 4.2) <= 0.4) return 'M4 bolt / pin + locknut';
  if (Math.abs(boreMm - 3.2) <= 0.4) return 'M3 bolt / pin + locknut';
  return `Ø${boreMm.toFixed(1)} mm pin / bushing`;
}

export function generateBuildBOM(params: ArmParams, band: PlatformBand, dxfOpts: DxfExportOptions): BuildBOM {
  // Exact GT2 belt length calculation (2 mm pitch, 20T motor pulley -> drivenTeeth)
  const driveTeeth = 20;
  const drivenTeeth = Math.max(20, Math.round(driveTeeth * params.beltRatio));
  const d1 = (driveTeeth * 2) / Math.PI;
  const d2 = (drivenTeeth * 2) / Math.PI;
  // Center-to-center distance from rear turret motors (z=58, r=-30) to shoulder pivot (z=H, r=0)
  const c2c = Math.hypot(params.H - 58, 30);
  const beltPitchMm = 2 * c2c + (Math.PI / 2) * (d1 + d2) + ((d2 - d1) ** 2) / (4 * Math.max(25, c2c));
  const stdBelt = nearestStandardBelt(beltPitchMm);
  const recommendedGt2Belt = `GT2-${stdBelt} (9 mm wide, closed-loop)`;

  const shoulderShaftLenMm = Math.ceil((params.pushrodOffset + 22) * 2 / 5) * 5; // spans ±(pushrodOffset + pulleys)
  const elbowShaftLenMm = Math.ceil((params.pushrodOffset + 10) * 2 / 5) * 5;
  const wristShaftLenMm = Math.ceil((params.pushrodOffset + 8) * 2 / 5) * 5;

  const mainBearingLabel = inferBearingName(dxfOpts.mainBoreMm);
  const rodFastenerLabel = inferRodFastener(dxfOpts.rodBoreMm);

  const lines: BomLine[] = [
    // --- 3D Printed PETG Parts ---
    { category: '3D Printed (PETG)', item: '00a · Base Plinth Plate', spec: 'Ø140 mm × 18 mm · M1 NEMA17 rear ear', qty: 1, notes: '4 walls, 35% gyroid PETG' },
    { category: '3D Printed (PETG)', item: '00b · Rotating Turret Deck', spec: 'Ø100 mm × 14 mm · Turntable mount', qty: 1, notes: '4 walls, 40% gyroid PETG' },
    { category: '3D Printed (PETG)', item: '00c · Turret Shoulder Upright Cheek', spec: `H=${params.H} mm · Integrated Post=${params.levelerPostLen} mm · 10 mm thick`, qty: 2, notes: 'Print flat; left cheek carries fixed post' },
    { category: '3D Printed (PETG)', item: '01 · Bicep Cheek (L₁ U-Yoke)', spec: `L₁=${params.L1} mm C-to-C · 5 mm thick · Bore Ø${dxfOpts.mainBoreMm} mm`, qty: 2, notes: 'Open U-yoke (14.5 mm inner gap)' },
    { category: '3D Printed (PETG)', item: '02 · Forearm (L₂) + Elbow Bellcrank', spec: `L₂=${params.L2} mm + Crank=${params.driveCrankLen} mm (${params.L2 + params.driveCrankLen} mm total)`, qty: 1, notes: '11 mm beam; bellcrank tab @ +X plane' },
    { category: '3D Printed (PETG)', item: '03 · Gold Shoulder Input Crank', spec: `C-to-C=${params.driveCrankLen} mm · 5 mm thick`, qty: 1, notes: `Coupled to M3 GT2 pulley (+${params.pushrodOffset} mm)` },
    { category: '3D Printed (PETG)', item: '04 · Gold Drive Pushrod', spec: `C-to-C=L₁=${params.L1} mm · 5 mm thick`, qty: 1, notes: `Must match L₁ exactly (+${params.pushrodOffset} mm)` },
    { category: '3D Printed (PETG)', item: '05 · Purple Torso Ground Post (Optional)', spec: `C-to-C=${params.levelerPostLen} mm · 5 mm thick`, qty: 1, notes: 'Use if not integrated into 00c cheek' },
    { category: '3D Printed (PETG)', item: '06 · Purple Elbow Floating Rocker', spec: `C-to-C=${params.levelerPostLen} mm · 5 mm thick`, qty: 1, notes: `Free-spinning idler on elbow (−${params.pushrodOffset} mm)` },
    { category: '3D Printed (PETG)', item: '07a · Purple Bicep Leveler Rod', spec: `C-to-C=L₁=${params.L1} mm · 4.5 mm thick`, qty: 1, notes: `Must match L₁ exactly (−${params.pushrodOffset} mm)` },
    { category: '3D Printed (PETG)', item: '07b · Purple Forearm Leveler Rod', spec: `C-to-C=L₂=${params.L2} mm · 4.5 mm thick`, qty: 1, notes: `Must match L₂ exactly (−${params.pushrodOffset} mm)` },
    { category: '3D Printed (PETG)', item: '08 · Hand / Always-Level Wrist + IMU Bracket', spec: `L₃=${params.L3} mm · Zₑₑ=${params.Zee} mm · Lug=${params.levelerPostLen} mm`, qty: 1, notes: '14 mm thick; mount IMU level on top' },
    { category: '3D Printed (PETG)', item: '09 · Bicep U-Yoke Bridge & Rod Shims', spec: '14.5 mm bridge + 6× spacer washers (1.5–2 mm)', qty: 1, notes: 'Keeps outboard rods clear of rubbing' },
    { category: '3D Printed (PETG)', item: 'Driven GT2 Pulleys (Shoulder / Crank / Base)', spec: `${drivenTeeth}T GT2 (9 mm belt width, ${params.beltRatio.toFixed(1)}:1 ratio)`, qty: 3, notes: 'Print 0.12–0.16 mm layer height or buy aluminum' },

    // --- Motion & Drivetrain ---
    { category: 'Motion & Drivetrain', item: 'NEMA 17 Stepper Motors', spec: `42×42×38–40 mm · ≥${params.motorTorqueNm.toFixed(2)} N·m · 1.8°`, qty: 3, notes: 'M1 Base, M2 Bicep, M3 Gold Crank' },
    { category: 'Motion & Drivetrain', item: 'GT2 20T Aluminum Drive Pulleys', spec: '20-tooth · 5 mm bore · 10 mm wide (for 9 mm belt)', qty: 3, notes: 'Mounted on NEMA 17 shafts' },
    { category: 'Motion & Drivetrain', item: 'GT2 9 mm Closed-Loop Timing Belts (M2 & M3)', spec: `${recommendedGt2Belt} (calc ${beltPitchMm.toFixed(0)} mm)`, qty: 2, notes: '9 mm width over 6 mm reduces stretch' },
    { category: 'Motion & Drivetrain', item: 'GT2 9 mm Closed-Loop Belt (Base M1)', spec: 'GT2-300 to GT2-360 (9 mm wide)', qty: 1, notes: 'Match to rear M1 center distance (78 mm)' },

    // --- Bearings & Shafts ---
    { category: 'Bearings & Shafts', item: 'Base Turntable Bearing', spec: '6810-2RS (50×65×7 mm) or 51105 Thrust Bearing', qty: 1, notes: 'Wide base footprint eliminates turret wobble' },
    { category: 'Bearings & Shafts', item: 'Main Pivot Straddle Bearings', spec: mainBearingLabel, qty: 10, notes: '2× Shoulder cheeks, 2× Bicep, 2× Crank, 2× Elbow, 2× Wrist/Idler' },
    { category: 'Bearings & Shafts', item: 'Shoulder Main Shaft', spec: `Ø8 mm precision steel rod × ${shoulderShaftLenMm} mm`, qty: 1, notes: `Spans ±${params.pushrodOffset} mm pushrods + pulleys` },
    { category: 'Bearings & Shafts', item: 'Elbow & Wrist Pivot Shafts', spec: `Ø8 mm steel rod · ${elbowShaftLenMm} mm (E) & ${wristShaftLenMm} mm (W)`, qty: 2, notes: 'Retain with shaft collars or M8 locknuts' },

    // --- Fasteners ---
    { category: 'Fasteners', item: 'Parallel Pushrod Pivot Pins / Bolts', spec: `${rodFastenerLabel} · 16–20 mm long`, qty: 6, notes: 'C₁, C₂ (Gold) + V₀, V₁, V₂ (Purple) + spare' },
    { category: 'Fasteners', item: 'NEMA 17 Mounting Screws', spec: 'M3 × 8–10 mm socket head cap screws', qty: 12, notes: '4 per stepper motor' },
    { category: 'Fasteners', item: 'Frame & U-Yoke Hardware Pack', spec: 'M3×25 (bridge), M4×20 (turret), M5×20 (base) + locknuts', qty: '1 set', notes: 'Nylock nuts prevent joint loosening' },

    // --- Electronics ---
    { category: 'Electronics', item: '3D Printer Controller Board + Drivers', spec: 'Klipper (manual_stepper) or GRBL + 3× TMC2209', qty: 1, notes: '16× microstepping recommended' },
    { category: 'Electronics', item: 'Head Orientation IMU Module', spec: 'BNO085 / ICM-42688 / MPU-6050 (I2C/SPI)', qty: 1, notes: 'Mounts flat on top of 08 Hand Bracket' },
    { category: 'Electronics', item: 'Homing Limit Switches + 24V PSU', spec: '3× microswitches (θ₁, θ₂, θ₃) + 24V 5A PSU', qty: 1, notes: `Enforce γ ∈ [${params.elbowMinDeg}°, ${params.elbowMaxDeg}°] in firmware` },
  ];

  // Suppress unused warning on band while keeping it for future notes
  void band;

  return {
    lines,
    beltPitchMm,
    recommendedGt2Belt,
    drivenTeeth,
    shoulderShaftLenMm,
    elbowShaftLenMm,
    mainBearingLabel,
    rodFastenerLabel,
  };
}

export function renderBOMHtml(bom: BuildBOM, params: ArmParams, band: PlatformBand): string {
  const categories = Array.from(new Set(bom.lines.map((l) => l.category)));
  const sections = categories
    .map((cat) => {
      const rows = bom.lines
        .filter((l) => l.category === cat)
        .map(
          (l) => `
          <tr>
            <td class="bom-item">${l.item}</td>
            <td class="bom-spec">${l.spec}</td>
            <td class="bom-qty">${l.qty}</td>
            <td class="bom-note">${l.notes}</td>
          </tr>`
        )
        .join('');
      return `
        <div class="bom-section">
          <h4>${cat}</h4>
          <table class="bom-table">
            <thead>
              <tr><th>Component</th><th>Specification</th><th>Qty</th><th>Build Notes</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    })
    .join('');

  return `
    <div class="bom-view">
      <div class="bom-summary-strip">
        <div class="bom-kpi"><span>Linkage Geometry</span><strong>L₁=${params.L1} · L₂=${params.L2} · H=${params.H} mm</strong></div>
        <div class="bom-kpi"><span>GT2 Reduction</span><strong>20T → ${bom.drivenTeeth}T (${params.beltRatio.toFixed(1)}:1)</strong></div>
        <div class="bom-kpi"><span>Calc. Belt (M2/M3)</span><strong>${bom.recommendedGt2Belt}</strong></div>
        <div class="bom-kpi"><span>Platform Band @ Zₚ=${params.Zplatform}</span><strong>${band.valid ? `${band.usableDepth.toFixed(1)} mm (${band.rMin.toFixed(0)}–${band.rMax.toFixed(0)})` : 'N/A'}</strong></div>
      </div>
      ${sections}
    </div>
  `;
}

export function generateBOMCsv(bom: BuildBOM): string {
  const escCsv = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const header = ['Category', 'Component', 'Specification', 'Qty', 'Notes'].map(escCsv).join(',');
  const rows = bom.lines.map((l) => [l.category, l.item, l.spec, l.qty, l.notes].map(escCsv).join(','));
  return [header, ...rows].join('\r\n') + '\r\n';
}

export function generateBuildGuideMarkdown(
  params: ArmParams,
  band: PlatformBand,
  dxfOpts: DxfExportOptions,
  bom: BuildBOM
): string {
  const lines: string[] = [
    `# Parallelogram Desktop Robot Arm — Complete CAD & Build Pack`,
    ``,
    `## 1. Active Parametric Dimensions (mm)`,
    `- **Bicep (Lower Arm) \`L1\`:** ${params.L1} mm`,
    `- **Forearm \`L2\`:** ${params.L2} mm`,
    `- **Shoulder Pivot Height \`H\`:** ${params.H} mm`,
    `- **Hand Horizontal Offset \`L3\`:** ${params.L3} mm`,
    `- **Hand Tool Drop \`Zee\`:** ${params.Zee} mm`,
    `- **Raised Work Platform \`Zplatform\`:** ${params.Zplatform} mm`,
    `- **Gold Drive Crank / Elbow Bellcrank:** ${params.driveCrankLen} mm`,
    `- **Purple Leveler Ground Post / Elbow Rocker / Wrist Lug:** ${params.levelerPostLen} mm`,
    `- **Outboard Pushrod Plane Offset:** ±${params.pushrodOffset} mm`,
    `- **Included Elbow Angle Limits (\`γ = 180° - (θ₂ - θ₃)\`):** ${params.elbowMinDeg}° (flat fold) to ${params.elbowMaxDeg}° (max extension)`,
    `- **Raised Platform Reach Band:** ${band.valid ? `${band.rMin.toFixed(1)}–${band.rMax.toFixed(1)} mm (${band.usableDepth.toFixed(1)} mm usable depth)` : 'None'}`,
    ``,
    `## 2. DXF Import & Extrusion Guide (1:1 Millimeters)`,
    `All files in \`dxf/\` are AutoCAD R12 (\`AC1009\`) millimeter DXFs (\`$INSUNITS = 4\`) with clean layers:`,
    `- \`OUTLINE\`: Watertight outer profile (LINE + ARC) ready to extrude`,
    `- \`BORES\`: True circular pivot/mounting bores (Main=${dxfOpts.mainBoreMm} mm, Rod=${dxfOpts.rodBoreMm} mm, Tool=${dxfOpts.toolBoreMm} mm)`,
    `- \`CENTERLINES\` & \`LABELS\`: Reference geometry (hide before extruding in Fusion 360 / Onshape / FreeCAD)`,
    ``,
    `| DXF File | Qty | Extrude Thickness | Category |`,
    `| --- | ---: | ---: | --- |`,
    ...DXF_PART_LIST.filter((p) => p.id !== 'all').map(
      (p) => `| \`dxf/${p.fileSlug}.dxf\` | ${p.qty} | ${p.extrudeMm} mm | ${p.category} |`
    ),
    ``,
    `## 3. Lateral Stacking Order (Zero-Collision 20° Flat-Fold)`,
    `- \`X = -${Math.max(28, params.pushrodOffset + 10)} mm\`: Motor 2 GT2 Pulley (drives Blue Bicep)`,
    `- \`X = -${params.pushrodOffset} mm\`: Purple Passive Wrist Leveler (Fixed Ground Post → Lower Rod → Elbow Idler → Upper Rod → Wrist Lug)`,
    `- \`X = -9.5 mm\`: Blue Bicep Left Cheek (5 mm thick)`,
    `- \`X = 0.0 mm\`: Blue Forearm Center Beam (11 mm wide — tucks cleanly inside Bicep U-yoke!)`,
    `- \`X = +9.5 mm\`: Blue Bicep Right Cheek (5 mm thick)`,
    `- \`X = +${params.pushrodOffset} mm\`: Gold Active Forearm Driver (Motor 3 Input Crank → Drive Pushrod → Forearm Elbow Bellcrank)`,
    `- \`X = +${Math.max(28, params.pushrodOffset + 10)} mm\`: Motor 3 GT2 Pulley (drives Gold Shoulder Crank)`,
    ``,
    `## 4. Firmware Safety Clamp (Klipper / GRBL)`,
    `- Always enforce **included elbow angle** \`γ = 180° - (θ₂ - θ₃) ∈ [${params.elbowMinDeg}°, ${params.elbowMaxDeg}°]\`, which equals \`(θ₂ - θ₃) ∈ [${180 - params.elbowMaxDeg}°, ${180 - params.elbowMinDeg}°]\`.`,
    ``,
    `## 5. Complete Bill of Materials`,
    `| Category | Component | Specification | Qty | Notes |`,
    `| --- | --- | --- | ---: | --- |`,
    ...bom.lines.map((l) => `| ${l.category} | ${l.item} | ${l.spec} | ${l.qty} | ${l.notes} |`),
    ``,
  ];
  return lines.join('\n');
}

// ============================================================================
// Zero-Dependency Standard PKZIP (STORE / Method 0) Packager
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipBlob(entries: Array<{ name: string; content: string }>): Blob {
  const enc = new TextEncoder();
  const localParts: Uint8Array<ArrayBuffer>[] = [];
  const centralParts: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name) as Uint8Array<ArrayBuffer>;
    const dataBytes = enc.encode(entry.content) as Uint8Array<ArrayBuffer>;
    const crc = crc32(dataBytes);

    // Local File Header (30 bytes + name)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // method 0 = STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, dataBytes);

    // Central Directory Header (46 bytes + name)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    centralParts.push(ch);
    offset += lh.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((acc, a) => acc + a.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

export function generateFullBuildPackZip(
  params: ArmParams,
  band: PlatformBand,
  boundary: BoundaryPoint[],
  fk: FKResult,
  dxfOpts: DxfExportOptions
): Blob {
  const bom = generateBuildBOM(params, band, dxfOpts);
  const files: Array<{ name: string; content: string }> = [];

  // 1. All individual DXF files + nested All-Parts DXF
  for (const part of DXF_PART_LIST) {
    files.push({
      name: `dxf/${part.fileSlug}.dxf`,
      content: generateLinkageDXF(params, part.id, dxfOpts),
    });
  }

  // 2. Dimensioned SVG Engineering Blueprints
  files.push({
    name: 'drawings/side-view-reference.svg',
    content: generateSideViewCADSVG(params, band, boundary),
  });
  files.push({
    name: 'drawings/side-view-live-pose.svg',
    content: generateSideViewCADSVG(params, band, boundary, fk),
  });
  files.push({
    name: 'drawings/4-view-part-sheet.svg',
    content: generateCADBlueprintSVG(params, band),
  });

  // 3. BOM CSV & Complete Markdown Build Guide
  files.push({
    name: 'BOM-and-Hardware-Schedule.csv',
    content: generateBOMCsv(bom),
  });
  files.push({
    name: 'BUILD-GUIDE.md',
    content: generateBuildGuideMarkdown(params, band, dxfOpts, bom),
  });

  return buildZipBlob(files);
}
