import {
  ArmParams,
  BoundaryPoint,
  DEG2RAD,
  FKResult,
  PlatformBand,
  Vec3,
  rzToWorld,
} from './kinematics';
import { ReferenceEnvelopeData } from './referenceArms';

export interface BlueprintCallbacks {
  onPickRZ: (r: number, z: number) => void;
  onPickXY: (x: number, y: number) => void;
}

export class Blueprints2D {
  private canvasRZ: HTMLCanvasElement;
  private canvasXY: HTMLCanvasElement;
  private ctxRZ: CanvasRenderingContext2D;
  private ctxXY: CanvasRenderingContext2D;
  private callbacks: BlueprintCallbacks;

  private params!: ArmParams;
  private boundary: BoundaryPoint[] = [];
  private band!: PlatformBand;
  private fk!: FKResult;
  private refs: ReferenceEnvelopeData[] = [];

  // Cached view transforms for pointer picking
  private rzScale = 0.55;
  private rzOriginX = 68;
  private rzOriginY = 140;

  private xyScale = 0.42;
  private xyOriginX = 130;
  private xyOriginY = 132;

  private draggingRZ = false;
  private draggingXY = false;

  constructor(
    canvasRZ: HTMLCanvasElement,
    canvasXY: HTMLCanvasElement,
    callbacks: BlueprintCallbacks
  ) {
    this.canvasRZ = canvasRZ;
    this.canvasXY = canvasXY;
    this.ctxRZ = canvasRZ.getContext('2d')!;
    this.ctxXY = canvasXY.getContext('2d')!;
    this.callbacks = callbacks;

    this.bindEvents();
  }

  public render(
    params: ArmParams,
    boundary: BoundaryPoint[],
    band: PlatformBand,
    fk: FKResult,
    refs: ReferenceEnvelopeData[] = []
  ) {
    this.params = params;
    this.boundary = boundary;
    this.band = band;
    this.fk = fk;
    this.refs = refs;
    this.drawRZ();
    this.drawXY();
  }

  private drawRZ() {
    const ctx = this.ctxRZ;
    const w = this.canvasRZ.width;
    const h = this.canvasRZ.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#0c1320';
    ctx.fillRect(0, 0, w, h);

    // Auto-fit bounds for R-Z crescent + base + any active reference envelopes
    let refMaxR = 0;
    let refMaxZ = 0;
    for (const ref of this.refs) {
      if (ref.maxR > refMaxR) refMaxR = ref.maxR;
      if (ref.maxZ > refMaxZ) refMaxZ = ref.maxZ;
    }
    const maxR = Math.max(320, this.params.L1 + this.params.L2 + this.params.L3 + 30, refMaxR + 24);
    const minR = -Math.max(100, this.params.L1 * 0.85);
    const maxZ = Math.max(260, this.params.H + this.params.L1 + this.params.L2 * 0.5 + 25, refMaxZ + 24);
    const minZ = -25;

    const pad = 16;
    const sx = (w - pad * 2) / (maxR - minR);
    const sy = (h - pad * 2) / (maxZ - minZ);
    this.rzScale = Math.min(sx, sy);
    this.rzOriginX = pad - minR * this.rzScale;
    this.rzOriginY = h - pad + minZ * this.rzScale;

    const toPx = (r: number, z: number): [number, number] => [
      this.rzOriginX + r * this.rzScale,
      this.rzOriginY - z * this.rzScale,
    ];

    // Grid (50 mm)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (let r = -150; r <= 500; r += 50) {
      const [px] = toPx(r, 0);
      if (px < 0 || px > w) continue;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
    for (let z = 0; z <= 450; z += 50) {
      const [, py] = toPx(0, z);
      if (py < 0 || py > h) continue;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
    }

    // Desk datum Z=0 & Z-axis R=0
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    const [, yZero] = toPx(0, 0);
    ctx.beginPath();
    ctx.moveTo(0, yZero);
    ctx.lineTo(w, yZero);
    ctx.stroke();

    const [xZero] = toPx(0, 0);
    ctx.beginPath();
    ctx.moveTo(xZero, 0);
    ctx.lineTo(xZero, h);
    ctx.stroke();

    // Reference Arm R-Z Ghost Envelopes
    for (const ref of this.refs) {
      if (ref.rzOutline.length < 3) continue;
      ctx.save();
      ctx.beginPath();
      const [rx0, ry0] = toPx(ref.rzOutline[0].r, ref.rzOutline[0].z);
      ctx.moveTo(rx0, ry0);
      for (let i = 1; i < ref.rzOutline.length; i++) {
        const [px, py] = toPx(ref.rzOutline[i].r, ref.rzOutline[i].z);
        ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = `${ref.spec.colorHex}14`;
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = ref.spec.colorHex;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }

    // Reachable R-Z crescent
    if (this.boundary.length >= 3) {
      ctx.beginPath();
      const [x0, y0] = toPx(this.boundary[0].r, this.boundary[0].z);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < this.boundary.length; i++) {
        const [px, py] = toPx(this.boundary[i].r, this.boundary[i].z);
        ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(6, 182, 212, 0.18)';
      ctx.fill();
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Raised work platform dashed line + emerald usable band
    const [, yPlat] = toPx(0, this.params.Zplatform);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xZero, yPlat);
    ctx.lineTo(w, yPlat);
    ctx.stroke();
    ctx.setLineDash([]);

    if (this.band.valid) {
      const [xMin] = toPx(this.band.rMin, this.params.Zplatform);
      const [xMax] = toPx(this.band.rMax, this.params.Zplatform);
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(xMin, yPlat);
      ctx.lineTo(xMax, yPlat);
      ctx.stroke();

      // Target 3D Work Cube cross-section in Side R-Z (cy - D/2 .. cy + D/2, Zp .. Zp + targetBoxH)
      const boxH = this.params.targetBoxH || 0;
      if (boxH > 4) {
        const hd = this.params.targetRectD / 2;
        const r0 = Math.max(0, this.band.rectCenterY - hd);
        const r1 = this.band.rectCenterY + hd;
        const [bx0, byTop] = toPx(r0, this.params.Zplatform + boxH);
        const [bx1, byBot] = toPx(r1, this.params.Zplatform);
        ctx.save();
        ctx.fillStyle = this.band.rectFits ? 'rgba(74, 222, 128, 0.08)' : 'rgba(244, 63, 94, 0.08)';
        ctx.strokeStyle = this.band.rectFits ? 'rgba(74, 222, 128, 0.65)' : 'rgba(244, 63, 94, 0.65)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.2;
        ctx.fillRect(bx0, byTop, bx1 - bx0, byBot - byTop);
        ctx.strokeRect(bx0, byTop, bx1 - bx0, byBot - byTop);
        ctx.restore();
      }
    }

    // Base & Turret silhouette
    const [bx1, by1] = toPx(-30, this.params.H);
    const [bx2, by2] = toPx(30, 0);
    ctx.fillStyle = 'rgba(71, 85, 105, 0.45)';
    ctx.fillRect(bx1, by1, bx2 - bx1, by2 - by1);

    // Arm stick figure in R-Z
    const s = toPx(this.fk.shoulderRZ.r, this.fk.shoulderRZ.z);
    const e = toPx(this.fk.elbowRZ.r, this.fk.elbowRZ.z);
    const wr = toPx(this.fk.wristRZ.r, this.fk.wristRZ.z);
    const t = toPx(this.fk.tipRZ.r, this.fk.tipRZ.z);

    // Lower arm L1
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(s[0], s[1]);
    ctx.lineTo(e[0], e[1]);
    ctx.stroke();

    // Forearm L2
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(e[0], e[1]);
    ctx.lineTo(wr[0], wr[1]);
    ctx.stroke();

    // Head / Articulated Wrist Tool
    ctx.strokeStyle = this.params.architecture === 'sr102' ? '#e879f9' : '#e2e8f0';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    if (this.params.architecture === 'sr102') {
      ctx.moveTo(wr[0], wr[1]);
      ctx.lineTo(t[0], t[1]);
    } else {
      const hCorner = toPx(this.fk.tipRZ.r, this.fk.wristRZ.z);
      ctx.moveTo(wr[0], wr[1]);
      ctx.lineTo(hCorner[0], hCorner[1]);
      ctx.lineTo(t[0], t[1]);
    }
    ctx.stroke();

    // Joints
    for (const pt of [s, e, wr]) {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Tip marker
    ctx.fillStyle = '#ff7a1a';
    ctx.beginPath();
    ctx.arc(t[0], t[1], 4.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Labels + Reference Legend
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText('Z↑', xZero + 4, 12);
    ctx.fillText('R→', w - 22, yZero - 4);
    this.refs.forEach((ref, idx) => {
      ctx.fillStyle = ref.spec.colorHex;
      ctx.fillText(`-- ${ref.spec.shortName}`, 6, 13 + idx * 12);
    });
  }

  private drawXY() {
    const ctx = this.ctxXY;
    const w = this.canvasXY.width;
    const h = this.canvasXY.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#0c1320';
    ctx.fillRect(0, 0, w, h);

    let refMaxR = 0;
    for (const ref of this.refs) {
      if (ref.platformValid && ref.platformRMax > refMaxR) refMaxR = ref.platformRMax;
    }
    const maxExtent = Math.max(320, this.band.rMax + 35, this.params.targetRectW * 0.65 + 40, refMaxR + 30);
    const pad = 12;
    const hasFullCircleRef = this.refs.some((r) => r.spec.baseSweepHalfDeg > 140);
    this.xyScale = Math.min(
      (w - pad * 2) / (maxExtent * 2),
      (h - pad * 2) / (maxExtent * (hasFullCircleRef ? 2.02 : 1.45))
    );
    this.xyOriginX = w / 2;
    this.xyOriginY = hasFullCircleRef ? h * 0.52 : h * 0.78;

    const toPx = (x: number, y: number): [number, number] => [
      this.xyOriginX + x * this.xyScale,
      this.xyOriginY - y * this.xyScale,
    ];

    // Crosshair axes
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, this.xyOriginY);
    ctx.lineTo(w, this.xyOriginY);
    ctx.moveTo(this.xyOriginX, 0);
    ctx.lineTo(this.xyOriginX, h);
    ctx.stroke();

    // Reference Arm X-Y Platform C-Band Overlays
    for (const ref of this.refs) {
      if (!ref.platformValid || ref.platformRMax <= ref.platformRMin) continue;
      const sweepRad = ref.spec.baseSweepHalfDeg * DEG2RAD;
      const isFull = ref.spec.baseSweepHalfDeg >= 179.9;
      const aStart = isFull ? 0 : -Math.PI / 2 - sweepRad;
      const aEnd = isFull ? Math.PI * 2 : -Math.PI / 2 + sweepRad;

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.xyOriginX, this.xyOriginY, ref.platformRMax * this.xyScale, aStart, aEnd, false);
      if (isFull) {
        ctx.arc(
          this.xyOriginX,
          this.xyOriginY,
          Math.max(1, ref.platformRMin) * this.xyScale,
          Math.PI * 2,
          0,
          true
        );
      } else {
        ctx.arc(
          this.xyOriginX,
          this.xyOriginY,
          Math.max(1, ref.platformRMin) * this.xyScale,
          aEnd,
          aStart,
          true
        );
      }
      ctx.closePath();
      ctx.fillStyle = `${ref.spec.colorHex}14`;
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = ref.spec.colorHex;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }

    // C-band annulus at Zplatform
    if (this.band.valid && this.band.rMax > this.band.rMin) {
      const sweepRad = this.params.baseSweepDeg * DEG2RAD;
      const isFull = this.params.baseSweepDeg >= 179.9;
      // Canvas Y points down, so +Y_cad is angle -PI/2 in canvas coords
      const aStart = isFull ? 0 : -Math.PI / 2 - sweepRad;
      const aEnd = isFull ? Math.PI * 2 : -Math.PI / 2 + sweepRad;

      ctx.beginPath();
      ctx.arc(this.xyOriginX, this.xyOriginY, this.band.rMax * this.xyScale, aStart, aEnd, false);
      if (isFull) {
        ctx.arc(this.xyOriginX, this.xyOriginY, Math.max(1, this.band.rMin) * this.xyScale, Math.PI * 2, 0, true);
      } else {
        ctx.arc(this.xyOriginX, this.xyOriginY, Math.max(1, this.band.rMin) * this.xyScale, aEnd, aStart, true);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
      ctx.fill();
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }

    // Target rectangle
    const hw = this.params.targetRectW / 2;
    const hd = this.params.targetRectD / 2;
    const cy = this.band.rectCenterY;
    const [rx, ry] = toPx(-hw, cy + hd);
    ctx.fillStyle = this.band.rectFits ? 'rgba(74, 222, 128, 0.14)' : 'rgba(244, 63, 94, 0.16)';
    ctx.strokeStyle = this.band.rectFits ? '#4ade80' : '#f43f5e';
    ctx.lineWidth = 1.3;
    ctx.fillRect(rx, ry, this.params.targetRectW * this.xyScale, this.params.targetRectD * this.xyScale);
    ctx.strokeRect(rx, ry, this.params.targetRectW * this.xyScale, this.params.targetRectD * this.xyScale);

    // Base footprint
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(this.xyOriginX, this.xyOriginY, 22 * this.xyScale, 0, Math.PI * 2);
    ctx.fill();

    // Arm top-down projection
    const s = toPx(this.fk.shoulder.x, this.fk.shoulder.y);
    const e = toPx(this.fk.elbow.x, this.fk.elbow.y);
    const wr = toPx(this.fk.wrist.x, this.fk.wrist.y);
    const t = toPx(this.fk.tip.x, this.fk.tip.y);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(s[0], s[1]);
    ctx.lineTo(e[0], e[1]);
    ctx.lineTo(wr[0], wr[1]);
    ctx.lineTo(t[0], t[1]);
    ctx.stroke();

    ctx.fillStyle = '#ff7a1a';
    ctx.beginPath();
    ctx.arc(t[0], t[1], 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText('+Y', this.xyOriginX + 4, 12);
    ctx.fillText('+X', w - 20, this.xyOriginY - 4);
  }

  private bindEvents() {
    const pickRZFromEvent = (e: PointerEvent) => {
      const rect = this.canvasRZ.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * this.canvasRZ.width;
      const py = ((e.clientY - rect.top) / rect.height) * this.canvasRZ.height;
      const r = (px - this.rzOriginX) / this.rzScale;
      const z = (this.rzOriginY - py) / this.rzScale;
      this.callbacks.onPickRZ(r, z);
    };

    this.canvasRZ.addEventListener('pointerdown', (e) => {
      this.draggingRZ = true;
      this.canvasRZ.setPointerCapture(e.pointerId);
      pickRZFromEvent(e);
    });
    this.canvasRZ.addEventListener('pointermove', (e) => {
      if (this.draggingRZ) pickRZFromEvent(e);
    });
    this.canvasRZ.addEventListener('pointerup', () => {
      this.draggingRZ = false;
    });

    const pickXYFromEvent = (e: PointerEvent) => {
      const rect = this.canvasXY.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * this.canvasXY.width;
      const py = ((e.clientY - rect.top) / rect.height) * this.canvasXY.height;
      const x = (px - this.xyOriginX) / this.xyScale;
      const y = (this.xyOriginY - py) / this.xyScale;
      this.callbacks.onPickXY(x, y);
    };

    this.canvasXY.addEventListener('pointerdown', (e) => {
      this.draggingXY = true;
      this.canvasXY.setPointerCapture(e.pointerId);
      pickXYFromEvent(e);
    });
    this.canvasXY.addEventListener('pointermove', (e) => {
      if (this.draggingXY) pickXYFromEvent(e);
    });
    this.canvasXY.addEventListener('pointerup', () => {
      this.draggingXY = false;
    });
  }
}

export function getRectPerimeterPoint(params: ArmParams, band: PlatformBand, t01: number): Vec3 {
  const hw = params.targetRectW / 2;
  const hd = params.targetRectD / 2;
  const cy = band.rectCenterY;
  const z = params.Zplatform;
  const p = ((t01 % 1) + 1) % 1;
  const seg = p * 4;
  if (seg < 1) {
    const u = seg;
    return { x: -hw + u * (2 * hw), y: cy - hd, z };
  } else if (seg < 2) {
    const u = seg - 1;
    return { x: hw, y: cy - hd + u * (2 * hd), z };
  } else if (seg < 3) {
    const u = seg - 2;
    return { x: hw - u * (2 * hw), y: cy + hd, z };
  } else {
    const u = seg - 3;
    return { x: -hw, y: cy + hd - u * (2 * hd), z };
  }
}

export function getCubePerimeterPoint(params: ArmParams, band: PlatformBand, t01: number): Vec3 {
  const hw = params.targetRectW / 2;
  const hd = params.targetRectD / 2;
  const cy = band.rectCenterY;
  const z0 = params.Zplatform;
  const z1 = z0 + Math.max(10, params.targetBoxH || 120);

  // 8 corners of the target 3D work cube (B = bottom @ Zp, T = top @ Zp + targetBoxH)
  const B0: Vec3 = { x: -hw, y: cy - hd, z: z0 };
  const B1: Vec3 = { x: hw, y: cy - hd, z: z0 };
  const B2: Vec3 = { x: hw, y: cy + hd, z: z0 };
  const B3: Vec3 = { x: -hw, y: cy + hd, z: z0 };
  const T0: Vec3 = { x: -hw, y: cy - hd, z: z1 };
  const T1: Vec3 = { x: hw, y: cy - hd, z: z1 };
  const T2: Vec3 = { x: hw, y: cy + hd, z: z1 };
  const T3: Vec3 = { x: -hw, y: cy + hd, z: z1 };

  // Continuous zero-jump 3D tour: bottom loop -> climb inner-left -> top inner/right ->
  // drop & climb outer-right Z -> top outer/left -> drop inner-left Z (tests X, Y, and Z at both inner & outer reach!)
  const waypoints: Vec3[] = [B0, B1, B2, B3, B0, T0, T1, T2, B2, T2, T3, T0, B0];
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    segLens.push(len);
    totalLen += len;
  }

  const targetDist = (((t01 % 1) + 1) % 1) * totalLen;
  let accum = 0;
  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i];
    if (accum + len >= targetDist || i === segLens.length - 1) {
      const u = len > 1e-6 ? (targetDist - accum) / len : 0;
      const a = waypoints[i];
      const b = waypoints[i + 1];
      return {
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
        z: a.z + (b.z - a.z) * u,
      };
    }
    accum += len;
  }
  return B0;
}

export function getBoundarySweepPoint(boundary: BoundaryPoint[], yaw: number, t01: number): Vec3 {
  if (boundary.length === 0) return rzToWorld(160, 50, yaw);
  const p = ((t01 % 1) + 1) % 1;
  const idxF = p * boundary.length;
  const i0 = Math.floor(idxF) % boundary.length;
  const i1 = (i0 + 1) % boundary.length;
  const u = idxF - Math.floor(idxF);
  const r = boundary[i0].r + u * (boundary[i1].r - boundary[i0].r);
  const z = boundary[i0].z + u * (boundary[i1].z - boundary[i0].z);
  return rzToWorld(r, z, yaw);
}
