// Parametric CAD Dimensional Blueprint SVG Generator
// Produces a crisp, print-ready & CAD-importable engineering sheet with exact center-to-center
// hole spacings, lateral stacking clearances, and part-by-part linkage flat patterns.

import { ArmParams, BoundaryPoint, FKResult, PlatformBand, RAD2DEG } from './kinematics';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fmt(n: number): string {
  return Number.isInteger(n) ? `${n}` : n.toFixed(1);
}

// Helper: draws a crisp engineering horizontal dimension line between x1 and x2 at yDim
function dimH(
  x1: number,
  x2: number,
  yRef1: number,
  yRef2: number,
  yDim: number,
  label: string,
  color = '#1e293b'
): string {
  const dir1 = yDim > yRef1 ? 1 : -1;
  const dir2 = yDim > yRef2 ? 1 : -1;
  const mid = (x1 + x2) / 2;
  const span = Math.abs(x2 - x1);
  const textW = label.length * 6.4 + 10;
  const external = span < textW + 18;
  const tx = external ? Math.max(x1, x2) + 8 : mid;
  const anchor = external ? 'start' : 'middle';
  const a1 = x1 < x2 ? 1 : -1;
  const a2 = -a1;

  return `
    <g stroke="${color}" stroke-width="0.9" fill="none">
      <line x1="${x1}" y1="${yRef1 + dir1 * 4}" x2="${x1}" y2="${yDim + dir1 * 4}" stroke-opacity="0.55" />
      <line x1="${x2}" y1="${yRef2 + dir2 * 4}" x2="${x2}" y2="${yDim + dir2 * 4}" stroke-opacity="0.55" />
      <line x1="${x1}" y1="${yDim}" x2="${x2}" y2="${yDim}" />
      <path d="M ${x1} ${yDim} l ${a1 * 6} -2.5 v 5 z" fill="${color}" stroke="none" />
      <path d="M ${x2} ${yDim} l ${a2 * 6} -2.5 v 5 z" fill="${color}" stroke="none" />
      ${
        !external
          ? `<rect x="${mid - textW / 2}" y="${yDim - 7}" width="${textW}" height="14" fill="#ffffff" stroke="none" />`
          : ''
      }
      <text x="${tx}" y="${yDim + 3.5}" text-anchor="${anchor}" fill="${color}" stroke="none" font-family="JetBrains Mono, monospace" font-size="10" font-weight="600">${esc(label)}</text>
    </g>
  `;
}

// Helper: draws a crisp engineering vertical dimension line between y1 and y2 at xDim
function dimV(
  y1: number,
  y2: number,
  xRef1: number,
  xRef2: number,
  xDim: number,
  label: string,
  color = '#1e293b'
): string {
  const dir1 = xDim > xRef1 ? 1 : -1;
  const dir2 = xDim > xRef2 ? 1 : -1;
  const mid = (y1 + y2) / 2;
  const a1 = y1 < y2 ? 1 : -1;
  const a2 = -a1;
  const textW = label.length * 6.4 + 8;

  return `
    <g stroke="${color}" stroke-width="0.9" fill="none">
      <line x1="${xRef1 + dir1 * 4}" y1="${y1}" x2="${xDim + dir1 * 4}" y2="${y1}" stroke-opacity="0.55" />
      <line x1="${xRef2 + dir2 * 4}" y1="${y2}" x2="${xDim + dir2 * 4}" y2="${y2}" stroke-opacity="0.55" />
      <line x1="${xDim}" y1="${y1}" x2="${xDim}" y2="${y2}" />
      <path d="M ${xDim} ${y1} l -2.5 ${a1 * 6} h 5 z" fill="${color}" stroke="none" />
      <path d="M ${xDim} ${y2} l -2.5 ${a2 * 6} h 5 z" fill="${color}" stroke="none" />
      <rect x="${xDim - textW / 2}" y="${mid - 7}" width="${textW}" height="14" fill="#ffffff" stroke="none" />
      <text x="${xDim}" y="${mid + 3.5}" text-anchor="middle" fill="${color}" stroke="none" font-family="JetBrains Mono, monospace" font-size="10" font-weight="600">${esc(label)}</text>
    </g>
  `;
}

// Helper: draws a clean rounded-end mechanical link with pivot holes & centerlines
function drawLinkBar(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  halfW: number,
  fill: string,
  stroke: string,
  holeR = 3.5
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return `
    <g transform="translate(${x1},${y1}) rotate(${angle})">
      <rect x="${-halfW}" y="${-halfW}" width="${len + halfW * 2}" height="${halfW * 2}" rx="${halfW}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />
      <line x1="${-halfW - 4}" y1="0" x2="${len + halfW + 4}" y2="0" stroke="${stroke}" stroke-width="0.6" stroke-dasharray="5 3 1.5 3" stroke-opacity="0.65" />
      <circle cx="0" cy="0" r="${holeR}" fill="#ffffff" stroke="${stroke}" stroke-width="1.2" />
      <line x1="0" y1="${-halfW - 3}" x2="0" y2="${halfW + 3}" stroke="${stroke}" stroke-width="0.6" stroke-opacity="0.6" />
      <circle cx="${len}" cy="0" r="${holeR}" fill="#ffffff" stroke="${stroke}" stroke-width="1.2" />
      <line x1="${len}" y1="${-halfW - 3}" x2="${len}" y2="${halfW + 3}" stroke="${stroke}" stroke-width="0.6" stroke-opacity="0.6" />
    </g>
  `;
}

// Helper: draws an aligned dimension line parallel to segment (x1,y1)->(x2,y2), offset perpendicularly by `offset`
function dimAligned(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  offset: number,
  label: string,
  color = '#1e293b'
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return '';
  const ux = dx / len;
  const uy = dy / len;
  // Perpendicular normal
  const nx = -uy;
  const ny = ux;
  const sign = offset >= 0 ? 1 : -1;

  const ax = x1 + nx * offset;
  const ay = y1 + ny * offset;
  const bx = x2 + nx * offset;
  const by = y2 + ny * offset;

  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (angle > 90 || angle < -90) angle += 180;

  const textW = label.length * 6.6 + 10;

  return `
    <g stroke="${color}" stroke-width="0.95" fill="none">
      <line x1="${x1 + nx * sign * 5}" y1="${y1 + ny * sign * 5}" x2="${ax + nx * sign * 5}" y2="${ay + ny * sign * 5}" stroke-opacity="0.55" />
      <line x1="${x2 + nx * sign * 5}" y1="${y2 + ny * sign * 5}" x2="${bx + nx * sign * 5}" y2="${by + ny * sign * 5}" stroke-opacity="0.55" />
      <line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" />
      <path d="M ${ax} ${ay} L ${ax + ux * 7 + nx * 2.6} ${ay + uy * 7 + ny * 2.6} L ${ax + ux * 7 - nx * 2.6} ${ay + uy * 7 - ny * 2.6} Z" fill="${color}" stroke="none" />
      <path d="M ${bx} ${by} L ${bx - ux * 7 + nx * 2.6} ${by - uy * 7 + ny * 2.6} L ${bx - ux * 7 - nx * 2.6} ${by - uy * 7 - ny * 2.6} Z" fill="${color}" stroke="none" />
      <g transform="translate(${mx},${my}) rotate(${angle})">
        <rect x="${-textW / 2}" y="-7.5" width="${textW}" height="15" fill="#ffffff" stroke="none" />
        <text x="0" y="3.5" text-anchor="middle" fill="${color}" stroke="none" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">${esc(label)}</text>
      </g>
    </g>
  `;
}

// ============================================================================
// DEDICATED LARGE SIDE-VIEW DIMENSIONAL DRAWING (Clean Single-Sheet Side CAD)
// ============================================================================
export function generateSideViewCADSVG(
  params: ArmParams,
  band: PlatformBand,
  boundary: BoundaryPoint[],
  liveFK?: FKResult
): string {
  const W = 1280;
  const H = 860;
  const { L1, L2, H: shoulderH, L3, Zee, Zplatform, pushrodOffset, driveCrankLen, levelerPostLen } = params;

  const t2 = liveFK ? liveFK.joints.theta2 : (62 * Math.PI) / 180;
  const t3 = liveFK ? liveFK.joints.theta3 : (-36 * Math.PI) / 180;
  const elbowDeg = 180 - (t2 - t3) * RAD2DEG;

  const S = { r: 0, z: shoulderH };
  const E = { r: L1 * Math.cos(t2), z: shoulderH + L1 * Math.sin(t2) };
  const Wp = { r: E.r + L2 * Math.cos(t3), z: E.z + L2 * Math.sin(t3) };
  const Tip = { r: Wp.r + L3, z: Wp.z - Zee };

  // Rear/top gold drive crank (180 deg - driveCrankAngleDeg: +deg tilts forward/up toward elbow top)
  const crankDir = t3 + Math.PI - ((params.driveCrankAngleDeg || 0) * Math.PI) / 180;
  const C1 = { r: S.r + driveCrankLen * Math.cos(crankDir), z: S.z + driveCrankLen * Math.sin(crankDir) };
  const C2 = { r: E.r + driveCrankLen * Math.cos(crankDir), z: E.z + driveCrankLen * Math.sin(crankDir) };

  const isTriplate = params.architecture === 'freenove' || params.architecture === 'hybrid';
  const spread = isTriplate ? params.triplateSpread : 0;
  // In Triplate architectures (Freenove & Hybrid), rear horn & Triplate No.4 rear pin sit at (-spread, +levelerPostLen),
  // while Triplate No.4 front pin & Wrist lug sit at (+spread, +levelerPostLen).
  const V0 = { r: S.r - spread, z: S.z + levelerPostLen };
  const V1Rear = { r: E.r - spread, z: E.z + levelerPostLen };
  const V1Front = { r: E.r + spread, z: E.z + levelerPostLen };
  const V2 = { r: Wp.r + spread, z: Wp.z + levelerPostLen };

  // Compute generous bounding box covering arm, linkages, base, and envelope
  let minR = Math.min(-75, E.r - driveCrankLen - 40, C1.r - 45, C2.r - 45, V0.r - 30);
  let maxR = Math.max(Tip.r + 75, band.valid ? band.rMax + 45 : 320);
  let maxZ = Math.max(V1Rear.z + 55, V2.z + 55, C2.z + 45, shoulderH + L1 + 45);
  let minZ = -20;

  for (const bp of boundary) {
    if (bp.r < minR) minR = bp.r - 25;
    if (bp.r > maxR) maxR = bp.r + 40;
    if (bp.z > maxZ) maxZ = bp.z + 35;
  }

  const drawX0 = 96;
  const drawY0 = 84;
  const drawW = W - 150;
  const drawH = H - 210;

  const scale = Math.min(drawW / (maxR - minR), drawH / (maxZ - minZ));
  const originX = drawX0 - minR * scale;
  const originY = drawY0 + drawH + minZ * scale;

  const toPx = (r: number, z: number): [number, number] => [originX + r * scale, originY - z * scale];

  const [sx, sy] = toPx(S.r, S.z);
  const [ex, ey] = toPx(E.r, E.z);
  const [wx, wy] = toPx(Wp.r, Wp.z);
  const [tx, ty] = toPx(Tip.r, Tip.z);
  const [c1x, c1y] = toPx(C1.r, C1.z);
  const [c2x, c2y] = toPx(C2.r, C2.z);
  const [v0x, v0y] = toPx(V0.r, V0.z);
  const [v1rx, v1ry] = toPx(V1Rear.r, V1Rear.z);
  const [v1fx, v1fy] = toPx(V1Front.r, V1Front.z);
  const [v2x, v2y] = toPx(V2.r, V2.z);
  const [, deskY] = toPx(0, 0);
  const [, platY] = toPx(0, Zplatform);

  // Subtle 20 mm engineering grid
  const gridLines: string[] = [];
  const rStart = Math.floor(minR / 20) * 20;
  const rEnd = Math.ceil(maxR / 20) * 20;
  for (let r = rStart; r <= rEnd; r += 20) {
    const [gx] = toPx(r, 0);
    if (gx < 26 || gx > W - 26) continue;
    const major = r % 100 === 0;
    gridLines.push(
      `<line x1="${gx}" y1="74" x2="${gx}" y2="${H - 102}" stroke="${major ? '#cbd5e1' : '#e2e8f0'}" stroke-width="${major ? 0.9 : 0.55}" />`
    );
    if (major) {
      gridLines.push(
        `<text x="${gx}" y="${deskY + 14}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#94a3b8">${r}</text>`
      );
    }
  }
  const zEnd = Math.ceil(maxZ / 20) * 20;
  for (let z = 0; z <= zEnd; z += 20) {
    const [, gy] = toPx(0, z);
    if (gy < 74 || gy > H - 102) continue;
    const major = z % 100 === 0;
    gridLines.push(
      `<line x1="26" y1="${gy}" x2="${W - 26}" y2="${gy}" stroke="${major ? '#cbd5e1' : '#e2e8f0'}" stroke-width="${major ? 0.9 : 0.55}" />`
    );
  }

  // Envelope crescent silhouette in background
  let envPath = '';
  if (boundary.length >= 3) {
    const pts = boundary.map((p) => {
      const [px, py] = toPx(p.r, p.z);
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    });
    envPath = `<polygon points="${pts.join(' ')}" fill="#e0f2fe" fill-opacity="0.35" stroke="#38bdf8" stroke-width="1.2" stroke-dasharray="6 4" />`;
  }

  // Platform usable radial band highlight
  let platBandSvg = '';
  if (band.valid) {
    const [rMinX] = toPx(band.rMin, Zplatform);
    const [rMaxX] = toPx(band.rMax, Zplatform);
    platBandSvg = `
      <line x1="${rMinX}" y1="${platY}" x2="${rMaxX}" y2="${platY}" stroke="#059669" stroke-width="3.5" />
      <circle cx="${rMinX}" cy="${platY}" r="4" fill="#059669" />
      <circle cx="${rMaxX}" cy="${platY}" r="4" fill="#059669" />
      ${dimH(rMinX, rMaxX, platY, platY, deskY + 34, `USABLE PLATFORM BAND: ${fmt(band.rMin)}–${fmt(band.rMax)} mm (${fmt(band.usableDepth)} mm DEPTH)`, '#059669')}
    `;
  }

  // Pivot coordinate table in top-right inset so CAD drafters can type exact (R, Z) coordinates!
  const coordRows: Array<[string, number, number, string]> = [
    ['Shoulder Pivot (S)', S.r, S.z, '#0f172a'],
    ['Elbow Pivot (E)', E.r, E.z, '#0369a1'],
    ['Wrist Pivot (W)', Wp.r, Wp.z, '#0369a1'],
    ['Tool Tip (T)', Tip.r, Tip.z, '#c2410c'],
    ['Gold Crank Pin (C₁)', C1.r, C1.z, '#b45309'],
    ['Gold Bellcrank Pin (C₂)', C2.r, C2.z, '#b45309'],
    ['Purple Ground Pin (V₀)', V0.r, V0.z, '#6d28d9'],
    [isTriplate ? 'Triplate Rear (T₁)' : 'Purple Rocker Pin (V₁)', V1Rear.r, V1Rear.z, '#6d28d9'],
    ...(isTriplate ? ([['Triplate Front (T₂)', V1Front.r, V1Front.z, '#6d28d9']] as Array<[string, number, number, string]>) : []),
    ['Purple Wrist Lug (V₂)', V2.r, V2.z, '#6d28d9'],
  ];

  const coordTableSvg = coordRows
    .map((row, idx) => {
      const ry = 134 + idx * 17;
      return `
        <text x="986" y="${ry}" font-family="Inter, sans-serif" font-size="9.5" font-weight="600" fill="${row[3]}">${esc(row[0])}</text>
        <text x="1172" y="${ry}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#0f172a">${row[1].toFixed(1)}</text>
        <text x="1238" y="${ry}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#0f172a">${row[2].toFixed(1)}</text>
      `;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <clipPath id="sidePlotClip">
      <rect x="25" y="73" width="${W - 50}" height="${H - 174}" rx="3" />
    </clipPath>
  </defs>
  <rect x="0" y="0" width="${W}" height="${H}" fill="#f1f5f9" />
  <rect x="10" y="10" width="${W - 20}" height="${H - 20}" fill="#ffffff" stroke="#0f172a" stroke-width="2" />

  <!-- Top Engineering Header -->
  <rect x="24" y="20" width="${W - 48}" height="42" fill="#0f172a" rx="4" />
  <text x="40" y="38" font-family="Inter, sans-serif" font-size="14.5" font-weight="700" fill="#ffffff">SIDE VIEW (R–Z ELEVATION) — ${params.architecture === 'freenove' ? 'FREENOVE FNK0036 TRIPLATE ARM' : params.architecture === 'hybrid' ? 'HYBRID FLAT-FOLD TRIPLATE ARM' : 'PARALLELOGRAM ROBOT ARM CAD SKETCH'}</text>
  <text x="40" y="53" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#94a3b8">${liveFK ? 'LIVE POSE' : 'REFERENCE POSE'}: θ₂=${(t2 * RAD2DEG).toFixed(1)}° · θ₃=${(t3 * RAD2DEG).toFixed(1)}° · γ=${elbowDeg.toFixed(1)}° · SCALE ${(scale).toFixed(2)} px/mm · ALL MEASUREMENTS C-TO-C (mm)</text>
  <text x="${W - 40}" y="45" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#38bdf8">UNITS: mm · SIDE ELEVATION</text>

  <!-- Drawing Frame & 20 mm Grid -->
  <rect x="24" y="72" width="${W - 48}" height="${H - 172}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2" rx="4" />
  <g id="grid" clip-path="url(#sidePlotClip)">${gridLines.join('')}</g>

  <!-- Reachable R-Z Envelope Crescent (clipped cleanly inside plot frame) -->
  <g clip-path="url(#sidePlotClip)">${envPath}</g>

  <!-- Desk Datum Z=0 & Turret Z-Axis R=0 -->
  <line x1="26" y1="${deskY}" x2="${W - 26}" y2="${deskY}" stroke="#334155" stroke-width="1.5" />
  <text x="${W - 38}" y="${deskY - 6}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="600" fill="#475569">DESK DATUM Z = 0 mm</text>
  <line x1="${originX}" y1="74" x2="${originX}" y2="${deskY + 18}" stroke="#64748b" stroke-width="1" stroke-dasharray="8 4 2 4" />
  <text x="${originX + 6}" y="88" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="#64748b">TURRET AXIS (R = 0)</text>

  <!-- Raised Work Platform Line & Band -->
  ${Zplatform > 3 ? `<line x1="${originX + 35}" y1="${platY}" x2="${W - 36}" y2="${platY}" stroke="#10b981" stroke-width="1.4" stroke-dasharray="7 4" />
  <text x="${W - 42}" y="${platY - 6}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" fill="#059669">RAISED WORK PLATFORM Zₚ = ${fmt(Zplatform)} mm</text>` : ''}
  ${platBandSvg}

  <!-- Base Plinth & Turret Tower Silhouette -->
  <rect x="${originX - 65 * scale}" y="${deskY - 26 * scale}" width="${130 * scale}" height="${26 * scale}" fill="#e2e8f0" stroke="#475569" stroke-width="1.3" rx="2" />
  <rect x="${originX - 24 * scale}" y="${sy - 10}" width="${48 * scale}" height="${deskY - 26 * scale - (sy - 10)}" fill="#f1f5f9" stroke="#64748b" stroke-width="1.3" />
  <text x="${originX}" y="${deskY - 9 * scale}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" fill="#475569">BASE + TURNTABLE</text>

  <!-- PURPLE WRIST-LEVELER FOUR-BAR (Lateral Plane X = -offset) -->
  ${drawLinkBar(sx, sy, v0x, v0y, 6, '#ede9fe', '#7c3aed', 3.0)}
  ${drawLinkBar(v0x, v0y, v1rx, v1ry, 4.5, '#ede9fe', '#7c3aed', 2.6)}
  ${
    isTriplate
      ? `<polygon points="${ex},${ey} ${v1rx},${v1ry} ${v1fx},${v1fy}" fill="#ede9fe" fill-opacity="0.88" stroke="#7c3aed" stroke-width="2" stroke-linejoin="round" />
         <circle cx="${v1rx}" cy="${v1ry}" r="3.2" fill="#ffffff" stroke="#7c3aed" stroke-width="1.3" />
         <circle cx="${v1fx}" cy="${v1fy}" r="3.2" fill="#ffffff" stroke="#7c3aed" stroke-width="1.3" />`
      : drawLinkBar(ex, ey, v1rx, v1ry, 6, '#ede9fe', '#7c3aed', 3.0)
  }
  ${drawLinkBar(v1fx, v1fy, v2x, v2y, 4.5, '#ede9fe', '#7c3aed', 2.6)}
  ${drawLinkBar(wx, wy, v2x, v2y, 6, '#ede9fe', '#7c3aed', 3.0)}

  <!-- MAIN CENTERLINE LINKS L1 & L2 (X = 0 / ±9.5 mm) -->
  ${drawLinkBar(sx, sy, ex, ey, 11, '#e0f2fe', '#0284c7', 4.6)}
  ${drawLinkBar(ex, ey, wx, wy, 9, '#bae6fd', '#0369a1', 4.2)}

  <!-- GOLD FOREARM-DRIVE FOUR-BAR (Lateral Plane X = +offset) -->
  ${drawLinkBar(sx, sy, c1x, c1y, 6.5, '#fef3c7', '#d97706', 3.2)}
  ${drawLinkBar(ex, ey, c2x, c2y, 6.5, '#fef3c7', '#d97706', 3.2)}
  ${drawLinkBar(c1x, c1y, c2x, c2y, 4.8, '#fef3c7', '#d97706', 2.6)}

  <!-- ALWAYS-LEVEL TOOL HEAD + IMU (L3, Zee) -->
  <path d="M ${wx} ${wy} L ${tx} ${wy} L ${tx} ${ty}" fill="none" stroke="#1e293b" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M ${wx} ${wy} L ${tx} ${wy} L ${tx} ${ty}" fill="none" stroke="#e2e8f0" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" />
  <rect x="${(wx + tx) / 2 - 14}" y="${wy - 14}" width="28" height="8" rx="1.5" fill="#2563eb" />
  <text x="${(wx + tx) / 2}" y="${wy - 18}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" fill="#1d4ed8">IMU</text>
  <circle cx="${wx}" cy="${wy}" r="4.4" fill="#ffffff" stroke="#0f172a" stroke-width="1.6" />
  <circle cx="${tx}" cy="${ty}" r="6" fill="#f97316" stroke="#9a3412" stroke-width="1.6" />

  <!-- Pivot Letter Markers -->
  <g font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700">
    <text x="${sx + 14}" y="${sy + 15}" fill="#0f172a">S</text>
    <text x="${ex + 13}" y="${ey + 16}" fill="#0369a1">E</text>
    <text x="${wx - 15}" y="${wy + 16}" fill="#0369a1">W</text>
    <text x="${tx + 10}" y="${ty + 4}" fill="#c2410c">TIP</text>
    <text x="${c1x - 16}" y="${c1y + 4}" fill="#b45309">C₁</text>
    <text x="${c2x - 16}" y="${c2y - 6}" fill="#b45309">C₂</text>
    <text x="${v0x + 9}" y="${v0y - 6}" fill="#6d28d9">V₀</text>
    <text x="${v1rx - 14}" y="${v1ry - 8}" fill="#6d28d9">${isTriplate ? 'T₁' : 'V₁'}</text>
    ${isTriplate ? `<text x="${v1fx + 8}" y="${v1fy - 8}" fill="#6d28d9">T₂</text>` : ''}
    <text x="${v2x + 9}" y="${v2y - 6}" fill="#6d28d9">V₂</text>
  </g>

  <!-- ALL ALIGNED LINKAGE DIMENSIONS -->
  <!-- Lower Arm L1 (below/right of L1) -->
  ${dimAligned(sx, sy, ex, ey, 34, `L₁ = ${fmt(L1)} mm`, '#0369a1')}
  <!-- Gold Drive Pushrod (= L1, outside/left of gold rod) -->
  ${dimAligned(c1x, c1y, c2x, c2y, -28, `Drive Pushrod = ${fmt(L1)} mm`, '#b45309')}
  <!-- Forearm L2 (below L2) -->
  ${dimAligned(ex, ey, wx, wy, 34, `L₂ = ${fmt(L2)} mm`, '#0369a1')}
  <!-- Purple Upper Stabilizer Rod (= L2, above upper purple rod) -->
  ${dimAligned(v1fx, v1fy, v2x, v2y, -30, `Upper Stab Rod = ${fmt(L2)} mm`, '#6d28d9')}
  <!-- Gold Crank & Elbow Bellcrank -->
  ${dimAligned(sx, sy, c1x, c1y, -24, `Crank ${fmt(driveCrankLen)}`, '#b45309')}
  ${dimAligned(ex, ey, c2x, c2y, 26, `Bellcrank ${fmt(driveCrankLen)}`, '#b45309')}
  <!-- Purple Vertical Post / Wrist Lug -->
  ${dimV(v2y, wy, v2x, wx, wx - 42, `Post ${fmt(levelerPostLen)}`, '#6d28d9')}
  <!-- Shoulder Height H, Raised Platform Zp, Head L3 & Zee -->
  ${dimV(sy, deskY, sx - 25, originX - 65 * scale, Math.max(54, originX - 92 * scale), `H = ${fmt(shoulderH)} mm`, '#0f172a')}
  ${Zplatform > 5 ? dimV(platY, deskY, W - 95, W - 95, W - 78, `Zₚ=${fmt(Zplatform)}`, '#059669') : ''}
  ${dimH(wx, tx, wy, wy, wy - 48, `L₃ = ${fmt(L3)} mm`, '#0f172a')}
  ${Zee > 5 ? dimV(wy, ty, tx, tx, Math.min(W - 115, tx + 48), `Zₑₑ = ${fmt(Zee)} mm`, '#0f172a') : ''}

  <!-- Top-Right Exact Pivot (R, Z) Coordinate Inset for Direct CAD Point Entry -->
  <g id="pivot-coords">
    <rect x="974" y="84" width="276" height="${isTriplate ? 225 : 208}" fill="#f8fafc" fill-opacity="0.96" stroke="#94a3b8" stroke-width="1.1" rx="4" />
    <rect x="974" y="84" width="276" height="22" fill="#0f172a" rx="4" />
    <text x="986" y="99" font-family="Inter, sans-serif" font-size="10" font-weight="700" fill="#ffffff">EXACT PIVOT COORDS (R, Z in mm)</text>
    <text x="986" y="118" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" fill="#64748b">PIVOT</text>
    <text x="1172" y="118" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" fill="#64748b">R</text>
    <text x="1238" y="118" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" fill="#64748b">Z</text>
    <line x1="980" y1="122" x2="1244" y2="122" stroke="#cbd5e1" stroke-width="0.9" />
    ${coordTableSvg}
  </g>

  <!-- Bottom Color & Lateral Plane Legend Strip -->
  <rect x="24" y="${H - 92}" width="${W - 48}" height="72" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2" rx="4" />
  <g font-family="Inter, sans-serif" font-size="10.5" fill="#0f172a">
    <rect x="40" y="${H - 76}" width="14" height="10" fill="#bae6fd" stroke="#0284c7" stroke-width="1.2" />
    <text x="60" y="${H - 67}"><tspan font-weight="700">Blue Centerline Links:</tspan> L₁ = ${fmt(L1)} mm (U-yoke cheeks @ ±9.5 mm) · L₂ = ${fmt(L2)} mm (11 mm beam @ X=0)</text>

    <rect x="40" y="${H - 54}" width="14" height="10" fill="#fef3c7" stroke="#d97706" stroke-width="1.2" />
    <text x="60" y="${H - 45}"><tspan font-weight="700">Gold Forearm Drive (+${fmt(pushrodOffset)} mm plane):</tspan> Input Crank = Elbow Bellcrank = ${fmt(driveCrankLen)} mm · Drive Pushrod = L₁ = ${fmt(L1)} mm</text>

    <rect x="40" y="${H - 32}" width="14" height="10" fill="#ede9fe" stroke="#7c3aed" stroke-width="1.2" />
    <text x="60" y="${H - 23}"><tspan font-weight="700">Purple Wrist Leveler (−${fmt(pushrodOffset)} mm plane):</tspan> Ground Post = Floating Rocker = Wrist Lug = ${fmt(levelerPostLen)} mm · Stabilizer Rods = L₁ (${fmt(L1)}) &amp; L₂ (${fmt(L2)} mm)</text>
  </g>
</svg>`;
}

export function generateCADBlueprintSVG(params: ArmParams, band: PlatformBand): string {
  const W = 1280;
  const H = 900;

  const { L1, L2, H: shoulderH, L3, Zee, Zplatform, pushrodOffset, driveCrankLen, levelerPostLen } = params;

  // ==========================================================================
  // VIEW A: SIDE ELEVATION KINEMATIC ASSEMBLY (Top-Left Box: x=24..590, y=72..470)
  // ==========================================================================
  const viewACx = 185;
  const viewABaseY = 418;
  // Scale to fit nicely inside View A regardless of slider values
  const maxSpanR = L1 * 0.55 + L2 * 0.78 + L3 + driveCrankLen + 45;
  const maxSpanZ = shoulderH + L1 * 0.88 + levelerPostLen + 45;
  const sA = Math.min(350 / Math.max(220, maxSpanR), 290 / Math.max(220, maxSpanZ));

  // Reference drawing pose: theta2 = 62 deg, theta3 = -38 deg (clear, non-overlapping four-bars!)
  const t2 = (62 * Math.PI) / 180;
  const t3 = (-38 * Math.PI) / 180;
  const toA = (r: number, z: number): [number, number] => [viewACx + r * sA, viewABaseY - z * sA];

  const S_rz = { r: 0, z: shoulderH };
  const E_rz = { r: L1 * Math.cos(t2), z: shoulderH + L1 * Math.sin(t2) };
  const W_rz = { r: E_rz.r + L2 * Math.cos(t3), z: E_rz.z + L2 * Math.sin(t3) };
  const Tip_rz = { r: W_rz.r + L3, z: W_rz.z - Zee };

  // Gold drive parallelogram points (180 deg - driveCrankAngleDeg offset from forearm)
  const crankAngleA = t3 + Math.PI - ((params.driveCrankAngleDeg || 0) * Math.PI) / 180;
  const C1_rz = { r: S_rz.r + driveCrankLen * Math.cos(crankAngleA), z: S_rz.z + driveCrankLen * Math.sin(crankAngleA) };
  const C2_rz = { r: E_rz.r + driveCrankLen * Math.cos(crankAngleA), z: E_rz.z + driveCrankLen * Math.sin(crankAngleA) };

  // Purple leveler parallelogram points (vertical posts)
  const V0_rz = { r: S_rz.r, z: S_rz.z + levelerPostLen };
  const V1_rz = { r: E_rz.r, z: E_rz.z + levelerPostLen };
  const V2_rz = { r: W_rz.r, z: W_rz.z + levelerPostLen };

  const [sx, sy] = toA(S_rz.r, S_rz.z);
  const [ex, ey] = toA(E_rz.r, E_rz.z);
  const [wx, wy] = toA(W_rz.r, W_rz.z);
  const [tx, ty] = toA(Tip_rz.r, Tip_rz.z);
  const [c1x, c1y] = toA(C1_rz.r, C1_rz.z);
  const [c2x, c2y] = toA(C2_rz.r, C2_rz.z);
  const [v0x, v0y] = toA(V0_rz.r, V0_rz.z);
  const [v1x, v1y] = toA(V1_rz.r, V1_rz.z);
  const [v2x, v2y] = toA(V2_rz.r, V2_rz.z);
  const [, platY] = toA(0, Zplatform);

  const viewA = `
    <g id="view-assembly">
      <rect x="24" y="70" width="568" height="400" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2" rx="4" />
      <text x="38" y="92" font-family="Inter, sans-serif" font-size="12" font-weight="700" fill="#0f172a">VIEW A — SIDE ELEVATION ASSEMBLY (DUAL FOUR-BAR LOOPS)</text>
      <text x="38" y="107" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#64748b">Reference Pose: θ₂=62°, θ₃=-38° · Fold Stop: γ=${fmt(params.elbowMinDeg)}°..${fmt(params.elbowMaxDeg)}°</text>

      <!-- Desk Datum Z=0 & Turret Centerline -->
      <line x1="44" y1="${viewABaseY}" x2="572" y2="${viewABaseY}" stroke="#475569" stroke-width="1.2" />
      <text x="48" y="${viewABaseY - 4}" font-family="JetBrains Mono, monospace" font-size="9" fill="#64748b">DESK DATUM Z=0</text>
      <line x1="${viewACx}" y1="122" x2="${viewACx}" y2="${viewABaseY + 14}" stroke="#94a3b8" stroke-width="0.8" stroke-dasharray="6 3 1.5 3" />

      <!-- Raised Platform line -->
      <line x1="${viewACx + 48}" y1="${platY}" x2="565" y2="${platY}" stroke="#059669" stroke-width="1.4" stroke-dasharray="6 3" />
      <text x="562" y="${platY - 5}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="600" fill="#059669">RAISED PLATFORM Zₚ=${fmt(Zplatform)} mm</text>

      <!-- Base & Turret silhouette -->
      <rect x="${viewACx - 42}" y="${viewABaseY - 22}" width="84" height="22" fill="#e2e8f0" stroke="#475569" stroke-width="1.1" />
      <rect x="${viewACx - 20}" y="${sy - 6}" width="40" height="${viewABaseY - 22 - (sy - 6)}" fill="#f1f5f9" stroke="#64748b" stroke-width="1.1" />

      <!-- Purple Wrist-Leveler Four-Bar (Back plane: -offset) -->
      ${drawLinkBar(sx, sy, v0x, v0y, 4.5, '#ede9fe', '#7c3aed', 2.2)}
      ${drawLinkBar(v0x, v0y, v1x, v1y, 3.2, '#ede9fe', '#7c3aed', 2.0)}
      ${drawLinkBar(ex, ey, v1x, v1y, 4.5, '#ede9fe', '#7c3aed', 2.2)}
      ${drawLinkBar(v1x, v1y, v2x, v2y, 3.2, '#ede9fe', '#7c3aed', 2.0)}
      ${drawLinkBar(wx, wy, v2x, v2y, 4.5, '#ede9fe', '#7c3aed', 2.2)}

      <!-- Main Blue Links L1 & L2 (Centerline) -->
      ${drawLinkBar(sx, sy, ex, ey, 8, '#e0f2fe', '#0284c7', 3.4)}
      ${drawLinkBar(ex, ey, wx, wy, 6.5, '#bae6fd', '#0369a1', 3.0)}

      <!-- Gold Forearm-Drive Four-Bar (Front plane: +offset) -->
      ${drawLinkBar(sx, sy, c1x, c1y, 4.8, '#fef3c7', '#d97706', 2.4)}
      ${drawLinkBar(ex, ey, c2x, c2y, 4.8, '#fef3c7', '#d97706', 2.4)}
      ${drawLinkBar(c1x, c1y, c2x, c2y, 3.4, '#fef3c7', '#d97706', 2.0)}

      <!-- Always-Level Wrist Head (L3 & Zee) -->
      <path d="M ${wx} ${wy} L ${tx} ${wy} L ${tx} ${ty}" fill="none" stroke="#0f172a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${wx}" cy="${wy}" r="3.4" fill="#ffffff" stroke="#0f172a" stroke-width="1.4" />
      <circle cx="${tx}" cy="${ty}" r="4.5" fill="#f97316" stroke="#9a3412" stroke-width="1.4" />
      <text x="${tx + 8}" y="${ty + 3}" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="#c2410c">TIP</text>

      <!-- Key Assembly Dimensions -->
      ${dimV(sy, viewABaseY, sx - 26, viewACx - 42, 74, `H=${fmt(shoulderH)}`, '#0f172a')}
      ${Zplatform > 5 ? dimV(platY, viewABaseY, 540, 540, 548, `Zₚ=${fmt(Zplatform)}`, '#059669') : ''}
      ${dimH(wx, tx, wy, wy, wy - 28, `L₃=${fmt(L3)}`, '#0f172a')}
      ${Zee > 5 ? dimV(wy, ty, tx, tx, Math.min(558, tx + 42), `Zₑₑ=${fmt(Zee)}`, '#0f172a') : ''}

      <!-- Callout Labels -->
      <text x="${(sx + ex) / 2 + 12}" y="${(sy + ey) / 2 + 18}" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" fill="#0369a1">L₁=${fmt(L1)}</text>
      <text x="${(ex + wx) / 2 - 28}" y="${(ey + wy) / 2 + 26}" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" fill="#0369a1">L₂=${fmt(L2)}</text>
      <text x="${c1x - 10}" y="${c1y - 12}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="600" fill="#b45309">Crank ${fmt(driveCrankLen)}</text>
      <text x="${v1x + 8}" y="${v1y - 8}" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="600" fill="#6d28d9">Post ${fmt(levelerPostLen)}</text>

      <!-- Legend strip at bottom of View A -->
      <g font-family="Inter, sans-serif" font-size="9.5" fill="#334155">
        <rect x="40" y="446" width="12" height="8" fill="#bae6fd" stroke="#0284c7" />
        <text x="56" y="453">Centerline Links (L₁, L₂)</text>
        <rect x="196" y="446" width="12" height="8" fill="#fef3c7" stroke="#d97706" />
        <text x="212" y="453">Gold Forearm Drive (+${fmt(pushrodOffset)} mm)</text>
        <rect x="382" y="446" width="12" height="8" fill="#ede9fe" stroke="#7c3aed" />
        <text x="398" y="453">Purple Wrist Leveler (−${fmt(pushrodOffset)} mm)</text>
      </g>
    </g>
  `;

  // ==========================================================================
  // VIEW B: INDIVIDUAL PART FLAT PATTERNS (Right Half: x=608..1256, y=70..650)
  // ==========================================================================
  // Scale parts proportionally using a consistent scale so CAD ratios are visually exact
  const maxPartMm = Math.max(L1, L2 + driveCrankLen, 180);
  const sB = Math.min(2.2, 430 / maxPartMm);
  const bx = 660;

  const p1Len = L1 * sB;
  const p2Crank = driveCrankLen * sB;
  const p2Arm = L2 * sB;
  const p3Len = driveCrankLen * sB;
  const p5Len = levelerPostLen * sB;
  const p7aLen = L1 * sB;
  const p7bLen = L2 * sB;
  const p8X = Math.max(18, L3 * sB);
  const p8Z = Math.max(20, Zee * sB);
  const p8Post = Math.max(14, levelerPostLen * sB);

  const viewB = `
    <g id="view-parts">
      <rect x="608" y="70" width="648" height="585" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2" rx="4" />
      <text x="622" y="92" font-family="Inter, sans-serif" font-size="12" font-weight="700" fill="#0f172a">VIEW B — INDIVIDUAL LINKAGE FLAT PATTERNS (CENTER-TO-CENTER HOLE SPACING)</text>
      <text x="622" y="107" font-family="JetBrains Mono, monospace" font-size="9.2" fill="#64748b">Uniform Scale · All distances C-to-C · Boss OD: 20–24 mm (main), 12–14 mm (rods)</text>

      <!-- PART 1: Lower Arm L1 Cheek (x2) -->
      <text x="626" y="132" font-family="Inter, sans-serif" font-size="10.5" font-weight="700" fill="#0369a1">1. LOWER ARM L₁ SIDE CHEEK (U-YOKE) — QTY: 2</text>
      <text x="1242" y="132" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.2" fill="#64748b">4.5 mm thick · 14.5 mm gap · X = ±9.5 mm</text>
      ${drawLinkBar(bx, 158, bx + p1Len, 158, 10, '#e0f2fe', '#0284c7', 4.5)}
      ${dimH(bx, bx + p1Len, 158, 158, 184, `L₁ = ${fmt(L1)} mm C-to-C`, '#0369a1')}
      <text x="${bx}" y="143" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#475569">Shoulder</text>
      <text x="${bx + p1Len}" y="143" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#475569">Elbow</text>

      <!-- PART 2: Forearm L2 + Integral Bellcrank (x1) -->
      <text x="626" y="216" font-family="Inter, sans-serif" font-size="10.5" font-weight="700" fill="#0369a1">2. FOREARM L₂ + ELBOW BELLCRANK (COLLINEAR) — QTY: 1</text>
      <text x="1242" y="216" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.2" fill="#64748b">11 mm beam (X=0) · Tab @ X=+${fmt(pushrodOffset)} mm</text>
      <!-- Bellcrank rearward section (gold) + Forearm main beam (blue) -->
      ${drawLinkBar(bx, 244, bx + p2Crank, 244, 7.5, '#fef3c7', '#d97706', 3.5)}
      ${drawLinkBar(bx + p2Crank, 244, bx + p2Crank + p2Arm, 244, 9, '#bae6fd', '#0369a1', 4.2)}
      ${dimH(bx, bx + p2Crank, 244, 244, 270, `${fmt(driveCrankLen)}`, '#b45309')}
      ${dimH(bx + p2Crank, bx + p2Crank + p2Arm, 244, 244, 270, `L₂ = ${fmt(L2)} mm`, '#0369a1')}
      ${dimH(bx, bx + p2Crank + p2Arm, 244, 244, 290, `TOTAL C-to-C = ${fmt(L2 + driveCrankLen)} mm`, '#0f172a')}
      <text x="${bx}" y="229" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#b45309">Pushrod</text>
      <text x="${bx + p2Crank}" y="229" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#475569">Elbow</text>
      <text x="${bx + p2Crank + p2Arm}" y="229" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#475569">Wrist</text>

      <!-- PART 3 & PART 4: Gold Input Crank & Gold Drive Pushrod -->
      <text x="626" y="324" font-family="Inter, sans-serif" font-size="10.5" font-weight="700" fill="#b45309">3. INPUT CRANK (QTY: 1) &amp; 4. DRIVE PUSHROD (QTY: 1) — GOLD PLANE (+${fmt(pushrodOffset)} mm)</text>
      ${drawLinkBar(bx, 350, bx + p3Len, 350, 7.5, '#fef3c7', '#d97706', 3.5)}
      ${dimH(bx, bx + p3Len, 350, 350, 374, `${fmt(driveCrankLen)} mm`, '#b45309')}
      ${drawLinkBar(bx + Math.max(155, p3Len + 78), 350, bx + Math.max(155, p3Len + 78) + p7aLen, 350, 6, '#fef3c7', '#d97706', 3.0)}
      ${dimH(bx + Math.max(155, p3Len + 78), bx + Math.max(155, p3Len + 78) + p7aLen, 350, 350, 374, `Drive Rod = L₁ = ${fmt(L1)} mm`, '#b45309')}

      <!-- PART 5 & PART 6: Purple Ground Post & Floating Elbow Rocker + Stabilizer Rods -->
      <text x="626" y="408" font-family="Inter, sans-serif" font-size="10.5" font-weight="700" fill="#6d28d9">5/6. LEVELER POST &amp; ROCKER (QTY: 2) + 7. STABILIZER RODS — PURPLE PLANE (−${fmt(pushrodOffset)} mm)</text>
      ${drawLinkBar(bx, 434, bx + p5Len, 434, 7, '#ede9fe', '#7c3aed', 3.2)}
      ${dimH(bx, bx + p5Len, 434, 434, 458, `${fmt(levelerPostLen)} mm`, '#6d28d9')}

      ${drawLinkBar(bx + Math.max(155, p5Len + 78), 426, bx + Math.max(155, p5Len + 78) + p7aLen, 426, 5.2, '#ede9fe', '#7c3aed', 2.8)}
      ${dimH(bx + Math.max(155, p5Len + 78), bx + Math.max(155, p5Len + 78) + p7aLen, 426, 426, 447, `Lower Stab Rod = L₁ = ${fmt(L1)} mm`, '#6d28d9')}

      ${drawLinkBar(bx + Math.max(155, p5Len + 78), 472, bx + Math.max(155, p5Len + 78) + p7bLen, 472, 5.2, '#ede9fe', '#7c3aed', 2.8)}
      ${dimH(bx + Math.max(155, p5Len + 78), bx + Math.max(155, p5Len + 78) + p7bLen, 472, 472, 493, `Upper Stab Rod = L₂ = ${fmt(L2)} mm`, '#6d28d9')}

      <!-- PART 8: Always-Level Wrist & IMU Tool Head Bracket -->
      <text x="626" y="522" font-family="Inter, sans-serif" font-size="10.5" font-weight="700" fill="#0f172a">8. ALWAYS-LEVEL WRIST BRACKET + IMU MOUNT — QTY: 1</text>
      <text x="1242" y="522" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="9.2" fill="#64748b">Lug @ X=−${fmt(pushrodOffset)} mm · Quill @ X=0</text>
      <!-- Draw L-shaped head bracket with upward purple lug (clean clearance below heading) -->
      <g>
        <!-- Vertical lug rising from Wrist Pivot (bx+48, 594) -->
        ${drawLinkBar(bx + 48, 594, bx + 48, 594 - Math.min(44, p8Post), 6.2, '#ede9fe', '#7c3aed', 2.8)}
        <!-- Horizontal cantilever L3 + vertical quill Zee -->
        <path d="M ${bx + 48} 594 L ${bx + 48 + Math.min(110, p8X)} 594 L ${bx + 48 + Math.min(110, p8X)} ${594 + Math.min(44, p8Z)}" fill="none" stroke="#334155" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M ${bx + 48} 594 L ${bx + 48 + Math.min(110, p8X)} 594 L ${bx + 48 + Math.min(110, p8X)} ${594 + Math.min(44, p8Z)}" fill="none" stroke="#e2e8f0" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${bx + 48}" cy="594" r="3.6" fill="#ffffff" stroke="#0f172a" stroke-width="1.4" />
        <circle cx="${bx + 48 + Math.min(110, p8X)}" cy="${594 + Math.min(44, p8Z)}" r="4.5" fill="#f97316" stroke="#9a3412" stroke-width="1.3" />
        <!-- IMU chip pad -->
        <rect x="${bx + 48 + Math.min(110, p8X) * 0.3}" y="580" width="22" height="7" fill="#2563eb" rx="1.5" />
        <text x="${bx + 48 + Math.min(110, p8X) * 0.3 + 11}" y="576" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#1d4ed8">IMU</text>
        ${dimV(594 - Math.min(44, p8Post), 594, bx + 48, bx + 48, bx + 2, `${fmt(levelerPostLen)}`, '#6d28d9')}
        ${dimH(bx + 48, bx + 48 + Math.min(110, p8X), 594, 594, 558, `L₃=${fmt(L3)}`, '#0f172a')}
        ${dimV(594, 594 + Math.min(44, p8Z), bx + 48 + Math.min(110, p8X), bx + 48 + Math.min(110, p8X), bx + 48 + Math.min(110, p8X) + 46, `Zₑₑ=${fmt(Zee)}`, '#0f172a')}
      </g>

      <!-- CAD Matching Rules Box inside bottom-right of View B -->
      <rect x="920" y="542" width="322" height="100" fill="#f8fafc" stroke="#94a3b8" stroke-width="1" rx="4" />
      <text x="932" y="560" font-family="Inter, sans-serif" font-size="10" font-weight="700" fill="#0f172a">CRITICAL FOUR-BAR MATCHING RULES</text>
      <g font-family="JetBrains Mono, monospace" font-size="9.2" fill="#334155">
        <text x="932" y="577">• Gold Crank == Elbow Bellcrank (${fmt(driveCrankLen)} mm)</text>
        <text x="932" y="592">• Gold Drive Rod == Lower Arm L₁ (${fmt(L1)} mm)</text>
        <text x="932" y="607">• Purple Post == Rocker == Wrist Lug (${fmt(levelerPostLen)} mm)</text>
        <text x="932" y="622">• Purple Rods == L₁ (${fmt(L1)}) &amp; L₂ (${fmt(L2)} mm)</text>
        <text x="932" y="636" fill="#0369a1">• Bore print clearance: +0.15 mm (PETG)</text>
      </g>
    </g>
  `;

  // ==========================================================================
  // VIEW C: LATERAL X-PLANE STACKING SECTION (Bottom-Left: x=24..590, y=486..876)
  // ==========================================================================
  const secCx = 308;
  const secY = 612;
  const sX = 4.8; // px per mm lateral X
  const offPx = pushrodOffset * sX;
  const cheekPx = 9.5 * sX;
  const pulleyPx = Math.max(28, pushrodOffset + 10) * sX;

  const viewC = `
    <g id="view-stacking">
      <rect x="24" y="486" width="568" height="390" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2" rx="4" />
      <text x="38" y="508" font-family="Inter, sans-serif" font-size="12" font-weight="700" fill="#0f172a">VIEW C — LATERAL STACKING PLANES (ZERO-COLLISION 20° FLAT FOLD)</text>
      <text x="38" y="523" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#64748b">Front cross-section along pivot shaft · Outboard offset keeps parallel rods clear of U-yoke</text>

      <!-- Pivot shaft horizontal centerline -->
      <line x1="60" y1="${secY}" x2="556" y2="${secY}" stroke="#475569" stroke-width="1" stroke-dasharray="6 3 1.5 3" />
      <rect x="${secCx - pulleyPx - 14}" y="${secY - 5}" width="${(pulleyPx + 14) * 2}" height="10" fill="#e2e8f0" stroke="#64748b" stroke-width="1" />
      <!-- Arm Centerline X=0 -->
      <line x1="${secCx}" y1="538" x2="${secCx}" y2="700" stroke="#0284c7" stroke-width="0.9" stroke-dasharray="5 3" />
      <text x="${secCx}" y="534" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" fill="#0284c7">CL (X=0)</text>

      <!-- Left GT2 Pulley (-28 mm) -->
      <rect x="${secCx - pulleyPx - 16}" y="${secY - 38}" width="32" height="76" rx="2" fill="#f1f5f9" stroke="#64748b" stroke-width="1.2" />
      <text x="${secCx - pulleyPx}" y="${secY - 43}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#475569">M2 GT2</text>

      <!-- Right GT2 Pulley (+28 mm) -->
      <rect x="${secCx + pulleyPx - 16}" y="${secY - 38}" width="32" height="76" rx="2" fill="#f1f5f9" stroke="#64748b" stroke-width="1.2" />
      <text x="${secCx + pulleyPx}" y="${secY - 43}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#475569">M3 GT2</text>

      <!-- Purple Wrist Leveler Plane (-pushrodOffset) -->
      <rect x="${secCx - offPx - 10}" y="${secY - 52}" width="20" height="72" rx="3" fill="#ede9fe" stroke="#7c3aed" stroke-width="1.4" />
      <text x="${secCx - offPx}" y="${secY - 57}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" fill="#6d28d9">Leveler</text>

      <!-- L1 Left Cheek (-9.5 mm) -->
      <rect x="${secCx - cheekPx - 10}" y="${secY - 34}" width="20" height="68" rx="2" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.4" />
      <text x="${secCx - cheekPx}" y="${secY + 46}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#0369a1">L₁ L</text>

      <!-- L2 Center Forearm (0 mm, 11 mm wide -> tucks cleanly between L1 cheeks!) -->
      <rect x="${secCx - 24}" y="${secY - 26}" width="48" height="52" rx="3" fill="#bae6fd" stroke="#0369a1" stroke-width="1.6" />
      <text x="${secCx}" y="${secY + 3}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="#0c4a6e">L₂ (11)</text>

      <!-- L1 Right Cheek (+9.5 mm) -->
      <rect x="${secCx + cheekPx - 10}" y="${secY - 34}" width="20" height="68" rx="2" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.4" />
      <text x="${secCx + cheekPx}" y="${secY + 46}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" fill="#0369a1">L₁ R</text>

      <!-- Gold Drive Pushrod Plane (+pushrodOffset) -->
      <rect x="${secCx + offPx - 10}" y="${secY - 52}" width="20" height="72" rx="3" fill="#fef3c7" stroke="#d97706" stroke-width="1.4" />
      <text x="${secCx + offPx}" y="${secY - 57}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" fill="#b45309">Drive</text>

      <!-- Stacking Dimensions -->
      ${dimH(secCx - offPx, secCx, secY + 20, secY + 26, 686, `−${fmt(pushrodOffset)} mm`, '#6d28d9')}
      ${dimH(secCx, secCx + offPx, secY + 26, secY + 20, 686, `+${fmt(pushrodOffset)} mm`, '#b45309')}
      ${dimH(secCx - cheekPx, secCx + cheekPx, secY + 34, secY + 34, 710, `19.0 mm`, '#0369a1')}
      <text x="${secCx}" y="726" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="600" fill="#0369a1">U-Yoke Cheek C-to-C: 19.0 mm (14.5 mm inner gap for L₂)</text>

      <!-- Practical Clearance Notes -->
      <rect x="42" y="736" width="532" height="124" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1" rx="4" />
      <text x="54" y="756" font-family="Inter, sans-serif" font-size="10.5" font-weight="700" fill="#0f172a">CAD ASSEMBLY &amp; CLEARANCE CHECKLIST</text>
      <g font-family="Inter, sans-serif" font-size="10" fill="#334155">
        <text x="54" y="776">1. <tspan font-weight="700">Open U-Yoke on L₁:</tspan> Connect the left &amp; right L₁ cheeks only near the shoulder end (0–30 mm)</text>
        <text x="68" y="791">so the 11 mm forearm L₂ tucks cleanly between them down to γ = ${fmt(params.elbowMinDeg)}°.</text>
        <text x="54" y="810">2. <tspan font-weight="700">Outboard Planes (±${fmt(pushrodOffset)} mm):</tspan> Place gold drive rods at +${fmt(pushrodOffset)} mm and purple leveler rods</text>
        <text x="68" y="825">at −${fmt(pushrodOffset)} mm with 1–2 mm printed washer shims so parallel links never rub.</text>
        <text x="54" y="844">3. <tspan font-weight="700">Raised Work Plane:</tspan> Platform at Zₚ = ${fmt(Zplatform)} mm yields ${band.valid ? `${fmt(band.rMin)}–${fmt(band.rMax)} mm (${fmt(band.usableDepth)} mm band)` : 'no slice'}.</text>
      </g>
    </g>
  `;

  // ==========================================================================
  // VIEW D: COMPACT PART SCHEDULE & TITLE BLOCK (Bottom-Right: x=608..1256, y=670..876)
  // ==========================================================================
  const rows: Array<[string, string, string, string, string]> = [
    ['1. Lower Arm Cheek (L₁)', `${fmt(L1)} mm`, '±9.5 mm', '2', 'Open U-yoke'],
    ['2. Forearm + Bellcrank', `${fmt(L2)} + ${fmt(driveCrankLen)} mm`, '0 / +' + fmt(pushrodOffset), '1', 'Collinear 3-hole'],
    ['3. Input Crank (M3)', `${fmt(driveCrankLen)} mm`, `+${fmt(pushrodOffset)} mm`, '1', 'Matches bellcrank'],
    ['4. Drive Pushrod (Gold)', `${fmt(L1)} mm`, `+${fmt(pushrodOffset)} mm`, '1', 'Matches L₁'],
    ['5. Fixed Ground Post', `${fmt(levelerPostLen)} mm`, `−${fmt(pushrodOffset)} mm`, '1', 'Fixed to turret'],
    ['6. Floating Elbow Rocker', `${fmt(levelerPostLen)} mm`, `−${fmt(pushrodOffset)} mm`, '1', 'Idler on elbow'],
    ['7. Stabilizer Rods (L/U)', `${fmt(L1)} / ${fmt(L2)} mm`, `−${fmt(pushrodOffset)} mm`, '1 ea', 'Matches L₁ & L₂'],
    ['8. Level Head + IMU', `L₃=${fmt(L3)}, Zₑₑ=${fmt(Zee)}`, `0 / −${fmt(pushrodOffset)}`, '1', `Lug=${fmt(levelerPostLen)} mm`],
  ];

  const tableRowsSvg = rows
    .map((r, i) => {
      const y = 720 + i * 18.5;
      const bg = i % 2 === 0 ? '#f8fafc' : '#ffffff';
      return `
        <rect x="616" y="${y - 12}" width="632" height="18.5" fill="${bg}" />
        <text x="624" y="${y}" font-family="Inter, sans-serif" font-size="9.5" font-weight="600" fill="#0f172a">${esc(r[0])}</text>
        <text x="802" y="${y}" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="#0369a1">${esc(r[1])}</text>
        <text x="954" y="${y}" font-family="JetBrains Mono, monospace" font-size="9.2" fill="#475569">${esc(r[2])}</text>
        <text x="1044" y="${y}" font-family="JetBrains Mono, monospace" font-size="9.2" fill="#0f172a">${esc(r[3])}</text>
        <text x="1090" y="${y}" font-family="Inter, sans-serif" font-size="9.2" fill="#475569">${esc(r[4])}</text>
      `;
    })
    .join('');

  const viewD = `
    <g id="view-bom">
      <rect x="608" y="670" width="648" height="206" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2" rx="4" />
      <rect x="608" y="670" width="648" height="26" fill="#0f172a" rx="4" />
      <text x="622" y="687" font-family="Inter, sans-serif" font-size="11" font-weight="700" fill="#ffffff">LINKAGE DIMENSION SCHEDULE (ALL DIMENSIONS IN mm · CENTER-TO-CENTER)</text>
      <g font-family="JetBrains Mono, monospace" font-size="8.8" font-weight="700" fill="#64748b">
        <text x="624" y="706">PART NAME</text>
        <text x="802" y="706">C-TO-C LENGTH</text>
        <text x="954" y="706">X-PLANE</text>
        <text x="1040" y="706">QTY</text>
        <text x="1090" y="706">KEY CONSTRAINT</text>
      </g>
      <line x1="616" y1="710" x2="1248" y2="710" stroke="#cbd5e1" stroke-width="1" />
      ${tableRowsSvg}
    </g>
  `;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect x="0" y="0" width="${W}" height="${H}" fill="#f1f5f9" />
  <rect x="10" y="10" width="${W - 20}" height="${H - 20}" fill="#f8fafc" stroke="#0f172a" stroke-width="2" />

  <!-- Top Engineering Header Banner -->
  <rect x="24" y="20" width="${W - 48}" height="40" fill="#0f172a" rx="4" />
  <text x="40" y="38" font-family="Inter, sans-serif" font-size="14" font-weight="700" fill="#ffffff">CUSTOM NEMA 17 PARALLELOGRAM ROBOT ARM — CAD DIMENSIONAL SHEET</text>
  <text x="40" y="52" font-family="JetBrains Mono, monospace" font-size="9.5" fill="#94a3b8">L₁=${fmt(L1)} · L₂=${fmt(L2)} · H=${fmt(shoulderH)} · L₃=${fmt(L3)} · Zₑₑ=${fmt(Zee)} · Zₚ=${fmt(Zplatform)} · Crank=${fmt(driveCrankLen)} · Post=${fmt(levelerPostLen)} · Offset=±${fmt(pushrodOffset)} mm</text>
  <text x="${W - 40}" y="44" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#38bdf8">UNITS: mm · THIRD ANGLE</text>

  ${viewA}
  ${viewB}
  ${viewC}
  ${viewD}
</svg>`;
}
