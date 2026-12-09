// True 1:1 Millimeter AutoCAD R12 (AC1009) DXF Exporter — Complete Parallelogram Robot Arm
// Covers EVERY structural plate & linkage needed to build the arm (Base, Turret Deck, Shoulder Cheeks,
// Bicep Cheeks, Forearm + Bellcrank, Gold & Purple Linkages, Hand/IMU Bracket, and Bridge/Shims).
// Watertight LINE + ARC + CIRCLE profiles on clean CAD layers (OUTLINE, BORES, CENTERLINES, LABELS).

import type { ArmParams } from './kinematics';

export type DxfPartId =
  | 'all'
  | 'basePlinth'
  | 'turretDeck'
  | 'shoulderCheek'
  | 'bicep'
  | 'forearm'
  | 'goldCrank'
  | 'goldRod'
  | 'purplePost'
  | 'purpleRocker'
  | 'purpleRodLower'
  | 'purpleRodUpper'
  | 'handBracket'
  | 'bridgeAndShims';

export interface DxfExportOptions {
  mainBoreMm: number; // Main pivot bore diameter (e.g. 16.2 mm for 688ZZ, 22.2 mm for 608ZZ, 8.2 mm shaft)
  rodBoreMm: number;  // Pushrod/leveler pin bore diameter (e.g. 5.2 mm for M5, 10.2 mm for MR105)
  toolBoreMm: number; // Tool tip mount bore diameter (e.g. 6.2 mm)
}

export const DEFAULT_DXF_OPTIONS: DxfExportOptions = {
  mainBoreMm: 16.2, // 688ZZ (8x16x5) + 0.2 mm PETG clearance
  rodBoreMm: 5.2,   // M5 bolt/pin + 0.2 mm PETG clearance
  toolBoreMm: 6.2,
};

export interface DxfPartMeta {
  id: DxfPartId;
  label: string;
  fileSlug: string;
  qty: number;
  extrudeMm: number;
  category: 'Base & Turret' | 'Main Skeleton' | 'Gold Drive (+X)' | 'Purple Leveler (−X)' | 'Hardware';
}

export const DXF_PART_LIST: DxfPartMeta[] = [
  { id: 'all', label: 'All Components (Complete Nested Sheet)', fileSlug: '00-all-parts-nested', qty: 1, extrudeMm: 0, category: 'Base & Turret' },
  { id: 'basePlinth', label: '00a · Base Plinth Plate (NEMA 17 M1 + Turntable)', fileSlug: '00a-base-plinth-plate', qty: 1, extrudeMm: 18, category: 'Base & Turret' },
  { id: 'turretDeck', label: '00b · Rotating Turret Deck (M2/M3 Mounts)', fileSlug: '00b-turret-deck-plate', qty: 1, extrudeMm: 14, category: 'Base & Turret' },
  { id: 'shoulderCheek', label: '00c · Turret Shoulder Upright Cheek (Print ×2)', fileSlug: '00c-turret-shoulder-cheek', qty: 2, extrudeMm: 10, category: 'Base & Turret' },
  { id: 'bicep', label: '01 · Bicep Cheek L₁ (U-Yoke, Print ×2)', fileSlug: '01-bicep-cheek-L1', qty: 2, extrudeMm: 5, category: 'Main Skeleton' },
  { id: 'forearm', label: '02 · Forearm L₂ + Elbow Bellcrank', fileSlug: '02-forearm-L2-bellcrank', qty: 1, extrudeMm: 11, category: 'Main Skeleton' },
  { id: 'goldCrank', label: '03 · Gold Shoulder Input Crank (M3)', fileSlug: '03-gold-shoulder-crank', qty: 1, extrudeMm: 5, category: 'Gold Drive (+X)' },
  { id: 'goldRod', label: '04 · Gold Drive Pushrod (= L₁)', fileSlug: '04-gold-drive-pushrod', qty: 1, extrudeMm: 5, category: 'Gold Drive (+X)' },
  { id: 'purplePost', label: '05 · Purple Torso Ground Post (Optional Add-On)', fileSlug: '05-purple-torso-post', qty: 1, extrudeMm: 5, category: 'Purple Leveler (−X)' },
  { id: 'purpleRocker', label: '06 · Purple Elbow Floating Rocker (Idler)', fileSlug: '06-purple-elbow-rocker', qty: 1, extrudeMm: 5, category: 'Purple Leveler (−X)' },
  { id: 'purpleRodLower', label: '07a · Purple Bicep Leveler Rod (= L₁)', fileSlug: '07a-purple-bicep-rod', qty: 1, extrudeMm: 4.5, category: 'Purple Leveler (−X)' },
  { id: 'purpleRodUpper', label: '07b · Purple Forearm Leveler Rod (= L₂)', fileSlug: '07b-purple-forearm-rod', qty: 1, extrudeMm: 4.5, category: 'Purple Leveler (−X)' },
  { id: 'handBracket', label: '08 · Hand / Always-Level Wrist + IMU Bracket', fileSlug: '08-hand-wrist-imu-bracket', qty: 1, extrudeMm: 14, category: 'Main Skeleton' },
  { id: 'bridgeAndShims', label: '09 · Bicep U-Yoke Bridge + Spacer Shims', fileSlug: '09-u-yoke-bridge-and-shims', qty: 1, extrudeMm: 14.5, category: 'Hardware' },
];

// ============================================================================
// Low-level R12 ASCII DXF Writer (Millimeters, $INSUNITS = 4)
// ============================================================================

class DxfWriter {
  private entities: string[] = [];

  private n(v: number): string {
    const clean = Math.abs(v) < 1e-9 ? 0 : v;
    return clean.toFixed(4);
  }

  private normDeg(deg: number): number {
    let a = deg % 360;
    if (a < 0) a += 360;
    return a;
  }

  public addLine(layer: string, x1: number, y1: number, x2: number, y2: number) {
    if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return;
    this.entities.push(
      ['0', 'LINE', '8', layer, '10', this.n(x1), '20', this.n(y1), '30', '0.0', '11', this.n(x2), '21', this.n(y2), '31', '0.0'].join('\n')
    );
  }

  public addCircle(layer: string, cx: number, cy: number, r: number) {
    if (r <= 1e-5) return;
    this.entities.push(
      ['0', 'CIRCLE', '8', layer, '10', this.n(cx), '20', this.n(cy), '30', '0.0', '40', this.n(r)].join('\n')
    );
  }

  public addArc(layer: string, cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
    if (r <= 1e-5) return;
    this.entities.push(
      [
        '0',
        'ARC',
        '8',
        layer,
        '10',
        this.n(cx),
        '20',
        this.n(cy),
        '30',
        '0.0',
        '40',
        this.n(r),
        '50',
        this.n(this.normDeg(startDeg)),
        '51',
        this.n(this.normDeg(endDeg)),
      ].join('\n')
    );
  }

  public addRect(layer: string, x: number, y: number, w: number, h: number) {
    this.addLine(layer, x, y, x + w, y);
    this.addLine(layer, x + w, y, x + w, y + h);
    this.addLine(layer, x + w, y + h, x, y + h);
    this.addLine(layer, x, y + h, x, y);
  }

  public addRoundedRect(layer: string, x: number, y: number, w: number, h: number, r: number) {
    const cr = Math.min(r, w / 2 - 0.1, h / 2 - 0.1);
    if (cr <= 0.1) {
      this.addRect(layer, x, y, w, h);
      return;
    }
    this.addLine(layer, x + cr, y, x + w - cr, y);
    this.addArc(layer, x + w - cr, y + cr, cr, 270, 360);
    this.addLine(layer, x + w, y + cr, x + w, y + h - cr);
    this.addArc(layer, x + w - cr, y + h - cr, cr, 0, 90);
    this.addLine(layer, x + w - cr, y + h, x + cr, y + h);
    this.addArc(layer, x + cr, y + h - cr, cr, 90, 180);
    this.addLine(layer, x, y + h - cr, x, y + cr);
    this.addArc(layer, x + cr, y + cr, cr, 180, 270);
  }

  public addText(layer: string, x: number, y: number, height: number, text: string) {
    this.entities.push(
      ['0', 'TEXT', '8', layer, '10', this.n(x), '20', this.n(y), '30', '0.0', '40', this.n(height), '1', text].join('\n')
    );
  }

  public addCrosshair(cx: number, cy: number, size: number) {
    this.addLine('CENTERLINES', cx - size, cy, cx + size, cy);
    this.addLine('CENTERLINES', cx, cy - size, cx, cy + size);
  }

  // Standard NEMA 17 face mounting pattern (31.0 mm M3 bolt square + 22.2 mm pilot bore)
  public addNema17Pattern(cx: number, cy: number) {
    const half = 15.5; // 31.0 / 2
    this.addCircle('BORES', cx, cy, 11.1); // 22.2 mm pilot boss clearance
    this.addCrosshair(cx, cy, 18);
    for (const dx of [-half, half]) {
      for (const dy of [-half, half]) {
        this.addCircle('BORES', cx + dx, cy + dy, 1.65); // M3 clearance (3.3 mm)
      }
    }
  }

  public addHorizontalStadium(ox: number, oy: number, length: number, radius: number) {
    const x1 = ox;
    const x2 = ox + length;
    this.addArc('OUTLINE', x1, oy, radius, 90, 270);
    this.addLine('OUTLINE', x1, oy - radius, x2, oy - radius);
    this.addArc('OUTLINE', x2, oy, radius, 270, 90);
    this.addLine('OUTLINE', x2, oy + radius, x1, oy + radius);
    this.addLine('CENTERLINES', x1 - radius - 4, oy, x2 + radius + 4, oy);
  }

  public build(): string {
    const layerDef = (name: string, color: number) =>
      ['0', 'LAYER', '2', name, '70', '0', '62', String(color), '6', 'CONTINUOUS'].join('\n');

    const header = [
      '0', 'SECTION', '2', 'HEADER',
      '9', '$ACADVER', '1', 'AC1009',
      '9', '$INSUNITS', '70', '4',
      '9', '$MEASUREMENT', '70', '1',
      '0', 'ENDSEC',
    ].join('\n');

    const tables = [
      '0', 'SECTION', '2', 'TABLES',
      '0', 'TABLE', '2', 'LAYER', '70', '4',
      layerDef('OUTLINE', 7),
      layerDef('BORES', 1),
      layerDef('CENTERLINES', 4),
      layerDef('LABELS', 3),
      '0', 'ENDTAB',
      '0', 'ENDSEC',
    ].join('\n');

    const body = ['0', 'SECTION', '2', 'ENTITIES', ...this.entities, '0', 'ENDSEC', '0', 'EOF'].join('\n');
    return `${header}\n${tables}\n${body}\n`;
  }
}

// ============================================================================
// Component Geometry Builders (True 1:1 Millimeters)
// ============================================================================

// 00a: Stationary Base Plinth Plate (Ø140 mm main circle + rear Motor 1 NEMA 17 ear + 51105/6810 bearing pocket)
function drawBasePlinth(dxf: DxfWriter, ox: number, oy: number) {
  const baseR = 70;
  // Circular main base outline + rear rectangular NEMA 17 motor extension ear
  dxf.addCircle('OUTLINE', ox, oy, baseR);
  // Center turntable bearing raceway reference (6810: 50x65x7 or 51105: 25x42x11)
  dxf.addCircle('BORES', ox, oy, 25.1); // 50.2 mm inner turntable bore
  dxf.addCircle('CENTERLINES', ox, oy, 32.6); // 65.2 mm 6810 OD reference pocket
  dxf.addCrosshair(ox, oy, baseR + 6);

  // 4× M5 desk hold-down mounting holes on Ø124 mm bolt circle
  for (let i = 0; i < 4; i++) {
    const a = ((45 + i * 90) * Math.PI) / 180;
    dxf.addCircle('BORES', ox + Math.cos(a) * 62, oy + Math.sin(a) * 62, 2.65);
  }

  // FRONT NEMA 17 Motor 1 mount pad (at Y = +74 mm front, tucked under the 50 mm raised platform!)
  dxf.addRoundedRect('OUTLINE', ox - 25, oy + 49, 50, 48, 5);
  dxf.addNema17Pattern(ox, oy + 74);

  dxf.addText('LABELS', ox - baseR, oy - baseR - 8, 3.8, '00A BASE PLINTH PLATE (OD=140mm, 6810/51105 BEARING + FRONT UNDER-PLATFORM NEMA17 M1, EXTRUDE 18mm)');
}

// 00b: Rotating Turret Deck Plate (Ø100 mm deck with dual cheek mount slots & rear M2/M3 motor mounts)
function drawTurretDeck(dxf: DxfWriter, ox: number, oy: number, p: ArmParams) {
  const deckR = 50;
  dxf.addCircle('OUTLINE', ox, oy, deckR);
  dxf.addCircle('BORES', ox, oy, 12.6); // 25.2 mm center cable pass-through / shaft bore
  dxf.addCrosshair(ox, oy, deckR + 5);

  // 6× M4 bolt circle (Ø78 mm) to bolt to turntable bearing ring
  for (let i = 0; i < 6; i++) {
    const a = ((i * 60) * Math.PI) / 180;
    dxf.addCircle('BORES', ox + Math.cos(a) * 39, oy + Math.sin(a) * 39, 2.1);
  }

  // Cheek upright mounting holes at X = ±19 mm (2× M4 per cheek)
  for (const cx of [-19, 19]) {
    dxf.addRect('CENTERLINES', ox + cx - 5, oy - 15, 10, 30);
    dxf.addCircle('BORES', ox + cx, oy - 10, 2.1);
    dxf.addCircle('BORES', ox + cx, oy + 10, 2.1);
  }

  // Rear motor bracket footprint markers (M2 left @ -28, M3 right @ +28, rear Y = -30)
  const mOff = Math.max(28, p.pushrodOffset + 10);
  dxf.addRect('CENTERLINES', ox - mOff - 14, oy - 48, 28, 36);
  dxf.addRect('CENTERLINES', ox + mOff - 14, oy - 48, 28, 36);

  dxf.addText('LABELS', ox - deckR, oy + deckR + 5, 3.8, `00B TURRET DECK PLATE (OD=100mm, CHEEKS @ +-19mm, M2/M3 @ +-${mOff}mm, EXTRUDE 14mm)`);
}

// 00c: Turret Shoulder Upright Cheek (Height from deck Z=40 up to Shoulder Pivot H + integrated Purple Ground Post!)
function drawShoulderCheek(dxf: DxfWriter, ox: number, oy: number, p: ArmParams, opts: DxfExportOptions) {
  // Origin (ox, oy) = Shoulder Pivot S (Z = H)
  // Base of cheek sits at y = -(H - 40) (turret deck top at Z=40 mm)
  const deckDrop = Math.max(32, p.H - 40);
  const mainR = opts.mainBoreMm / 2;
  const rodR = opts.rodBoreMm / 2;
  const topR = Math.max(mainR + 6, 15);
  const baseHalfW = 24;
  const postH = p.levelerPostLen;
  const postCapR = Math.max(rodR + 4.5, 8);

  // Main upright cheek body: flat base at y=-deckDrop (width 48 mm) tapering cleanly up to Shoulder boss + vertical Purple Post lug!
  // Watertight CCW outline:
  dxf.addLine('OUTLINE', ox - baseHalfW, oy - deckDrop, ox + baseHalfW, oy - deckDrop);
  dxf.addLine('OUTLINE', ox + baseHalfW, oy - deckDrop, ox + topR, oy);
  dxf.addLine('OUTLINE', ox + topR, oy, ox + postCapR, oy + postH);
  dxf.addArc('OUTLINE', ox, oy + postH, postCapR, 0, 180);
  dxf.addLine('OUTLINE', ox - postCapR, oy + postH, ox - topR, oy);
  dxf.addLine('OUTLINE', ox - topR, oy, ox - baseHalfW, oy - deckDrop);

  // Shoulder main bearing bore at (ox, oy)
  dxf.addCircle('BORES', ox, oy, mainR);
  dxf.addCrosshair(ox, oy, topR + 3);

  // Fixed Purple Torso Ground Post pin bore straight above Shoulder at (ox, oy + levelerPostLen)
  dxf.addCircle('BORES', ox, oy + postH, rodR);
  dxf.addCrosshair(ox, oy + postH, postCapR + 3);

  // Vertical reference centerline
  dxf.addLine('CENTERLINES', ox, oy - deckDrop - 4, ox, oy + postH + postCapR + 4);

  // 2× M4 base bolt holes for bolting to turret deck (or 90° gusset flange)
  dxf.addCircle('BORES', ox - 12, oy - deckDrop + 8, 2.1);
  dxf.addCircle('BORES', ox + 12, oy - deckDrop + 8, 2.1);

  dxf.addText(
    'LABELS',
    ox - baseHalfW,
    oy + postH + postCapR + 5,
    3.5,
    `00C TURRET SHOULDER CHEEK (DECK->SHOULDER=${deckDrop}mm FOR H=${p.H}mm, INTEGRATED POST=${postH}mm, PRINT QTY 2, EXTRUDE 10mm)`
  );
}

// 01: Bicep Side Cheek L1 (Print Qty 2 for Open U-Yoke)
function drawBicepCheek(dxf: DxfWriter, ox: number, oy: number, p: ArmParams, opts: DxfExportOptions) {
  const mainR = opts.mainBoreMm / 2;
  const bossR = Math.max(mainR + 4.5, 11.5);
  dxf.addHorizontalStadium(ox, oy, p.L1, bossR);

  dxf.addCircle('BORES', ox, oy, mainR);
  dxf.addCrosshair(ox, oy, bossR + 2);
  dxf.addCircle('BORES', ox + p.L1, oy, mainR);
  dxf.addCrosshair(ox + p.L1, oy, bossR + 2);

  // Two M3 bridge bolt holes near shoulder end (0..30 mm) — keeps elbow end open for 20 deg flat fold!
  if (p.L1 >= 75) {
    const bx = ox + Math.min(28, bossR + 10);
    const byOff = Math.max(4, bossR - 5.2);
    dxf.addCircle('BORES', bx, oy + byOff, 1.65);
    dxf.addCircle('BORES', bx, oy - byOff, 1.65);
  }

  dxf.addText('LABELS', ox, oy + bossR + 4, 3.5, `01 BICEP CHEEK (L1=${p.L1}mm C-to-C, PRINT QTY 2, BORE=${opts.mainBoreMm}mm, EXTRUDE 5mm)`);
}

// 02: Forearm L2 + Integral Elbow Bellcrank (collinear at 0° or watertight angled dogleg at driveCrankAngleDeg)
function drawForearmWithBellcrank(dxf: DxfWriter, ox: number, oy: number, p: ArmParams, opts: DxfExportOptions) {
  const mainR = opts.mainBoreMm / 2;
  const rodR = opts.rodBoreMm / 2;
  const bossR = Math.max(mainR + 4.0, 10.5);
  const deltaDeg = p.driveCrankAngleDeg || 0;
  const deltaRad = (deltaDeg * Math.PI) / 180;

  let pinX = ox - p.driveCrankLen;
  let pinY = oy;

  if (Math.abs(deltaDeg) < 0.25) {
    const totalLen = p.driveCrankLen + p.L2;
    dxf.addHorizontalStadium(pinX, oy, totalLen, bossR);
  } else {
    // Watertight angled dogleg: forearm along +X (ox -> ox+L2), bellcrank at angle (180° - deltaDeg)
    const phiRad = Math.PI - deltaRad;
    pinX = ox + p.driveCrankLen * Math.cos(phiRad);
    pinY = oy + p.driveCrankLen * Math.sin(phiRad);
    const r = bossR;
    const absDeg = Math.abs(deltaDeg);
    const absRad = Math.abs(deltaRad);
    const sinA = Math.sin(absRad);
    const cosA = Math.cos(absRad);
    const miterOff = r * Math.tan(absRad / 2);

    if (deltaDeg > 0) {
      // Bellcrank bent forward/up (+Y) by deltaDeg
      dxf.addLine('OUTLINE', ox, oy - r, ox + p.L2, oy - r);
      dxf.addArc('OUTLINE', ox + p.L2, oy, r, 270, 90);
      dxf.addLine('OUTLINE', ox + p.L2, oy + r, ox + miterOff, oy + r);
      dxf.addLine('OUTLINE', ox + miterOff, oy + r, pinX + r * sinA, pinY + r * cosA);
      dxf.addArc('OUTLINE', pinX, pinY, r, 90 - absDeg, 270 - absDeg);
      dxf.addLine('OUTLINE', pinX - r * sinA, pinY - r * cosA, ox - r * sinA, oy - r * cosA);
      dxf.addArc('OUTLINE', ox, oy, r, 270 - absDeg, 270);
    } else {
      // Bellcrank bent backward/down (-Y) by absDeg
      dxf.addLine('OUTLINE', ox + miterOff, oy - r, ox + p.L2, oy - r);
      dxf.addArc('OUTLINE', ox + p.L2, oy, r, 270, 90);
      dxf.addLine('OUTLINE', ox + p.L2, oy + r, ox, oy + r);
      dxf.addArc('OUTLINE', ox, oy, r, 90, 90 + absDeg);
      dxf.addLine('OUTLINE', ox - r * sinA, oy + r * cosA, pinX - r * sinA, pinY + r * cosA);
      dxf.addArc('OUTLINE', pinX, pinY, r, 90 + absDeg, 270 + absDeg);
      dxf.addLine('OUTLINE', pinX + r * sinA, pinY - r * cosA, ox + miterOff, oy - r);
    }
  }

  dxf.addCircle('BORES', pinX, pinY, rodR);
  dxf.addCrosshair(pinX, pinY, bossR + 2);
  dxf.addCircle('BORES', ox, oy, mainR);
  dxf.addCrosshair(ox, oy, bossR + 2);
  dxf.addCircle('BORES', ox + p.L2, oy, mainR);
  dxf.addCrosshair(ox + p.L2, oy, bossR + 2);

  const angLabel = Math.abs(deltaDeg) < 0.25 ? 'INLINE 0deg' : `CLOCKED ${deltaDeg > 0 ? '+' : ''}${deltaDeg}deg`;
  dxf.addText(
    'LABELS',
    ox - p.driveCrankLen,
    Math.max(oy, pinY) + bossR + 4,
    3.5,
    `02 FOREARM + BELLCRANK (CRANK=${p.driveCrankLen}mm ${angLabel}, L2=${p.L2}mm, QTY 1, EXTRUDE 11mm)`
  );
}

// 06 (Hybrid & Freenove Variant): Watertight Rounded-Boss Triangular Elbow Triplate No. 4
// Exact 3-circle external tangent hull (3 ARCs + 3 LINEs, 0.0000 mm gap) + lightweighting inner window!
function drawFreenoveTriplate(dxf: DxfWriter, ox: number, oy: number, p: ArmParams, opts: DxfExportOptions) {
  const mainR = opts.mainBoreMm / 2;
  const rodR = opts.rodBoreMm / 2;
  const sp = Math.max(12, p.triplateSpread);
  const h = Math.max(16, p.levelerPostLen);

  // Outer boss radii: guaranteed >= 3.5 mm solid wall all around every bearing/pin bore!
  const rB = Math.max(mainR + 3.5, 11.5);
  const rT = Math.max(rodR + 3.5, 7.0);

  const bx = ox;
  const by = oy;
  const lx = ox - sp;
  const ly = oy + h;
  const rx = ox + sp;
  const ry = oy + h;

  const d = Math.hypot(sp, h);
  const theta = Math.atan2(h, sp); // angle of B->R above +X (49.4° for 24/28)
  const cosDiff = Math.max(-0.999, Math.min(0.999, (rB - rT) / d));
  const aR = theta - Math.acos(cosDiff); // outward normal angle of right tangent (rad)
  const aL = Math.PI - aR;               // exact symmetric outward normal angle of left tangent (rad)
  const aRDeg = (aR * 180) / Math.PI;
  const aLDeg = (aL * 180) / Math.PI;

  const cosR = Math.cos(aR);
  const sinR = Math.sin(aR);
  const cosL = Math.cos(aL);
  const sinL = Math.sin(aL);

  // Watertight CCW outer profile: Bottom arc -> Right tangent -> Top-right arc -> Top line -> Top-left arc -> Left tangent
  dxf.addArc('OUTLINE', bx, by, rB, aLDeg, aRDeg);
  dxf.addLine('OUTLINE', bx + rB * cosR, by + rB * sinR, rx + rT * cosR, ry + rT * sinR);
  dxf.addArc('OUTLINE', rx, ry, rT, aRDeg, 90);
  dxf.addLine('OUTLINE', rx, ry + rT, lx, ly + rT);
  dxf.addArc('OUTLINE', lx, ly, rT, 90, aLDeg);
  dxf.addLine('OUTLINE', lx + rT * cosL, ly + rT * sinL, bx + rB * cosL, by + rB * sinL);

  // Lightweighting inner triangular window (cleanly inset from all 3 bearing walls)
  const winTopY = oy + h - 1.5;
  const winBotY = oy + rB + 3.5;
  const winHalfW = sp - rT - 4.8;
  if (winTopY - winBotY >= 6.5 && winHalfW >= 5.5) {
    dxf.addLine('OUTLINE', ox, winBotY, ox + winHalfW, winTopY);
    dxf.addLine('OUTLINE', ox + winHalfW, winTopY, ox - winHalfW, winTopY);
    dxf.addLine('OUTLINE', ox - winHalfW, winTopY, ox, winBotY);
  }

  // Exact 3 bearing/pin bores + centerlines: Elbow (0,0), Rear (-sp, +h), Front (+sp, +h)
  dxf.addCircle('BORES', bx, by, mainR);
  dxf.addCrosshair(bx, by, rB + 2.5);
  dxf.addCircle('BORES', lx, ly, rodR);
  dxf.addCrosshair(lx, ly, rT + 2.5);
  dxf.addCircle('BORES', rx, ry, rodR);
  dxf.addCrosshair(rx, ry, rT + 2.5);

  // Construction triangle centerlines (CENTERLINES layer) for easy CAD dimensioning & mating
  dxf.addLine('CENTERLINES', bx, by, lx, ly);
  dxf.addLine('CENTERLINES', bx, by, rx, ry);
  dxf.addLine('CENTERLINES', lx, ly, rx, ry);

  const legDeg = ((Math.atan2(h, sp) * 180) / Math.PI).toFixed(1);
  const legLen = d.toFixed(2);
  dxf.addText(
    'LABELS',
    ox - sp - rT,
    oy + h + rT + 4.5,
    3.2,
    `06 PURPLE TRIPLATE NO.4 (SPREAD=+-${sp}mm, H=${h}mm, LEG=${legLen}mm @ ${legDeg}deg, BORES=${opts.mainBoreMm}/${opts.rodBoreMm}mm, EXTRUDE 4mm)`
  );
}

// Generic 2-hole rod / crank / rocker
function drawSimpleRod(
  dxf: DxfWriter,
  ox: number,
  oy: number,
  length: number,
  boreA: number,
  boreB: number,
  bossR: number,
  label: string
) {
  dxf.addHorizontalStadium(ox, oy, length, bossR);
  dxf.addCircle('BORES', ox, oy, boreA / 2);
  dxf.addCrosshair(ox, oy, bossR + 2);
  dxf.addCircle('BORES', ox + length, oy, boreB / 2);
  dxf.addCrosshair(ox + length, oy, bossR + 2);
  dxf.addText('LABELS', ox, oy + bossR + 4, 3.5, label);
}

// 08: Always-Level Hand / Wrist Bracket + IMU mounting holes
function drawHandBracket(dxf: DxfWriter, ox: number, oy: number, p: ArmParams, opts: DxfExportOptions) {
  const mainR = opts.mainBoreMm / 2;
  const rodR = opts.rodBoreMm / 2;
  const toolR = opts.toolBoreMm / 2;

  const rLug = Math.max(rodR + 4.0, mainR + 3.0, 9.5);
  const hW = Math.max(toolR + 4.0, 8.0);
  const L3 = Math.max(p.L3, rLug + hW + 2);
  const Zee = Math.max(p.Zee, hW + 4);
  const postH = Math.max(p.levelerPostLen, hW + 4);

  dxf.addArc('OUTLINE', ox, oy + postH, rLug, 0, 180);
  dxf.addLine('OUTLINE', ox - rLug, oy + postH, ox - rLug, oy - hW);
  dxf.addLine('OUTLINE', ox - rLug, oy - hW, ox + L3 - hW, oy - hW);
  dxf.addLine('OUTLINE', ox + L3 - hW, oy - hW, ox + L3 - hW, oy - Zee);
  dxf.addArc('OUTLINE', ox + L3, oy - Zee, hW, 180, 360);
  dxf.addLine('OUTLINE', ox + L3 + hW, oy - Zee, ox + L3 + hW, oy + hW);
  dxf.addLine('OUTLINE', ox + L3 + hW, oy + hW, ox + rLug, oy + hW);
  dxf.addLine('OUTLINE', ox + rLug, oy + hW, ox + rLug, oy + postH);

  dxf.addCircle('BORES', ox, oy, mainR);
  dxf.addCrosshair(ox, oy, rLug + 2);
  dxf.addCircle('BORES', ox, oy + postH, rodR);
  dxf.addCrosshair(ox, oy + postH, rLug + 2);
  dxf.addCircle('BORES', ox + L3, oy - Zee, toolR);
  dxf.addCrosshair(ox + L3, oy - Zee, hW + 2);

  dxf.addLine('CENTERLINES', ox, oy - hW - 4, ox, oy + postH + rLug + 4);
  dxf.addLine('CENTERLINES', ox - rLug - 4, oy, ox + L3 + hW + 4, oy);
  dxf.addLine('CENTERLINES', ox + L3, oy + hW + 4, ox + L3, oy - Zee - hW - 4);

  dxf.addText(
    'LABELS',
    ox - rLug,
    oy + postH + rLug + 5,
    3.5,
    `08 HAND / WRIST BRACKET (LUG=${p.levelerPostLen}mm, L3=${p.L3}mm, ZEE=${p.Zee}mm, QTY 1, EXTRUDE 14mm)`
  );
}

// 09: Bicep U-Yoke Shoulder Bridge Block (14.5 mm inner gap) + 6× Outboard Spacer Shims
function drawBridgeAndShims(dxf: DxfWriter, ox: number, oy: number, p: ArmParams, opts: DxfExportOptions) {
  const mainR = opts.mainBoreMm / 2;
  const bossR = Math.max(mainR + 4.5, 11.5);
  const blockH = bossR * 1.85;
  const blockW = 14.5; // Exact inner U-yoke gap (clears 11 mm forearm by 1.75 mm/side)

  // Bridge spacer block (extrude 14.5 mm or print flat at 12 mm width)
  dxf.addRoundedRect('OUTLINE', ox, oy - blockH / 2, blockW, blockH, 2.5);
  const byOff = Math.max(4, bossR - 5.2);
  dxf.addCircle('BORES', ox + blockW / 2, oy + byOff, 1.65);
  dxf.addCircle('BORES', ox + blockW / 2, oy - byOff, 1.65);
  dxf.addText('LABELS', ox, oy + blockH / 2 + 4, 3.2, '09A U-YOKE BRIDGE (14.5mm GAP)');

  // 6× Printable PETG Washer Shims (for spacing Gold/Purple rods at +-pushrodOffset)
  const shimOR = Math.max(opts.rodBoreMm / 2 + 3.5, 6.0);
  const shimIR = opts.rodBoreMm / 2;
  for (let i = 0; i < 6; i++) {
    const sx = ox + 36 + i * (shimOR * 2 + 5);
    dxf.addCircle('OUTLINE', sx, oy, shimOR);
    dxf.addCircle('BORES', sx, oy, shimIR);
  }
  dxf.addText(
    'LABELS',
    ox + 30,
    oy + shimOR + 4,
    3.2,
    `09B ROD SPACER SHIMS QTY 6 (OD=${(shimOR * 2).toFixed(1)}mm, ID=${opts.rodBoreMm}mm, EXTRUDE 1.5-2mm FOR +-${p.pushrodOffset}mm STACK)`
  );
}

// ============================================================================
// Public DXF Generator Entry Point
// ============================================================================

export function generateLinkageDXF(
  params: ArmParams,
  partId: DxfPartId,
  options: DxfExportOptions = DEFAULT_DXF_OPTIONS
): string {
  const dxf = new DxfWriter();
  const rodBossR = Math.max(options.rodBoreMm / 2 + 4.0, 7.0);
  const crankBossR = Math.max(options.mainBoreMm / 2 + 4.0, 10.5);

  switch (partId) {
    case 'basePlinth':
      drawBasePlinth(dxf, 0, 0);
      return dxf.build();
    case 'turretDeck':
      drawTurretDeck(dxf, 0, 0, params);
      return dxf.build();
    case 'shoulderCheek':
      drawShoulderCheek(dxf, 0, 0, params, options);
      return dxf.build();
    case 'bicep':
      drawBicepCheek(dxf, 0, 0, params, options);
      return dxf.build();
    case 'forearm':
      drawForearmWithBellcrank(dxf, 0, 0, params, options);
      return dxf.build();
    case 'goldCrank':
      drawSimpleRod(
        dxf, 0, 0, params.driveCrankLen, options.mainBoreMm, options.rodBoreMm, crankBossR,
        `03 GOLD SHOULDER CRANK (C-to-C=${params.driveCrankLen}mm, QTY 1, +${params.pushrodOffset}mm PLANE)`
      );
      return dxf.build();
    case 'goldRod':
      drawSimpleRod(
        dxf, 0, 0, params.L1, options.rodBoreMm, options.rodBoreMm, rodBossR,
        `04 GOLD DRIVE PUSHROD (C-to-C=L1=${params.L1}mm, QTY 1, +${params.pushrodOffset}mm PLANE)`
      );
      return dxf.build();
    case 'purplePost':
      drawSimpleRod(
        dxf, 0, 0, params.levelerPostLen, options.mainBoreMm, options.rodBoreMm, crankBossR,
        `05 PURPLE TORSO GROUND POST (C-to-C=${params.levelerPostLen}mm, FIXED VERTICAL, -${params.pushrodOffset}mm PLANE)`
      );
      return dxf.build();
    case 'purpleRocker':
      if (params.architecture === 'freenove' || params.architecture === 'hybrid') {
        drawFreenoveTriplate(dxf, 0, 0, params, options);
      } else {
        drawSimpleRod(
          dxf, 0, 0, params.levelerPostLen, options.mainBoreMm, options.rodBoreMm, crankBossR,
          `06 PURPLE ELBOW FLOATING ROCKER (C-to-C=${params.levelerPostLen}mm, IDLER, -${params.pushrodOffset}mm PLANE)`
        );
      }
      return dxf.build();
    case 'purpleRodLower':
      drawSimpleRod(
        dxf, 0, 0, params.L1, options.rodBoreMm, options.rodBoreMm, rodBossR,
        `07A PURPLE BICEP LEVELER ROD (C-to-C=L1=${params.L1}mm, QTY 1, -${params.pushrodOffset}mm PLANE)`
      );
      return dxf.build();
    case 'purpleRodUpper':
      drawSimpleRod(
        dxf, 0, 0, params.L2, options.rodBoreMm, options.rodBoreMm, rodBossR,
        `07B PURPLE FOREARM LEVELER ROD (C-to-C=L2=${params.L2}mm, QTY 1, -${params.pushrodOffset}mm PLANE)`
      );
      return dxf.build();
    case 'handBracket':
      drawHandBracket(dxf, 0, 0, params, options);
      return dxf.build();
    case 'bridgeAndShims':
      drawBridgeAndShims(dxf, 0, 0, params, options);
      return dxf.build();
    case 'all':
      break;
  }

  // ==========================================================================
  // COMPLETE ALL-IN-ONE NESTED SHEET (1:1 Millimeters, Every Printable Plate!)
  // ==========================================================================
  const rowStep = Math.max(44, crankBossR * 2 + 22);
  let y = 0;

  // Row 1: Two Bicep Cheeks (Left & Right U-Yoke)
  drawBicepCheek(dxf, 0, y, params, options);
  drawBicepCheek(dxf, params.L1 + crankBossR * 2 + 26, y, params, options);
  y -= rowStep;

  // Row 2: Forearm L2 + Collinear Elbow Bellcrank
  drawForearmWithBellcrank(dxf, params.driveCrankLen, y, params, options);
  y -= rowStep;

  // Row 3: Gold Shoulder Crank + Gold Drive Pushrod
  drawSimpleRod(dxf, 0, y, params.driveCrankLen, options.mainBoreMm, options.rodBoreMm, crankBossR, `03 GOLD CRANK (${params.driveCrankLen}mm)`);
  drawSimpleRod(dxf, params.driveCrankLen + crankBossR * 2 + 28, y, params.L1, options.rodBoreMm, options.rodBoreMm, rodBossR, `04 GOLD DRIVE PUSHROD (L1=${params.L1}mm)`);
  y -= rowStep;

  // Row 4: Purple Torso Ground Post + Purple Bicep Leveler Rod
  drawSimpleRod(dxf, 0, y, params.levelerPostLen, options.mainBoreMm, options.rodBoreMm, crankBossR, `05 PURPLE GROUND POST (${params.levelerPostLen}mm)`);
  drawSimpleRod(dxf, params.levelerPostLen + crankBossR * 2 + 28, y, params.L1, options.rodBoreMm, options.rodBoreMm, rodBossR, `07A PURPLE BICEP ROD (L1=${params.L1}mm)`);
  y -= rowStep;

  // Row 5: Purple Floating Elbow Rocker / Triplate No.4 + Purple Forearm Leveler Rod
  if (params.architecture === 'freenove' || params.architecture === 'hybrid') {
    drawFreenoveTriplate(dxf, params.triplateSpread + 12, y - 8, params, options);
    drawSimpleRod(dxf, params.triplateSpread * 2 + 46, y, params.L2, options.rodBoreMm, options.rodBoreMm, rodBossR, `07B PURPLE FOREARM ROD (L2=${params.L2}mm)`);
  } else {
    drawSimpleRod(dxf, 0, y, params.levelerPostLen, options.mainBoreMm, options.rodBoreMm, crankBossR, `06 PURPLE ELBOW ROCKER (${params.levelerPostLen}mm)`);
    drawSimpleRod(dxf, params.levelerPostLen + crankBossR * 2 + 28, y, params.L2, options.rodBoreMm, options.rodBoreMm, rodBossR, `07B PURPLE FOREARM ROD (L2=${params.L2}mm)`);
  }
  y -= Math.max(rowStep + params.levelerPostLen + 18, 78);

  // Row 6: Hand/Wrist Bracket + Bridge & Shims
  drawHandBracket(dxf, 0, y, params, options);
  drawBridgeAndShims(dxf, Math.max(params.L3 + 45, 95), y, params, options);

  // Right Column (X = maxLinkSpan + 110): Base Plinth, Turret Deck, & 2× Shoulder Cheeks!
  const colX = Math.max(params.L1 * 2 + 90, params.L2 + params.driveCrankLen + 120, 390);
  drawBasePlinth(dxf, colX + 70, -40);
  drawTurretDeck(dxf, colX + 225, -40, params);
  drawShoulderCheek(dxf, colX + 35, -210, params, options);
  drawShoulderCheek(dxf, colX + 125, -210, params, options);

  dxf.addText(
    'LABELS',
    -crankBossR,
    crankBossR + 22,
    5.0,
    `COMPLETE PARALLELOGRAM ARM 1:1 MM DXF PACK | L1=${params.L1} L2=${params.L2} H=${params.H} CRANK=${params.driveCrankLen} POST=${params.levelerPostLen} L3=${params.L3} ZEE=${params.Zee} | BORES=${options.mainBoreMm}/${options.rodBoreMm}mm`
  );

  return dxf.build();
}
