// Exact kinematics, analytical convex joint-space envelope, platform band slicing,
// rectangle fit verification, and static torque model for a NEMA 17 Parallelogram Robot Arm.

export type ArmArchitecture = 'custom' | 'freenove' | 'hybrid' | 'sr102';

export interface ArmParams {
  architecture: ArmArchitecture; // 'custom' | 'freenove' | 'sr102' (Serial 6-DoF servo-in-joint arm)
  L1: number;            // Lower arm / Bicep length (mm)
  L2: number;            // Forearm length (mm)
  H: number;             // Shoulder pivot height above base datum (mm)
  L3: number;            // Horizontal wrist-to-tip offset (or wrist-to-gripper length in SR102) (mm)
  Zee: number;           // Vertical drop from wrist pivot to tool tip (mm)
  Zplatform: number;     // Raised work platform height above base datum (mm)
  elbowMinDeg: number;   // Minimum interior included elbow angle gamma (deg)
  elbowMaxDeg: number;   // Maximum interior included elbow angle gamma (deg)
  theta2MinDeg: number;  // Lower arm minimum pitch above horizontal (deg)
  theta2MaxDeg: number;  // Lower arm maximum pitch above horizontal (deg)
  theta3MinDeg: number;  // Forearm minimum ground-referenced pitch (deg)
  theta3MaxDeg: number;  // Forearm maximum ground-referenced pitch (deg)
  baseSweepDeg: number;  // Half-sweep +/- around forward +Y axis (deg, 180 = full 360)
  pushrodOffset: number; // Outboard lateral offset of parallel rods (mm)
  driveCrankLen: number; // Gold forearm-drive input crank & elbow bellcrank length (mm)
  driveCrankAngleDeg: number; // Gold crank clocking offset from 180° inline (+deg = tilted forward/up, -deg = back)
  levelerPostLen: number;// Vertical height of leveler post / Freenove No.4 triplate (mm)
  triplateSpread: number;// Horizontal half-spread of Freenove No.4 triangular triplate & No.1 horn (mm)
  wristPitchDeg: number; // SR102 articulated wrist pitch angle (-90 = straight down, 0 = horizontal forward)
  targetRectW: number;   // Target work area width along X (mm)
  targetRectD: number;   // Target work area depth along Y (mm)
  targetBoxH: number;    // Target 3D work cube height along Z above Zplatform (mm)
  payloadGrams: number;  // Head + IMU + payload mass (g)
  beltRatio: number;     // GT2 belt reduction ratio (parallelogram arms; 1:1 direct servo on SR102)
  motorTorqueNm: number; // Motor/servo torque rating (N·m)
}

export const BASELINE_PARAMS: ArmParams = {
  architecture: 'custom',
  L1: 140,
  L2: 140,
  H: 100,
  L3: 40,
  Zee: 50,
  Zplatform: 50,
  elbowMinDeg: 20,
  elbowMaxDeg: 150,
  theta2MinDeg: -20,
  theta2MaxDeg: 140,
  theta3MinDeg: -100,
  theta3MaxDeg: 50,
  baseSweepDeg: 135,
  pushrodOffset: 18,
  driveCrankLen: 32,
  driveCrankAngleDeg: 0,
  levelerPostLen: 24,
  triplateSpread: 26,
  wristPitchDeg: -90,
  targetRectW: 220,
  targetRectD: 150,
  targetBoxH: 120,
  payloadGrams: 250,
  beltRatio: 5,
  motorTorqueNm: 0.45,
};

// Freenove Robot Arm Kit (FNK0036) — All-metal sheet-metal U-turret (No.1), 3x NEMA17 on turret,
// 51106 thrust bearing, 2GT-16 + 2GT-214 belts, coaxial gears (No.7/8), triangular elbow triplate (No.4)
export const FREENOVE_PARAMS: ArmParams = {
  architecture: 'freenove',
  L1: 160,
  L2: 160,
  H: 115,
  L3: 48,
  Zee: 35,
  Zplatform: 0,
  elbowMinDeg: 38,
  elbowMaxDeg: 150,
  theta2MinDeg: -10,
  theta2MaxDeg: 115,
  theta3MinDeg: -85,
  theta3MaxDeg: 45,
  baseSweepDeg: 120,
  pushrodOffset: 24,
  driveCrankLen: 42,
  driveCrankAngleDeg: 0,
  levelerPostLen: 38,
  triplateSpread: 26,
  wristPitchDeg: -90,
  targetRectW: 220,
  targetRectD: 150,
  targetBoxH: 120,
  payloadGrams: 300,
  beltRatio: 5.5,
  motorTorqueNm: 0.45,
};

// Hybrid Best-of-Both Design (100% Collision-Free + Max-Volume 150/150 + Zero-Overhang Tucked Gold + Centered Purple):
// - All 3 NEMA 17s equidistant at R_cg = 68.0 mm (120° triangle) -> exact (0.0, 0.0) CG over Ø120 mm slewing ring!
// - Rear M3 lowered flush to Z=48 mm @ R=-68 mm -> +5.0 mm Gold-rod & +17.0 mm C1 clearance across EVERY joint pose!
// - Centered Purple Triplate No.4 (32x32 mm, X=0) & Integral Tucked Gold (30 mm, +5°, X=+6 mm) inside 27 mm Bicep U-yoke
// - Clean hard stops: theta2=[5°, 132°] (never dips below shoulder!), theta3=[-100°, 25°], L3=35 mm -> 46.9 L in [0..180], all 8 cube corners fit!
export const HYBRID_PARAMS: ArmParams = {
  architecture: 'hybrid',
  L1: 150,
  L2: 150,
  H: 65,
  L3: 35,        // Compact 35 mm tool offset aligns vertical tool closely under the 32 mm Purple pin (-13% leveler load!)
  Zee: 25,       // Shortened 25 mm quill centers crescent belly inside Z=[0..180] & cuts tool wobble in half!
  Zplatform: 25, // Slim 25 mm lifted work surface -> 245.2 mm depth, +35.7 mm rect margin, all 8 cube corners fit!
  elbowMinDeg: 20,
  elbowMaxDeg: 160, // Safe 25° working transmission angle at 160° with +5° Gold Crank!
  theta2MinDeg: 5,  // Bicep never dips below shoulder height (zero workspace loss in 0..180 mm!)
  theta2MaxDeg: 132,
  theta3MinDeg: -100,
  theta3MaxDeg: 25, // Caps unnecessary >215 mm overshoot & guarantees +5 mm Gold-to-M3 clearance everywhere!
  baseSweepDeg: 155, // 310° total turret sweep enabled by hollow-center wire chimney & all-on-turret motors!
  pushrodOffset: 6,  // Tucked inward to X=+6 mm (inline with Right Forearm Cheek -> 2.7x less twist, zero elbow overhang!)
  driveCrankLen: 30,
  driveCrankAngleDeg: 5,
  levelerPostLen: 32,
  triplateSpread: 32,
  wristPitchDeg: -90,
  targetRectW: 220,
  targetRectD: 150,
  targetBoxH: 155, // Zp=25 + H=155 = exact 180 mm ceiling!
  payloadGrams: 250,
  beltRatio: 5,
  motorTorqueNm: 0.45,
};

// Star Arm 102-FL (Fashion Star — exact CAD drawing KHZY-44 / Star-Arm-102-FL.pdf)
// Baseplate: 160x90 mm | H (base->J2) = 92.38 mm | L1 (J2->J3) = 121.62 mm | L2 (J3->J5) = 111.32 mm
// Pieper 3-axis wrist + geared twin-finger gripper (J5->tip) = 186.68 mm (93 + 33.3 + 60.38 mm)
// Total max reach: 121.62 + 111.32 + 186.68 = 419.62 mm (~420 mm) | RX8-U50H-M (50 kg·cm) J2/J3
export const SR102_PARAMS: ArmParams = {
  architecture: 'sr102',
  L1: 121.6,
  L2: 111.3,
  H: 92.4,
  L3: 186.7, // Pieper 3-axis wrist + twin-finger geared gripper (J5 -> tip)
  Zee: 0,
  Zplatform: 0,
  elbowMinDeg: 25,
  elbowMaxDeg: 175,
  theta2MinDeg: 0,
  theta2MaxDeg: 180, // Official J2 shoulder range: 0° ~ 180°
  theta3MinDeg: -115,
  theta3MaxDeg: 90,
  baseSweepDeg: 110, // Official J1 base yaw: ±110° (220° total)
  pushrodOffset: 18,
  driveCrankLen: 32,
  driveCrankAngleDeg: 0,
  levelerPostLen: 24,
  triplateSpread: 26,
  wristPitchDeg: -45, // Angled approach (-90° = top-down vertical, 0° = full 420 mm horizontal)
  targetRectW: 220,
  targetRectD: 150,
  targetBoxH: 140,
  payloadGrams: 500, // Official Star Arm 102-FL rated payload: 500 g
  beltRatio: 1,      // Direct-drive smart bus servos in each joint
  motorTorqueNm: 4.5,// RX8-U50H-M brushless bus servo (~45-50 kg·cm)
};

export const DESIGN_PRESETS: Record<string, Partial<ArmParams>> = {
  baseline: { ...BASELINE_PARAMS },
  hybrid: { ...HYBRID_PARAMS },
  hybrid160: {
    ...HYBRID_PARAMS,
    L1: 160,
    L2: 160,
    H: 100,
    Zplatform: 50,
    targetRectW: 250,
    targetRectD: 170,
  },
  freenove: { ...FREENOVE_PARAMS },
  freenoveRaised: {
    ...FREENOVE_PARAMS,
    Zplatform: 80, // H - Zee = 115 - 35 = 80 mm optimal raised plane for Freenove!
  },
  sr102Angled: { ...SR102_PARAMS, wristPitchDeg: -45 },
  sr102TopDown: { ...SR102_PARAMS, wristPitchDeg: -90 },
  sr102Horizontal: { ...SR102_PARAMS, wristPitchDeg: 0 },
  soArm102: {
    ...SR102_PARAMS,
    L1: 172,
    L2: 166,
    H: 118,
    L3: 115,
    baseSweepDeg: 176, // 352 deg base rotation
    elbowMinDeg: 28,
    wristPitchDeg: -90,
    payloadGrams: 300,
    motorTorqueNm: 3.0, // STS3250 ~30 kg·cm
  },
  standard55: {
    ...BASELINE_PARAMS,
    elbowMinDeg: 55,
    elbowMaxDeg: 150,
    theta2MaxDeg: 110,
  },
  extended170: {
    ...BASELINE_PARAMS,
    L1: 170,
    L2: 170,
    H: 115,
    Zplatform: 65,
    targetRectW: 260,
    targetRectD: 180,
  },
  deskLevel: {
    ...BASELINE_PARAMS,
    Zplatform: 0,
  },
  compact115: {
    ...BASELINE_PARAMS,
    L1: 115,
    L2: 115,
    H: 90,
    Zee: 45,
    Zplatform: 45,
    L3: 35,
    targetRectW: 180,
    targetRectD: 120,
  },
};

// Effective tool tip offset (rOff, zOff) from Wrist Pivot W -> Tool Tip T
// Official Star-Arm-102-FL CAD places J2 shoulder axis directly on the J1 base centerline (shoulderR0 = 0).
export function getToolAndShoulderOffsets(params: ArmParams): {
  shoulderR0: number;
  tipROff: number;
  tipZOff: number;
} {
  if (params.architecture === 'sr102') {
    const a = params.wristPitchDeg * DEG2RAD;
    return {
      shoulderR0: 0,
      tipROff: params.L3 * Math.cos(a),
      tipZOff: params.L3 * Math.sin(a) - params.Zee,
    };
  }
  return {
    shoulderR0: 0,
    tipROff: params.L3,
    tipZOff: -params.Zee,
  };
}

export interface JointState {
  yaw: number;    // rad, 0 = Forward (+Y), + = Right (+X), - = Left (-X)
  theta2: number; // rad, lower arm angle above horizontal
  theta3: number; // rad, forearm ground-referenced angle above horizontal
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2RZ {
  r: number;
  z: number;
}

export interface FKResult {
  joints: JointState;
  elbowDeg: number; // Interior included elbow angle gamma = 180 - (theta2 - theta3)
  shoulderRZ: Vec2RZ;
  elbowRZ: Vec2RZ;
  wristRZ: Vec2RZ;
  tipRZ: Vec2RZ;
  shoulder: Vec3;
  elbow: Vec3;
  wrist: Vec3;
  tip: Vec3;
  torque: TorqueEstimate;
}

export interface TorqueEstimate {
  shoulderJointNm: number;
  forearmJointNm: number;
  wristMomentNm: number;
  motor2Nm: number;
  motor3Nm: number;
  motor2Pct: number;
  motor3Pct: number;
  drivePushrodN: number;  // Peak axial load in gold forearm drive pushrod (N)
  levelerRodN: number;    // Axial load in purple wrist-leveler stabilizer rods (N)
}

export type LimitReason =
  | 'ELBOW_MIN'
  | 'ELBOW_MAX'
  | 'SHOULDER_MIN'
  | 'SHOULDER_MAX'
  | 'FOREARM_MIN'
  | 'FOREARM_MAX'
  | 'BASE_SWEEP';

export interface BoundaryPoint {
  r: number;
  z: number;
  theta2: number;
  theta3: number;
  edgeKind: LimitReason;
}

export interface PlatformBand {
  valid: boolean;
  rMin: number;
  rMax: number;
  usableDepth: number;
  intervals: Array<[number, number]>;
  rectCenterY: number;
  rectFits: boolean;
  rectMarginMm: number; // Positive = clearance inside band, negative = protrusion outside
}

export interface IKResult {
  joints: JointState;
  fk: FKResult;
  clamped: boolean;
  reasons: LimitReason[];
  requestedTip: Vec3;
  errorMm: number;
}

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function rzToWorld(r: number, z: number, yaw: number): Vec3 {
  // yaw = 0 -> +Y (Forward), yaw = +pi/2 -> +X (Right)
  return {
    x: r * Math.sin(yaw),
    y: r * Math.cos(yaw),
    z,
  };
}

export function computeTorque(params: ArmParams, theta2: number, theta3: number): TorqueEstimate {
  const g = 9.81;
  const L1m = params.L1 / 1000;
  const L2m = params.L2 / 1000;
  const L3m = params.L3 / 1000;
  const mPay = params.payloadGrams / 1000;
  const maxTorque = Math.max(0.05, params.motorTorqueNm);

  if (params.architecture === 'sr102') {
    // Serial servo-in-joint gravity torque model:
    // Shoulder servo (J2) carries upper arm + elbow servo (65g) + forearm + 3-axis wrist servos (140g) + payload!
    const m1 = 0.065 * (params.L1 / 150);
    const mElbowServo = 0.065;
    const m2 = 0.055 * (params.L2 / 150);
    const mWristAndGripper = 0.145;
    const aW = params.wristPitchDeg * DEG2RAD;
    const toolHorizM = L3m * Math.cos(aW);

    const r1 = L1m * Math.cos(theta2);
    const r2 = L2m * Math.cos(theta3);

    // Total static torque on Elbow J3 servo (supports forearm + wrist servos + payload out to tip)
    const forearmJointNm = Math.abs(
      g * (m2 * (0.5 * r2) + mWristAndGripper * (r2 + 0.4 * toolHorizM) + mPay * (r2 + toolHorizM))
    );
    // Total static torque on Shoulder J2 servo (supports everything distal to shoulder!)
    const shoulderJointNm = Math.abs(
      g *
        (m1 * (0.5 * r1) +
          mElbowServo * r1 +
          m2 * (r1 + 0.5 * r2) +
          mWristAndGripper * (r1 + r2 + 0.4 * toolHorizM) +
          mPay * (r1 + r2 + toolHorizM))
    );
    const wristMomentNm = Math.abs(g * (mPay * toolHorizM + 0.05 * 0.5 * toolHorizM));

    // Serial bus servo drives joint directly (1:1 horn, ~75% continuous rated fraction vs stall)
    const motor2Nm = shoulderJointNm;
    const motor3Nm = forearmJointNm;
    return {
      shoulderJointNm,
      forearmJointNm,
      wristMomentNm,
      motor2Nm,
      motor3Nm,
      motor2Pct: (motor2Nm / maxTorque) * 100,
      motor3Pct: (motor3Nm / maxTorque) * 100,
      drivePushrodN: 0,
      levelerRodN: 0,
    };
  }

  // PETG printed / sheet-metal link mass estimate scaled with length
  const m1 = 0.085 * (params.L1 / 140);
  const m2 = 0.075 * (params.L2 / 140);

  // Virtual work for parallelogram linkage (ground-referenced theta2, theta3, level wrist):
  const shoulderJointNm = Math.abs(g * (0.5 * m1 + m2 + mPay) * L1m * Math.cos(theta2));
  const forearmJointNm = Math.abs(g * (0.5 * m2 + mPay) * L2m * Math.cos(theta3));
  const wristMomentNm = g * mPay * L3m;

  const efficiency = 0.85;
  const ratio = Math.max(1, params.beltRatio);
  const motor2Nm = shoulderJointNm / (ratio * efficiency);
  const motor3Nm = forearmJointNm / (ratio * efficiency);

  // Axial loads in parallel coupler rods (exact transmission angle alpha = gamma - delta)
  const crankM = Math.max(0.01, params.driveCrankLen / 1000);
  const postM = Math.max(0.01, params.levelerPostLen / 1000);
  const deltaRad = (params.driveCrankAngleDeg || 0) * DEG2RAD;
  const sinTrans = Math.max(0.08, Math.abs(Math.sin(theta2 - theta3 + deltaRad)));
  const drivePushrodN = forearmJointNm / (crankM * sinTrans);
  const levelerRodN = wristMomentNm / postM;

  return {
    shoulderJointNm,
    forearmJointNm,
    wristMomentNm,
    motor2Nm,
    motor3Nm,
    motor2Pct: (motor2Nm / maxTorque) * 100,
    motor3Pct: (motor3Nm / maxTorque) * 100,
    drivePushrodN,
    levelerRodN,
  };
}

export function forwardKinematics(params: ArmParams, joints: JointState): FKResult {
  const { L1, L2, H } = params;
  const { yaw, theta2, theta3 } = joints;
  const { shoulderR0, tipROff, tipZOff } = getToolAndShoulderOffsets(params);

  const shoulderRZ: Vec2RZ = { r: shoulderR0, z: H };
  const elbowRZ: Vec2RZ = {
    r: shoulderR0 + L1 * Math.cos(theta2),
    z: H + L1 * Math.sin(theta2),
  };
  const wristRZ: Vec2RZ = {
    r: elbowRZ.r + L2 * Math.cos(theta3),
    z: elbowRZ.z + L2 * Math.sin(theta3),
  };
  const tipRZ: Vec2RZ = {
    r: wristRZ.r + tipROff,
    z: wristRZ.z + tipZOff,
  };

  const elbowDeg = 180 - (theta2 - theta3) * RAD2DEG;

  return {
    joints,
    elbowDeg,
    shoulderRZ,
    elbowRZ,
    wristRZ,
    tipRZ,
    shoulder: rzToWorld(shoulderRZ.r, shoulderRZ.z, yaw),
    elbow: rzToWorld(elbowRZ.r, elbowRZ.z, yaw),
    wrist: rzToWorld(wristRZ.r, wristRZ.z, yaw),
    tip: rzToWorld(tipRZ.r, tipRZ.z, yaw),
    torque: computeTorque(params, theta2, theta3),
  };
}

// ============================================================================
// Exact Convex Polygon Clipping in (theta2, theta3) Joint Space
// ============================================================================
// Because det(J) = L1 * L2 * sin(gamma) > 0 everywhere on gamma in (0, 180),
// the boundary of the R-Z workspace is the exact FK image of the boundary of the
// feasible convex polygon in (theta2, theta3) space!

interface JointVertex {
  t2: number;
  t3: number;
  edgeKind: LimitReason; // Limit reason of the edge starting at this vertex
}

interface HalfPlane {
  // Keep points satisfying a * t2 + b * t3 <= c
  a: number;
  b: number;
  c: number;
  kind: LimitReason;
}

function clipConvexPolygon(poly: JointVertex[], hp: HalfPlane): JointVertex[] {
  if (poly.length === 0) return [];
  const EPS = 1e-9;
  const evalHP = (v: JointVertex) => hp.a * v.t2 + hp.b * v.t3 - hp.c;

  const out: JointVertex[] = [];
  for (let i = 0; i < poly.length; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % poly.length];
    const dCurr = evalHP(curr);
    const dNext = evalHP(next);
    const currIn = dCurr <= EPS;
    const nextIn = dNext <= EPS;

    if (currIn && nextIn) {
      out.push(curr);
    } else if (currIn && !nextIn) {
      out.push(curr);
      const t = dCurr / (dCurr - dNext);
      out.push({
        t2: curr.t2 + t * (next.t2 - curr.t2),
        t3: curr.t3 + t * (next.t3 - curr.t3),
        edgeKind: hp.kind,
      });
    } else if (!currIn && nextIn) {
      const t = dCurr / (dCurr - dNext);
      out.push({
        t2: curr.t2 + t * (next.t2 - curr.t2),
        t3: curr.t3 + t * (next.t3 - curr.t3),
        edgeKind: curr.edgeKind,
      });
    }
  }
  return out;
}

export function computeRZEnvelope(params: ArmParams, samplesPerEdge = 36): BoundaryPoint[] {
  const t2Min = params.theta2MinDeg * DEG2RAD;
  const t2Max = params.theta2MaxDeg * DEG2RAD;
  const t3Min = params.theta3MinDeg * DEG2RAD;
  const t3Max = params.theta3MaxDeg * DEG2RAD;
  const gammaMin = clamp(params.elbowMinDeg, 5, 175) * DEG2RAD;
  const gammaMax = clamp(params.elbowMaxDeg, gammaMin * RAD2DEG + 1, 179) * DEG2RAD;

  // Bend deflection delta = theta2 - theta3 = pi - gamma
  const deltaMin = Math.PI - gammaMax; // corresponds to ELBOW_MAX
  const deltaMax = Math.PI - gammaMin; // corresponds to ELBOW_MIN

  // Start with CCW rectangle [t2Min, t2Max] x [t3Min, t3Max]
  let poly: JointVertex[] = [
    { t2: t2Min, t3: t3Min, edgeKind: 'FOREARM_MIN' },  // bottom edge: t3 = t3Min
    { t2: t2Max, t3: t3Min, edgeKind: 'SHOULDER_MAX' }, // right edge: t2 = t2Max
    { t2: t2Max, t3: t3Max, edgeKind: 'FOREARM_MAX' },  // top edge: t3 = t3Max
    { t2: t2Min, t3: t3Max, edgeKind: 'SHOULDER_MIN' }, // left edge: t2 = t2Min
  ];

  // Clip by t2 - t3 <= deltaMax (ELBOW_MIN)
  poly = clipConvexPolygon(poly, { a: 1, b: -1, c: deltaMax, kind: 'ELBOW_MIN' });
  // Clip by -t2 + t3 <= -deltaMin (ELBOW_MAX)
  poly = clipConvexPolygon(poly, { a: -1, b: 1, c: -deltaMin, kind: 'ELBOW_MAX' });

  if (poly.length < 3) return [];

  const points: BoundaryPoint[] = [];
  const { L1, L2, H } = params;
  const { shoulderR0, tipROff, tipZOff } = getToolAndShoulderOffsets(params);

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dist = Math.hypot(b.t2 - a.t2, b.t3 - a.t3);
    if (dist < 1e-6) continue;
    const steps = Math.max(8, Math.round((dist / Math.PI) * samplesPerEdge * 2));
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const t2 = a.t2 + u * (b.t2 - a.t2);
      const t3 = a.t3 + u * (b.t3 - a.t3);
      const r = shoulderR0 + L1 * Math.cos(t2) + L2 * Math.cos(t3) + tipROff;
      const z = H + L1 * Math.sin(t2) + L2 * Math.sin(t3) + tipZOff;
      points.push({ r, z, theta2: t2, theta3: t3, edgeKind: a.edgeKind });
    }
  }

  return points;
}

// Horizontal slice of R-Z boundary polygon at Z = targetZ
export function sliceEnvelopeAtZ(boundary: BoundaryPoint[], targetZ: number): Array<[number, number]> {
  if (boundary.length < 3) return [];
  const xs: number[] = [];
  const n = boundary.length;
  for (let i = 0; i < n; i++) {
    const p1 = boundary[i];
    const p2 = boundary[(i + 1) % n];
    if ((p1.z <= targetZ && p2.z > targetZ) || (p2.z <= targetZ && p1.z > targetZ)) {
      const t = (targetZ - p1.z) / (p2.z - p1.z);
      xs.push(p1.r + t * (p2.r - p1.r));
    }
  }
  xs.sort((a, b) => a - b);
  const intervals: Array<[number, number]> = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    intervals.push([xs[i], xs[i + 1]]);
  }
  return intervals;
}

export function analyzePlatformBand(params: ArmParams, boundary: BoundaryPoint[]): PlatformBand {
  const intervals = sliceEnvelopeAtZ(boundary, params.Zplatform);
  if (intervals.length === 0) {
    return {
      valid: false,
      rMin: 0,
      rMax: 0,
      usableDepth: 0,
      intervals: [],
      rectCenterY: 160,
      rectFits: false,
      rectMarginMm: -999,
    };
  }

  // Pick widest forward interval (with positive R)
  let best = intervals[0];
  let bestSpan = -1;
  for (const iv of intervals) {
    const lo = Math.max(0, iv[0]);
    const hi = iv[1];
    if (hi - lo > bestSpan) {
      bestSpan = hi - lo;
      best = [lo, hi];
    }
  }

  const rMin = best[0];
  const rMax = best[1];
  const usableDepth = Math.max(0, rMax - rMin);

  // Place target rectangle (targetRectW along X, targetRectD along Y) centered in the radial band along +Y
  // Optimal Y center to maximize clearance inside annulus [rMin, rMax]:
  // Inner edge at y0 = yC - D/2 must have y0 >= rMin (closest point on inner edge is (0, y0))
  // Outer corners at (±W/2, yC + D/2) must have hypot(W/2, yC + D/2) <= rMax
  const halfW = params.targetRectW / 2;
  const halfD = params.targetRectD / 2;
  const maxOuterY = rMax > halfW ? Math.sqrt(rMax * rMax - halfW * halfW) : 0;
  const minCenterY = rMin + halfD;
  const maxCenterY = maxOuterY - halfD;

  // Check turret sweep constraint at corners too
  const sweepRad = params.baseSweepDeg * DEG2RAD;
  const rectCenterY =
    maxCenterY >= minCenterY
      ? 0.5 * (minCenterY + maxCenterY)
      : 0.5 * (rMin + rMax);

  // Compute exact worst-case clearance across all 4 corners + midpoint of inner edge
  const yInner = rectCenterY - halfD;
  const yOuter = rectCenterY + halfD;

  const innerClearance = yInner - rMin;
  const outerCornerR = Math.hypot(halfW, yOuter);
  const outerClearance = rMax - outerCornerR;

  // Check angular sweep at inner corners (±halfW, yInner) — widest azimuth angle
  const innerCornerAngle = Math.atan2(halfW, Math.max(0.001, yInner));
  const sweepMarginRad = sweepRad - innerCornerAngle;
  const sweepClearanceMm =
    params.baseSweepDeg >= 179.9
      ? 999
      : Math.sin(sweepMarginRad) * Math.hypot(halfW, yInner);

  const rectMarginMm = Math.min(innerClearance, outerClearance, sweepClearanceMm);
  const rectFits = rectMarginMm >= -0.05 && yInner > 0;

  return {
    valid: usableDepth > 1,
    rMin,
    rMax,
    usableDepth,
    intervals,
    rectCenterY: Math.max(halfD + 10, rectCenterY),
    rectFits,
    rectMarginMm,
  };
}

// ============================================================================
// Exact Inverse Kinematics with Smooth Analytical Boundary Projection
// ============================================================================

export function inverseKinematics(
  params: ArmParams,
  target: Vec3,
  boundary: BoundaryPoint[],
  options?: { lockedYaw?: number; fallbackYaw?: number }
): IKResult {
  const { L1, L2, H, L3, Zee } = params;
  const sweepRad = params.baseSweepDeg * DEG2RAD;
  const reasons: LimitReason[] = [];
  let clamped = false;

  // 1. Determine yaw
  let yaw: number;
  if (options?.lockedYaw !== undefined) {
    yaw = options.lockedYaw;
  } else {
    const horizDist = Math.hypot(target.x, target.y);
    if (horizDist < 2.0) {
      yaw = options?.fallbackYaw ?? 0;
    } else {
      yaw = Math.atan2(target.x, target.y);
    }
    if (params.baseSweepDeg < 179.9) {
      if (yaw > sweepRad) {
        yaw = sweepRad;
        clamped = true;
        reasons.push('BASE_SWEEP');
      } else if (yaw < -sweepRad) {
        yaw = -sweepRad;
        clamped = true;
        reasons.push('BASE_SWEEP');
      }
    }
  }

  // 2. Project target onto radial R-Z plane of chosen yaw
  const reqR = target.x * Math.sin(yaw) + target.y * Math.cos(yaw);
  const reqZ = target.z;

  // 3. Try exact analytical 2-link elbow-up IK
  const { shoulderR0, tipROff, tipZOff } = getToolAndShoulderOffsets(params);
  const rWrist = reqR - shoulderR0 - tipROff;
  const zWrist = reqZ - tipZOff - H;
  const d = Math.hypot(rWrist, zWrist);

  const t2Min = params.theta2MinDeg * DEG2RAD;
  const t2Max = params.theta2MaxDeg * DEG2RAD;
  const t3Min = params.theta3MinDeg * DEG2RAD;
  const t3Max = params.theta3MaxDeg * DEG2RAD;
  const gammaMin = params.elbowMinDeg * DEG2RAD;
  const gammaMax = params.elbowMaxDeg * DEG2RAD;
  const EPS = 1e-4;

  let solvedT2 = 0;
  let solvedT3 = 0;
  let exactValid = false;

  if (d > 1e-5 && d <= L1 + L2 + 1e-6 && d >= Math.abs(L1 - L2) - 1e-6) {
    const cosAlpha = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const phi = Math.atan2(zWrist, rWrist);
    const t2 = phi + Math.acos(cosAlpha);
    let t3 = Math.atan2(zWrist - L1 * Math.sin(t2), rWrist - L1 * Math.cos(t2));

    // Unwrap t3 so (t2 - t3) lies in [0, 2*pi)
    while (t2 - t3 < 0) t3 -= 2 * Math.PI;
    while (t2 - t3 >= 2 * Math.PI) t3 += 2 * Math.PI;

    const gamma = Math.PI - (t2 - t3);
    if (
      t2 >= t2Min - EPS &&
      t2 <= t2Max + EPS &&
      t3 >= t3Min - EPS &&
      t3 <= t3Max + EPS &&
      gamma >= gammaMin - EPS &&
      gamma <= gammaMax + EPS
    ) {
      solvedT2 = clamp(t2, t2Min, t2Max);
      solvedT3 = clamp(t3, t3Min, t3Max);
      exactValid = true;
    }
  }

  // 4. If outside valid R-Z envelope, project smoothly to closest point on exact boundary
  if (!exactValid && boundary.length >= 3) {
    clamped = true;
    let bestDistSq = Infinity;
    let bestT2 = boundary[0].theta2;
    let bestT3 = boundary[0].theta3;
    let bestReason: LimitReason = boundary[0].edgeKind;

    const n = boundary.length;
    for (let i = 0; i < n; i++) {
      const p1 = boundary[i];
      const p2 = boundary[(i + 1) % n];
      const dr = p2.r - p1.r;
      const dz = p2.z - p1.z;
      const lenSq = dr * dr + dz * dz;
      let u = 0;
      if (lenSq > 1e-9) {
        u = clamp(((reqR - p1.r) * dr + (reqZ - p1.z) * dz) / lenSq, 0, 1);
      }
      const projR = p1.r + u * dr;
      const projZ = p1.z + u * dz;
      const distSq = (reqR - projR) ** 2 + (reqZ - projZ) ** 2;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestT2 = p1.theta2 + u * (p2.theta2 - p1.theta2);
        bestT3 = p1.theta3 + u * (p2.theta3 - p1.theta3);
        bestReason = p1.edgeKind;
      }
    }

    solvedT2 = bestT2;
    solvedT3 = bestT3;
    if (!reasons.includes(bestReason)) {
      reasons.push(bestReason);
    }
  }

  const fk = forwardKinematics(params, { yaw, theta2: solvedT2, theta3: solvedT3 });
  const errorMm = Math.hypot(
    fk.tip.x - target.x,
    fk.tip.y - target.y,
    fk.tip.z - target.z
  );

  return {
    joints: { yaw, theta2: solvedT2, theta3: solvedT3 },
    fk,
    clamped,
    reasons,
    requestedTip: target,
    errorMm,
  };
}

// Convenient preset joint poses derived dynamically from current params
export function getPoseJoints(
  params: ArmParams,
  band: PlatformBand,
  boundary: BoundaryPoint[],
  pose: 'center' | 'inner' | 'outer' | 'stow',
  currentYaw = 0
): JointState {
  if (pose === 'stow') {
    // Flat-folded rear stow: lower arm pitches back to theta2Max (capped at 130 deg),
    // forearm folds cleanly to elbowMinDeg included angle!
    const t2 = Math.min(params.theta2MaxDeg, 130) * DEG2RAD;
    const delta = (180 - params.elbowMinDeg) * DEG2RAD;
    const t3 = clamp(t2 - delta, params.theta3MinDeg * DEG2RAD, params.theta3MaxDeg * DEG2RAD);
    return { yaw: 0, theta2: t2, theta3: t3 };
  }

  let rTarget = 160;
  if (band.valid) {
    if (pose === 'center') rTarget = 0.5 * (band.rMin + band.rMax);
    else if (pose === 'inner') rTarget = band.rMin + 2;
    else if (pose === 'outer') rTarget = band.rMax - 2;
  }

  const worldTarget = rzToWorld(rTarget, params.Zplatform, currentYaw);
  const res = inverseKinematics(params, worldTarget, boundary, { lockedYaw: currentYaw });
  return res.joints;
}

/**
 * Integrates the exact swept 3D reachable workspace volume (in Liters) between heights zMin and zMax (mm).
 */
export function computeBandVolumeLiters(
  params: ArmParams,
  boundary: BoundaryPoint[],
  zMin: number,
  zMax: number,
  stepMm = 3
): number {
  if (boundary.length < 3 || zMax <= zMin) return 0;
  const sweepFrac = Math.min(180, Math.max(0, params.baseSweepDeg)) / 180;
  let volMm3 = 0;
  const nSteps = Math.max(1, Math.round((zMax - zMin) / stepMm));
  const dz = (zMax - zMin) / nSteps;

  for (let i = 0; i < nSteps; i++) {
    const z = zMin + (i + 0.5) * dz;
    const band = analyzePlatformBand({ ...params, Zplatform: z }, boundary);
    if (!band.valid) continue;
    for (const [r0, r1] of band.intervals) {
      const a0 = Math.max(0, r0);
      const a1 = Math.max(a0, r1);
      volMm3 += Math.PI * (a1 * a1 - a0 * a0) * sweepFrac * dz;
    }
  }
  return volMm3 / 1_000_000; // 1 L = 1,000,000 mm^3
}

export function formatLimitReason(r: LimitReason): string {
  switch (r) {
    case 'ELBOW_MIN':
      return 'Min Elbow Fold';
    case 'ELBOW_MAX':
      return 'Max Elbow Extension';
    case 'SHOULDER_MIN':
      return 'Min Shoulder Pitch';
    case 'SHOULDER_MAX':
      return 'Max Shoulder Pitch';
    case 'FOREARM_MIN':
      return 'Min Forearm Angle';
    case 'FOREARM_MAX':
      return 'Max Forearm Angle';
    case 'BASE_SWEEP':
      return 'Turret Sweep Limit';
  }
}
