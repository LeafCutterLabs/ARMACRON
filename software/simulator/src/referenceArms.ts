// Real-world reference envelope models for comparing the custom NEMA 17 Parallelogram Arm
// against the 102-series open-source desktop robotic arms (SO-ARM102, Star Arm 102 / SR-102, SO-ARM101).

import { BASELINE_PARAMS, BoundaryPoint, DEG2RAD, FREENOVE_PARAMS, computeRZEnvelope, sliceEnvelopeAtZ } from './kinematics';

export type ReferenceArmId = 'none' | 'customBaseline' | 'freenoveRef' | 'so102' | 'sr102' | 'both102' | 'so101';
export type ReferencePosture = 'topdown' | 'fullreach';

export interface ReferenceArmSpec {
  id: 'customBaseline' | 'freenoveRef' | 'so102' | 'sr102' | 'so101';
  name: string;
  shortName: string;
  colorHex: string;
  colorInt: number;
  dof: string;
  actuators: string;
  maxReachMm: number;        // Spec max horizontal reach (extended wrist/gripper)
  optimalReachMm?: number;   // Optional 70% optimal payload radius (e.g. Star Arm 102)
  baseSweepHalfDeg: number;  // +/- half sweep around +Y
  payloadGrams: number;
  repeatabilityText: string;
  // Simplified planar kinematic model for R-Z workspace generation:
  // Shoulder pivot (r0, H), upper arm L1, forearm L2, wrist-to-tip Ltool
  shoulderOffsetR: number;
  shoulderH: number;
  L1: number;
  L2: number;
  Ltool: number;             // Wrist pivot to gripper tip length
  baseDeadzoneR: number;     // Minimum inner radius clearing base turret/servos
  shoulderMinDeg: number;    // Pitch above horizontal
  shoulderMaxDeg: number;
  elbowMinIncludedDeg: number;
  elbowMaxIncludedDeg: number;
  notes: string;
}

export const REFERENCE_ARMS: Record<'customBaseline' | 'freenoveRef' | 'so102' | 'sr102' | 'so101', ReferenceArmSpec> = {
  customBaseline: {
    id: 'customBaseline',
    name: 'Custom Flat-Fold (140/140)',
    shortName: 'Custom 140/140',
    colorHex: '#22d3ee',
    colorInt: 0x22d3ee,
    dof: '3-DOF Level · Flat-Fold',
    actuators: 'NEMA 17 + 9mm GT2',
    maxReachMm: 310,
    baseSweepHalfDeg: 135,
    payloadGrams: 250,
    repeatabilityText: '~0.1 mm',
    shoulderOffsetR: 40,
    shoulderH: 100,
    L1: 140,
    L2: 140,
    Ltool: 50,
    baseDeadzoneR: 50,
    shoulderMinDeg: -20,
    shoulderMaxDeg: 140,
    elbowMinIncludedDeg: 20,
    elbowMaxIncludedDeg: 150,
    notes: 'Your 140/140 flat-fold baseline (20° elbow stop, ±135° sweep).',
  },
  freenoveRef: {
    id: 'freenoveRef',
    name: 'Freenove FNK0036 (Triplate)',
    shortName: 'Freenove FNK0036',
    colorHex: '#fb923c',
    colorInt: 0xfb923c,
    dof: '3-DOF Level · Triplate',
    actuators: '3× NEMA 17 + 2GT-214',
    maxReachMm: 357,
    baseSweepHalfDeg: 120,
    payloadGrams: 300,
    repeatabilityText: '~0.2 mm',
    shoulderOffsetR: 48,
    shoulderH: 115,
    L1: 160,
    L2: 160,
    Ltool: 35,
    baseDeadzoneR: 60,
    shoulderMinDeg: -10,
    shoulderMaxDeg: 115,
    elbowMinIncludedDeg: 38,
    elbowMaxIncludedDeg: 150,
    notes: 'Freenove metal kit (160/160 links, 38° metal fold stop, ±120° sweep).',
  },
  so102: {
    id: 'so102',
    name: 'SO-ARM102 (Robonine)',
    shortName: 'SO-ARM102',
    colorHex: '#e879f9',
    colorInt: 0xe879f9,
    dof: '5-DOF + Parallel Gripper',
    actuators: 'Feetech STS3250/3215 servos',
    maxReachMm: 483,
    baseSweepHalfDeg: 176, // 352 deg total rotation
    payloadGrams: 300,
    repeatabilityText: '~0.1 mm',
    // Modeled to match 483 mm full horizontal reach, 224 deg shoulder, 243 deg elbow, PET-CF frame
    // L1 + L2 + Ltool + shoulderOffsetR = 172 + 166 + 115 + 30 = 483 mm
    shoulderOffsetR: 30,
    shoulderH: 118,
    L1: 172,
    L2: 166,
    Ltool: 115,
    baseDeadzoneR: 82,
    shoulderMinDeg: -15,
    shoulderMaxDeg: 145,
    elbowMinIncludedDeg: 28,
    elbowMaxIncludedDeg: 175,
    notes: '352° base sweep, 483 mm extended reach, ~368 mm wrist reach (top-down gripper).',
  },
  sr102: {
    id: 'sr102',
    name: 'Star Arm 102-FL (Fashion Star)',
    shortName: 'Star Arm 102-FL',
    colorHex: '#fbbf24',
    colorInt: 0xfbbf24,
    dof: '6+1 DoF (Pieper Wrist)',
    actuators: 'Fashion Star RA8 / RX8 bus servos',
    maxReachMm: 420,
    optimalReachMm: 294, // 70% recommended working radius for 500g payload
    baseSweepHalfDeg: 110, // +/- 110 deg (220 deg total)
    payloadGrams: 500,
    repeatabilityText: '±0.5 mm',
    // Exact CAD KHZY-44 dimensions: H=92.38, L1=121.62, L2=111.32, Wrist+Gripper=186.68 -> 419.62 mm
    shoulderOffsetR: 0,
    shoulderH: 92.4,
    L1: 121.6,
    L2: 111.3,
    Ltool: 186.7,
    baseDeadzoneR: 72,
    shoulderMinDeg: 0,
    shoulderMaxDeg: 180,
    elbowMinIncludedDeg: 25,
    elbowMaxIncludedDeg: 175,
    notes: 'Official CAD KHZY-44: H=92.4, L1=121.6, L2=111.3, Wrist+Gripper=186.7 mm (420 mm max, 294 mm 70% load zone).',
  },
  so101: {
    id: 'so101',
    name: 'SO-ARM101 (LeRobot)',
    shortName: 'SO-ARM101',
    colorHex: '#a78bfa',
    colorInt: 0xa78bfa,
    dof: '5-DOF + Jaw Gripper',
    actuators: 'Feetech STS3215 servos',
    maxReachMm: 396,
    baseSweepHalfDeg: 110, // ~220 deg standard calibration sweep
    payloadGrams: 200,
    repeatabilityText: '~1–2 mm',
    // Exact URDF origins: upper_arm=116 mm, lower_arm=135 mm, shoulder offset=30.4 mm, H=117 mm, tool=115 mm
    shoulderOffsetR: 30,
    shoulderH: 117,
    L1: 116,
    L2: 135,
    Ltool: 115,
    baseDeadzoneR: 75,
    shoulderMinDeg: -10,
    shoulderMaxDeg: 135,
    elbowMinIncludedDeg: 32,
    elbowMaxIncludedDeg: 172,
    notes: 'Baseline LeRobot URDF: L1=116 mm, L2=135 mm, ~396 mm extended reach, ~281 mm top-down reach.',
  },
};

export interface ReferenceEnvelopeData {
  spec: ReferenceArmSpec;
  posture: ReferencePosture;
  rzOutline: Array<{ r: number; z: number }>; // Closed R-Z cross-section polygon (clipped Z >= 0, R >= deadzone)
  maxR: number;
  maxZ: number;
  platformRMin: number;
  platformRMax: number;
  platformDepth: number;
  platformValid: boolean;
  deskRMin: number;
  deskRMax: number;
  deskDepth: number;
}

// Computes an analytical-quality R-Z workspace contour for a serial 2-link + wrist reference arm.
// - In 'topdown' posture, the wrist points vertically downward (z_tip = z_wrist - Ltool, r_tip = r_wrist),
//   providing an apples-to-apples comparison with the parallelogram arm's always-level vertical tool head!
// - In 'fullreach' posture, the wrist can pitch radially outward along the reach direction (adding +Ltool to outer radius).
export function computeReferenceEnvelope(
  spec: ReferenceArmSpec,
  posture: ReferencePosture,
  zPlatform: number
): ReferenceEnvelopeData {
  // For exact parallelogram reference arms (Custom 140/140 & Freenove FNK0036), use the EXACT analytical solver!
  if (spec.id === 'customBaseline' || spec.id === 'freenoveRef') {
    const srcParams = spec.id === 'customBaseline' ? BASELINE_PARAMS : FREENOVE_PARAMS;
    const bp = computeRZEnvelope(srcParams, 36);
    const rzOutline = bp.map((p) => ({ r: p.r, z: p.z }));
    let maxR = 0;
    let maxZ = 0;
    for (const p of rzOutline) {
      if (p.r > maxR) maxR = p.r;
      if (p.z > maxZ) maxZ = p.z;
    }
    const pickBest = (ivs: Array<[number, number]>) => {
      if (ivs.length === 0) return { valid: false, min: 0, max: 0, depth: 0 };
      let best = ivs[0];
      let bestSpan = -1;
      for (const iv of ivs) {
        const lo = Math.max(0, iv[0]);
        if (iv[1] - lo > bestSpan) {
          bestSpan = iv[1] - lo;
          best = [lo, iv[1]];
        }
      }
      return { valid: bestSpan > 1, min: best[0], max: best[1], depth: Math.max(0, best[1] - best[0]) };
    };
    const plat = pickBest(sliceEnvelopeAtZ(bp, zPlatform));
    const desk = pickBest(sliceEnvelopeAtZ(bp, 2));
    return {
      spec,
      posture: 'topdown',
      rzOutline,
      maxR,
      maxZ,
      platformRMin: plat.min,
      platformRMax: plat.max,
      platformDepth: plat.depth,
      platformValid: plat.valid,
      deskRMin: desk.min,
      deskRMax: desk.max,
      deskDepth: desk.depth,
    };
  }

  const {
    shoulderOffsetR,
    shoulderH,
    L1,
    L2,
    Ltool,
    baseDeadzoneR,
    shoulderMinDeg,
    shoulderMaxDeg,
    elbowMinIncludedDeg,
    elbowMaxIncludedDeg,
  } = spec;

  const gammaMin = elbowMinIncludedDeg * DEG2RAD;
  const gammaMax = elbowMaxIncludedDeg * DEG2RAD;

  // Wrist distance bounds from shoulder pivot
  const dMinBase = Math.sqrt(L1 * L1 + L2 * L2 - 2 * L1 * L2 * Math.cos(gammaMin));
  const dMaxBase = Math.sqrt(L1 * L1 + L2 * L2 - 2 * L1 * L2 * Math.cos(gammaMax));

  const extraOuter = posture === 'fullreach' ? Ltool : 0;
  const zShift = posture === 'topdown' ? -Ltool : 0;

  const rOuter = dMaxBase + extraOuter;
  const rInner = Math.max(25, dMinBase);

  // Sample outer dome arc from low pitch to high pitch, then inner deadzone/fold arc back down,
  // clipped cleanly to Z >= 0 (desk surface) and R >= baseDeadzoneR (turret body clearance).
  const rawPts: Array<{ r: number; z: number }> = [];
  const phiMin = (shoulderMinDeg - 28) * DEG2RAD;
  const phiMax = (shoulderMaxDeg - 15) * DEG2RAD;
  const steps = 64;

  // Outer arc (bottom-front -> over top)
  for (let i = 0; i <= steps; i++) {
    const phi = phiMin + (i / steps) * (phiMax - phiMin);
    const r = shoulderOffsetR + rOuter * Math.cos(phi);
    const z = shoulderH + rOuter * Math.sin(phi) + zShift;
    rawPts.push({ r, z });
  }

  // Inner arc (top -> bottom-front)
  for (let i = steps; i >= 0; i--) {
    const phi = phiMin + (i / steps) * (phiMax - phiMin);
    const r = shoulderOffsetR + rInner * Math.cos(phi);
    const z = shoulderH + rInner * Math.sin(phi) + zShift;
    rawPts.push({ r, z });
  }

  // Clip polygon by half-planes: Z >= 0 (desk) and R >= baseDeadzoneR (turret body)
  const clipHalfPlane = (
    poly: Array<{ r: number; z: number }>,
    keep: (p: { r: number; z: number }) => number
  ) => {
    const out: Array<{ r: number; z: number }> = [];
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const da = keep(a);
      const db = keep(b);
      const aIn = da >= 0;
      const bIn = db >= 0;
      if (aIn && bIn) {
        out.push(a);
      } else if (aIn && !bIn) {
        out.push(a);
        const t = da / (da - db);
        out.push({ r: a.r + t * (b.r - a.r), z: a.z + t * (b.z - a.z) });
      } else if (!aIn && bIn) {
        const t = da / (da - db);
        out.push({ r: a.r + t * (b.r - a.r), z: a.z + t * (b.z - a.z) });
      }
    }
    return out;
  };

  let rzOutline = clipHalfPlane(rawPts, (p) => p.z); // Z >= 0
  rzOutline = clipHalfPlane(rzOutline, (p) => p.r - baseDeadzoneR); // R >= baseDeadzoneR

  let maxR = 0;
  let maxZ = 0;
  for (const p of rzOutline) {
    if (p.r > maxR) maxR = p.r;
    if (p.z > maxZ) maxZ = p.z;
  }

  // Convert to BoundaryPoint-compatible array for slicing at zPlatform and Z = 2 mm (desk)
  const asBP: BoundaryPoint[] = rzOutline.map((p) => ({
    r: p.r,
    z: p.z,
    theta2: 0,
    theta3: 0,
    edgeKind: 'ELBOW_MAX',
  }));

  const pickBest = (ivs: Array<[number, number]>) => {
    if (ivs.length === 0) return { valid: false, min: 0, max: 0, depth: 0 };
    let best = ivs[0];
    let bestSpan = -1;
    for (const iv of ivs) {
      if (iv[1] - iv[0] > bestSpan) {
        bestSpan = iv[1] - iv[0];
        best = iv;
      }
    }
    return { valid: bestSpan > 1, min: best[0], max: best[1], depth: Math.max(0, best[1] - best[0]) };
  };

  const plat = pickBest(sliceEnvelopeAtZ(asBP, Math.max(1, zPlatform)));
  const desk = pickBest(sliceEnvelopeAtZ(asBP, 2));

  return {
    spec,
    posture,
    rzOutline,
    maxR,
    maxZ,
    platformRMin: plat.min,
    platformRMax: plat.max,
    platformDepth: plat.depth,
    platformValid: plat.valid,
    deskRMin: desk.min,
    deskRMax: desk.max,
    deskDepth: desk.depth,
  };
}

export function getActiveReferenceSpecs(id: ReferenceArmId): ReferenceArmSpec[] {
  if (id === 'none') return [];
  if (id === 'both102') return [REFERENCE_ARMS.so102, REFERENCE_ARMS.sr102];
  return [REFERENCE_ARMS[id]];
}
