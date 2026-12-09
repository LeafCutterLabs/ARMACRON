import './style.css';
import {
  ArmArchitecture,
  ArmParams,
  BASELINE_PARAMS,
  BoundaryPoint,
  DESIGN_PRESETS,
  FKResult,
  FREENOVE_PARAMS,
  HYBRID_PARAMS,
  IKResult,
  JointState,
  PlatformBand,
  RAD2DEG,
  SR102_PARAMS,
  Vec3,
  analyzePlatformBand,
  computeBandVolumeLiters,
  computeRZEnvelope,
  formatLimitReason,
  forwardKinematics,
  getPoseJoints,
  inverseKinematics,
  rzToWorld,
} from './kinematics';
import { ArmScene, CameraView, DragMode, InspectMode, OverlayOptions, PhysicsPropInfo, SectionAxis } from './armScene';
import { Blueprints2D, getBoundarySweepPoint, getCubePerimeterPoint, getRectPerimeterPoint } from './blueprints2d';
import {
  ReferenceArmId,
  ReferenceEnvelopeData,
  ReferencePosture,
  computeReferenceEnvelope,
  getActiveReferenceSpecs,
} from './referenceArms';
import { generateCADBlueprintSVG, generateSideViewCADSVG } from './cadDrawing';
import {
  DEFAULT_DXF_OPTIONS,
  DXF_PART_LIST,
  DxfExportOptions,
  DxfPartId,
  generateLinkageDXF,
} from './dxfExport';
import {
  generateBOMCsv,
  generateBuildBOM,
  generateFullBuildPackZip,
  renderBOMHtml,
} from './bomExport';

interface SliderDef {
  key: Exclude<keyof ArmParams, 'architecture'>;
  label: string;
  sub?: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  decimals?: number;
  archOnly?: ArmArchitecture | ArmArchitecture[];
  hideForArch?: ArmArchitecture;
}

const GEOMETRY_SLIDERS: SliderDef[] = [
  { key: 'L1', label: 'Bicep / Lower Arm L₁', min: 70, max: 240, step: 1, unit: 'mm' },
  { key: 'L2', label: 'Forearm L₂', min: 70, max: 240, step: 1, unit: 'mm' },
  { key: 'H', label: 'Shoulder Height H', min: 45, max: 180, step: 1, unit: 'mm' },
  { key: 'L3', label: 'Wrist / Gripper L₃', min: 0, max: 210, step: 0.5, unit: 'mm' },
  { key: 'Zee', label: 'Tool Drop Zₑₑ', min: 0, max: 110, step: 1, unit: 'mm' },
  { key: 'wristPitchDeg', label: 'Wrist Approach Pitch', sub: '-90°=down, 0°=fwd', min: -110, max: 45, step: 1, unit: '°', archOnly: 'sr102' },
  { key: 'pushrodOffset', label: 'Pushrod Offset', sub: 'gold X', min: 5, max: 32, step: 1, unit: 'mm', hideForArch: 'sr102' },
  { key: 'driveCrankLen', label: 'Drive Crank', sub: 'gold pair', min: 16, max: 55, step: 1, unit: 'mm', hideForArch: 'sr102' },
  { key: 'driveCrankAngleDeg', label: 'Gold Crank Angle', sub: '+fwd / -back', min: -35, max: 35, step: 1, unit: '°', hideForArch: 'sr102' },
  { key: 'levelerPostLen', label: 'Leveler / Triplate H', sub: 'purple', min: 14, max: 52, step: 1, unit: 'mm', hideForArch: 'sr102' },
  { key: 'triplateSpread', label: 'Triplate Half-Spread', sub: 'No.4 V', min: 14, max: 42, step: 1, unit: 'mm', archOnly: ['freenove', 'hybrid'] },
];

const PLATFORM_SLIDERS: SliderDef[] = [
  { key: 'Zplatform', label: 'Platform Height Zₚ', min: 0, max: 150, step: 1, unit: 'mm' },
  { key: 'targetRectW', label: 'Target Width (X)', min: 60, max: 340, step: 5, unit: 'mm' },
  { key: 'targetRectD', label: 'Target Depth (Y)', min: 60, max: 260, step: 5, unit: 'mm' },
  { key: 'targetBoxH', label: 'Target Height (Z)', sub: '3D cube', min: 0, max: 220, step: 5, unit: 'mm' },
];

const LIMIT_SLIDERS: SliderDef[] = [
  { key: 'elbowMinDeg', label: 'Min Elbow Fold γₘᵢₙ', min: 12, max: 85, step: 1, unit: '°' },
  { key: 'elbowMaxDeg', label: 'Max Elbow Ext γₘₐₓ', min: 95, max: 172, step: 1, unit: '°' },
  { key: 'theta2MinDeg', label: 'Shoulder Min θ₂', min: -45, max: 30, step: 1, unit: '°' },
  { key: 'theta2MaxDeg', label: 'Shoulder Max θ₂', sub: 'stow', min: 75, max: 155, step: 1, unit: '°' },
  { key: 'theta3MinDeg', label: 'Forearm Min θ₃', min: -125, max: -20, step: 1, unit: '°' },
  { key: 'theta3MaxDeg', label: 'Forearm Max θ₃', min: 0, max: 80, step: 1, unit: '°' },
  { key: 'baseSweepDeg', label: 'Turret Half-Sweep', sub: '±θ₁', min: 30, max: 180, step: 5, unit: '°' },
];

const DRIVE_SLIDERS: SliderDef[] = [
  { key: 'payloadGrams', label: 'Head + Payload', min: 50, max: 1000, step: 10, unit: 'g' },
  { key: 'beltRatio', label: 'GT2 Reduction', sub: 'ratio', min: 1, max: 10, step: 0.5, unit: ':1', decimals: 1, hideForArch: 'sr102' },
  { key: 'motorTorqueNm', label: 'Motor / Servo Torque', min: 0.2, max: 5.5, step: 0.05, unit: 'N·m', decimals: 2 },
];

const OVERLAY_DEFS: Array<{ key: keyof OverlayOptions; label: string }> = [
  { key: 'showEnvelope3D', label: '3D Envelope' },
  { key: 'showSliceRZ', label: 'R–Z Slice' },
  { key: 'showPlatform', label: 'Work Platform' },
  { key: 'showTargetRect', label: 'Target Cube' },
  { key: 'showPushrods', label: 'Parallelograms' },
  { key: 'showGizmoAxes', label: 'XYZ Arrows' },
  { key: 'showMotorLabels', label: 'Motor Labels' },
];

class AppController {
  // Independent saved parameter states for each mechanical design so user can tweak & flip back and forth!
  private savedDesigns: Record<ArmArchitecture, ArmParams> = {
    custom: { ...BASELINE_PARAMS },
    freenove: { ...FREENOVE_PARAMS },
    hybrid: { ...HYBRID_PARAMS },
    sr102: { ...SR102_PARAMS },
  };
  private params: ArmParams = { ...BASELINE_PARAMS };
  private boundary: BoundaryPoint[] = [];
  private band!: PlatformBand;
  private vol0_180L = 0;
  private volZp_180L = 0;
  private joints: JointState = { yaw: 0, theta2: 0.9, theta3: -0.9 };
  private fk!: FKResult;
  private lastIK: IKResult | null = null;
  private dragMode: DragMode = 'free3d';
  private compareId: ReferenceArmId = 'none';
  private comparePosture: ReferencePosture = 'topdown';
  private activeRefs: ReferenceEnvelopeData[] = [];
  private overlays: OverlayOptions = {
    showEnvelope3D: true,
    showSliceRZ: true,
    showPlatform: true,
    showTargetRect: true,
    showPushrods: true,
    showGizmoAxes: true,
    showMotorLabels: true,
  };

  private scene: ArmScene;
  private blueprints: Blueprints2D;
  private sliderInputs = new Map<
    Exclude<keyof ArmParams, 'architecture'>,
    { wrap: HTMLElement; input: HTMLInputElement; numInput: HTMLInputElement; def: SliderDef }
  >();

  // Smooth pose animation & continuous sweep animations
  private poseAnim: { from: JointState; to: JointState; t: number } | null = null;
  private sweepMode: 'none' | 'rect' | 'cube' | 'crescent' = 'none';
  private sweepT = 0;

  constructor() {
    const container = document.getElementById('canvas-container')!;
    this.scene = new ArmScene(container, {
      onTipDrag: (targetWorld, lockedYaw) => {
        this.stopAnimations();
        this.solveAndApplyTip(targetWorld, lockedYaw);
      },
      onDragStateChange: (dragging) => {
        if (!dragging && this.lastIK?.clamped) {
          this.scene.updateArmPose(this.params, this.fk, false);
        }
      },
      onPropSelectionChange: (info, count) => {
        this.syncPropControls(info, count);
      },
    });

    this.blueprints = new Blueprints2D(
      document.getElementById('canvasRZ') as HTMLCanvasElement,
      document.getElementById('canvasXY') as HTMLCanvasElement,
      {
        onPickRZ: (r, z) => {
          this.stopAnimations();
          const world = rzToWorld(r, z, this.joints.yaw);
          this.solveAndApplyTip(world, this.joints.yaw);
        },
        onPickXY: (x, y) => {
          this.stopAnimations();
          const z = this.dragMode === 'planePlatform' ? this.params.Zplatform : this.fk.tip.z;
          this.solveAndApplyTip({ x, y, z });
        },
      }
    );

    this.buildSliders('geometryControls', GEOMETRY_SLIDERS);
    this.buildSliders('platformControls', PLATFORM_SLIDERS);
    this.buildSliders('limitControls', LIMIT_SLIDERS);
    this.buildSliders('driveControls', DRIVE_SLIDERS);
    this.buildOverlayToggles();
    this.bindUIEvents();

    // Initial computation & pose at center of raised work platform
    this.recomputeWorkspace();
    this.joints = getPoseJoints(this.params, this.band, this.boundary, 'center', 0);
    this.fk = forwardKinematics(this.params, this.joints);
    this.syncVisuals(false);

    this.tick();
  }

  private buildSliders(containerId: string, defs: SliderDef[]) {
    const root = document.getElementById(containerId)!;
    root.innerHTML = '';

    for (const def of defs) {
      const wrap = document.createElement('div');
      wrap.className = 'slider-item';

      const top = document.createElement('div');
      top.className = 'slider-top';

      const label = document.createElement('span');
      label.className = 'slider-label';
      label.innerHTML = def.sub ? `${def.label} <small>(${def.sub})</small>` : def.label;

      // Direct manual numeric input + unit pill
      const valGroup = document.createElement('div');
      valGroup.className = 'slider-num-wrap';

      const numInput = document.createElement('input');
      numInput.type = 'number';
      numInput.className = 'slider-num-input';
      numInput.step = String(def.decimals ? def.step : 'any');
      numInput.setAttribute('aria-label', `${def.label} (${def.unit})`);

      const unitEl = document.createElement('span');
      unitEl.className = 'slider-unit';
      unitEl.textContent = def.unit;

      valGroup.append(numInput, unitEl);
      top.append(label, valGroup);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(def.min);
      input.max = String(def.max);
      input.step = String(def.step);
      input.value = String(this.params[def.key]);

      const formatNum = (v: number) =>
        def.decimals !== undefined
          ? v.toFixed(def.decimals)
          : Number.isInteger(v)
          ? String(v)
          : v.toFixed(1);
      numInput.value = formatNum(this.params[def.key]);

      const clampParamValue = (raw: number, allowWideGeometry: boolean): number => {
        let num = raw;
        // Safe physical floor/ceiling for manual entry (allows testing beyond slider range for link lengths)
        const hardMin = allowWideGeometry
          ? def.key === 'L1' || def.key === 'L2'
            ? 25
            : def.key === 'H'
            ? 20
            : def.key === 'pushrodOffset' ||
              def.key === 'driveCrankLen' ||
              def.key === 'levelerPostLen' ||
              def.key === 'triplateSpread'
            ? 8
            : def.min
          : def.min;
        const hardMax = allowWideGeometry
          ? def.key === 'L1' || def.key === 'L2'
            ? 450
            : def.key === 'H'
            ? 300
            : def.key === 'L3' || def.key === 'Zee' || def.key === 'Zplatform'
            ? 250
            : def.key === 'pushrodOffset' ||
              def.key === 'driveCrankLen' ||
              def.key === 'levelerPostLen' ||
              def.key === 'triplateSpread'
            ? 100
            : def.max
          : def.max;

        num = Math.max(hardMin, Math.min(hardMax, num));

        // Prevent inverted min/max limit pairs
        if (def.key === 'elbowMinDeg') num = Math.min(num, this.params.elbowMaxDeg - 10);
        if (def.key === 'elbowMaxDeg') num = Math.max(num, this.params.elbowMinDeg + 10);
        if (def.key === 'theta2MinDeg') num = Math.min(num, this.params.theta2MaxDeg - 15);
        if (def.key === 'theta2MaxDeg') num = Math.max(num, this.params.theta2MinDeg + 15);
        if (def.key === 'theta3MinDeg') num = Math.min(num, this.params.theta3MaxDeg - 15);
        if (def.key === 'theta3MaxDeg') num = Math.max(num, this.params.theta3MinDeg + 15);
        return num;
      };

      const applyValue = (raw: number, source: 'range' | 'number') => {
        const num = clampParamValue(raw, source === 'number');
        this.params[def.key] = num;
        this.savedDesigns[this.params.architecture] = { ...this.params };

        // Expand slider bounds gracefully if user typed a larger/smaller custom geometry value
        if (num < parseFloat(input.min)) input.min = String(Math.floor(num));
        if (num > parseFloat(input.max)) input.max = String(Math.ceil(num));
        input.value = String(num);

        if (source === 'range') {
          numInput.value = formatNum(num);
        }
        this.onParamChanged();
      };

      input.addEventListener('input', () => {
        applyValue(parseFloat(input.value), 'range');
      });

      numInput.addEventListener('input', () => {
        const parsed = parseFloat(numInput.value);
        if (Number.isNaN(parsed)) return; // Allow clearing or typing "-" mid-edit
        applyValue(parsed, 'number');
      });

      const commitManualInput = () => {
        const parsed = parseFloat(numInput.value);
        if (Number.isNaN(parsed)) {
          numInput.value = formatNum(this.params[def.key]);
          return;
        }
        const clamped = clampParamValue(parsed, true);
        applyValue(clamped, 'number');
        numInput.value = formatNum(clamped);
      };

      numInput.addEventListener('blur', commitManualInput);
      numInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          commitManualInput();
          numInput.blur();
        }
      });
      numInput.addEventListener('focus', () => numInput.select());

      wrap.append(top, input);
      const isSliderHidden = (d: SliderDef) => {
        if (d.archOnly !== undefined) {
          const allowed = Array.isArray(d.archOnly) ? d.archOnly : [d.archOnly];
          if (!allowed.includes(this.params.architecture)) return true;
        }
        if (d.hideForArch !== undefined && d.hideForArch === this.params.architecture) return true;
        return false;
      };
      if (isSliderHidden(def)) {
        wrap.classList.add('hidden');
      }
      root.appendChild(wrap);
      this.sliderInputs.set(def.key, { wrap, input, numInput, def });
    }
  }

  private refreshSliderDOM() {
    for (const [key, { wrap, input, numInput, def }] of this.sliderInputs.entries()) {
      const v = this.params[key];
      input.min = String(Math.min(def.min, Math.floor(v)));
      input.max = String(Math.max(def.max, Math.ceil(v)));
      input.value = String(v);
      numInput.value =
        def.decimals !== undefined
          ? v.toFixed(def.decimals)
          : Number.isInteger(v)
          ? String(v)
          : v.toFixed(1);
      const allowed = def.archOnly === undefined ? null : Array.isArray(def.archOnly) ? def.archOnly : [def.archOnly];
      const hiddenByArch =
        (allowed !== null && !allowed.includes(this.params.architecture)) ||
        (def.hideForArch !== undefined && def.hideForArch === this.params.architecture);
      wrap.classList.toggle('hidden', hiddenByArch);
    }
    // Sync architecture pills
    document.querySelectorAll<HTMLButtonElement>('.arch-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.arch === this.params.architecture);
    });
  }

  private buildOverlayToggles() {
    const root = document.getElementById('overlayToggles')!;
    root.innerHTML = '';

    for (const def of OVERLAY_DEFS) {
      const label = document.createElement('label');
      label.className = `toggle-chip ${this.overlays[def.key] ? 'checked' : ''}`;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this.overlays[def.key];
      cb.addEventListener('change', () => {
        this.overlays[def.key] = cb.checked;
        label.classList.toggle('checked', cb.checked);
        this.scene.setOverlays({ [def.key]: cb.checked });
      });

      const span = document.createElement('span');
      span.textContent = def.label;
      label.append(cb, span);
      root.appendChild(label);
    }
  }

  private bindUIEvents() {
    // Active Mechanical Design Switcher (Custom Flat-Fold vs Freenove FNK0036 Triplate)
    const presetSelect = document.getElementById('presetSelect') as HTMLSelectElement;
    const archBtns = document.querySelectorAll<HTMLButtonElement>('.arch-btn');

    const switchArchitecture = (nextArch: ArmArchitecture) => {
      if (nextArch === this.params.architecture) return;
      // Save current edits under outgoing architecture
      this.savedDesigns[this.params.architecture] = { ...this.params };
      // Restore saved edits for incoming architecture
      this.params = { ...this.savedDesigns[nextArch] };
      presetSelect.value =
        nextArch === 'freenove'
          ? 'freenove'
          : nextArch === 'hybrid'
          ? 'hybrid'
          : nextArch === 'sr102'
          ? 'sr102Angled'
          : 'baseline';
      this.refreshSliderDOM();
      this.onParamChanged(true);
    };

    archBtns.forEach((btn) => {
      btn.addEventListener('click', () => switchArchitecture(btn.dataset.arch as ArmArchitecture));
    });

    // Design Presets
    presetSelect.addEventListener('change', () => {
      const p = DESIGN_PRESETS[presetSelect.value];
      if (!p) return;
      const base =
        p.architecture === 'freenove'
          ? FREENOVE_PARAMS
          : p.architecture === 'hybrid'
          ? HYBRID_PARAMS
          : p.architecture === 'sr102'
          ? SR102_PARAMS
          : BASELINE_PARAMS;
      this.params = { ...base, ...p };
      this.savedDesigns[this.params.architecture] = { ...this.params };
      this.refreshSliderDOM();
      this.onParamChanged(true);
    });

    // Reference Arm Envelope Comparison
    const compareSelect = document.getElementById('compareSelect') as HTMLSelectElement;
    const postureRow = document.getElementById('comparePostureRow')!;
    const postureBtns = document.querySelectorAll<HTMLButtonElement>('.posture-btn');

    const refreshPostureRowVis = () => {
      const showPosture =
        this.compareId === 'so102' ||
        this.compareId === 'sr102' ||
        this.compareId === 'both102' ||
        this.compareId === 'so101';
      postureRow.classList.toggle('hidden', !showPosture);
    };
    compareSelect.value = this.compareId;
    refreshPostureRowVis();

    compareSelect.addEventListener('change', () => {
      this.compareId = compareSelect.value as ReferenceArmId;
      refreshPostureRowVis();
      this.recomputeReferences();
      this.syncVisuals(false);
    });

    postureBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.comparePosture = btn.dataset.posture as ReferencePosture;
        postureBtns.forEach((b) => b.classList.toggle('active', b === btn));
        this.recomputeReferences();
        this.syncVisuals(false);
      });
    });

    document.getElementById('btnResetParams')!.addEventListener('click', () => {
      const arch = this.params.architecture;
      presetSelect.value =
        arch === 'freenove'
          ? 'freenove'
          : arch === 'hybrid'
          ? 'hybrid'
          : arch === 'sr102'
          ? 'sr102Angled'
          : 'baseline';
      this.params =
        arch === 'freenove'
          ? { ...FREENOVE_PARAMS }
          : arch === 'hybrid'
          ? { ...HYBRID_PARAMS }
          : arch === 'sr102'
          ? { ...SR102_PARAMS }
          : { ...BASELINE_PARAMS };
      this.savedDesigns[arch] = { ...this.params };
      this.refreshSliderDOM();
      this.onParamChanged(true);
    });

    document.getElementById('btnAutoPlatform')!.addEventListener('click', () => {
      this.params.Zplatform = Math.max(0, Math.min(150, Math.round(this.params.H - this.params.Zee)));
      this.refreshSliderDOM();
      this.onParamChanged();
    });

    // Drag Constraint Modes
    const modeButtons = document.querySelectorAll<HTMLButtonElement>('.mode-btn');
    const setMode = (mode: DragMode) => {
      this.dragMode = mode;
      modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
      this.scene.setDragMode(mode);

      // When switching into 2D Platform mode, snap tip gently to Zplatform
      if (mode === 'planePlatform' && Math.abs(this.fk.tip.z - this.params.Zplatform) > 1) {
        const snapped = { x: this.fk.tip.x, y: this.fk.tip.y, z: this.params.Zplatform };
        this.solveAndApplyTip(snapped);
      }
    };

    modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.dataset.mode as DragMode));
    });

    // Keyboard shortcuts 1-4 for constraint modes
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (e.key === '1') setMode('free3d');
      else if (e.key === '2') setMode('planeRZ');
      else if (e.key === '3') setMode('planePlatform');
      else if (e.key === '4') setMode('planeZ');
    });

    // Camera quick views
    const viewButtons = document.querySelectorAll<HTMLButtonElement>('.view-btn[data-view]');
    viewButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.view as CameraView;
        viewButtons.forEach((b) => b.classList.toggle('active', b === btn));
        this.scene.setCameraView(v);
      });
    });

    // Translucent / Focus Isolation Modes (Solid | X-Ray | Gold | Purple | Arm)
    const inspectBtns = document.querySelectorAll<HTMLButtonElement>('.inspect-btn[data-inspect]');
    inspectBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.inspect as InspectMode;
        inspectBtns.forEach((b) => b.classList.toggle('active', b === btn));
        this.scene.setInspectMode(mode);
      });
    });

    // Movable 3D Section Cut Plate (X lateral | R front-back | Z horizontal)
    const btnSectionToggle = document.getElementById('btnSectionToggle') as HTMLButtonElement;
    const sectionControls = document.getElementById('sectionControls')!;
    const secAxisBtns = document.querySelectorAll<HTMLButtonElement>('.sec-axis-btn');
    const secSlider = document.getElementById('sectionPosSlider') as HTMLInputElement;
    const secVal = document.getElementById('valSectionPos')!;
    const btnSectionFlip = document.getElementById('btnSectionFlip') as HTMLButtonElement;

    const secAxisConfig: Record<SectionAxis, { min: number; max: number; def: number }> = {
      x: { min: -90, max: 90, def: 22 },
      r: { min: -90, max: 220, def: 12 },
      z: { min: 0, max: 230, def: 95 },
    };
    let secEnabled = false;
    let secAxis: SectionAxis = 'x';
    let secPos = secAxisConfig.x.def;
    let secFlip = false;

    const syncSectionUI = () => {
      btnSectionToggle.classList.toggle('active', secEnabled);
      sectionControls.classList.toggle('hidden', !secEnabled);
      secAxisBtns.forEach((b) => b.classList.toggle('active', b.dataset.secaxis === secAxis));
      btnSectionFlip.classList.toggle('active', secFlip);
      const signPrefix = secAxis !== 'z' && secPos > 0 ? '+' : '';
      secVal.textContent = `${signPrefix}${secPos} mm`;
      this.scene.setSectionPlane({
        enabled: secEnabled,
        axis: secAxis,
        posMm: secPos,
        flip: secFlip,
      });
    };

    btnSectionToggle.addEventListener('click', () => {
      secEnabled = !secEnabled;
      syncSectionUI();
    });

    secAxisBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextAxis = btn.dataset.secaxis as SectionAxis;
        secAxis = nextAxis;
        const cfg = secAxisConfig[nextAxis];
        secSlider.min = String(cfg.min);
        secSlider.max = String(cfg.max);
        secPos = cfg.def;
        secSlider.value = String(secPos);
        syncSectionUI();
      });
    });

    secSlider.addEventListener('input', () => {
      secPos = parseFloat(secSlider.value);
      syncSectionUI();
    });

    btnSectionFlip.addEventListener('click', () => {
      secFlip = !secFlip;
      syncSectionUI();
    });

    // Work Field Physics Objects (Steel Ball, Cube, Hollow Tube — scalable in mm!)
    const propSizeSlider = document.getElementById('propSizeSlider') as HTMLInputElement;
    const propSizeNum = document.getElementById('propSizeNum') as HTMLInputElement;

    const getPropSize = () => Math.max(12, Math.min(80, parseFloat(propSizeSlider.value) || 28));
    const applyPropSize = (v: number) => {
      const clamped = Math.max(12, Math.min(80, Math.round(v)));
      propSizeSlider.value = String(clamped);
      propSizeNum.value = String(clamped);
      this.scene.setSelectedPropSize(clamped);
    };

    propSizeSlider.addEventListener('input', () => applyPropSize(parseFloat(propSizeSlider.value)));
    propSizeNum.addEventListener('change', () => applyPropSize(parseFloat(propSizeNum.value)));
    propSizeNum.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        applyPropSize(parseFloat(propSizeNum.value));
        propSizeNum.blur();
      }
    });

    document.getElementById('btnSpawnBall')!.addEventListener('click', () => {
      this.scene.spawnProp('ball', getPropSize());
    });
    document.getElementById('btnSpawnCube')!.addEventListener('click', () => {
      this.scene.spawnProp('cube', getPropSize());
    });
    document.getElementById('btnSpawnTube')!.addEventListener('click', () => {
      this.scene.spawnProp('cylinder', getPropSize());
    });
    const btnFreezeProps = document.getElementById('btnFreezeProps') as HTMLButtonElement;
    let propsFrozen = false;
    btnFreezeProps.addEventListener('click', () => {
      propsFrozen = !propsFrozen;
      btnFreezeProps.classList.toggle('active', propsFrozen);
      btnFreezeProps.textContent = propsFrozen ? '▶ Resume' : '❄ Freeze';
      this.scene.setPropsPhysicsPaused(propsFrozen);
    });

    document.getElementById('btnDropProps')!.addEventListener('click', () => {
      if (propsFrozen) {
        propsFrozen = false;
        btnFreezeProps.classList.remove('active');
        btnFreezeProps.textContent = '❄ Freeze';
        this.scene.setPropsPhysicsPaused(false);
      }
      this.scene.dropAllProps();
    });
    document.getElementById('btnDelProp')!.addEventListener('click', () => {
      this.scene.deleteSelectedProp();
    });
    document.getElementById('btnClearProps')!.addEventListener('click', () => {
      this.scene.clearAllProps();
    });

    // Live Parametric CAD Drawings, 1:1 DXF Exporter, BOM & Full Build Pack (.ZIP)
    const cadModal = document.getElementById('cadModal')!;
    const cadSvgHost = document.getElementById('cadSvgHost')!;
    const cadTabBtns = document.querySelectorAll<HTMLButtonElement>('.cad-tab-btn');
    const dxfPartSelect = document.getElementById('dxfPartSelect') as HTMLSelectElement;
    const dxfMainBore = document.getElementById('dxfMainBore') as HTMLSelectElement;
    const dxfRodBore = document.getElementById('dxfRodBore') as HTMLSelectElement;

    // Populate individual DXF component dropdown
    dxfPartSelect.innerHTML = DXF_PART_LIST.map(
      (p) => `<option value="${p.id}">${p.label}</option>`
    ).join('');

    const getDxfOptions = (): DxfExportOptions => ({
      mainBoreMm: parseFloat(dxfMainBore.value) || DEFAULT_DXF_OPTIONS.mainBoreMm,
      rodBoreMm: parseFloat(dxfRodBore.value) || DEFAULT_DXF_OPTIONS.rodBoreMm,
      toolBoreMm: DEFAULT_DXF_OPTIONS.toolBoreMm,
    });

    const triggerDownload = (blob: Blob, filename: string) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    };

    let cadViewMode: 'side-ref' | 'side-live' | 'sheet4' | 'bom' = 'side-ref';
    let currentSvgMarkup = '';

    const renderCadContent = () => {
      if (cadViewMode === 'bom') {
        const bom = generateBuildBOM(this.params, this.band, getDxfOptions());
        cadSvgHost.innerHTML = renderBOMHtml(bom, this.params, this.band);
        return;
      }
      if (cadViewMode === 'side-ref') {
        currentSvgMarkup = generateSideViewCADSVG(this.params, this.band, this.boundary);
      } else if (cadViewMode === 'side-live') {
        currentSvgMarkup = generateSideViewCADSVG(this.params, this.band, this.boundary, this.fk);
      } else {
        currentSvgMarkup = generateCADBlueprintSVG(this.params, this.band);
      }
      cadSvgHost.innerHTML = currentSvgMarkup;
    };

    const openCadModal = () => {
      renderCadContent();
      cadModal.classList.remove('hidden');
    };

    const closeCadModal = () => cadModal.classList.add('hidden');

    cadTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        cadViewMode = btn.dataset.cadview as 'side-ref' | 'side-live' | 'sheet4' | 'bom';
        cadTabBtns.forEach((b) => b.classList.toggle('active', b === btn));
        renderCadContent();
      });
    });

    // Live-refresh BOM when bore presets change while viewing BOM tab
    dxfMainBore.addEventListener('change', () => {
      if (cadViewMode === 'bom') renderCadContent();
    });
    dxfRodBore.addEventListener('change', () => {
      if (cadViewMode === 'bom') renderCadContent();
    });

    document.getElementById('btnOpenCad')!.addEventListener('click', openCadModal);
    document.getElementById('btnCloseCad')!.addEventListener('click', closeCadModal);
    cadModal.addEventListener('click', (e) => {
      if (e.target === cadModal) closeCadModal();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !cadModal.classList.contains('hidden')) closeCadModal();
    });

    // Export Selected 1:1 mm DXF Component (or Complete Nested Sheet)
    document.getElementById('btnDownloadDxf')!.addEventListener('click', () => {
      const partId = dxfPartSelect.value as DxfPartId;
      const meta = DXF_PART_LIST.find((p) => p.id === partId) ?? DXF_PART_LIST[0];
      const dxfText = generateLinkageDXF(this.params, partId, getDxfOptions());
      triggerDownload(
        new Blob([dxfText], { type: 'application/dxf;charset=utf-8' }),
        `arm-${meta.fileSlug}-L${this.params.L1}-${this.params.L2}.dxf`
      );
    });

    // Export Complete Build Pack (.ZIP): all 14 DXFs + 3 SVG blueprints + CSV BOM + Build Guide
    document.getElementById('btnDownloadZip')!.addEventListener('click', () => {
      const zipBlob = generateFullBuildPackZip(
        this.params,
        this.band,
        this.boundary,
        this.fk,
        getDxfOptions()
      );
      triggerDownload(
        zipBlob,
        `parallelogram-arm-build-pack-L${this.params.L1}-${this.params.L2}.zip`
      );
    });

    // Export BOM CSV
    document.getElementById('btnDownloadBomCsv')!.addEventListener('click', () => {
      const bom = generateBuildBOM(this.params, this.band, getDxfOptions());
      const csv = generateBOMCsv(bom);
      triggerDownload(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        `parallelogram-arm-BOM-L${this.params.L1}-${this.params.L2}.csv`
      );
    });

    document.getElementById('btnDownloadSvg')!.addEventListener('click', () => {
      const svg =
        cadViewMode === 'bom'
          ? generateSideViewCADSVG(this.params, this.band, this.boundary)
          : currentSvgMarkup || generateSideViewCADSVG(this.params, this.band, this.boundary);
      triggerDownload(
        new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
        `parallelogram-arm-${cadViewMode === 'bom' ? 'side-ref' : cadViewMode}-L${this.params.L1}-${this.params.L2}.svg`
      );
    });

    document.getElementById('btnDownloadPng')!.addEventListener('click', () => {
      const svg =
        cadViewMode === 'bom'
          ? generateSideViewCADSVG(this.params, this.band, this.boundary)
          : currentSvgMarkup || generateSideViewCADSVG(this.params, this.band, this.boundary);
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 2560;
        canvas.height = cadViewMode === 'sheet4' ? 1800 : 1720;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `parallelogram-arm-${cadViewMode === 'bom' ? 'side-ref' : cadViewMode}-L${this.params.L1}-${this.params.L2}.png`;
        a.click();
      };
      img.src = url;
    });

    // Pose quick buttons
    const triggerPose = (pose: 'center' | 'inner' | 'outer' | 'stow') => {
      this.stopAnimations();
      const targetJoints = getPoseJoints(this.params, this.band, this.boundary, pose, this.joints.yaw);
      this.poseAnim = { from: { ...this.joints }, to: targetJoints, t: 0 };
    };

    document.getElementById('btnPoseCenter')!.addEventListener('click', () => triggerPose('center'));
    document.getElementById('btnPoseInner')!.addEventListener('click', () => triggerPose('inner'));
    document.getElementById('btnPoseOuter')!.addEventListener('click', () => triggerPose('outer'));
    document.getElementById('btnPoseStow')!.addEventListener('click', () => triggerPose('stow'));

    // Sweep animations
    const btnSweep = document.getElementById('btnSweepAnim')!;
    const btnCube = document.getElementById('btnCubeAnim')!;
    const btnCrescent = document.getElementById('btnCrescentAnim')!;

    const resetSweepBtns = () => {
      btnSweep.classList.remove('running');
      btnSweep.textContent = '▶ Trace Rect';
      btnCube.classList.remove('running');
      btnCube.textContent = '▶ Trace Cube';
      btnCrescent.classList.remove('running');
      btnCrescent.textContent = '▶ Sweep R–Z';
    };

    btnSweep.addEventListener('click', () => {
      if (this.sweepMode === 'rect') {
        this.stopAnimations();
      } else {
        this.poseAnim = null;
        this.sweepMode = 'rect';
        this.sweepT = 0;
        resetSweepBtns();
        btnSweep.classList.add('running');
        btnSweep.textContent = '■ Stop Rect';
      }
    });

    btnCube.addEventListener('click', () => {
      if (this.sweepMode === 'cube') {
        this.stopAnimations();
      } else {
        this.poseAnim = null;
        this.sweepMode = 'cube';
        this.sweepT = 0;
        resetSweepBtns();
        btnCube.classList.add('running');
        btnCube.textContent = '■ Stop Cube';
      }
    });

    btnCrescent.addEventListener('click', () => {
      if (this.sweepMode === 'crescent') {
        this.stopAnimations();
      } else {
        this.poseAnim = null;
        this.sweepMode = 'crescent';
        this.sweepT = 0;
        resetSweepBtns();
        btnCrescent.classList.add('running');
        btnCrescent.textContent = '■ Stop R–Z';
      }
    });

    // Blueprint view tabs
    const bpTabs = document.querySelectorAll<HTMLButtonElement>('.bp-tab');
    const cRZ = document.getElementById('canvasRZ')!;
    const cXY = document.getElementById('canvasXY')!;
    bpTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        bpTabs.forEach((t) => t.classList.toggle('active', t === tab));
        const mode = tab.dataset.bp;
        cRZ.classList.toggle('hidden', mode === 'xy');
        cXY.classList.toggle('hidden', mode === 'rz');
      });
    });
  }

  private syncPropControls(info: PhysicsPropInfo | null, count: number) {
    const badge = document.getElementById('propCountBadge');
    const label = document.getElementById('propSizeLabel');
    const slider = document.getElementById('propSizeSlider') as HTMLInputElement | null;
    const num = document.getElementById('propSizeNum') as HTMLInputElement | null;
    if (badge) badge.textContent = count === 1 ? '1 active' : `${count} active`;
    if (info) {
      const names = { ball: 'Steel Ball Size', cube: 'Cube Size', cylinder: 'Tube Size' };
      if (label) label.textContent = names[info.shape];
      if (slider) slider.value = String(Math.round(info.sizeMm));
      if (num) num.value = String(Math.round(info.sizeMm));
    } else if (label) {
      label.textContent = 'Spawn Size';
    }
  }

  private stopAnimations() {
    this.poseAnim = null;
    if (this.sweepMode !== 'none') {
      this.sweepMode = 'none';
      const btnSweep = document.getElementById('btnSweepAnim')!;
      const btnCube = document.getElementById('btnCubeAnim')!;
      const btnCrescent = document.getElementById('btnCrescentAnim')!;
      btnSweep.classList.remove('running');
      btnSweep.textContent = '▶ Trace Rect';
      btnCube.classList.remove('running');
      btnCube.textContent = '▶ Trace Cube';
      btnCrescent.classList.remove('running');
      btnCrescent.textContent = '▶ Sweep R–Z';
    }
  }

  private recomputeWorkspace() {
    this.boundary = computeRZEnvelope(this.params, 36);
    this.band = analyzePlatformBand(this.params, this.boundary);
    this.vol0_180L = computeBandVolumeLiters(this.params, this.boundary, 0, 180, 3);
    this.volZp_180L = computeBandVolumeLiters(this.params, this.boundary, Math.min(180, Math.max(0, this.params.Zplatform)), 180, 3);
    this.scene.updateWorkspace(this.params, this.boundary, this.band);
    this.recomputeReferences();
  }

  private recomputeReferences() {
    const specs = getActiveReferenceSpecs(this.compareId);
    this.activeRefs = specs.map((s) =>
      computeReferenceEnvelope(s, this.comparePosture, this.params.Zplatform)
    );
    this.scene.updateReferenceEnvelopes(this.activeRefs, this.params.Zplatform);
  }

  private onParamChanged(recenter = false) {
    const prevTip = this.fk ? { ...this.fk.tip } : { x: 0, y: 180, z: this.params.Zplatform };
    this.recomputeWorkspace();

    if (recenter) {
      this.joints = getPoseJoints(this.params, this.band, this.boundary, 'center', 0);
      this.fk = forwardKinematics(this.params, this.joints);
      this.lastIK = null;
      this.syncVisuals(false);
    } else {
      if (this.dragMode === 'planePlatform') {
        prevTip.z = this.params.Zplatform;
      }
      this.solveAndApplyTip(prevTip, this.dragMode === 'planeRZ' ? this.joints.yaw : undefined);
    }
  }

  private solveAndApplyTip(targetWorld: Vec3, lockedYaw?: number) {
    const res = inverseKinematics(this.params, targetWorld, this.boundary, {
      lockedYaw,
      fallbackYaw: this.joints.yaw,
    });
    this.lastIK = res;
    this.joints = res.joints;
    this.fk = res.fk;
    this.syncVisuals(res.clamped, res.requestedTip);
  }

  private syncVisuals(clamped: boolean, requestedTip?: Vec3) {
    this.scene.updateArmPose(this.params, this.fk, clamped, requestedTip);
    this.blueprints.render(this.params, this.boundary, this.band, this.fk, this.activeRefs);
    this.updateTelemetry(clamped);
    this.updateComparisonCard();
  }

  private updateComparisonCard() {
    const card = document.getElementById('compareCard')!;
    if (this.activeRefs.length === 0) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');

    const modeTag = document.getElementById('compareModeTag')!;
    modeTag.textContent = this.comparePosture === 'topdown' ? 'Top-Down Tool' : 'Full Wrist Reach';

    const table = document.getElementById('compareTable')!;
    const rows: string[] = [];

    // Active arm row first
    const customSweep = Math.round(this.params.baseSweepDeg * 2);
    const customSweepRad = (customSweep * Math.PI) / 180;
    const customArea = this.band.valid
      ? `${Math.round((0.5 * customSweepRad * (this.band.rMax ** 2 - this.band.rMin ** 2)) / 100)} cm²`
      : '—';
    const customDepth = this.band.valid ? `${this.band.usableDepth.toFixed(0)} mm` : '—';
    const activeTitle =
      this.params.architecture === 'freenove'
        ? 'Freenove FNK0036 (Active)'
        : this.params.architecture === 'hybrid'
        ? 'Hybrid Flat-Fold (Active)'
        : this.params.architecture === 'sr102'
        ? `SR102 Serial (Pitch ${Math.round(this.params.wristPitchDeg)}°)`
        : 'Custom Flat-Fold (Active)';
    const activeSub =
      this.params.architecture === 'freenove'
        ? 'Triplate No.4 · 2GT-214'
        : this.params.architecture === 'hybrid'
        ? '120° Tri-Bal · Triplate'
        : this.params.architecture === 'sr102'
        ? '6-DoF Bus Servos'
        : '3-DOF Level · NEMA17';
    rows.push(`
      <div class="cmp-row" style="border-left-color: #34d399;">
        <div class="cmp-row-head">
          <span class="cmp-name">${activeTitle}</span>
          <span class="cmp-dof">${activeSub}</span>
        </div>
        <div class="cmp-stats">
          <div class="cmp-stat"><span>Band @ Zₚ</span><strong>${customDepth}</strong></div>
          <div class="cmp-stat"><span>Area @ Zₚ</span><strong>${customArea}</strong></div>
          <div class="cmp-stat"><span>Sweep</span><strong>${customSweep}°</strong></div>
        </div>
      </div>
    `);

    for (const ref of this.activeRefs) {
      const s = ref.spec;
      const sweep = Math.round(s.baseSweepHalfDeg * 2);
      const sweepRad = (sweep * Math.PI) / 180;
      const depth = ref.platformValid ? `${ref.platformDepth.toFixed(0)} mm` : '—';
      const area = ref.platformValid
        ? `${Math.round((0.5 * sweepRad * (ref.platformRMax ** 2 - ref.platformRMin ** 2)) / 100)} cm²`
        : '—';
      rows.push(`
        <div class="cmp-row" style="border-left-color: ${s.colorHex};">
          <div class="cmp-row-head">
            <span class="cmp-name">${s.shortName}</span>
            <span class="cmp-dof">${s.payloadGrams}g · ${s.repeatabilityText}</span>
          </div>
          <div class="cmp-stats">
            <div class="cmp-stat"><span>Band @ Zₚ</span><strong>${depth}</strong></div>
            <div class="cmp-stat"><span>Area @ Zₚ</span><strong>${area}</strong></div>
            <div class="cmp-stat"><span>Sweep</span><strong>${sweep}°</strong></div>
          </div>
        </div>
      `);
    }

    table.innerHTML = rows.join('');

    const foot = document.getElementById('compareFootnote')!;
    foot.textContent =
      this.comparePosture === 'topdown'
        ? 'Top-Down Tool holds serial wrists vertically downward for a fair apples-to-apples pick-and-place comparison with your always-level head.'
        : 'Full Wrist Reach extends serial wrists radially outward (483 mm SO-ARM102 / 420 mm Star Arm 102; inner dashed ring marks Star Arm 102 70% payload radius = 294 mm).';
  }

  private updateTelemetry(clamped: boolean) {
    const fk = this.fk;
    document.getElementById('valX')!.textContent = fk.tip.x.toFixed(1);
    document.getElementById('valY')!.textContent = fk.tip.y.toFixed(1);
    document.getElementById('valZ')!.textContent = fk.tip.z.toFixed(1);
    document.getElementById('valR')!.textContent = fk.tipRZ.r.toFixed(1);

    document.getElementById('valYaw')!.textContent = `${(fk.joints.yaw * RAD2DEG).toFixed(1)}°`;
    document.getElementById('valT2')!.textContent = `${(fk.joints.theta2 * RAD2DEG).toFixed(1)}°`;
    document.getElementById('valT3')!.textContent = `${(fk.joints.theta3 * RAD2DEG).toFixed(1)}°`;
    document.getElementById('valElbow')!.textContent = `${fk.elbowDeg.toFixed(1)}°`;

    // Envelope status badge & limit banner
    const statusBadge = document.getElementById('statusBadge')!;
    const limitBanner = document.getElementById('limitWarning')!;
    if (clamped && this.lastIK && this.lastIK.reasons.length > 0) {
      statusBadge.textContent = 'CLAMPED';
      statusBadge.className = 'status-pill warn';
      const labels = this.lastIK.reasons.map(formatLimitReason).join(' · ');
      limitBanner.textContent = `Limit active: ${labels} (Δ ${this.lastIK.errorMm.toFixed(1)} mm)`;
      limitBanner.classList.remove('hidden');
    } else {
      statusBadge.textContent = 'IN ENVELOPE';
      statusBadge.className = 'status-pill ok';
      limitBanner.classList.add('hidden');
    }

    // Platform band metrics + live Working Area (cm²) & Max Inscribed Square
    const b = this.band;
    document.getElementById('valRMin')!.textContent = b.valid ? `${b.rMin.toFixed(1)} mm` : 'None';
    document.getElementById('valRMax')!.textContent = b.valid ? `${b.rMax.toFixed(1)} mm` : 'None';
    document.getElementById('valDepth')!.textContent = b.valid ? `${b.usableDepth.toFixed(1)} mm` : '0 mm';

    const sweepRad = (this.params.baseSweepDeg * 2 * Math.PI) / 180;
    const areaCm2 = b.valid ? (0.5 * sweepRad * (b.rMax ** 2 - b.rMin ** 2)) / 100 : 0;
    document.getElementById('valAreaCm2')!.textContent = b.valid ? `${Math.round(areaCm2)} cm²` : '0 cm²';

    // Exact largest inscribed square side s satisfying (s/2)^2 + (rMin + s)^2 <= rMax^2
    // => 1.25 s^2 + 2 rMin s + (rMin^2 - rMax^2) = 0
    let maxSq = 0;
    if (b.valid && b.rMax > b.rMin) {
      const disc = 4 * b.rMin * b.rMin - 5 * (b.rMin * b.rMin - b.rMax * b.rMax);
      if (disc > 0) {
        maxSq = (-2 * b.rMin + Math.sqrt(disc)) / 2.5;
        if (this.params.baseSweepDeg < 90) {
          const maxSqSweep = 2 * b.rMin * Math.tan((this.params.baseSweepDeg * Math.PI) / 180);
          maxSq = Math.min(maxSq, maxSqSweep);
        }
      }
    }
    document.getElementById('valMaxSq')!.textContent = maxSq > 5 ? `${Math.round(maxSq)}×${Math.round(maxSq)}` : '—';
    document.getElementById('valVol0180')!.textContent = `${this.vol0_180L.toFixed(1)} L`;
    document.getElementById('valVolZp180')!.textContent = `${this.volZp_180L.toFixed(1)} L`;

    const marginEl = document.getElementById('valRectMargin')!;
    const fitBadge = document.getElementById('rectFitBadge')!;
    if (!b.valid) {
      marginEl.textContent = 'Outside Z';
      fitBadge.textContent = 'NO SLICE';
      fitBadge.className = 'status-pill warn';
    } else {
      marginEl.textContent = `${b.rectMarginMm >= 0 ? '+' : ''}${b.rectMarginMm.toFixed(1)} mm`;
      fitBadge.textContent = b.rectFits ? 'RECT FITS' : 'EXCEEDS BAND';
      fitBadge.className = b.rectFits ? 'status-pill ok' : 'status-pill warn';
    }

    // Torque bars & labels (adapt cleanly between base-mounted NEMA17 vs serial bus servos)
    const isSR102 = this.params.architecture === 'sr102';
    document.getElementById('lblTau2')!.textContent = isSR102 ? 'J2 Shoulder Servo' : 'Motor 2 (Shoulder)';
    document.getElementById('lblTau3')!.textContent = isSR102 ? 'J3 Elbow Servo' : 'Motor 3 (Forearm)';
    const setBar = (valId: string, barId: string, pct: number, nm: number) => {
      document.getElementById(valId)!.textContent = `${Math.round(pct)}% (${nm.toFixed(2)} N·m)`;
      const bar = document.getElementById(barId)!;
      bar.style.width = `${Math.min(100, pct)}%`;
      bar.className = 'bar-fill' + (pct > 85 ? ' danger' : pct > 60 ? ' warn' : '');
    };
    setBar('valTau2', 'barTau2', fk.torque.motor2Pct, fk.torque.motor2Nm);
    setBar('valTau3', 'barTau3', fk.torque.motor3Pct, fk.torque.motor3Nm);
    document.getElementById('rodForcesRow')!.classList.toggle('hidden', isSR102);
    document.getElementById('valDriveRodN')!.textContent = `${fk.torque.drivePushrodN.toFixed(1)} N`;
    document.getElementById('valLevelRodN')!.textContent = `${fk.torque.levelerRodN.toFixed(1)} N`;
  }

  private tick = () => {
    requestAnimationFrame(this.tick);

    if (this.poseAnim) {
      this.poseAnim.t = Math.min(1, this.poseAnim.t + 0.055);
      const ease = 1 - Math.pow(1 - this.poseAnim.t, 3);
      const { from, to } = this.poseAnim;
      this.joints = {
        yaw: from.yaw + (to.yaw - from.yaw) * ease,
        theta2: from.theta2 + (to.theta2 - from.theta2) * ease,
        theta3: from.theta3 + (to.theta3 - from.theta3) * ease,
      };
      this.fk = forwardKinematics(this.params, this.joints);
      this.lastIK = null;
      this.syncVisuals(false);
      if (this.poseAnim.t >= 1) this.poseAnim = null;
    } else if (this.sweepMode === 'rect') {
      this.sweepT = (this.sweepT + 0.0022) % 1;
      const pt = getRectPerimeterPoint(this.params, this.band, this.sweepT);
      this.solveAndApplyTip(pt);
    } else if (this.sweepMode === 'cube') {
      this.sweepT = (this.sweepT + 0.0011) % 1;
      const pt = getCubePerimeterPoint(this.params, this.band, this.sweepT);
      this.solveAndApplyTip(pt);
    } else if (this.sweepMode === 'crescent') {
      this.sweepT = (this.sweepT + 0.0024) % 1;
      const pt = getBoundarySweepPoint(this.boundary, this.joints.yaw, this.sweepT);
      this.solveAndApplyTip(pt, this.joints.yaw);
    }
  };
}

new AppController();
