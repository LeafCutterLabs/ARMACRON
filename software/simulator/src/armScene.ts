import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ArmParams,
  BoundaryPoint,
  DEG2RAD,
  FKResult,
  PlatformBand,
  Vec3,
  analyzePlatformBand,
  rzToWorld,
} from './kinematics';
import { ReferenceEnvelopeData } from './referenceArms';
import { ArmColliderSegment, PhysicsPropInfo, PhysicsSandbox, PropShape } from './physicsSandbox';

export type { PhysicsPropInfo, PropShape };

export type DragMode = 'free3d' | 'planeRZ' | 'planePlatform' | 'planeZ';
export type CameraView = 'iso' | 'side' | 'top' | 'rear';
export type InspectMode = 'solid' | 'xray' | 'gold' | 'purple' | 'skeleton';
export type SectionAxis = 'x' | 'r' | 'z';

export interface SectionPlaneState {
  enabled: boolean;
  axis: SectionAxis;
  posMm: number;
  flip: boolean;
}

export interface OverlayOptions {
  showEnvelope3D: boolean;
  showSliceRZ: boolean;
  showPlatform: boolean;
  showTargetRect: boolean;
  showPushrods: boolean;
  showGizmoAxes: boolean;
  showMotorLabels: boolean;
}

export interface SceneCallbacks {
  onTipDrag: (targetWorld: Vec3, lockedYaw?: number) => void;
  onDragStateChange: (dragging: boolean) => void;
  onPropSelectionChange?: (info: PhysicsPropInfo | null, count: number) => void;
}

// Right-handed CAD (Z-up, +Y forward, +X right) <-> Three.js (Y-up, -Z forward, +X right)
export function cadToThree(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, z, -y);
}

export function threeToCad(v: THREE.Vector3): Vec3 {
  return { x: v.x, y: -v.z, z: v.y };
}

function orientMeshBetween(
  mesh: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  scaleAxis: 'y' | 'z' = 'y'
) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  if (len < 1e-4) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  if (scaleAxis === 'y') {
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  } else {
    mesh.scale.set(1, 1, len);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
  }
}

export class ArmScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private callbacks: SceneCallbacks;

  private raycaster = new THREE.Raycaster();
  private pointerNDC = new THREE.Vector2();

  // Inspection (X-Ray / Focus Isolation) & Movable GPU Section Cut Plane
  private inspectMode: InspectMode = 'solid';
  private sectionState: SectionPlaneState = { enabled: false, axis: 'x', posMm: 22, flip: false };
  private clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 22);
  private sectionPlateGroup = new THREE.Group();
  private matOriginals = new Map<
    THREE.Material,
    { opacity: number; transparent: boolean; depthWrite: boolean; emissiveHex: number; emissiveIntensity: number }
  >();
  private roleByMesh = new Map<THREE.Mesh, 'chassis' | 'skeleton' | 'gold' | 'purple'>();

  // Dynamic state
  private params!: ArmParams;
  private fk!: FKResult;
  private dragMode: DragMode = 'free3d';
  private overlays: OverlayOptions = {
    showEnvelope3D: true,
    showSliceRZ: true,
    showPlatform: true,
    showTargetRect: true,
    showPushrods: true,
    showGizmoAxes: true,
    showMotorLabels: true,
  };

  // Dragging state
  private isDragging = false;
  private activeHandle: 'orb' | 'x' | 'y' | 'z' | 'r' | null = null;
  private hoveredHandle: 'orb' | 'x' | 'y' | 'z' | 'r' | null = null;
  private activePropId: number | null = null;
  private activePropDragZ = false;
  private propDragWasShift = false;
  private propDragPlane = new THREE.Plane();
  private propDragOffset = new THREE.Vector3();
  private propDragStartPos = new THREE.Vector3();
  private propDragStartZParam = 0;
  private lastPropDragTime = 0;

  // Physics Sandbox (Steel Ball, Cube, Cylinder/Tube)
  private sandbox!: PhysicsSandbox;
  private lastAnimTime = performance.now();
  private prevArmTipThree: THREE.Vector3 | null = null;
  private prevArmWristThree: THREE.Vector3 | null = null;
  private prevArmElbowThree: THREE.Vector3 | null = null;
  private dragPlane = new THREE.Plane();
  private dragOffset = new THREE.Vector3();
  private dragAxisOrigin = new THREE.Vector3();
  private dragAxisDir = new THREE.Vector3();
  private dragStartTip = new THREE.Vector3();
  private dragStartParam = 0;
  private dragLockedYaw = 0;
  private dragLockedZ = 50;

  // Camera smooth transition
  private camAnim: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    t: number;
  } | null = null;

  // Scene groups
  private turretGroup = new THREE.Group();
  private envelopeGroup = new THREE.Group();
  private sliceRZGroup = new THREE.Group();
  private platformGroup = new THREE.Group();
  private gizmoGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();
  private planeGuideGroup = new THREE.Group();
  private referenceGroup = new THREE.Group();
  private referenceSliceRZGroup = new THREE.Group();

  // Architecture sub-groups (Custom | Freenove | Hybrid | SR102)
  private customBaseGroup = new THREE.Group();
  private customTurretGroup = new THREE.Group();
  private freenoveBaseGroup = new THREE.Group();
  private freenoveTurretGroup = new THREE.Group();
  private hybridBaseGroup = new THREE.Group();
  private hybridTurretGroup = new THREE.Group();
  private sr102BaseGroup = new THREE.Group();
  private sr102TurretGroup = new THREE.Group();

  // Hybrid (Low-Profile H=65mm Desk-Level + Dead-Axle + Reversed-Nesting C-Channels + Centered Purple X=0)
  private hyCheekL!: THREE.Mesh;
  private hyCheekR!: THREE.Mesh;
  private hyRearBridge!: THREE.Mesh;
  private hyMountM3!: THREE.Mesh;
  private hyMotor2!: THREE.Group;
  private hyMotor3!: THREE.Group;
  private hyPulleyM2!: THREE.Mesh;
  private hyPulleyM3!: THREE.Mesh;
  private hyGearL!: THREE.Mesh;
  private hyGearR!: THREE.Mesh;
  private hyPulleyHubL!: THREE.Mesh;
  private hyPulleyHubR!: THREE.Mesh;
  private hyBeltL!: THREE.Mesh;
  private hyBeltR!: THREE.Mesh;
  private hyShoulderShaft!: THREE.Mesh;
  private hyHornBar!: THREE.Mesh;
  private hyHornPin!: THREE.Mesh;
  private hyL1CheekL!: THREE.Mesh;
  private hyL1CheekR!: THREE.Mesh;
  private hyL1Bridge!: THREE.Mesh;
  private hyL2CheekL!: THREE.Mesh;
  private hyL2CheekR!: THREE.Mesh;
  private hyL2TopWeb!: THREE.Mesh;
  private hyElbowHub!: THREE.Mesh;
  private hyWristHub!: THREE.Mesh;
  private hyPushrodGroup = new THREE.Group();
  private hyCrank!: THREE.Mesh;
  private hyBellcrank!: THREE.Mesh;
  private hyDriveRod!: THREE.Mesh;
  private hyPinC1!: THREE.Mesh;
  private hyPinC2!: THREE.Mesh;
  private hyTriplate!: THREE.Mesh;
  private hyTriplateLastKey = '';
  private hyStabRod1!: THREE.Mesh;
  private hyStabRod2!: THREE.Mesh;
  private hyPinTRear!: THREE.Mesh;
  private hyPinTFront!: THREE.Mesh;
  private hyPinWLug!: THREE.Mesh;
  private hyWristLugBar!: THREE.Mesh;
  private hyHeadGroup = new THREE.Group();
  private hyHeadWedge!: THREE.Mesh;
  private hyHeadWedgeLastKey = '';
  private hyHeadBar!: THREE.Mesh;
  private hyHeadInsertsBot = new THREE.Group();
  private hyHeadInsertsFront = new THREE.Group();
  private hyHeadQuill!: THREE.Mesh;
  private hyHeadTip!: THREE.Mesh;
  private hyImuBoard!: THREE.Mesh;

  // Star Arm 102-FL (Fashion Star KHZY-44) 6+1 DoF White + Green/Black Bus-Servo Arm dynamic parts
  private srYokeL!: THREE.Mesh;
  private srYokeR!: THREE.Mesh;
  private srServoJ2!: THREE.Group;
  private srUpperArm!: THREE.Mesh;
  private srServoJ3!: THREE.Group;
  private srForearmDogleg!: THREE.Mesh;
  private srForearmMain!: THREE.Mesh;
  private srWristAssembly = new THREE.Group();
  private srWristBridge!: THREE.Mesh;
  private srTopServoJ5!: THREE.Group;
  private srSideServoJ4!: THREE.Group;
  private srGripperBox!: THREE.Mesh;
  private srGearL!: THREE.Mesh;
  private srGearR!: THREE.Mesh;
  private srJawL!: THREE.Mesh;
  private srJawR!: THREE.Mesh;

  // Freenove FNK0036 dynamic mechanical parts
  private fnWallL!: THREE.Mesh;
  private fnWallR!: THREE.Mesh;
  private fnHornBar!: THREE.Mesh;
  private fnHornPin!: THREE.Mesh;
  private fnGearLeft!: THREE.Mesh;
  private fnGearRight!: THREE.Mesh;
  private fnBeltLeft!: THREE.Mesh;
  private fnBeltRight!: THREE.Mesh;
  private fnShoulderShaft!: THREE.Mesh;
  private fnBicepChannel!: THREE.Mesh;
  private fnForearmChannel!: THREE.Mesh;
  private fnElbowHub!: THREE.Mesh;
  private fnWristHub!: THREE.Mesh;
  private fnPushrodGroup = new THREE.Group();
  private fnCrank9!: THREE.Mesh;
  private fnBellcrank18!: THREE.Mesh;
  private fnRod10!: THREE.Mesh;
  private fnPinC1!: THREE.Mesh;
  private fnPinC2!: THREE.Mesh;
  private fnTriplate4!: THREE.Mesh;
  private fnTriplateLastKey = '';
  private fnRod12!: THREE.Mesh;
  private fnRod11!: THREE.Mesh;
  private fnPinTRear!: THREE.Mesh;
  private fnPinTFront!: THREE.Mesh;
  private fnPinWLug!: THREE.Mesh;
  private fnWristLugBar!: THREE.Mesh;
  private fnHeadGroup = new THREE.Group();
  private fnHeadPlate!: THREE.Mesh;
  private fnHeadArm!: THREE.Mesh;
  private fnHeadQuill!: THREE.Mesh;
  private fnHeadTipCone!: THREE.Mesh;

  // Arm mechanical parts (Custom architecture — inside customTurretGroup)
  private customMotor2!: THREE.Group;
  private customMotor3!: THREE.Group;
  private customPulleyM2!: THREE.Mesh;
  private customPulleyM3!: THREE.Mesh;
  private customRearRailL!: THREE.Mesh;
  private customRearRailR!: THREE.Mesh;
  private turretTowerL!: THREE.Mesh;
  private turretTowerR!: THREE.Mesh;
  private shoulderShaft!: THREE.Mesh;
  private shoulderPulley!: THREE.Mesh;
  private crankPulley!: THREE.Mesh;
  private beltM2!: THREE.Mesh;
  private beltM3!: THREE.Mesh;

  // Dynamic 3D billboard motor labels (tracked for clean show/hide toggle)
  private motorLabels: THREE.Sprite[] = [];
  private lblCustomM2!: THREE.Sprite;
  private lblCustomM3!: THREE.Sprite;
  private lblHybridM2!: THREE.Sprite;
  private lblHybridM3!: THREE.Sprite;
  private lblSrJ2!: THREE.Sprite;
  private lblSrJ3!: THREE.Sprite;
  private lblSrWrist!: THREE.Sprite;

  // Main links (U-yoke cheeks for L1 so L2 tucks cleanly at 20 deg!)
  private l1CheekL!: THREE.Mesh;
  private l1CheekR!: THREE.Mesh;
  private l1Bridge!: THREE.Mesh;
  private l2Bar!: THREE.Mesh;
  private elbowHub!: THREE.Mesh;
  private wristHub!: THREE.Mesh;

  // Dual Four-Bar Parallelogram linkages (outboard offset)
  private pushrodGroup = new THREE.Group();
  private crankArm!: THREE.Mesh;
  private elbowBellcrank!: THREE.Mesh;
  private drivePushrod!: THREE.Mesh;
  private crankPinA!: THREE.Mesh;
  private crankPinB!: THREE.Mesh;

  private shoulderVertPost!: THREE.Mesh;
  private elbowVertRocker!: THREE.Mesh;
  private wristVertPost!: THREE.Mesh;
  private stabRod1!: THREE.Mesh;
  private stabRod2!: THREE.Mesh;
  private stabPin0!: THREE.Mesh;
  private stabPin1!: THREE.Mesh;
  private stabPin2!: THREE.Mesh;

  // End-effector (always level)
  private headGroup = new THREE.Group();
  private headHorizBar!: THREE.Mesh;
  private headQuill!: THREE.Mesh;
  private headTipCone!: THREE.Mesh;
  private imuBoard!: THREE.Mesh;

  // Interactive Tip Handle + Axis Arrows
  private tipOrb!: THREE.Mesh;
  private tipHitSphere!: THREE.Mesh;
  private tipHalo!: THREE.Mesh;
  private axisHandles: Record<'x' | 'y' | 'z' | 'r', { group: THREE.Group; hit: THREE.Mesh; mat: THREE.MeshStandardMaterial }> =
    {} as never;

  // Ghost target when clamped
  private ghostRing!: THREE.Mesh;
  private ghostLine!: THREE.Line;
  private ghostLineGeo!: THREE.BufferGeometry;

  // Shared materials
  private matTipOrb!: THREE.MeshStandardMaterial;
  private matTipHalo!: THREE.MeshBasicMaterial;

  private resizeObserver: ResizeObserver;
  private animFrameId = 0;

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1018);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(40, w / h, 2, 4000);
    this.camera.position.set(490, 360, 410);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.localClippingEnabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 120;
    this.controls.maxDistance = 1400;
    this.controls.maxPolarAngle = Math.PI * 0.54;
    this.controls.target.set(0, 95, -70);
    this.controls.update();

    this.setupLighting();
    this.setupFloorAndAxes();
    this.setupBaseAndTurret();
    this.setupFreenoveModel();
    this.setupHybridModel();
    this.setupSR102Model();
    this.setupInteractiveGizmo();
    this.setupGhostIndicator();
    this.setupSectionPlate();
    this.tagInspectRoles();

    this.scene.add(this.customBaseGroup);
    this.scene.add(this.freenoveBaseGroup);
    this.scene.add(this.hybridBaseGroup);
    this.scene.add(this.sr102BaseGroup);
    this.turretGroup.add(this.customTurretGroup);
    this.turretGroup.add(this.freenoveTurretGroup);
    this.turretGroup.add(this.hybridTurretGroup);
    this.turretGroup.add(this.sr102TurretGroup);
    this.scene.add(this.sectionPlateGroup);
    this.freenoveBaseGroup.visible = false;
    this.freenoveTurretGroup.visible = false;
    this.hybridBaseGroup.visible = false;
    this.hybridTurretGroup.visible = false;
    this.sr102BaseGroup.visible = false;
    this.sr102TurretGroup.visible = false;

    this.scene.add(this.turretGroup);
    this.scene.add(this.envelopeGroup);
    this.scene.add(this.referenceGroup);
    this.scene.add(this.platformGroup);
    this.scene.add(this.planeGuideGroup);
    this.scene.add(this.gizmoGroup);
    this.scene.add(this.ghostGroup);
    this.turretGroup.add(this.sliceRZGroup);
    this.turretGroup.add(this.referenceSliceRZGroup);

    this.sandbox = new PhysicsSandbox((info, count) => {
      this.callbacks.onPropSelectionChange?.(info, count);
    });
    this.scene.add(this.sandbox.rootGroup);

    this.bindPointerEvents();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.animate();
  }

  private setupLighting() {
    const hemi = new THREE.HemisphereLight(0xdce9ff, 0x1b2434, 0.85);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(280, 460, 260);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 60;
    key.shadow.camera.far = 1400;
    const d = 420;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x7cc4ff, 0.45);
    fill.position.set(-280, 200, -240);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffb878, 0.35);
    rim.position.set(0, 140, -380);
    this.scene.add(rim);
  }

  private setupFloorAndAxes() {
    // Desk datum plane at Z = 0
    const floorGeo = new THREE.PlaneGeometry(1400, 1400);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0f1622,
      roughness: 0.92,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.5;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Subtle engineering grid (20 mm divisions)
    const grid = new THREE.GridHelper(900, 45, 0x2a3b55, 0x182334);
    grid.position.y = 0.05;
    this.scene.add(grid);

    // Fine 100 mm radial reference rings on desk
    const ringMat = new THREE.LineBasicMaterial({ color: 0x26384f, transparent: true, opacity: 0.55 });
    for (const r of [100, 200, 300]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0.2, Math.sin(a) * r));
      }
      this.scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat));
    }

    // CAD World Axis indicator near origin: +X red, +Y green (Forward), +Z blue (Up)
    const addAxisLine = (end: THREE.Vector3, color: number) => {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.6, 0), end]);
      this.scene.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 })));
    };
    addAxisLine(cadToThree(90, 0, 0.6), 0xf87171); // +X
    addAxisLine(cadToThree(0, 120, 0.6), 0x4ade80); // +Y Forward
    addAxisLine(cadToThree(0, 0, 90), 0x60a5fa); // +Z Up

    // Forward "+Y" subtle floor chevron
    const chevPts = [
      cadToThree(-14, 108, 0.7),
      cadToThree(0, 124, 0.7),
      cadToThree(14, 108, 0.7),
    ];
    this.scene.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(chevPts),
        new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.7 })
      )
    );
  }

  private buildNema17Mesh(): THREE.Group {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e242e, roughness: 0.45, metalness: 0.65 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xb8c4d4, roughness: 0.32, metalness: 0.85 });
    // 42x42x38 mm NEMA 17
    const body = new THREE.Mesh(new THREE.BoxGeometry(42, 42, 24), bodyMat);
    body.castShadow = true;
    g.add(body);
    const capF = new THREE.Mesh(new THREE.BoxGeometry(42, 42, 7), capMat);
    capF.position.z = 15.5;
    g.add(capF);
    const capB = new THREE.Mesh(new THREE.BoxGeometry(42, 42, 7), capMat);
    capB.position.z = -15.5;
    g.add(capB);
    return g;
  }

  // Crisp high-DPI 3D billboard badge for labeling motors directly in the viewport
  private createMotorLabel(text: string, borderHex = '#38bdf8'): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 72;
    const ctx = canvas.getContext('2d')!;

    // Rounded dark pill with colored accent border
    const r = 16;
    ctx.fillStyle = 'rgba(11, 16, 26, 0.88)';
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, r);
    ctx.fill();
    ctx.stroke();

    // Crisp monospace label text
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 28px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(58, 13, 1);
    sprite.renderOrder = 25;
    sprite.visible = this.overlays.showMotorLabels;
    this.motorLabels.push(sprite);
    return sprite;
  }

  private setupBaseAndTurret() {
    const matDarkPETG = new THREE.MeshStandardMaterial({ color: 0x263142, roughness: 0.55, metalness: 0.18 });
    const matTurretPETG = new THREE.MeshStandardMaterial({ color: 0x33445c, roughness: 0.48, metalness: 0.22 });
    const matSteel = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.88 });
    const matBearing = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.22, metalness: 0.92 });
    const matL1 = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.4, metalness: 0.25 });
    const matL2 = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.38, metalness: 0.28 });
    const matPushrod = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.72 });
    const matStabRod = new THREE.MeshStandardMaterial({ color: 0xa78bfa, roughness: 0.32, metalness: 0.68 });
    const matBelt = new THREE.MeshStandardMaterial({ color: 0x171b21, roughness: 0.85, metalness: 0.05 });
    const matPulley = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.35, metalness: 0.8 });
    const matHead = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.4 });
    const matIMU = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.3, metalness: 0.3 });

    // --- Static Base (Z = 0 .. 26 mm) ---
    const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(64, 70, 18, 48), matDarkPETG);
    basePlinth.position.y = 9;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    this.customBaseGroup.add(basePlinth);

    // Wide turntable bearing + driven GT2 ring (51105 / 6810 look)
    const bearingRing = new THREE.Mesh(new THREE.CylinderGeometry(52, 52, 8, 48), matBearing);
    bearingRing.position.y = 22;
    this.customBaseGroup.add(bearingRing);

    // FRONT Base Motor 1 (Z-rotation / Base Yaw stepper tucked cleanly UNDER the 50 mm raised platform!)
    // Short 34 mm NEMA 17 mounted vertically at R = +74 mm (Z_three = -74), shaft pointing UP with 20T pulley
    const m1Pad = new THREE.Mesh(new THREE.BoxGeometry(50, 6, 48), matDarkPETG);
    m1Pad.position.set(0, 3, -74);
    this.customBaseGroup.add(m1Pad);

    const motor1 = this.buildNema17Mesh();
    motor1.rotation.x = Math.PI / 2;
    motor1.scale.set(0.95, 0.95, 0.78); // Compact 30-34 mm pancake/short NEMA 17 clears Z=50 platform!
    motor1.position.set(0, 18, -74); // Front (+Y_cad = -Z_three) under platform deadzone!
    this.customBaseGroup.add(motor1);

    const pM1 = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 9, 20), matPulley);
    pM1.position.set(0, 37, -74);
    this.customBaseGroup.add(pM1);

    // Horizontal 9 mm GT2 belt linking Front M1 pulley to turntable drive drum
    const beltM1 = new THREE.Mesh(new THREE.BoxGeometry(16, 8, 72), matBelt);
    beltM1.position.set(0, 35, -38);
    this.customBaseGroup.add(beltM1);

    const lblCustomM1 = this.createMotorLabel('M1 · Base (θ₁)', '#34d399');
    lblCustomM1.position.set(0, 48, -78);
    this.customBaseGroup.add(lblCustomM1);

    // --- Rotating Turret Group (Custom Architecture) ---
    const turretDeck = new THREE.Mesh(new THREE.CylinderGeometry(48, 50, 14, 40), matTurretPETG);
    turretDeck.position.y = 33;
    turretDeck.castShadow = true;
    this.customTurretGroup.add(turretDeck);

    // Inline Rear Motor Mount Rails (slotted horizontal ears for easy belt tensioning!)
    this.customRearRailL = new THREE.Mesh(new THREE.BoxGeometry(8, 22, 62), matTurretPETG);
    this.customRearRailL.castShadow = true;
    this.customRearRailR = new THREE.Mesh(new THREE.BoxGeometry(8, 22, 62), matTurretPETG);
    this.customRearRailR.castShadow = true;
    this.customTurretGroup.add(this.customRearRailL, this.customRearRailR);

    // Rear Inline Motors 2 & 3 (positioned dynamically inline with shoulder pulleys at Y = H!)
    this.customMotor2 = this.buildNema17Mesh();
    this.customMotor2.rotation.y = Math.PI / 2;
    this.customMotor2.scale.set(0.86, 0.86, 0.82);
    this.customTurretGroup.add(this.customMotor2);

    this.customMotor3 = this.buildNema17Mesh();
    this.customMotor3.rotation.y = Math.PI / 2;
    this.customMotor3.scale.set(0.86, 0.86, 0.82);
    this.customTurretGroup.add(this.customMotor3);

    this.customPulleyM2 = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 9, 20), matPulley);
    this.customPulleyM2.rotation.z = Math.PI / 2;
    this.customPulleyM3 = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 9, 20), matPulley);
    this.customPulleyM3.rotation.z = Math.PI / 2;
    this.customTurretGroup.add(this.customPulleyM2, this.customPulleyM3);

    this.lblCustomM2 = this.createMotorLabel('M2 · Bicep (θ₂)', '#38bdf8');
    this.lblCustomM3 = this.createMotorLabel('M3 · Forearm (θ₃)', '#f59e0b');
    this.customTurretGroup.add(this.lblCustomM2, this.lblCustomM3);

    // Elevated shoulder turret cheeks (scaled dynamically with H)
    this.turretTowerL = new THREE.Mesh(new THREE.BoxGeometry(10, 1, 30), matTurretPETG);
    this.turretTowerL.castShadow = true;
    this.customTurretGroup.add(this.turretTowerL);

    this.turretTowerR = new THREE.Mesh(new THREE.BoxGeometry(10, 1, 30), matTurretPETG);
    this.turretTowerR.castShadow = true;
    this.customTurretGroup.add(this.turretTowerR);

    // Shoulder shaft & large GT2 pulleys
    this.shoulderShaft = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 60, 24), matSteel);
    this.shoulderShaft.rotation.z = Math.PI / 2;
    this.customTurretGroup.add(this.shoulderShaft);

    this.shoulderPulley = new THREE.Mesh(new THREE.CylinderGeometry(20, 20, 10, 32), matPulley);
    this.shoulderPulley.rotation.z = Math.PI / 2;
    this.customTurretGroup.add(this.shoulderPulley);

    this.crankPulley = new THREE.Mesh(new THREE.CylinderGeometry(20, 20, 10, 32), matPulley);
    this.crankPulley.rotation.z = Math.PI / 2;
    this.customTurretGroup.add(this.crankPulley);

    // 9mm GT2 belts connecting motors to shoulder/crank pulleys
    this.beltM2 = new THREE.Mesh(new THREE.BoxGeometry(9, 1, 14), matBelt);
    this.beltM3 = new THREE.Mesh(new THREE.BoxGeometry(9, 1, 14), matBelt);
    this.customTurretGroup.add(this.beltM2, this.beltM3);

    // --- Main Centerline Links ---
    // Lower arm L1: Open U-yoke dual side cheeks so L2 folds cleanly between them!
    this.l1CheekL = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1, 16), matL1);
    this.l1CheekL.castShadow = true;
    this.l1CheekR = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1, 16), matL1);
    this.l1CheekR.castShadow = true;
    this.l1Bridge = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 12), matL1);
    this.customTurretGroup.add(this.l1CheekL, this.l1CheekR, this.l1Bridge);

    // Forearm L2: narrower beam that tucks cleanly into L1's U-yoke
    this.l2Bar = new THREE.Mesh(new THREE.BoxGeometry(11, 1, 13), matL2);
    this.l2Bar.castShadow = true;
    this.customTurretGroup.add(this.l2Bar);

    // Elbow & Wrist bearing hubs
    this.elbowHub = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 9.5, 28, 24), matSteel);
    this.elbowHub.rotation.z = Math.PI / 2;
    this.elbowHub.castShadow = true;
    this.customTurretGroup.add(this.elbowHub);

    this.wristHub = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.5, 26, 24), matSteel);
    this.wristHub.rotation.z = Math.PI / 2;
    this.wristHub.castShadow = true;
    this.customTurretGroup.add(this.wristHub);

    // --- Dual Outboard Parallelogram Linkages ---
    // Linkage 1 (+X outboard): Forearm drive crank + pushrod + elbow bellcrank
    this.crankArm = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 8), matPushrod);
    this.elbowBellcrank = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 8), matPushrod);
    this.drivePushrod = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 1, 12), matPushrod);
    this.crankPinA = new THREE.Mesh(new THREE.SphereGeometry(4, 14, 14), matSteel);
    this.crankPinB = new THREE.Mesh(new THREE.SphereGeometry(4, 14, 14), matSteel);

    // Linkage 2 (-X outboard): Wrist-leveler stabilizer four-bars
    this.shoulderVertPost = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1, 7), matStabRod);
    this.elbowVertRocker = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1, 7), matStabRod);
    this.wristVertPost = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1, 7), matStabRod);
    this.stabRod1 = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1, 12), matStabRod);
    this.stabRod2 = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1, 12), matStabRod);
    this.stabPin0 = new THREE.Mesh(new THREE.SphereGeometry(3.6, 12, 12), matSteel);
    this.stabPin1 = new THREE.Mesh(new THREE.SphereGeometry(3.6, 12, 12), matSteel);
    this.stabPin2 = new THREE.Mesh(new THREE.SphereGeometry(3.6, 12, 12), matSteel);

    this.pushrodGroup.add(
      this.crankArm,
      this.elbowBellcrank,
      this.drivePushrod,
      this.crankPinA,
      this.crankPinB,
      this.shoulderVertPost,
      this.elbowVertRocker,
      this.wristVertPost,
      this.stabRod1,
      this.stabRod2,
      this.stabPin0,
      this.stabPin1,
      this.stabPin2
    );
    this.customTurretGroup.add(this.pushrodGroup);

    // --- End-Effector Head + IMU (always level inside customTurretGroup) ---
    this.headHorizBar = new THREE.Mesh(new THREE.BoxGeometry(16, 12, 1), matHead);
    this.headHorizBar.castShadow = true;
    this.headQuill = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 4.2, 1, 20), matHead);
    this.headQuill.castShadow = true;
    this.headTipCone = new THREE.Mesh(new THREE.ConeGeometry(4.5, 12, 20), matSteel);
    this.headTipCone.rotation.x = Math.PI;

    // IMU sensor PCB on top of the head
    this.imuBoard = new THREE.Mesh(new THREE.BoxGeometry(15, 3, 15), matIMU);
    const imuChip = new THREE.Mesh(
      new THREE.BoxGeometry(5, 1.8, 5),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 })
    );
    imuChip.position.y = 2;
    this.imuBoard.add(imuChip);

    this.headGroup.add(this.headHorizBar, this.headQuill, this.headTipCone, this.imuBoard);
    this.customTurretGroup.add(this.headGroup);
  }

  // ============================================================================
  // Freenove FNK0036 All-Metal Sheet-Metal & Triplate 3D Mechanical Assembly
  // Matches manual components: No.1 U-turret (3 on-turret NEMA 17s + tall rear horn),
  // No.2 X-base, 51106 thrust bearing, No.19 bottom gear, No.7/8 coaxial gears,
  // No.9 crank, No.17/18 metal U-channels, No.4 triangular triplate, No.10/11/12 rods, No.20 head!
  // ============================================================================
  private setupFreenoveModel() {
    const matMetalDark = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.36, metalness: 0.72 });
    const matMetalSheet = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.82 });
    const matMetalLight = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.88 });
    const matGear = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.38, metalness: 0.76 });
    const matBearing = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.22, metalness: 0.92 });
    const matBelt = new THREE.MeshStandardMaterial({ color: 0x151921, roughness: 0.85, metalness: 0.05 });
    const matDriveGold = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.72 });
    const matTriplatePurple = new THREE.MeshStandardMaterial({ color: 0xa78bfa, roughness: 0.32, metalness: 0.68 });
    const matPulleyAlu = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.25, metalness: 0.9 });

    // --- Freenove Static Base (No.2 X-plate + No.3 spacers + No.19 stationary gear + 51106 bearing) ---
    const basePlate = new THREE.Mesh(new THREE.BoxGeometry(118, 4, 118), matMetalDark);
    basePlate.position.y = 2;
    basePlate.rotation.y = Math.PI / 4;
    basePlate.castShadow = true;
    basePlate.receiveShadow = true;
    this.freenoveBaseGroup.add(basePlate);

    // No.19 large stationary bottom turntable gear (driven by turret's middle vertical NEMA 17!)
    const gear19 = new THREE.Mesh(new THREE.CylinderGeometry(33, 33, 8, 48), matGear);
    gear19.position.y = 14;
    gear19.castShadow = true;
    this.freenoveBaseGroup.add(gear19);

    // 51106 Plane Thrust Bearing (30x47x11 mm)
    const thrust51106 = new THREE.Mesh(new THREE.CylinderGeometry(23.5, 23.5, 11, 36), matBearing);
    thrust51106.position.y = 24;
    this.freenoveBaseGroup.add(thrust51106);

    // --- Freenove Rotating Turret (No.1 Sheet-Metal U-Bracket + ALL 3 NEMA 17 Steppers!) ---
    const turretFloor = new THREE.Mesh(new THREE.BoxGeometry(58, 3.5, 84), matMetalSheet);
    turretFloor.position.set(0, 32, 8);
    turretFloor.castShadow = true;
    this.freenoveTurretGroup.add(turretFloor);

    // Left NEMA 17 bolted horizontally to outer left wall of No.1 (shaft pointing inward!)
    const mLeft = this.buildNema17Mesh();
    mLeft.rotation.y = Math.PI / 2;
    mLeft.position.set(-48, 60, 0);
    this.freenoveTurretGroup.add(mLeft);

    const pLeft16 = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 12, 20), matPulleyAlu);
    pLeft16.rotation.z = Math.PI / 2;
    pLeft16.position.set(-14, 60, 0);
    this.freenoveTurretGroup.add(pLeft16);

    // Right NEMA 17 bolted horizontally to outer right wall of No.1 (shaft pointing inward!)
    const mRight = this.buildNema17Mesh();
    mRight.rotation.y = Math.PI / 2;
    mRight.position.set(48, 60, 0);
    this.freenoveTurretGroup.add(mRight);

    const pRight16 = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 12, 20), matPulleyAlu);
    pRight16.rotation.z = Math.PI / 2;
    pRight16.position.set(14, 60, 0);
    this.freenoveTurretGroup.add(pRight16);

    // Middle NEMA 17 bolted VERTICALLY in rear of No.1 (shaft pointing DOWN with 2GT-16 pulley + 2GT-214 belt!)
    const mMid = this.buildNema17Mesh();
    mMid.rotation.x = Math.PI / 2;
    mMid.position.set(0, 56, 38);
    this.freenoveTurretGroup.add(mMid);

    const pBase16 = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 10, 20), matPulleyAlu);
    pBase16.position.set(0, 15, 38);
    this.freenoveTurretGroup.add(pBase16);

    // 2GT-214 horizontal base belt connecting pBase16 to Gear No.19
    const baseBelt = new THREE.Mesh(new THREE.BoxGeometry(16, 7, 46), matBelt);
    baseBelt.position.set(0, 15, 20);
    this.freenoveTurretGroup.add(baseBelt);

    // Freenove 3D Motor Labels
    const lblFnM1 = this.createMotorLabel('M1 · Base (θ₁)', '#34d399');
    lblFnM1.position.set(0, 84, 42);
    const lblFnM2 = this.createMotorLabel('M2 · Bicep (θ₂)', '#38bdf8');
    lblFnM2.position.set(-56, 88, 0);
    const lblFnM3 = this.createMotorLabel('M3 · Forearm (θ₃)', '#f59e0b');
    lblFnM3.position.set(56, 88, 0);
    this.freenoveTurretGroup.add(lblFnM1, lblFnM2, lblFnM3);

    // Left & Right sheet-metal side walls of No.1 (scaled dynamically to H)
    this.fnWallL = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1, 56), matMetalSheet);
    this.fnWallL.castShadow = true;
    this.fnWallR = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1, 56), matMetalSheet);
    this.fnWallR.castShadow = true;
    this.freenoveTurretGroup.add(this.fnWallL, this.fnWallR);

    // Tall Asymmetric Rear Horn on Left Wall of No.1 (fixed ground anchor for No.12 leveler rod!)
    this.fnHornBar = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 14), matTriplatePurple);
    this.fnHornPin = new THREE.Mesh(new THREE.SphereGeometry(4, 14, 14), matMetalLight);
    this.freenoveTurretGroup.add(this.fnHornBar, this.fnHornPin);

    // Coaxial Large Shoulder Gears (No.8 Left -> Bicep No.17, No.7 Right -> Crank No.9)
    this.fnGearLeft = new THREE.Mesh(new THREE.CylinderGeometry(31, 31, 6, 48), matGear);
    this.fnGearLeft.rotation.z = Math.PI / 2;
    this.fnGearLeft.castShadow = true;
    this.fnGearRight = new THREE.Mesh(new THREE.CylinderGeometry(31, 31, 6, 48), matGear);
    this.fnGearRight.rotation.z = Math.PI / 2;
    this.fnGearRight.castShadow = true;
    this.freenoveTurretGroup.add(this.fnGearLeft, this.fnGearRight);

    // Vertical 2GT-214 timing belts inside No.1
    this.fnBeltLeft = new THREE.Mesh(new THREE.BoxGeometry(7, 1, 22), matBelt);
    this.fnBeltRight = new THREE.Mesh(new THREE.BoxGeometry(7, 1, 22), matBelt);
    this.freenoveTurretGroup.add(this.fnBeltLeft, this.fnBeltRight);

    // Coaxial Shoulder M6 Standoff Shaft
    this.fnShoulderShaft = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 62, 20), matMetalLight);
    this.fnShoulderShaft.rotation.z = Math.PI / 2;
    this.freenoveTurretGroup.add(this.fnShoulderShaft);

    // Folded Metal U-Channels: Bicep No.17 (L1) & Forearm No.18 (L2)
    this.fnBicepChannel = new THREE.Mesh(new THREE.BoxGeometry(16, 1, 20), matMetalLight);
    this.fnBicepChannel.castShadow = true;
    this.fnForearmChannel = new THREE.Mesh(new THREE.BoxGeometry(14, 1, 17), matMetalSheet);
    this.fnForearmChannel.castShadow = true;
    this.freenoveTurretGroup.add(this.fnBicepChannel, this.fnForearmChannel);

    this.fnElbowHub = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.5, 34, 24), matMetalLight);
    this.fnElbowHub.rotation.z = Math.PI / 2;
    this.fnWristHub = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 30, 24), matMetalLight);
    this.fnWristHub.rotation.z = Math.PI / 2;
    this.freenoveTurretGroup.add(this.fnElbowHub, this.fnWristHub);

    // Right-side Forearm Drive Parallelogram (No.9 Crank + No.10 Drive Rod + No.18 Rear Tab)
    this.fnCrank9 = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 11), matDriveGold);
    this.fnBellcrank18 = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 11), matDriveGold);
    this.fnRod10 = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 1, 12), matDriveGold);
    this.fnPinC1 = new THREE.Mesh(new THREE.SphereGeometry(4, 14, 14), matMetalLight);
    this.fnPinC2 = new THREE.Mesh(new THREE.SphereGeometry(4, 14, 14), matMetalLight);

    // Left-side Iconic Triangular Elbow Triplate (No.4) + Leveler Rods (No.12 & No.11)
    this.fnTriplate4 = new THREE.Mesh(new THREE.BufferGeometry(), matTriplatePurple);
    this.fnTriplate4.castShadow = true;
    this.fnRod12 = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 1, 12), matTriplatePurple);
    this.fnRod11 = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 1, 12), matTriplatePurple);
    this.fnPinTRear = new THREE.Mesh(new THREE.SphereGeometry(3.8, 12, 12), matMetalLight);
    this.fnPinTFront = new THREE.Mesh(new THREE.SphereGeometry(3.8, 12, 12), matMetalLight);
    this.fnPinWLug = new THREE.Mesh(new THREE.SphereGeometry(3.8, 12, 12), matMetalLight);
    this.fnWristLugBar = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1, 8), matTriplatePurple);

    this.fnPushrodGroup.add(
      this.fnCrank9,
      this.fnBellcrank18,
      this.fnRod10,
      this.fnPinC1,
      this.fnPinC2,
      this.fnTriplate4,
      this.fnRod12,
      this.fnRod11,
      this.fnPinTRear,
      this.fnPinTFront,
      this.fnPinWLug,
      this.fnWristLugBar
    );
    this.freenoveTurretGroup.add(this.fnPushrodGroup);

    // Slotted End-Effector Bracket (No.20)
    this.fnHeadArm = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 1), matMetalLight);
    this.fnHeadPlate = new THREE.Mesh(new THREE.BoxGeometry(26, 30, 4), matMetalSheet);
    this.fnHeadQuill = new THREE.Mesh(new THREE.CylinderGeometry(5, 4, 1, 16), matMetalLight);
    this.fnHeadTipCone = new THREE.Mesh(new THREE.ConeGeometry(4.5, 11, 18), matMetalLight);
    this.fnHeadTipCone.rotation.x = Math.PI;
    this.fnHeadGroup.add(this.fnHeadArm, this.fnHeadPlate, this.fnHeadQuill, this.fnHeadTipCone);
    this.freenoveTurretGroup.add(this.fnHeadGroup);
  }

  private rebuildFreenoveTriplateGeo(spread: number, height: number) {
    const key = `${spread.toFixed(1)}_${height.toFixed(1)}`;
    if (key === this.fnTriplateLastKey) return;
    this.fnTriplateLastKey = key;

    // Build iconic V-shaped/triangular Freenove No.4 Triplate in local YZ plane (X extruded 4 mm thick)
    const pad = 6.5;
    const shape = new THREE.Shape();
    shape.moveTo(-spread - pad, height + pad * 0.4);
    shape.lineTo(spread + pad, height + pad * 0.4);
    shape.lineTo(pad, -pad);
    shape.lineTo(-pad, -pad);
    shape.closePath();

    // Iconic triangular lightening cutout in center (matches Page 26!)
    if (spread >= 18 && height >= 22) {
      const hole = new THREE.Path();
      hole.moveTo(-spread * 0.45, height * 0.72);
      hole.lineTo(spread * 0.45, height * 0.72);
      hole.lineTo(0, height * 0.2);
      hole.closePath();
      shape.holes.push(hole);
    }

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 4, bevelEnabled: false });
    // Map Shape X -> local Z (-r), Shape Y -> local Y (z), Extrude depth -> local X
    geo.rotateY(Math.PI / 2);
    geo.translate(-2, 0, 0);

    this.fnTriplate4.geometry.dispose();
    this.fnTriplate4.geometry = geo;
  }

  // ============================================================================
  // Hybrid Design — 120° Tri-Balanced NEMA 17 Turret (R_cg = 60.0 mm) + Forward Gold Crank
  // - Exact equilateral motor mass balance centered on (0, 0):
  //     M2 Front-Left  (-52, +30) horizontal -> Left shoulder pulley @ X=-26 mm
  //     M1 Front-Right (+52, +30) vertical   -> Stationary bottom turntable gear
  //     M3 Rear-Center (  0, -60) horizontal -> Right shoulder pulley @ X=+26 mm
  // - 64 mm wide open front center corridor + Forward Gold Crank (theta3 + 5 deg, 25° min trans. angle)
  // - Low H = 80 mm + Open PETG U-yoke (20° fold) + Triangular No.4 Triplate + Always-Level IMU Head
  // ============================================================================
  private setupHybridModel() {
    const matDarkPETG = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.25 });
    const matTurretSlate = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.35 });
    const matSteel = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.26, metalness: 0.88 });
    const matBearing = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.22, metalness: 0.92 });
    const matGear = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.78 });
    const matBelt = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.55, metalness: 0.15 }); // Green accent belts matching user's diagram!
    const matBaseBelt = new THREE.MeshStandardMaterial({ color: 0x151921, roughness: 0.85, metalness: 0.05 });
    const matBicepTeal = new THREE.MeshStandardMaterial({ color: 0x14b8a6, roughness: 0.38, metalness: 0.24 });
    const matForearmTeal = new THREE.MeshStandardMaterial({ color: 0x2dd4bf, roughness: 0.36, metalness: 0.28 });
    const matGold = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3, metalness: 0.72 });
    const matPurple = new THREE.MeshStandardMaterial({ color: 0xa78bfa, roughness: 0.32, metalness: 0.68 });
    const matHead = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.42 });
    const matIMU = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.3, metalness: 0.3 });

    // --- Hybrid Static Base (Low-Profile recessed plinth + base ring gear + 51106 bearing + hollow wire chimney) ---
    const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(62, 68, 10, 48), matDarkPETG);
    basePlinth.position.y = 5;
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    this.hybridBaseGroup.add(basePlinth);

    const baseGear = new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 8, 48), matGear);
    baseGear.position.y = 14;
    baseGear.castShadow = true;
    this.hybridBaseGroup.add(baseGear);

    const thrust51106 = new THREE.Mesh(new THREE.CylinderGeometry(25, 25, 9, 36), matBearing);
    thrust51106.position.y = 22.5;
    this.hybridBaseGroup.add(thrust51106);

    // Hollow-center wire chimney rising cleanly through the empty 30 mm ID bore of the 51106 bearing (R=0)
    const wireChimney = new THREE.Mesh(
      new THREE.CylinderGeometry(6.5, 6.5, 36, 20, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide })
    );
    wireChimney.position.y = 20;
    this.hybridBaseGroup.add(wireChimney);

    // --- Hybrid Rotating Turret (Low-Profile Tri-Lobe Deck @ Z=24..30 mm — drops H to 65 mm!) ---
    const hubDeck = new THREE.Mesh(new THREE.CylinderGeometry(40, 42, 6, 36), matTurretSlate);
    hubDeck.position.set(0, 27, 0);
    hubDeck.castShadow = true;
    this.hybridTurretGroup.add(hubDeck);

    // 3 symmetric turret lobes at 120° supporting equilateral R_cg = 68.0 mm: M2 (-58.9, -34), M1 (+58.9, -34), M3 (0, +68)
    const lobeM2 = new THREE.Mesh(new THREE.BoxGeometry(54, 6, 48), matTurretSlate);
    lobeM2.position.set(-55, 27, -32);
    const lobeM1 = new THREE.Mesh(new THREE.BoxGeometry(54, 6, 48), matTurretSlate);
    lobeM1.position.set(55, 27, -32);
    const lobeM3 = new THREE.Mesh(new THREE.BoxGeometry(54, 6, 62), matTurretSlate);
    lobeM3.position.set(0, 27, 54);
    this.hybridTurretGroup.add(lobeM2, lobeM1, lobeM3);

    // Subtle CG equilateral balance triangle outline connecting all 3 motor centers @ R_cg = 68.0 mm (exact (0, 0) CG!)
    const cgTriPts = [
      new THREE.Vector3(-58.9, 30.6, -34),
      new THREE.Vector3(58.9, 30.6, -34),
      new THREE.Vector3(0, 30.6, 68),
      new THREE.Vector3(-58.9, 30.6, -34),
    ];
    this.hybridTurretGroup.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(cgTriPts),
        new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.75 })
      )
    );

    // M1 (Front-Right, 30° @ R_cg = 68.0 mm -> cad (+58.9, +34) -> Three (+58.9, 46, -34)): Vertical shaft DOWN!
    const m1 = this.buildNema17Mesh();
    m1.rotation.x = Math.PI / 2;
    m1.scale.set(0.95, 0.95, 0.85);
    m1.position.set(58.9, 46, -34);
    this.hybridTurretGroup.add(m1);

    const pBase16 = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 9, 20), matSteel);
    pBase16.position.set(58.9, 14, -34);
    this.hybridTurretGroup.add(pBase16);

    // Base GT2 belt connecting Front-Right M1 pulley (+58.9, 14, -34) diagonally straight to stationary center gear (0, 14, 0)
    const baseBelt = new THREE.Mesh(new THREE.BoxGeometry(16, 1, 7.5), matBaseBelt);
    orientMeshBetween(baseBelt, new THREE.Vector3(58.9, 14, -34), new THREE.Vector3(0, 14, 0));
    this.hybridTurretGroup.add(baseBelt);

    // M2 (Front-Left @ -58.9, H, -34) & Lowered Rear M3 (0, 48, +68 -> flush on deck for +5 mm Gold-rod clearance!)
    this.hyMountM3 = new THREE.Mesh(new THREE.BoxGeometry(44, 1, 14), matTurretSlate);
    this.hyMountM3.castShadow = true;
    this.hybridTurretGroup.add(this.hyMountM3);

    this.hyMotor2 = this.buildNema17Mesh();
    this.hyMotor2.rotation.y = Math.PI / 2; // Shaft pointing INWARD (+X) through Left Side Plate to belt @ X = -19 mm!
    this.hyMotor2.scale.set(0.92, 0.92, 0.92);
    this.hybridTurretGroup.add(this.hyMotor2);

    this.hyMotor3 = this.buildNema17Mesh();
    this.hyMotor3.rotation.y = Math.PI / 2; // Shaft pointing RIGHT (+X) to right belt @ X = +21 mm!
    this.hyMotor3.scale.set(0.92, 0.92, 0.92);
    this.hybridTurretGroup.add(this.hyMotor3);

    this.hyPulleyM2 = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 9, 20), matSteel);
    this.hyPulleyM2.rotation.z = Math.PI / 2;
    this.hyPulleyM3 = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 9, 20), matSteel);
    this.hyPulleyM3.rotation.z = Math.PI / 2;
    this.hybridTurretGroup.add(this.hyPulleyM2, this.hyPulleyM3);

    // Hybrid 3D Motor Labels
    const lblHyM1 = this.createMotorLabel('M1 · Base (θ₁)', '#34d399');
    lblHyM1.position.set(68, 74, -34);
    this.lblHybridM2 = this.createMotorLabel('M2 · Bicep (θ₂)', '#38bdf8');
    this.lblHybridM3 = this.createMotorLabel('M3 · Forearm (θ₃)', '#f59e0b');
    this.hybridTurretGroup.add(lblHyM1, this.lblHybridM2, this.lblHybridM3);

    // OUTER Single-Piece Turret Side Plates (X = -29.5 & +28.5 mm — straddle entire shoulder in pure double-shear!)
    // Left plate extends forward to R=+30 to hold M2 directly with slotted tensioner; Right plate extends back toward M3.
    this.hyCheekL = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 74), matTurretSlate);
    this.hyCheekL.castShadow = true;
    this.hyCheekR = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 76), matTurretSlate);
    this.hyCheekR.castShadow = true;
    // Rigid rear torsion bridge tying Left & Right side plates together & anchoring Centered Purple (X=0)!
    this.hyRearBridge = new THREE.Mesh(new THREE.BoxGeometry(63, 12, 10), matTurretSlate);
    this.hyRearBridge.castShadow = true;
    this.hybridTurretGroup.add(this.hyCheekL, this.hyCheekR, this.hyRearBridge);

    // Direct-Bolted 80T Shoulder Pulleys on Stationary Dead-Axle (X = -19 & +21 mm) + Horizontal Green 9 mm GT2 Belts!
    this.hyGearL = new THREE.Mesh(new THREE.CylinderGeometry(22.5, 22.5, 9, 40), matGear);
    this.hyGearL.rotation.z = Math.PI / 2;
    this.hyGearL.castShadow = true;
    this.hyGearR = new THREE.Mesh(new THREE.CylinderGeometry(22.5, 22.5, 9, 40), matGear);
    this.hyGearR.rotation.z = Math.PI / 2;
    this.hyGearR.castShadow = true;
    // Integral direct-bolt left hub (-19 to -11.5) + short coaxial right shoulder coupling sleeve (+21 -> +6 tucked Gold Crank!)
    this.hyPulleyHubL = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 4, 24), matBicepTeal);
    this.hyPulleyHubL.rotation.z = Math.PI / 2;
    this.hyPulleyHubR = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.8, 15, 24), matGold);
    this.hyPulleyHubR.rotation.z = Math.PI / 2;
    this.hybridTurretGroup.add(this.hyGearL, this.hyGearR, this.hyPulleyHubL, this.hyPulleyHubR);

    this.hyBeltL = new THREE.Mesh(new THREE.BoxGeometry(8.5, 1, 15), matBelt);
    this.hyBeltR = new THREE.Mesh(new THREE.BoxGeometry(8.5, 1, 15), matBelt);
    this.hybridTurretGroup.add(this.hyBeltL, this.hyBeltR);

    // Single stationary 8 mm Shoulder Dead-Axle rigidly clamped in both outer turret side plates (-32..+31 mm)
    this.hyShoulderShaft = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 66, 24), matSteel);
    this.hyShoulderShaft.rotation.z = Math.PI / 2;
    this.hybridTurretGroup.add(this.hyShoulderShaft);

    // CENTERED Purple Ground Anchor Horn (X = 0, rising rigidly from lowered Rear Torsion Bridge to A0!)
    this.hyHornBar = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 11), matPurple);
    this.hyHornPin = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 12), matSteel);
    this.hybridTurretGroup.add(this.hyHornBar, this.hyHornPin);

    // ZERO-OVERHANG OUTER Bicep U-Yoke (L1: 27 mm OD -> cheeks @ X = +-11.5 mm, 19 mm inner cavity shrouding Forearm + Gold + Purple!)
    this.hyL1CheekL = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 15), matBicepTeal);
    this.hyL1CheekL.castShadow = true;
    this.hyL1CheekR = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 15), matBicepTeal);
    this.hyL1CheekR.castShadow = true;
    // Front/lower stiffening bridge near shoulder end of Bicep U-yoke (rear stays 100% open for tucked Gold @ +6 mm!)
    this.hyL1Bridge = new THREE.Mesh(new THREE.BoxGeometry(23, 14, 6), matBicepTeal);
    this.hyL1Bridge.castShadow = true;
    this.hybridTurretGroup.add(this.hyL1CheekL, this.hyL1CheekR, this.hyL1Bridge);

    // SLIM INNER Forearm C-Channel (L2: 16 mm OD -> cheeks @ X = +-6 mm, open top for Centered Purple, Right Cheek = Integral Gold Bellcrank!)
    this.hyL2CheekL = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 13), matForearmTeal);
    this.hyL2CheekL.castShadow = true;
    this.hyL2CheekR = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 13), matForearmTeal);
    this.hyL2CheekR.castShadow = true;
    // Continuous bottom spine web along the slim 16 mm Forearm C-channel (top stays open for Centered Purple X=0!)
    this.hyL2TopWeb = new THREE.Mesh(new THREE.BoxGeometry(12, 1, 3.8), matForearmTeal);
    this.hyL2TopWeb.castShadow = true;
    this.hybridTurretGroup.add(this.hyL2CheekL, this.hyL2CheekR, this.hyL2TopWeb);

    // Pure Dead-Axle Elbow Pin (30 mm flush with 27 mm Bicep — ZERO outboard overhang!) & Slim 20 mm Wrist Pin
    this.hyElbowHub = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 30, 24), matSteel);
    this.hyElbowHub.rotation.z = Math.PI / 2;
    this.hyWristHub = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 20, 24), matSteel);
    this.hyWristHub.rotation.z = Math.PI / 2;
    this.hybridTurretGroup.add(this.hyElbowHub, this.hyWristHub);

    // Tucked Gold Drive Parallelogram (X = +6 mm, integral with Right Forearm Cheek!) + Centered Purple (X = 0!)
    this.hyCrank = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 8.5), matGold);
    this.hyBellcrank = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 8.5), matGold);
    this.hyDriveRod = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1, 12), matGold);
    this.hyPinC1 = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 12), matSteel);
    this.hyPinC2 = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 12), matSteel);

    this.hyTriplate = new THREE.Mesh(new THREE.BufferGeometry(), matPurple);
    this.hyTriplate.castShadow = true;
    this.hyStabRod1 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1, 12), matPurple);
    this.hyStabRod2 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1, 12), matPurple);
    this.hyPinTRear = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 12), matSteel);
    this.hyPinTFront = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 12), matSteel);
    this.hyPinWLug = new THREE.Mesh(new THREE.SphereGeometry(3.4, 12, 12), matSteel);
    this.hyWristLugBar = new THREE.Mesh(new THREE.BoxGeometry(4.5, 1, 7.5), matPurple);

    this.hyPushrodGroup.add(
      this.hyCrank,
      this.hyBellcrank,
      this.hyDriveRod,
      this.hyPinC1,
      this.hyPinC2,
      this.hyTriplate,
      this.hyStabRod1,
      this.hyStabRod2,
      this.hyPinTRear,
      this.hyPinTFront,
      this.hyPinWLug,
      this.hyWristLugBar
    );
    this.hybridTurretGroup.add(this.hyPushrodGroup);

    // 1-Piece Monolithic Dual-Face Tool-Head Wedge Block (incorporates Purple Leveler Lever + Bottom & Front M3 Brass Inserts!)
    this.hyHeadWedge = new THREE.Mesh(new THREE.BufferGeometry(), matHead);
    this.hyHeadWedge.castShadow = true;
    // Widened 20 mm forward dual-face mounting block (starts forward of R=12 mm so rear neck swings cleanly inside Forearm!)
    this.hyHeadBar = new THREE.Mesh(new THREE.BoxGeometry(20, 16, 1), matHead);
    this.hyHeadBar.castShadow = true;

    // 4x M3 Brass Heat-Set Threaded Inserts on BOTTOM face (parallel to work surface) & 4x on FRONT face (perpendicular!)
    const matBrass = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.28, metalness: 0.85 });
    const matBore = new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.9, metalness: 0.1 });
    const addInsert = (parent: THREE.Group, x: number, y: number, z: number, axis: 'y' | 'z') => {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1.2, 16), matBrass);
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 1.4, 12), matBore);
      if (axis === 'z') {
        ring.rotation.x = Math.PI / 2;
        bore.rotation.x = Math.PI / 2;
      }
      ring.position.set(x, y, z);
      bore.position.set(x, y, z);
      parent.add(ring, bore);
    };
    for (const ix of [-6, 6]) {
      for (const iz of [-6, 6]) {
        addInsert(this.hyHeadInsertsBot, ix, 0, iz, 'y');
      }
      for (const iy of [-4.5, 4.5]) {
        addInsert(this.hyHeadInsertsFront, ix, iy, 0, 'z');
      }
    }

    this.hyHeadQuill = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 3.4, 1, 20), matHead);
    this.hyHeadQuill.castShadow = true;
    this.hyHeadTip = new THREE.Mesh(new THREE.ConeGeometry(4.0, 10, 20), matSteel);
    this.hyHeadTip.rotation.x = Math.PI;
    // Compact side-mounted IMU tucked flush against left wall of head block (keeps bottom & front faces 100% open for tools!)
    this.hyImuBoard = new THREE.Mesh(new THREE.BoxGeometry(2.2, 11, 13), matIMU);
    const chip = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 4.5, 4.5),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 })
    );
    chip.position.x = -1.2;
    this.hyImuBoard.add(chip);
    this.hyHeadGroup.add(
      this.hyHeadWedge,
      this.hyHeadBar,
      this.hyHeadInsertsBot,
      this.hyHeadInsertsFront,
      this.hyHeadQuill,
      this.hyHeadTip,
      this.hyImuBoard
    );
    this.hybridTurretGroup.add(this.hyHeadGroup);
  }

  private rebuildHybridHeadWedgeGeo(spread: number, vH: number, frontR: number) {
    const key = `${spread.toFixed(1)}_${vH.toFixed(1)}_${frontR.toFixed(1)}`;
    if (key === this.hyHeadWedgeLastKey) return;
    this.hyHeadWedgeLastKey = key;

    // 2D shape in (R_cad, Z_cad) relative to wrist pivot (0, 0); rotateY(+PI/2) maps +X->-Z_three (+R), +Y->+Y (+Z), +Z->+X!
    const shape = new THREE.Shape();
    shape.moveTo(-6.5, -7.5);
    shape.lineTo(frontR, -9.0);
    shape.lineTo(frontR, 7.0);
    shape.lineTo(spread + 5.5, vH + 1.5);
    shape.lineTo(spread + 2.5, vH + 5.5);
    shape.lineTo(spread - 4.5, vH + 4.5);
    shape.lineTo(-6.5, 4.5);
    shape.closePath();

    // Lightweighting triangular truss cutout inside the monolithic wedge (keeps stiffness, drops mass!)
    if (vH >= 18 && spread >= 14) {
      const hole = new THREE.Path();
      hole.moveTo(spread * 0.32, 3.5);
      hole.lineTo(spread * 0.92, 3.5);
      hole.lineTo(spread * 0.85, vH * 0.66);
      hole.closePath();
      shape.holes.push(hole);
    }

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 4, bevelEnabled: false });
    geo.rotateY(Math.PI / 2);
    geo.translate(-2, 0, 0);

    this.hyHeadWedge.geometry.dispose();
    this.hyHeadWedge.geometry = geo;
  }

  private rebuildHybridTriplateGeo(spread: number, height: number) {
    const key = `${spread.toFixed(1)}_${height.toFixed(1)}`;
    if (key === this.hyTriplateLastKey) return;
    this.hyTriplateLastKey = key;

    const pad = 6;
    const shape = new THREE.Shape();
    shape.moveTo(-spread - pad, height + pad * 0.4);
    shape.lineTo(spread + pad, height + pad * 0.4);
    shape.lineTo(pad, -pad);
    shape.lineTo(-pad, -pad);
    shape.closePath();

    if (spread >= 16 && height >= 20) {
      const hole = new THREE.Path();
      hole.moveTo(-spread * 0.44, height * 0.72);
      hole.lineTo(spread * 0.44, height * 0.72);
      hole.lineTo(0, height * 0.2);
      hole.closePath();
      shape.holes.push(hole);
    }

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 4, bevelEnabled: false });
    geo.rotateY(Math.PI / 2);
    geo.translate(-2, 0, 0);

    this.hyTriplate.geometry.dispose();
    this.hyTriplate.geometry = geo;
  }

  // ============================================================================
  // Fashion Star — Star Arm 102-FL (Exact CAD KHZY-44 + Product Photo Match)
  // White 3D-printed links, 160x90 mm slotted rectangular baseplate, cylindrical waist,
  // dogleg forearm, Pieper 3-axis wrist with iconic top-mounted black/green bus servo,
  // vented gripper housing, and white interlocking geared twin-finger gripper!
  // ============================================================================
  private buildFashionStarServo(scale = 1, greenBand = true): THREE.Group {
    const g = new THREE.Group();
    const matBlack = new THREE.MeshStandardMaterial({ color: 0x161b22, roughness: 0.42, metalness: 0.45 });
    const matGreen = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.35, metalness: 0.25 });
    const matDarkBlue = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.4, metalness: 0.4 });
    const matAlu = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.28, metalness: 0.85 });

    // Fashion Star RA8 / RX8 smart bus servo (black top/bottom caps + signature bright green middle body)
    const capTop = new THREE.Mesh(new THREE.BoxGeometry(34 * scale, 9 * scale, 22 * scale), matBlack);
    capTop.position.y = 11 * scale;
    capTop.castShadow = true;
    g.add(capTop);

    const midBody = new THREE.Mesh(
      new THREE.BoxGeometry(34 * scale, 14 * scale, 22 * scale),
      greenBand ? matGreen : matDarkBlue
    );
    midBody.castShadow = true;
    g.add(midBody);

    const capBot = new THREE.Mesh(new THREE.BoxGeometry(34 * scale, 9 * scale, 22 * scale), matBlack);
    capBot.position.y = -11 * scale;
    capBot.castShadow = true;
    g.add(capBot);

    const hornL = new THREE.Mesh(new THREE.CylinderGeometry(8.5 * scale, 8.5 * scale, 2.5 * scale, 20), matAlu);
    hornL.rotation.z = Math.PI / 2;
    hornL.position.x = -18 * scale;
    g.add(hornL);

    const hornR = new THREE.Mesh(new THREE.CylinderGeometry(8.5 * scale, 8.5 * scale, 2.5 * scale, 20), matAlu);
    hornR.rotation.z = Math.PI / 2;
    hornR.position.x = 18 * scale;
    g.add(hornR);

    return g;
  }

  private setupSR102Model() {
    const matWhite = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.42, metalness: 0.08 });
    const matWhiteTrim = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.48, metalness: 0.1 });
    const matDark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.35 });
    const matGreen = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.35, metalness: 0.25 });

    // --- Static Base: 160 x 90 mm white slotted rectangular mounting plate + cylindrical waist drum ---
    const basePlate = new THREE.Mesh(new THREE.BoxGeometry(160, 10, 90), matWhite);
    basePlate.position.y = 5;
    basePlate.castShadow = true;
    basePlate.receiveShadow = true;
    this.sr102BaseGroup.add(basePlate);

    // Dark recessed mounting-hole rows on left & right wings of the 160x90 plate
    const holeGeo = new THREE.CylinderGeometry(3.1, 3.1, 10.6, 12);
    for (const side of [-1, 1]) {
      for (let ix = 0; ix < 4; ix++) {
        for (const iz of [-26, 26]) {
          const hMesh = new THREE.Mesh(holeGeo, matDark);
          hMesh.position.set(side * (44 + ix * 10), 5, iz);
          this.sr102BaseGroup.add(hMesh);
        }
      }
    }

    // Cylindrical white J1 waist pedestal (OD ~72 mm)
    const waistDrum = new THREE.Mesh(new THREE.CylinderGeometry(36, 39, 44, 36), matWhite);
    waistDrum.position.y = 32;
    waistDrum.castShadow = true;
    this.sr102BaseGroup.add(waistDrum);

    // Subtle green-and-black J1 servo band visible at top of waist
    const waistCollar = new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 4, 36), matDark);
    waistCollar.position.y = 55;
    this.sr102BaseGroup.add(waistCollar);

    // --- Rotating J1 Turret & White Vented Shoulder U-Yoke (to H = 92.4 mm) ---
    const yokeBase = new THREE.Mesh(new THREE.BoxGeometry(52, 14, 46), matWhiteTrim);
    yokeBase.position.y = 64;
    yokeBase.castShadow = true;
    this.sr102TurretGroup.add(yokeBase);

    this.srYokeL = new THREE.Mesh(new THREE.BoxGeometry(7, 1, 32), matWhite);
    this.srYokeL.castShadow = true;
    this.srYokeR = new THREE.Mesh(new THREE.BoxGeometry(7, 1, 32), matWhite);
    this.srYokeR.castShadow = true;
    this.sr102TurretGroup.add(this.srYokeL, this.srYokeR);

    // J2 Shoulder Servo (RX8-U50H-M — dark blue/black housing inside white U-yoke)
    this.srServoJ2 = this.buildFashionStarServo(0.95, false);
    this.sr102TurretGroup.add(this.srServoJ2);

    // White straight Upper Arm column (L1 = 121.6 mm)
    this.srUpperArm = new THREE.Mesh(new THREE.BoxGeometry(30, 1, 24), matWhite);
    this.srUpperArm.castShadow = true;
    this.sr102TurretGroup.add(this.srUpperArm);

    // J3 Elbow Servo (black + green Fashion Star servo)
    this.srServoJ3 = this.buildFashionStarServo(0.9, true);
    this.sr102TurretGroup.add(this.srServoJ3);

    // White Dogleg Forearm (L2 = 111.3 mm: short angled dogleg offset + straight white beam!)
    this.srForearmDogleg = new THREE.Mesh(new THREE.BoxGeometry(26, 1, 20), matWhiteTrim);
    this.srForearmDogleg.castShadow = true;
    this.srForearmMain = new THREE.Mesh(new THREE.BoxGeometry(24, 1, 22), matWhite);
    this.srForearmMain.castShadow = true;
    this.sr102TurretGroup.add(this.srForearmDogleg, this.srForearmMain);

    // --- Iconic 3-Axis Pieper Wrist & Twin-Finger Geared Gripper (186.7 mm, oriented along +Y in srWristAssembly) ---
    // Wrist structural bridge (J4/J5 carrier)
    this.srWristBridge = new THREE.Mesh(new THREE.BoxGeometry(30, 1, 26), matWhite);
    this.srWristBridge.castShadow = true;
    this.srWristAssembly.add(this.srWristBridge);

    // Iconic Fashion Star green-and-black servo perched visibly on TOP of the Pieper wrist!
    this.srTopServoJ5 = this.buildFashionStarServo(0.88, true);
    this.srTopServoJ5.rotation.z = Math.PI / 2;
    this.srWristAssembly.add(this.srTopServoJ5);

    // Side Pieper servo accent (black + green triangle/block on the wrist flank)
    this.srSideServoJ4 = this.buildFashionStarServo(0.8, true);
    this.srWristAssembly.add(this.srSideServoJ4);

    // White vented J6 gripper gearbox block (with signature black/green diagonal stripe plate)
    this.srGripperBox = new THREE.Mesh(new THREE.BoxGeometry(38, 34, 34), matWhite);
    this.srGripperBox.castShadow = true;
    const stripeL = new THREE.Mesh(new THREE.BoxGeometry(39.2, 22, 18), matDark);
    const greenBar = new THREE.Mesh(new THREE.BoxGeometry(39.6, 5, 18), matGreen);
    this.srGripperBox.add(stripeL, greenBar);
    this.srWristAssembly.add(this.srGripperBox);

    // Interlocking twin spur gears + curved white twin-finger pinch jaws
    this.srGearL = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 6, 16), matWhiteTrim);
    this.srGearR = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 6, 16), matWhiteTrim);
    this.srJawL = new THREE.Mesh(new THREE.BoxGeometry(7, 1, 14), matWhite);
    this.srJawL.castShadow = true;
    this.srJawR = new THREE.Mesh(new THREE.BoxGeometry(7, 1, 14), matWhite);
    this.srJawR.castShadow = true;
    this.srWristAssembly.add(this.srGearL, this.srGearR, this.srJawL, this.srJawR);

    this.sr102TurretGroup.add(this.srWristAssembly);

    // Star Arm 102-FL 3D Joint Servo Labels
    const lblSrJ1 = this.createMotorLabel('J1 · Base Servo', '#22c55e');
    lblSrJ1.position.set(0, 40, 48);
    this.sr102BaseGroup.add(lblSrJ1);

    this.lblSrJ2 = this.createMotorLabel('J2 · Shoulder', '#38bdf8');
    this.lblSrJ3 = this.createMotorLabel('J3 · Elbow', '#22c55e');
    this.lblSrWrist = this.createMotorLabel('J4–J6 · Wrist', '#e879f9');
    this.sr102TurretGroup.add(this.lblSrJ2, this.lblSrJ3, this.lblSrWrist);
  }

  private setupInteractiveGizmo() {
    this.matTipOrb = new THREE.MeshStandardMaterial({
      color: 0xff7a1a,
      emissive: 0xea580c,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.2,
    });
    this.tipOrb = new THREE.Mesh(new THREE.SphereGeometry(6.8, 24, 24), this.matTipOrb);
    this.tipOrb.renderOrder = 10;
    this.gizmoGroup.add(this.tipOrb);

    // Generous invisible hit sphere for effortless grabbing
    this.tipHitSphere = new THREE.Mesh(
      new THREE.SphereGeometry(16, 16, 16),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.tipHitSphere.userData = { handle: 'orb' };
    this.gizmoGroup.add(this.tipHitSphere);

    // Pulsing outer target ring
    this.matTipHalo = new THREE.MeshBasicMaterial({
      color: 0xffa94d,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    this.tipHalo = new THREE.Mesh(new THREE.RingGeometry(10.5, 12.6, 32), this.matTipHalo);
    this.tipHalo.renderOrder = 11;
    this.gizmoGroup.add(this.tipHalo);

    // Mini 3D axis arrows attached to the tip (X red, Y green, Z blue, R cyan)
    const makeAxis = (key: 'x' | 'y' | 'z' | 'r', dirThree: THREE.Vector3, color: number) => {
      const group = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.35,
        roughness: 0.3,
        depthTest: false,
      });
      const len = 34;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, len - 10, 12), mat);
      shaft.position.y = 10 + (len - 10) / 2;
      shaft.renderOrder = 12;

      const cone = new THREE.Mesh(new THREE.ConeGeometry(4.2, 11, 16), mat);
      cone.position.y = len + 3;
      cone.renderOrder = 12;

      const hit = new THREE.Mesh(
        new THREE.CylinderGeometry(7, 7, len + 8, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.y = 10 + len / 2;
      hit.userData = { handle: key };

      group.add(shaft, cone, hit);
      group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirThree.clone().normalize());
      this.gizmoGroup.add(group);
      this.axisHandles[key] = { group, hit, mat };
    };

    makeAxis('x', cadToThree(1, 0, 0), 0xf87171); // +X
    makeAxis('y', cadToThree(0, 1, 0), 0x4ade80); // +Y
    makeAxis('z', cadToThree(0, 0, 1), 0x60a5fa); // +Z
    makeAxis('r', cadToThree(0, 1, 0), 0x22d3ee); // +R (oriented live along yaw in planeRZ mode)
  }

  private setupGhostIndicator() {
    this.ghostRing = new THREE.Mesh(
      new THREE.SphereGeometry(4.5, 16, 16),
      new THREE.MeshBasicMaterial({
        color: 0xf43f5e,
        transparent: true,
        opacity: 0.75,
        wireframe: true,
      })
    );
    this.ghostLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    this.ghostLine = new THREE.Line(
      this.ghostLineGeo,
      new THREE.LineDashedMaterial({
        color: 0xf43f5e,
        dashSize: 5,
        gapSize: 3,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.ghostGroup.add(this.ghostRing, this.ghostLine);
    this.ghostGroup.visible = false;
  }

  private setupSectionPlate() {
    // Translucent cyan glass cutting plate (280 x 260 mm) with glowing border & 20 mm hairline ticks
    const w = 320;
    const h = 260;
    const plateMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.09,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    plateMesh.renderOrder = 14;
    this.sectionPlateGroup.add(plateMesh);

    // Bright glowing border frame around movable section plate
    const hw = w / 2;
    const hh = h / 2;
    const borderPts = [
      new THREE.Vector3(-hw, -hh, 0),
      new THREE.Vector3(hw, -hh, 0),
      new THREE.Vector3(hw, hh, 0),
      new THREE.Vector3(-hw, hh, 0),
      new THREE.Vector3(-hw, -hh, 0),
    ];
    const border = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(borderPts),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 })
    );
    border.renderOrder = 15;
    this.sectionPlateGroup.add(border);

    // Subtle 40 mm reference grid lines on the cutting plate
    const gridPts: THREE.Vector3[] = [];
    for (let gx = -hw + 40; gx < hw; gx += 40) {
      gridPts.push(new THREE.Vector3(gx, -hh, 0), new THREE.Vector3(gx, hh, 0));
    }
    for (let gy = -hh + 40; gy < hh; gy += 40) {
      gridPts.push(new THREE.Vector3(-hw, gy, 0), new THREE.Vector3(hw, gy, 0));
    }
    const gridSegs = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(gridPts),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.22 })
    );
    gridSegs.renderOrder = 14;
    this.sectionPlateGroup.add(gridSegs);

    this.sectionPlateGroup.visible = false;
  }

  private tagInspectRoles() {
    // 1. Default every mechanical mesh across all 4 designs to 'chassis'
    const allRoots = [
      this.customBaseGroup,
      this.customTurretGroup,
      this.freenoveBaseGroup,
      this.freenoveTurretGroup,
      this.hybridBaseGroup,
      this.hybridTurretGroup,
      this.sr102BaseGroup,
      this.sr102TurretGroup,
    ];

    const markRole = (obj: THREE.Object3D | undefined, role: 'chassis' | 'skeleton' | 'gold' | 'purple') => {
      if (!obj) return;
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          this.roleByMesh.set(child as THREE.Mesh, role);
        }
      });
    };

    for (const root of allRoots) {
      markRole(root, 'chassis');
    }

    // 2. Main Skeleton (Bicep, Forearm, Hubs, Head/IMU)
    const skeletonObjs: THREE.Object3D[] = [
      this.l1CheekL, this.l1CheekR, this.l1Bridge, this.l2Bar, this.elbowHub, this.wristHub, this.headGroup,
      this.fnBicepChannel, this.fnForearmChannel, this.fnElbowHub, this.fnWristHub, this.fnHeadGroup,
      this.hyL1CheekL, this.hyL1CheekR, this.hyL1Bridge, this.hyL2CheekL, this.hyL2CheekR, this.hyL2TopWeb, this.hyElbowHub, this.hyWristHub, this.hyHeadGroup, this.hyPulleyHubL,
      this.srUpperArm, this.srForearmDogleg, this.srForearmMain, this.srWristAssembly,
    ];
    skeletonObjs.forEach((o) => markRole(o, 'skeleton'));

    // 3. Gold Active Forearm Drive Parallelogram (Input Crank, Drive Pushrod, Elbow Bellcrank, Pins)
    const goldObjs: THREE.Object3D[] = [
      this.crankArm, this.elbowBellcrank, this.drivePushrod, this.crankPinA, this.crankPinB,
      this.fnCrank9, this.fnBellcrank18, this.fnRod10, this.fnPinC1, this.fnPinC2,
      this.hyCrank, this.hyBellcrank, this.hyDriveRod, this.hyPinC1, this.hyPinC2, this.hyPulleyHubR,
    ];
    goldObjs.forEach((o) => markRole(o, 'gold'));

    // 4. Purple Passive Wrist-Leveler Parallelogram (Ground Post/Horn, Triplate/Rocker, Stabilizer Rods, Wrist Lug)
    const purpleObjs: THREE.Object3D[] = [
      this.shoulderVertPost, this.elbowVertRocker, this.wristVertPost, this.stabRod1, this.stabRod2,
      this.stabPin0, this.stabPin1, this.stabPin2,
      this.fnHornBar, this.fnHornPin, this.fnTriplate4, this.fnRod12, this.fnRod11,
      this.fnPinTRear, this.fnPinTFront, this.fnPinWLug, this.fnWristLugBar,
      this.hyHornBar, this.hyHornPin, this.hyTriplate, this.hyStabRod1, this.hyStabRod2,
      this.hyPinTRear, this.hyPinTFront, this.hyPinWLug, this.hyWristLugBar,
    ];
    purpleObjs.forEach((o) => markRole(o, 'purple'));

    // Clone materials per-role where shared (e.g. steel pins vs chassis steel) so dimming one role never dims another!
    const matCloneCache = new Map<string, THREE.Material>();
    for (const [mesh, role] of this.roleByMesh.entries()) {
      const m = mesh.material as THREE.Material;
      if (!m || Array.isArray(m)) continue;
      const cacheKey = `${m.uuid}_${role}`;
      let roleMat = matCloneCache.get(cacheKey);
      if (!roleMat) {
        roleMat = m.clone();
        matCloneCache.set(cacheKey, roleMat);
        const std = roleMat as THREE.MeshStandardMaterial;
        this.matOriginals.set(roleMat, {
          opacity: roleMat.opacity,
          transparent: roleMat.transparent,
          depthWrite: roleMat.depthWrite,
          emissiveHex: std.emissive ? std.emissive.getHex() : 0x000000,
          emissiveIntensity: std.emissiveIntensity ?? 0,
        });
      }
      mesh.material = roleMat;
    }
  }

  public setInspectMode(mode: InspectMode) {
    this.inspectMode = mode;
    this.applyInspectAndClipping();
  }

  public setSectionPlane(patch: Partial<SectionPlaneState>) {
    this.sectionState = { ...this.sectionState, ...patch };
    this.updateSectionPlaneTransform();
    this.applyInspectAndClipping();
  }

  private applyInspectAndClipping() {
    const mode = this.inspectMode;
    const planes = this.sectionState.enabled ? [this.clipPlane] : [];

    const processed = new Set<THREE.Material>();
    for (const [mesh, role] of this.roleByMesh.entries()) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (!mat || processed.has(mat)) continue;
      processed.add(mat);

      const orig = this.matOriginals.get(mat);
      if (!orig) continue;

      let dimmed = false;
      let boosted = false;
      if (mode === 'xray') {
        dimmed = role === 'chassis';
      } else if (mode === 'gold') {
        dimmed = role !== 'gold';
        boosted = role === 'gold';
      } else if (mode === 'purple') {
        dimmed = role !== 'purple';
        boosted = role === 'purple';
      } else if (mode === 'skeleton') {
        dimmed = role !== 'skeleton';
      }

      if (dimmed) {
        mat.transparent = true;
        mat.opacity = mode === 'xray' ? 0.19 : 0.13;
        mat.depthWrite = false;
        if (mat.emissive) {
          mat.emissive.setHex(orig.emissiveHex);
          mat.emissiveIntensity = 0;
        }
      } else {
        mat.transparent = orig.transparent;
        mat.opacity = orig.opacity;
        mat.depthWrite = orig.depthWrite;
        if (mat.emissive) {
          if (boosted) {
            mat.emissive.setHex(role === 'gold' ? 0xd97706 : 0x7c3aed);
            mat.emissiveIntensity = 0.38;
          } else {
            mat.emissive.setHex(orig.emissiveHex);
            mat.emissiveIntensity = orig.emissiveIntensity;
          }
        }
      }

      mat.clippingPlanes = planes;
      mat.clipShadows = this.sectionState.enabled;
      mat.needsUpdate = true;
    }

    this.sectionPlateGroup.visible = this.sectionState.enabled;
  }

  private updateSectionPlaneTransform() {
    const { enabled, axis, posMm, flip } = this.sectionState;
    this.sectionPlateGroup.visible = enabled;
    if (!enabled) return;

    const yaw = this.fk ? this.fk.joints.yaw : 0;
    const sign = flip ? 1 : -1;

    // Turret basis in Three.js world space:
    // Local +X (right of arm) = (cos(yaw), 0, sin(yaw))
    // Local +R (forward)      = (sin(yaw), 0, -cos(yaw))
    // Local +Z (vertical up)  = (0, 1, 0)
    const dirX = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)).normalize();
    const dirR = new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
    const dirZ = new THREE.Vector3(0, 1, 0);

    let normal: THREE.Vector3;
    let center: THREE.Vector3;
    const midH = this.params ? this.params.H + 30 : 120;

    if (axis === 'x') {
      // Lateral slice parallel to the arm's R-Z linkage planes (slides left/right through M2, Purple, Center, Gold, M1!)
      normal = dirX.clone().multiplyScalar(sign);
      const pt = dirX.clone().multiplyScalar(posMm);
      this.clipPlane.setFromNormalAndCoplanarPoint(normal, pt);

      center = pt.clone().addScaledVector(dirR, 45).addScaledVector(dirZ, midH);
      this.sectionPlateGroup.position.copy(center);
      this.sectionPlateGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirX);
    } else if (axis === 'r') {
      // Front-to-back slice perpendicular to the arm's reach
      normal = dirR.clone().multiplyScalar(sign);
      const pt = dirR.clone().multiplyScalar(posMm);
      this.clipPlane.setFromNormalAndCoplanarPoint(normal, pt);

      center = pt.clone().addScaledVector(dirZ, midH);
      this.sectionPlateGroup.position.copy(center);
      this.sectionPlateGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirR);
    } else {
      // Horizontal Z slice (plan cross-section!)
      normal = dirZ.clone().multiplyScalar(sign);
      const pt = dirZ.clone().multiplyScalar(posMm);
      this.clipPlane.setFromNormalAndCoplanarPoint(normal, pt);

      center = pt.clone().addScaledVector(dirR, 65);
      this.sectionPlateGroup.position.copy(center);
      this.sectionPlateGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirZ);
    }
  }

  // ============================================================================
  // Public Updates
  // ============================================================================

  public updateWorkspace(params: ArmParams, boundary: BoundaryPoint[], band: PlatformBand) {
    this.params = params;
    this.rebuildEnvelope3D(params, boundary);
    this.rebuildSliceRZ(params, boundary, band);
    this.rebuildPlatformAndRect(params, band, boundary);
    this.rebuildPlaneGuide();
  }

  public updateReferenceEnvelopes(refs: ReferenceEnvelopeData[], zPlatform: number) {
    this.clearGroup(this.referenceGroup);
    this.clearGroup(this.referenceSliceRZGroup);
    if (refs.length === 0) return;

    for (const ref of refs) {
      const { spec, rzOutline } = ref;
      if (rzOutline.length < 4) continue;

      const sweepRad = spec.baseSweepHalfDeg * DEG2RAD;
      const isFull = spec.baseSweepHalfDeg >= 179.9;
      const azSteps = Math.max(20, Math.round((spec.baseSweepHalfDeg * 2) / 9));
      const nP = rzOutline.length;

      // 1. Translucent 3D Ghost Shell
      const positions: number[] = [];
      const indices: number[] = [];
      for (let j = 0; j <= azSteps; j++) {
        const u = j / azSteps;
        const yaw = isFull ? -Math.PI + u * Math.PI * 2 : -sweepRad + u * sweepRad * 2;
        const sy = Math.sin(yaw);
        const cy = Math.cos(yaw);
        for (let i = 0; i < nP; i++) {
          const pt = rzOutline[i];
          positions.push(pt.r * sy, pt.z, -pt.r * cy);
        }
      }
      for (let j = 0; j < azSteps; j++) {
        const rowA = j * nP;
        const rowB = (j + 1) * nP;
        for (let i = 0; i < nP; i++) {
          const iNext = (i + 1) % nP;
          indices.push(rowA + i, rowA + iNext, rowB + iNext, rowA + i, rowB + iNext, rowB + i);
        }
      }

      const shellGeo = new THREE.BufferGeometry();
      shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      shellGeo.setIndex(indices);
      shellGeo.computeVertexNormals();

      const shellMat = new THREE.MeshBasicMaterial({
        color: spec.colorInt,
        transparent: true,
        opacity: 0.048,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      shellMesh.renderOrder = 1;
      this.referenceGroup.add(shellMesh);

      // 2. Crisp Wireframe Meridians (boundary sweeps + center)
      const wireMat = new THREE.LineBasicMaterial({
        color: spec.colorInt,
        transparent: true,
        opacity: 0.36,
      });
      const ribYaws = isFull
        ? [-Math.PI, -Math.PI / 2, 0, Math.PI / 2]
        : [-sweepRad, -sweepRad * 0.5, 0, sweepRad * 0.5, sweepRad];
      for (const yaw of ribYaws) {
        const pts = rzOutline.map((p) => {
          const w = rzToWorld(p.r, p.z, yaw);
          return cadToThree(w.x, w.y, w.z);
        });
        pts.push(pts[0].clone());
        this.referenceGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
      }

      // 3. Platform X-Y C-Band Dashed Footprint at Z = zPlatform
      if (ref.platformValid && ref.platformRMax > ref.platformRMin + 1) {
        const dashMat = new THREE.LineDashedMaterial({
          color: spec.colorInt,
          dashSize: 9,
          gapSize: 5,
          transparent: true,
          opacity: 0.85,
        });
        const startAngle = isFull ? 0 : Math.PI / 2 - sweepRad;
        const endAngle = isFull ? Math.PI * 2 : Math.PI / 2 + sweepRad;
        const segs = 72;

        for (const r of [ref.platformRMin, ref.platformRMax]) {
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i <= segs; i++) {
            const a = startAngle + (i / segs) * (endAngle - startAngle);
            pts.push(cadToThree(Math.cos(a) * r, Math.sin(a) * r, zPlatform + 1.5));
          }
          const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), dashMat);
          line.computeLineDistances();
          line.renderOrder = 6;
          this.referenceGroup.add(line);
        }

        if (!isFull) {
          for (const a of [startAngle, endAngle]) {
            const pts = [
              cadToThree(Math.cos(a) * ref.platformRMin, Math.sin(a) * ref.platformRMin, zPlatform + 1.5),
              cadToThree(Math.cos(a) * ref.platformRMax, Math.sin(a) * ref.platformRMax, zPlatform + 1.5),
            ];
            const spoke = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), dashMat);
            spoke.computeLineDistances();
            spoke.renderOrder = 6;
            this.referenceGroup.add(spoke);
          }
        }

        // Optional 70% Optimal Payload Ring (e.g. Star Arm 102 @ 294 mm)
        if (spec.optimalReachMm && ref.posture === 'fullreach' && spec.optimalReachMm < ref.platformRMax - 10) {
          const optMat = new THREE.LineDashedMaterial({
            color: spec.colorInt,
            dashSize: 4,
            gapSize: 4,
            transparent: true,
            opacity: 0.45,
          });
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i <= segs; i++) {
            const a = startAngle + (i / segs) * (endAngle - startAngle);
            pts.push(cadToThree(Math.cos(a) * spec.optimalReachMm, Math.sin(a) * spec.optimalReachMm, zPlatform + 1.5));
          }
          const optLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), optMat);
          optLine.computeLineDistances();
          this.referenceGroup.add(optLine);
        }
      }

      // 4. Active R-Z Slice Dashed Comparison Outline (rotates inside turretGroup!)
      const rzPts = rzOutline.map((p) => new THREE.Vector3(0.4, p.z, -p.r));
      rzPts.push(rzPts[0].clone());
      const rzLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(rzPts),
        new THREE.LineDashedMaterial({
          color: spec.colorInt,
          dashSize: 8,
          gapSize: 4,
          transparent: true,
          opacity: 0.9,
        })
      );
      rzLine.computeLineDistances();
      rzLine.renderOrder = 6;
      this.referenceSliceRZGroup.add(rzLine);
    }

    this.referenceGroup.visible = this.overlays.showEnvelope3D;
    this.referenceSliceRZGroup.visible = this.overlays.showSliceRZ;
  }

  public updateArmPose(params: ArmParams, fk: FKResult, clamped: boolean, requestedTip?: Vec3) {
    this.params = params;
    this.fk = fk;

    const { L3, Zee, H, pushrodOffset } = params;
    const { yaw, theta2, theta3 } = fk.joints;

    // Orient turret group around vertical Three.js Y axis
    this.turretGroup.rotation.y = -yaw;

    const isFreenove = params.architecture === 'freenove';
    const isHybrid = params.architecture === 'hybrid';
    const isSR102 = params.architecture === 'sr102';
    this.customBaseGroup.visible = !isFreenove && !isHybrid && !isSR102;
    this.customTurretGroup.visible = !isFreenove && !isHybrid && !isSR102;
    this.freenoveBaseGroup.visible = isFreenove;
    this.freenoveTurretGroup.visible = isFreenove;
    this.hybridBaseGroup.visible = isHybrid;
    this.hybridTurretGroup.visible = isHybrid;
    this.sr102BaseGroup.visible = isSR102;
    this.sr102TurretGroup.visible = isSR102;

    // Local turret coordinates: X = lateral, Y = Z_cad, Z = -R_cad
    const S = new THREE.Vector3(0, fk.shoulderRZ.z, -fk.shoulderRZ.r);
    const E = new THREE.Vector3(0, fk.elbowRZ.z, -fk.elbowRZ.r);
    const W = new THREE.Vector3(0, fk.wristRZ.z, -fk.wristRZ.r);
    const T_local = new THREE.Vector3(0, fk.tipRZ.z, -fk.tipRZ.r);

    if (isSR102) {
      // --- Update Fashion Star: Star Arm 102-FL (White + Green/Black Pieper 6+1 DoF Arm) ---
      const yokeBaseY = 66;
      const yokeH = Math.max(16, H - yokeBaseY + 14);
      const yokeMidY = yokeBaseY + yokeH / 2 - 2;
      this.srYokeL.scale.set(1, yokeH, 1);
      this.srYokeL.position.set(-22, yokeMidY, 0);
      this.srYokeR.scale.set(1, yokeH, 1);
      this.srYokeR.position.set(22, yokeMidY, 0);

      // J2 Shoulder Servo
      this.srServoJ2.position.copy(S);
      this.srServoJ2.rotation.x = theta2;
      this.lblSrJ2.position.set(-44, S.y + 4, S.z);

      // White Upper Arm L1 & J3 Elbow Servo
      orientMeshBetween(this.srUpperArm, S, E);
      this.srServoJ3.position.copy(E);
      this.srServoJ3.rotation.x = theta3;
      this.lblSrJ3.position.set(-40, E.y + 18, E.z);

      // White Dogleg Forearm L2 (24 mm iconic upward step right past J3, matching CAD KHZY-44!)
      const fDir = new THREE.Vector3().subVectors(W, E);
      const fLen = fDir.length();
      if (fLen > 10) {
        const uF = fDir.clone().normalize();
        // Perpendicular upward normal in the R-Z turret plane (local X = 0)
        const nF = new THREE.Vector3(0, -uF.z, uF.y).normalize();
        const dogKnee = E.clone().addScaledVector(uF, Math.min(26, fLen * 0.25)).addScaledVector(nF, 18);
        orientMeshBetween(this.srForearmDogleg, E, dogKnee);
        orientMeshBetween(this.srForearmMain, dogKnee, W);
      } else {
        orientMeshBetween(this.srForearmDogleg, E, W);
        this.srForearmMain.visible = false;
      }

      // Iconic 3-Axis Pieper Wrist + Top Green/Black Servo + White Geared Twin-Finger Gripper
      const toolVec = new THREE.Vector3().subVectors(T_local, W);
      const toolLen = toolVec.length();
      if (toolLen > 12) {
        this.srWristAssembly.visible = true;
        this.srWristAssembly.position.copy(W);
        const uDir = toolVec.clone().normalize();
        // Orient srWristAssembly so local +Y points along W -> T_local and local +Z stays in-plane
        const pitchRad = Math.atan2(uDir.y, -uDir.z); // angle above horizontal (+R)
        this.srWristAssembly.rotation.set(pitchRad - Math.PI / 2, 0, 0);

        // Segment proportions from Star-Arm-102-FL.pdf (93 + 33.3 + 60.4 = 186.7 mm)
        const wristSeg = toolLen * 0.50; // ~93 mm Pieper servo stack
        const boxSeg = toolLen * 0.18;   // ~33.3 mm vented gripper gearbox
        const jawSeg = toolLen * 0.32;   // ~60.4 mm twin geared pinch jaws

        this.srWristBridge.scale.set(1, wristSeg, 1);
        this.srWristBridge.position.set(0, wristSeg * 0.5, 0);

        // Iconic top-mounted green-and-black J5 servo sticking UP on top of the wrist!
        this.srTopServoJ5.position.set(0, wristSeg * 0.52, 24);
        this.srSideServoJ4.position.set(0, wristSeg * 0.85, 0);
        const wristMid = W.clone().addScaledVector(uDir, wristSeg * 0.6);
        this.lblSrWrist.position.set(0, wristMid.y + 42, wristMid.z);

        // White vented gripper gearbox block
        const boxCenterY = wristSeg + boxSeg * 0.5;
        this.srGripperBox.scale.set(1, Math.max(0.5, boxSeg / 34), 1);
        this.srGripperBox.position.set(0, boxCenterY, 0);

        // Twin interlocking white spur gears + white curved pinch fingers
        const jawBaseY = wristSeg + boxSeg;
        this.srGearL.position.set(-9, jawBaseY + 3, 6);
        this.srGearL.rotation.x = Math.PI / 2;
        this.srGearR.position.set(9, jawBaseY + 3, 6);
        this.srGearR.rotation.x = Math.PI / 2;

        orientMeshBetween(
          this.srJawL,
          new THREE.Vector3(-12, jawBaseY, 0),
          new THREE.Vector3(-7, toolLen, 0)
        );
        orientMeshBetween(
          this.srJawR,
          new THREE.Vector3(12, jawBaseY, 0),
          new THREE.Vector3(7, toolLen, 0)
        );
      } else {
        this.srWristAssembly.visible = false;
      }
    } else if (isHybrid) {
      // --- Update Hybrid Design (100% Collision-Free R_cg=68 mm + Lowered M3 @ Z=48 mm + Tucked Gold + Centered Purple) ---
      const wallBaseY = 30;
      const motorY2 = Math.max(52, H);
      // Rear M3 drops flush onto turret deck (Z = 48 mm -> top at 69 mm) so tucked Gold Pushrod clears M3 by +5 mm everywhere!
      const motorY3 = Math.max(48, H - 17);
      const wallH = Math.max(22, Math.max(H, motorY2) - wallBaseY + 14);
      const wallMidY = wallBaseY + wallH / 2;

      // Single-piece outer turret side plates straddling the entire shoulder stack in double-shear!
      this.hyCheekL.scale.set(1, wallH, 1);
      this.hyCheekL.position.set(-29.5, wallMidY, -9);
      this.hyCheekR.scale.set(1, wallH, 1);
      this.hyCheekR.position.set(28.5, wallMidY, 27);
      // Lowered rear torsion bridge @ Z = 36 mm, R = -34 mm -> 100% clear below tucked Gold Shoulder Crank at every angle!
      this.hyRearBridge.position.set(-0.5, wallBaseY + 6, 34);

      const mountH = Math.max(8, motorY3 - wallBaseY);
      this.hyMountM3.scale.set(1, mountH, 1);
      this.hyMountM3.position.set(0, wallBaseY + mountH / 2, 68);

      // Exact equilateral 120° NEMA 17 centers of mass @ R_cg = 68.0 mm (combined CG = exact (0, 0)!):
      // M2 Front-Left  (-58.9, motorY2, -34) -> Pulley (-19, motorY2, -34) -> Belt back to (-19, H, 0)
      // M1 Front-Right (+58.9,   46,    -34) -> Vertical shaft down to base gear
      // M3 Rear-Center (  0,   motorY3, +68) -> Pulley (+21, motorY3, +68) -> Gentle 14° rising belt fwd to (+21, H, 0)
      this.hyMotor2.position.set(-58.9, motorY2, -34);
      this.hyMotor3.position.set(0, motorY3, 68);
      this.hyPulleyM2.position.set(-19, motorY2, -34);
      this.hyPulleyM3.position.set(21, motorY3, 68);
      this.lblHybridM2.position.set(-70, motorY2 + 26, -34);
      this.lblHybridM3.position.set(0, motorY3 + 28, 82);

      // Direct-Bolted Left 80T Pulley + Short Coaxial Right Shoulder Coupling Sleeve (to Tucked Gold Crank @ +6 mm!)
      const goldOff = Math.max(5.5, pushrodOffset);
      this.hyGearL.position.set(-19, H, 0);
      this.hyGearR.position.set(21, H, 0);
      this.hyPulleyHubL.position.set(-14.5, H, 0); // Direct-bolted flush hub (-19 pulley -> -11.5 Left Bicep Cheek!)
      const sleeveLen = Math.max(4, Math.abs(21 - goldOff));
      this.hyPulleyHubR.scale.set(1, sleeveLen / 15, 1);
      this.hyPulleyHubR.position.set((21 + goldOff) / 2, H, 0);
      this.hyShoulderShaft.position.set(-0.5, H, 0);
      orientMeshBetween(this.hyBeltL, new THREE.Vector3(-19, motorY2, -34), new THREE.Vector3(-19, H, 0));
      orientMeshBetween(this.hyBeltR, new THREE.Vector3(21, motorY3, 68), new THREE.Vector3(21, H, 0));

      const spread = Math.max(12, params.triplateSpread);
      const vH = Math.max(14, params.levelerPostLen);

      // CENTERED Purple Ground Anchor Horn (X = 0, rising from lowered Rear Torsion Bridge up to A0!)
      const A0 = new THREE.Vector3(0, H + vH, spread);
      orientMeshBetween(this.hyHornBar, new THREE.Vector3(0, wallBaseY + 8, 34), A0);
      this.hyHornPin.position.copy(A0);

      // ZERO-OVERHANG OUTER Bicep U-Yoke (27 mm OD -> cheeks @ X = +-11.5 mm, 19 mm inner cavity!)
      const bHalf = 11.5;
      orientMeshBetween(this.hyL1CheekL, new THREE.Vector3(-bHalf, S.y, S.z), new THREE.Vector3(-bHalf, E.y, E.z));
      orientMeshBetween(this.hyL1CheekR, new THREE.Vector3(bHalf, S.y, S.z), new THREE.Vector3(bHalf, E.y, E.z));
      const l1Dir = new THREE.Vector3().subVectors(E, S).normalize();
      const l1FrontNorm = new THREE.Vector3(0, l1Dir.z, -l1Dir.y).normalize(); // Points forward/down in R-Z plane
      this.hyL1Bridge.position.copy(S).addScaledVector(l1Dir, 22).addScaledVector(l1FrontNorm, 4.5);
      this.hyL1Bridge.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), l1Dir);

      // SLIM INNER Forearm C-Channel (16 mm OD -> cheeks @ X = +-6 mm, continuous bottom web, Right Cheek = Integral Gold Bellcrank!)
      const fHalf = 6;
      orientMeshBetween(this.hyL2CheekL, new THREE.Vector3(-fHalf, E.y, E.z), new THREE.Vector3(-fHalf, W.y, W.z));
      orientMeshBetween(this.hyL2CheekR, new THREE.Vector3(fHalf, E.y, E.z), new THREE.Vector3(fHalf, W.y, W.z));
      const l2Vec = new THREE.Vector3().subVectors(W, E);
      const l2Len = Math.max(1, l2Vec.length());
      const l2Dir = l2Vec.clone().divideScalar(l2Len);
      const l2TopNorm = new THREE.Vector3(0, -l2Dir.z, l2Dir.y).normalize();
      const fWebStart = E.clone().addScaledVector(l2Dir, 12).addScaledVector(l2TopNorm, -4.8);
      const fWebEnd = W.clone().addScaledVector(l2Dir, -10).addScaledVector(l2TopNorm, -4.8);
      orientMeshBetween(this.hyL2TopWeb, fWebStart, fWebEnd);

      // Pure Dead-Axle Elbow Pin (flush with 27 mm Bicep — ZERO side overhang!) & Slim Wrist Pin
      this.hyElbowHub.position.set(0, E.y, E.z);
      this.hyWristHub.position.copy(W);

      this.hyPushrodGroup.visible = this.overlays.showPushrods;

      // REAR/TOP Gold Forearm Drive Parallelogram (+X @ goldOff = ~15 mm, fused directly to Right Forearm Cheek & Right Pulley!)
      const crankLen = Math.max(12, params.driveCrankLen);
      const crankAngle = theta3 + Math.PI - (params.driveCrankAngleDeg || 0) * DEG2RAD;
      const crankVec = new THREE.Vector3(0, crankLen * Math.sin(crankAngle), -crankLen * Math.cos(crankAngle));
      const S_drv = new THREE.Vector3(goldOff, S.y, S.z);
      const E_drv = new THREE.Vector3(goldOff, E.y, E.z);
      const C1 = S_drv.clone().add(crankVec);
      const C2 = E_drv.clone().add(crankVec);
      orientMeshBetween(this.hyCrank, S_drv, C1);
      orientMeshBetween(this.hyBellcrank, E_drv, C2);
      orientMeshBetween(this.hyDriveRod, C1, C2);
      this.hyPinC1.position.copy(C1);
      this.hyPinC2.position.copy(C2);

      // CENTERED Purple Triangular Triplate No.4 (X = 0 — nested inside Bicep C-channel, pure double-shear, zero wrist twist!)
      this.rebuildHybridTriplateGeo(spread, vH);
      this.hyTriplate.position.set(0, E.y, E.z);
      const T_rear = new THREE.Vector3(0, E.y + vH, E.z + spread);
      const T_front = new THREE.Vector3(0, E.y + vH, E.z - spread);
      const W_lug = new THREE.Vector3(0, W.y + vH, W.z - spread);
      orientMeshBetween(this.hyStabRod1, A0, T_rear);
      orientMeshBetween(this.hyStabRod2, T_front, W_lug);
      this.hyWristLugBar.visible = false; // Replaced by integral 1-piece Monolithic Tool-Head Wedge Block!
      this.hyPinTRear.position.copy(T_rear);
      this.hyPinTFront.position.copy(T_front);
      this.hyPinWLug.position.copy(W_lug);

      // 1-Piece Monolithic Dual-Face Tool-Head Wedge Block (Bottom parallel face + Forward vertical face with M3 Brass Inserts!)
      this.hyHeadGroup.position.copy(W);
      const frontR = Math.max(spread + 10, L3 + 5, 26);
      const blockStartR = Math.min(12, frontR - 16);
      const blockDepth = Math.max(16, frontR - blockStartR);
      const blockCenterR = blockStartR + blockDepth / 2;

      this.rebuildHybridHeadWedgeGeo(spread, vH, frontR);
      this.hyHeadBar.scale.set(1, 1, blockDepth);
      this.hyHeadBar.position.set(0, -1, -blockCenterR);

      // Position 4x M3 Brass Threaded Inserts on Bottom (parallel to work area) & Forward (perpendicular to work area) faces
      this.hyHeadInsertsBot.position.set(0, -8.8, -blockCenterR);
      this.hyHeadInsertsFront.position.set(0, -1, -(frontR - 0.2));

      // Compact screw-on tool nozzle/probe extending from bottom mounting face (Z=-9) down to -Zee at R=L3
      const quillTopY = -9;
      const tipConeH = Math.min(10, Math.max(4, Zee - 6));
      const quillLen = Math.max(0, Zee - 9 - tipConeH);
      this.hyHeadQuill.visible = quillLen > 1.5;
      this.hyHeadQuill.scale.set(1, Math.max(1, quillLen), 1);
      this.hyHeadQuill.position.set(0, quillTopY - quillLen / 2, -L3);
      this.hyHeadTip.visible = Zee > 9;
      this.hyHeadTip.position.set(0, -Zee + tipConeH / 2, -L3);

      // Side-mounted IMU tucked flush on left wall of head block
      this.hyImuBoard.position.set(-10.9, -1, -blockCenterR);
    } else if (isFreenove) {
      // --- Update Freenove FNK0036 All-Metal Triplate Model ---
      const wallH = Math.max(24, H - 32 + 16);
      const wallMidY = 32 + wallH / 2;
      this.fnWallL.scale.set(1, wallH, 1);
      this.fnWallL.position.set(-26, wallMidY, 4);
      this.fnWallR.scale.set(1, wallH, 1);
      this.fnWallR.position.set(26, wallMidY, 4);

      const off = Math.max(16, pushrodOffset);
      const spread = Math.max(12, params.triplateSpread);
      const vH = Math.max(16, params.levelerPostLen);

      // Tall asymmetric rear horn on Left Wall of No.1 rising to Fixed Anchor A0
      const A0 = new THREE.Vector3(-off, H + vH, spread);
      orientMeshBetween(this.fnHornBar, new THREE.Vector3(-off, H, 0), A0);
      this.fnHornPin.position.copy(A0);

      // Coaxial shoulder gears (No.8 Left & No.7 Right) & 2GT-214 vertical belts
      this.fnGearLeft.position.set(-12, H, 0);
      this.fnGearRight.position.set(12, H, 0);
      this.fnShoulderShaft.position.set(0, H, 0);
      orientMeshBetween(this.fnBeltLeft, new THREE.Vector3(-12, 60, 0), new THREE.Vector3(-12, H, 0));
      orientMeshBetween(this.fnBeltRight, new THREE.Vector3(12, 60, 0), new THREE.Vector3(12, H, 0));

      // Metal U-channels: Bicep No.17 & Forearm No.18
      orientMeshBetween(this.fnBicepChannel, S, E);
      orientMeshBetween(this.fnForearmChannel, E, W);
      this.fnElbowHub.position.copy(E);
      this.fnWristHub.position.copy(W);

      // Linkages visibility
      this.fnPushrodGroup.visible = this.overlays.showPushrods;

      // Right-Side Forearm Drive Parallelogram (No.9 Crank + No.10 Rod + No.18 Rear Tab)
      const crankLen = Math.max(14, params.driveCrankLen);
      const crankAngle = theta3 + Math.PI - (params.driveCrankAngleDeg || 0) * DEG2RAD;
      const crankVec = new THREE.Vector3(0, crankLen * Math.sin(crankAngle), -crankLen * Math.cos(crankAngle));
      const S_drv = new THREE.Vector3(off, S.y, S.z);
      const E_drv = new THREE.Vector3(off, E.y, E.z);
      const C1 = S_drv.clone().add(crankVec);
      const C2 = E_drv.clone().add(crankVec);
      orientMeshBetween(this.fnCrank9, S_drv, C1);
      orientMeshBetween(this.fnBellcrank18, E_drv, C2);
      orientMeshBetween(this.fnRod10, C1, C2);
      this.fnPinC1.position.copy(C1);
      this.fnPinC2.position.copy(C2);

      // Left-Side Iconic Triangular Triplate (No.4) + Leveler Rods (No.12 & No.11)
      this.rebuildFreenoveTriplateGeo(spread, vH);
      this.fnTriplate4.position.set(-off, E.y, E.z);
      const T_rear = new THREE.Vector3(-off, E.y + vH, E.z + spread);
      const T_front = new THREE.Vector3(-off, E.y + vH, E.z - spread);
      const W_lug = new THREE.Vector3(-off, W.y + vH, W.z - spread);

      orientMeshBetween(this.fnRod12, A0, T_rear);
      orientMeshBetween(this.fnRod11, T_front, W_lug);
      orientMeshBetween(this.fnWristLugBar, new THREE.Vector3(-off, W.y, W.z), W_lug);
      this.fnPinTRear.position.copy(T_rear);
      this.fnPinTFront.position.copy(T_front);
      this.fnPinWLug.position.copy(W_lug);

      // Slotted End-Effector Bracket (No.20)
      this.fnHeadGroup.position.copy(W);
      const effL3 = Math.max(6, L3);
      this.fnHeadArm.scale.set(1, 1, effL3);
      this.fnHeadArm.position.set(0, 0, -L3 / 2);
      this.fnHeadPlate.position.set(0, 4, -L3 + 6);
      const quillLen = Math.max(5, Zee - 11);
      this.fnHeadQuill.visible = Zee > 6;
      this.fnHeadQuill.scale.set(1, quillLen, 1);
      this.fnHeadQuill.position.set(0, -quillLen / 2, -L3);
      this.fnHeadTipCone.visible = Zee > 2;
      this.fnHeadTipCone.position.set(0, -Math.max(5.5, Zee - 5.5), -L3);
    } else {
      // --- Update Custom PETG Flat-Fold U-Yoke Model (Front M1 under platform + Inline Rear M2/M3!) ---
      const towerBaseY = 40;
      const towerH = Math.max(12, H - towerBaseY + 12);
      const towerMidY = towerBaseY + towerH / 2 - 4;
      this.turretTowerL.scale.set(1, towerH, 1);
      this.turretTowerL.position.set(-19, towerMidY, 0);
      this.turretTowerR.scale.set(1, towerH, 1);
      this.turretTowerR.position.set(19, towerMidY, 0);

      // Motors 2 & 3 mounted INLINE horizontally with the shoulder pulleys at R = -54 mm (easy tensioning + lower H!)
      const mY = Math.max(60, H);
      const mRearZ = 54;
      this.customRearRailL.position.set(-20, mY, mRearZ * 0.5);
      this.customRearRailR.position.set(20, mY, mRearZ * 0.5);
      this.customMotor2.position.set(-44, mY, mRearZ);
      this.customMotor3.position.set(44, mY, mRearZ);
      this.customPulleyM2.position.set(-28, mY, mRearZ);
      this.customPulleyM3.position.set(28, mY, mRearZ);
      this.lblCustomM2.position.set(-56, mY + 26, mRearZ);
      this.lblCustomM3.position.set(56, mY + 26, mRearZ);

      this.shoulderShaft.position.set(0, H, 0);
      this.shoulderShaft.scale.set(1, Math.max(1, (pushrodOffset * 2 + 24) / 60), 1);
      this.shoulderPulley.position.set(-28, H, 0);
      this.crankPulley.position.set(28, H, 0);

      // Sleek horizontal 9 mm GT2 belts inline from rear M2/M3 straight forward to shoulder pulleys!
      orientMeshBetween(this.beltM2, new THREE.Vector3(-28, mY, mRearZ), new THREE.Vector3(-28, H, 0));
      orientMeshBetween(this.beltM3, new THREE.Vector3(28, mY, mRearZ), new THREE.Vector3(28, H, 0));

      const cheekHalf = 9.5;
      orientMeshBetween(this.l1CheekL, new THREE.Vector3(-cheekHalf, S.y, S.z), new THREE.Vector3(-cheekHalf, E.y, E.z));
      orientMeshBetween(this.l1CheekR, new THREE.Vector3(cheekHalf, S.y, S.z), new THREE.Vector3(cheekHalf, E.y, E.z));
      const l1Dir = new THREE.Vector3().subVectors(E, S).normalize();
      this.l1Bridge.position.copy(S).addScaledVector(l1Dir, 22);
      this.l1Bridge.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), l1Dir);

      orientMeshBetween(this.l2Bar, E, W);
      this.elbowHub.position.copy(E);
      this.wristHub.position.copy(W);

      const off = Math.max(12, pushrodOffset);
      this.pushrodGroup.visible = this.overlays.showPushrods;

      const crankLen = Math.max(12, params.driveCrankLen);
      const crankAngle = theta3 + Math.PI - (params.driveCrankAngleDeg || 0) * DEG2RAD;
      const crankVec = new THREE.Vector3(0, crankLen * Math.sin(crankAngle), -crankLen * Math.cos(crankAngle));
      const S_drive = new THREE.Vector3(off, S.y, S.z);
      const E_drive = new THREE.Vector3(off, E.y, E.z);
      const C1 = S_drive.clone().add(crankVec);
      const C2 = E_drive.clone().add(crankVec);

      orientMeshBetween(this.crankArm, S_drive, C1);
      orientMeshBetween(this.elbowBellcrank, E_drive, C2);
      orientMeshBetween(this.drivePushrod, C1, C2);
      this.crankPinA.position.copy(C1);
      this.crankPinB.position.copy(C2);

      const vPost = Math.max(12, params.levelerPostLen);
      const S_stab = new THREE.Vector3(-off, S.y, S.z);
      const E_stab = new THREE.Vector3(-off, E.y, E.z);
      const W_stab = new THREE.Vector3(-off, W.y, W.z);
      const V0 = new THREE.Vector3(-off, S.y + vPost, S.z);
      const V1 = new THREE.Vector3(-off, E.y + vPost, E.z);
      const V2 = new THREE.Vector3(-off, W.y + vPost, W.z);

      orientMeshBetween(this.shoulderVertPost, S_stab, V0);
      orientMeshBetween(this.elbowVertRocker, E_stab, V1);
      orientMeshBetween(this.wristVertPost, W_stab, V2);
      orientMeshBetween(this.stabRod1, V0, V1);
      orientMeshBetween(this.stabRod2, V1, V2);
      this.stabPin0.position.copy(V0);
      this.stabPin1.position.copy(V1);
      this.stabPin2.position.copy(V2);

      this.headGroup.position.copy(W);
      const effL3 = Math.max(4, L3);
      this.headHorizBar.scale.set(1, 1, effL3);
      this.headHorizBar.position.set(0, 0, -L3 / 2);

      const quillLen = Math.max(6, Zee - 12);
      this.headQuill.visible = Zee > 6;
      this.headQuill.scale.set(1, quillLen, 1);
      this.headQuill.position.set(0, -quillLen / 2, -L3);

      this.headTipCone.visible = Zee > 2;
      this.headTipCone.position.set(0, -Math.max(6, Zee - 6), -L3);

      this.imuBoard.position.set(0, 7.5, -Math.min(L3, Math.max(14, L3 * 0.6)));
    }

    // --- Interactive Tip Gizmo (world space) ---
    const tipThree = cadToThree(fk.tip.x, fk.tip.y, fk.tip.z);
    this.gizmoGroup.position.copy(tipThree);

    // Orient radial R handle along current turret yaw
    const rDir = cadToThree(Math.sin(yaw), Math.cos(yaw), 0).normalize();
    this.axisHandles.r.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), rDir);

    this.refreshGizmoVisibility();

    // Update ghost target when clamped
    if (clamped && requestedTip && this.isDragging) {
      const reqThree = cadToThree(requestedTip.x, requestedTip.y, requestedTip.z);
      this.ghostGroup.visible = true;
      this.ghostRing.position.copy(reqThree);
      this.ghostLineGeo.setFromPoints([tipThree, reqThree]);
      this.ghostLine.computeLineDistances();
    } else {
      this.ghostGroup.visible = false;
    }

    // Keep 2D R-Z guide grid oriented with turret when in planeRZ mode
    this.planeGuideGroup.rotation.y = this.dragMode === 'planeRZ' ? -yaw : 0;
    // Keep movable section cutting plate aligned with live turret yaw
    if (this.sectionState.enabled) {
      this.updateSectionPlaneTransform();
    }
  }

  public setDragMode(mode: DragMode) {
    this.dragMode = mode;
    this.rebuildPlaneGuide();
    this.refreshGizmoVisibility();
  }

  public setOverlays(opts: Partial<OverlayOptions>) {
    this.overlays = { ...this.overlays, ...opts };
    this.envelopeGroup.visible = this.overlays.showEnvelope3D;
    this.referenceGroup.visible = this.overlays.showEnvelope3D;
    this.sliceRZGroup.visible = this.overlays.showSliceRZ;
    this.referenceSliceRZGroup.visible = this.overlays.showSliceRZ;
    this.platformGroup.visible = this.overlays.showPlatform;
    this.pushrodGroup.visible = this.overlays.showPushrods;
    this.fnPushrodGroup.visible = this.overlays.showPushrods;
    this.hyPushrodGroup.visible = this.overlays.showPushrods;
    this.motorLabels.forEach((lbl) => {
      lbl.visible = this.overlays.showMotorLabels;
    });
    const rectObj = this.platformGroup.getObjectByName('targetRectGroup');
    if (rectObj) rectObj.visible = this.overlays.showTargetRect;
    this.refreshGizmoVisibility();
  }

  public setCameraView(view: CameraView) {
    const yaw = this.fk ? this.fk.joints.yaw : 0;
    const midR = this.params ? (this.params.L1 + this.params.L2) * 0.52 + this.params.L3 : 180;
    const midZ = this.params ? this.params.H * 0.85 : 85;

    let endPos: THREE.Vector3;
    let endTarget: THREE.Vector3;

    if (view === 'iso') {
      endPos = new THREE.Vector3(490, 360, 410);
      endTarget = cadToThree(0, midR * 0.38, midZ + 10);
    } else if (view === 'side') {
      // Strictly perpendicular to the arm's current R-Z vertical slice, framed to show both rear stow and full forward reach!
      const dist = 660;
      const rightDir = cadToThree(Math.cos(yaw), -Math.sin(yaw), 0).normalize();
      const sliceCenter = cadToThree(
        Math.sin(yaw) * (midR * 0.44),
        Math.cos(yaw) * (midR * 0.44),
        midZ + 22
      );
      endTarget = sliceCenter;
      endPos = sliceCenter.clone().addScaledVector(rightDir, dist);
    } else if (view === 'top') {
      endTarget = cadToThree(0, midR * 0.52, this.params ? this.params.Zplatform : 50);
      endPos = cadToThree(0, midR * 0.52 - 1, (this.params ? this.params.Zplatform : 50) + 650);
    } else {
      // Rear stow inspection view
      endTarget = cadToThree(0, 10, this.params ? this.params.H + 35 : 135);
      endPos = cadToThree(260, -270, 250);
    }

    this.camAnim = {
      startPos: this.camera.position.clone(),
      endPos,
      startTarget: this.controls.target.clone(),
      endTarget,
      t: 0,
    };
  }

  // ============================================================================
  // Workspace Geometry Builders
  // ============================================================================

  private clearGroup(g: THREE.Group) {
    while (g.children.length > 0) {
      const obj = g.children.pop()!;
      obj.traverse((child) => {
        if ((child as THREE.Mesh).geometry) (child as THREE.Mesh).geometry.dispose();
        const mat = (child as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    }
  }

  private rebuildEnvelope3D(params: ArmParams, boundary: BoundaryPoint[]) {
    this.clearGroup(this.envelopeGroup);
    if (boundary.length < 4) return;

    const sweepRad = params.baseSweepDeg * DEG2RAD;
    const isFull = params.baseSweepDeg >= 179.9;
    const azSteps = Math.max(16, Math.round((params.baseSweepDeg * 2) / 7.5));
    const prof = boundary.map((p) => ({ r: Math.max(1, p.r), z: p.z }));
    const nP = prof.length;

    const positions: number[] = [];
    const indices: number[] = [];

    for (let j = 0; j <= azSteps; j++) {
      const u = j / azSteps;
      const yaw = isFull ? -Math.PI + u * Math.PI * 2 : -sweepRad + u * sweepRad * 2;
      const sy = Math.sin(yaw);
      const cy = Math.cos(yaw);
      for (let i = 0; i < nP; i++) {
        const pt = prof[i];
        // cadToThree(pt.r * sy, pt.r * cy, pt.z)
        positions.push(pt.r * sy, pt.z, -pt.r * cy);
      }
    }

    for (let j = 0; j < azSteps; j++) {
      const rowA = j * nP;
      const rowB = (j + 1) * nP;
      for (let i = 0; i < nP; i++) {
        const iNext = (i + 1) % nP;
        const a = rowA + i;
        const b = rowA + iNext;
        const c = rowB + iNext;
        const d = rowB + i;
        indices.push(a, b, c, a, c, d);
      }
    }

    const shellGeo = new THREE.BufferGeometry();
    shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    shellGeo.setIndex(indices);
    shellGeo.computeVertexNormals();

    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.11,
      roughness: 0.25,
      metalness: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const shell = new THREE.Mesh(shellGeo, shellMat);
    shell.renderOrder = 2;
    this.envelopeGroup.add(shell);

    // Subtle meridian ribs + end-cap outlines for crisp spatial depth
    const ribMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
    });
    const ribCount = isFull ? 8 : 5;
    for (let k = 0; k <= ribCount; k++) {
      if (isFull && k === ribCount) continue;
      const yaw = isFull ? -Math.PI + (k / ribCount) * Math.PI * 2 : -sweepRad + (k / ribCount) * sweepRad * 2;
      const pts = prof.map((p) => {
        const w = rzToWorld(p.r, p.z, yaw);
        return cadToThree(w.x, w.y, w.z);
      });
      pts.push(pts[0].clone());
      this.envelopeGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ribMat));
    }

    // Outer/inner/top/bottom latitude arcs across the sweep
    const keyIndices = [0, Math.floor(nP * 0.25), Math.floor(nP * 0.5), Math.floor(nP * 0.75)];
    for (const idx of keyIndices) {
      const p = prof[idx];
      const arcPts: THREE.Vector3[] = [];
      for (let j = 0; j <= azSteps; j++) {
        const u = j / azSteps;
        const yaw = isFull ? -Math.PI + u * Math.PI * 2 : -sweepRad + u * sweepRad * 2;
        const w = rzToWorld(p.r, p.z, yaw);
        arcPts.push(cadToThree(w.x, w.y, w.z));
      }
      this.envelopeGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(arcPts), ribMat));
    }

    this.envelopeGroup.visible = this.overlays.showEnvelope3D;
  }

  private rebuildSliceRZ(params: ArmParams, boundary: BoundaryPoint[], band: PlatformBand) {
    this.clearGroup(this.sliceRZGroup);
    if (boundary.length < 3) return;

    // In turretGroup local space: X = 0, Y = z, Z = -r
    const shape = new THREE.Shape();
    shape.moveTo(boundary[0].r, boundary[0].z);
    for (let i = 1; i < boundary.length; i++) {
      shape.lineTo(boundary[i].r, boundary[i].z);
    }
    shape.closePath();

    const fillGeo = new THREE.ShapeGeometry(shape);
    // Rotate shape from XY (x=r, y=z) to local YZ plane (z=-r, y=z)
    fillGeo.rotateY(Math.PI / 2);
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.13,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    fillMesh.renderOrder = 3;
    this.sliceRZGroup.add(fillMesh);

    // Bright crisp perimeter outline
    const outlinePts = boundary.map((p) => new THREE.Vector3(0, p.z, -p.r));
    outlinePts.push(outlinePts[0].clone());
    const outline = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(outlinePts),
      new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.92 })
    );
    outline.renderOrder = 4;
    this.sliceRZGroup.add(outline);

    // Highlight platform intersection band line directly inside the R-Z slice
    if (band.valid) {
      const bandPts = [
        new THREE.Vector3(0, params.Zplatform, -band.rMin),
        new THREE.Vector3(0, params.Zplatform, -band.rMax),
      ];
      const bandLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(bandPts),
        new THREE.LineBasicMaterial({ color: 0x10b981 })
      );
      bandLine.renderOrder = 5;
      this.sliceRZGroup.add(bandLine);

      // End tick spheres
      const tickMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
      for (const rVal of [band.rMin, band.rMax]) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(2.8, 10, 10), tickMat);
        dot.position.set(0, params.Zplatform, -rVal);
        this.sliceRZGroup.add(dot);
      }
    }

    this.sliceRZGroup.visible = this.overlays.showSliceRZ;
  }

  private rebuildPlatformAndRect(params: ArmParams, band: PlatformBand, boundary: BoundaryPoint[]) {
    this.clearGroup(this.platformGroup);

    const zP = params.Zplatform;
    const sweepRad = params.baseSweepDeg * DEG2RAD;
    const isFull = params.baseSweepDeg >= 179.9;

    // 1. Raised Work Platform Acrylic/Aluminum Plate (covers C-band / rect cleanly)
    const platOuter = Math.max(band.rMax + 25, band.rectCenterY + params.targetRectD / 2 + 25, 220);
    const plateW = Math.max(params.targetRectW + 60, platOuter * 1.45);
    const plateD = Math.max(params.targetRectD + 50, platOuter - 50);
    const plateCenterY = Math.max(60 + plateD / 2, band.rectCenterY);

    if (zP > 2) {
      const plateGeo = new THREE.BoxGeometry(plateW, 4, plateD);
      const plateMat = new THREE.MeshPhysicalMaterial({
        color: 0x1e293b,
        transparent: true,
        opacity: 0.45,
        roughness: 0.4,
        metalness: 0.2,
        depthWrite: false,
      });
      const plate = new THREE.Mesh(plateGeo, plateMat);
      plate.position.copy(cadToThree(0, plateCenterY, zP - 2.2));
      plate.receiveShadow = true;
      plate.renderOrder = 1;
      this.platformGroup.add(plate);

      // Crisp border around raised plate
      const borderPts = [
        cadToThree(-plateW / 2, plateCenterY - plateD / 2, zP),
        cadToThree(plateW / 2, plateCenterY - plateD / 2, zP),
        cadToThree(plateW / 2, plateCenterY + plateD / 2, zP),
        cadToThree(-plateW / 2, plateCenterY + plateD / 2, zP),
        cadToThree(-plateW / 2, plateCenterY - plateD / 2, zP),
      ];
      this.platformGroup.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(borderPts),
          new THREE.LineBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.7 })
        )
      );

      // Standoff legs down to desk Z=0
      const legMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4, metalness: 0.75 });
      const legGeo = new THREE.CylinderGeometry(4, 4, zP - 4, 14);
      const corners: Array<[number, number]> = [
        [-plateW / 2 + 14, plateCenterY - plateD / 2 + 14],
        [plateW / 2 - 14, plateCenterY - plateD / 2 + 14],
        [plateW / 2 - 14, plateCenterY + plateD / 2 - 14],
        [-plateW / 2 + 14, plateCenterY + plateD / 2 - 14],
      ];
      for (const [cx, cy] of corners) {
        const leg = new THREE.Mesh(legGeo, legMat);
        leg.position.copy(cadToThree(cx, cy, (zP - 4) / 2));
        this.platformGroup.add(leg);
      }
    }

    // 2. Exact Reachable C-Band Annulus at Z = Zplatform
    if (band.valid && band.rMax > band.rMin + 1) {
      const segs = 72;
      const shape = new THREE.Shape();
      // Build in XY plane (x = X_cad, y = Y_cad), then rotate to XZ Three.js plane
      const startAngle = isFull ? 0 : Math.PI / 2 - sweepRad;
      const endAngle = isFull ? Math.PI * 2 : Math.PI / 2 + sweepRad;

      shape.absarc(0, 0, band.rMax, startAngle, endAngle, false);
      if (isFull) {
        const hole = new THREE.Path();
        hole.absarc(0, 0, Math.max(1, band.rMin), 0, Math.PI * 2, true);
        shape.holes.push(hole);
      } else {
        shape.absarc(0, 0, Math.max(1, band.rMin), endAngle, startAngle, true);
        shape.closePath();
      }

      const bandGeo = new THREE.ShapeGeometry(shape, segs);
      bandGeo.rotateX(-Math.PI / 2); // Maps shape (x, y) -> Three (x, 0, -y) = exact cadToThree(x, y, 0)!
      const bandMat = new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const bandMesh = new THREE.Mesh(bandGeo, bandMat);
      bandMesh.position.y = zP + 0.4;
      bandMesh.renderOrder = 3;
      this.platformGroup.add(bandMesh);

      // Glowing inner & outer C-band arcs
      const arcMat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.9 });
      for (const r of [band.rMin, band.rMax]) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= segs; i++) {
          const a = startAngle + (i / segs) * (endAngle - startAngle);
          pts.push(cadToThree(Math.cos(a) * r, Math.sin(a) * r, zP + 0.7));
        }
        this.platformGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), arcMat));
      }
      if (!isFull) {
        for (const a of [startAngle, endAngle]) {
          const pts = [
            cadToThree(Math.cos(a) * band.rMin, Math.sin(a) * band.rMin, zP + 0.7),
            cadToThree(Math.cos(a) * band.rMax, Math.sin(a) * band.rMax, zP + 0.7),
          ];
          this.platformGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), arcMat));
        }
      }
    }

    // 3. Target Rectangular Work Area Overlay (e.g., 150 x 220 mm)
    const rectGroup = new THREE.Group();
    rectGroup.name = 'targetRectGroup';
    const hw = params.targetRectW / 2;
    const hd = params.targetRectD / 2;
    const cy = band.rectCenterY;
    const rectColor = band.rectFits ? 0x4ade80 : 0xf43f5e;

    const rectPts = [
      cadToThree(-hw, cy - hd, zP + 1.1),
      cadToThree(hw, cy - hd, zP + 1.1),
      cadToThree(hw, cy + hd, zP + 1.1),
      cadToThree(-hw, cy + hd, zP + 1.1),
      cadToThree(-hw, cy - hd, zP + 1.1),
    ];
    rectGroup.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(rectPts),
        new THREE.LineBasicMaterial({ color: rectColor })
      )
    );

    const rectFill = new THREE.Mesh(
      new THREE.PlaneGeometry(params.targetRectW, params.targetRectD),
      new THREE.MeshBasicMaterial({
        color: rectColor,
        transparent: true,
        opacity: band.rectFits ? 0.12 : 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    rectFill.rotation.x = -Math.PI / 2;
    rectFill.position.copy(cadToThree(0, cy, zP + 0.9));
    rectFill.renderOrder = 4;
    rectGroup.add(rectFill);

    // 4. Target 3D Work Cube Wireframe (W x D x targetBoxH rising from Zp to Zp + targetBoxH)
    const boxH = params.targetBoxH || 0;
    if (boxH > 4) {
      const zTop = zP + boxH;
      const topBand = analyzePlatformBand({ ...params, Zplatform: zTop }, boundary);
      const rOuterCorner = Math.hypot(hw, cy + hd);
      const rInnerEdge = Math.max(0, cy - hd);
      const topFits =
        topBand.valid && rInnerEdge >= topBand.rMin - 0.5 && rOuterCorner <= topBand.rMax + 0.5;
      const cubeColor = band.rectFits && topFits ? 0x4ade80 : 0xf43f5e;
      const topColor = topFits ? 0x38bdf8 : 0xf43f5e;

      const topPts = [
        cadToThree(-hw, cy - hd, zTop),
        cadToThree(hw, cy - hd, zTop),
        cadToThree(hw, cy + hd, zTop),
        cadToThree(-hw, cy + hd, zTop),
        cadToThree(-hw, cy - hd, zTop),
      ];
      rectGroup.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(topPts),
          new THREE.LineBasicMaterial({ color: topColor, transparent: true, opacity: 0.9 })
        )
      );

      // 4 vertical corner posts connecting bottom rect @ Zp to top rect @ Zp + targetBoxH
      const pillarPts = [
        cadToThree(-hw, cy - hd, zP + 1.1), cadToThree(-hw, cy - hd, zTop),
        cadToThree(hw, cy - hd, zP + 1.1), cadToThree(hw, cy - hd, zTop),
        cadToThree(hw, cy + hd, zP + 1.1), cadToThree(hw, cy + hd, zTop),
        cadToThree(-hw, cy + hd, zP + 1.1), cadToThree(-hw, cy + hd, zTop),
      ];
      rectGroup.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(pillarPts),
          new THREE.LineBasicMaterial({ color: cubeColor, transparent: true, opacity: 0.55 })
        )
      );

      // Subtle translucent top cap so 3D height is immediately legible from any orbit angle
      const topFill = new THREE.Mesh(
        new THREE.PlaneGeometry(params.targetRectW, params.targetRectD),
        new THREE.MeshBasicMaterial({
          color: topColor,
          transparent: true,
          opacity: topFits ? 0.055 : 0.09,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      topFill.rotation.x = -Math.PI / 2;
      topFill.position.copy(cadToThree(0, cy, zTop));
      topFill.renderOrder = 4;
      rectGroup.add(topFill);
    }

    rectGroup.visible = this.overlays.showTargetRect;
    this.platformGroup.add(rectGroup);
    this.platformGroup.visible = this.overlays.showPlatform;

    // Sync exact raised platform bounds into the 3D physics sandbox
    this.sandbox.setSurfaceBounds({
      enabled: zP > 2,
      minX: -plateW / 2,
      maxX: plateW / 2,
      minY: plateCenterY - plateD / 2,
      maxY: plateCenterY + plateD / 2,
      zTop: zP,
      baseRadius: 72,
      baseHeight: params.H,
    });
  }

  // Public Work-Field Physics Sandbox Controls
  public spawnProp(shape: PropShape, sizeMm: number): PhysicsPropInfo {
    return this.sandbox.spawnProp(shape, sizeMm);
  }

  public setSelectedPropSize(sizeMm: number) {
    this.sandbox.setSelectedSize(sizeMm);
  }

  public dropAllProps() {
    this.sandbox.dropAllFromHeight();
  }

  public setPropsPhysicsPaused(paused: boolean) {
    this.sandbox.setPhysicsPaused(paused);
  }

  public deleteSelectedProp() {
    this.sandbox.deleteSelected();
  }

  public clearAllProps() {
    this.sandbox.clearAll();
  }

  private rebuildPlaneGuide() {
    this.clearGroup(this.planeGuideGroup);
    if (!this.params) return;

    if (this.dragMode === 'planeRZ') {
      // Translucent vertical R-Z constraint grid inside planeGuideGroup (rotated by -yaw)
      const grid = new THREE.GridHelper(480, 24, 0x22d3ee, 0x164e63);
      grid.rotation.z = Math.PI / 2;
      grid.position.set(0, 180, -140);
      const mats = Array.isArray(grid.material) ? grid.material : [grid.material];
      mats.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.24;
      });
      this.planeGuideGroup.add(grid);
    } else if (this.dragMode === 'planeZ' && this.fk) {
      // Subtle translucent horizontal plane ring at locked Z
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(40, 320, 64),
        new THREE.MeshBasicMaterial({
          color: 0xa78bfa,
          transparent: true,
          opacity: 0.08,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = this.fk.tip.z;
      this.planeGuideGroup.add(ring);
    }
  }

  private refreshGizmoVisibility() {
    const show = this.overlays.showGizmoAxes;
    this.axisHandles.x.group.visible = show && (this.dragMode === 'free3d' || this.dragMode === 'planePlatform' || this.dragMode === 'planeZ');
    this.axisHandles.y.group.visible = show && (this.dragMode === 'free3d' || this.dragMode === 'planePlatform' || this.dragMode === 'planeZ');
    this.axisHandles.z.group.visible = show && (this.dragMode === 'free3d' || this.dragMode === 'planeRZ');
    this.axisHandles.r.group.visible = show && this.dragMode === 'planeRZ';
  }

  // ============================================================================
  // Pointer Picking & Smooth Tip Dragging (3D + 2D Constrained)
  // ============================================================================

  private updatePointerNDC(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
  }

  private pickHandle(): 'orb' | 'x' | 'y' | 'z' | 'r' | null {
    const targets: THREE.Object3D[] = [this.tipHitSphere];
    for (const k of ['x', 'y', 'z', 'r'] as const) {
      if (this.axisHandles[k].group.visible) {
        targets.push(this.axisHandles[k].hit);
      }
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    // Prefer center orb if both orb and axis overlap near origin
    const orbHit = hits.find((h) => h.object.userData.handle === 'orb');
    if (orbHit && orbHit.distance <= hits[0].distance + 12) return 'orb';
    return hits[0].object.userData.handle;
  }

  private closestParamOnAxis(ray: THREE.Ray, origin: THREE.Vector3, dir: THREE.Vector3): number {
    // Closest point on line (origin + t * dir) to ray (ray.origin + s * ray.direction)
    const w0 = new THREE.Vector3().subVectors(origin, ray.origin);
    const a = dir.dot(dir);
    const b = dir.dot(ray.direction);
    const c = ray.direction.dot(ray.direction);
    const d = dir.dot(w0);
    const e = ray.direction.dot(w0);
    const denom = a * c - b * b;
    if (Math.abs(denom) < 1e-6) return 0;
    return (b * e - c * d) / denom;
  }

  private bindPointerEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || !this.fk) return;
      this.updatePointerNDC(e);
      const handle = this.pickHandle();

      // If no robot tip handle hit, check blue Z-lift arrow on selected object first, then object bodies!
      if (!handle) {
        const zTarget = this.sandbox.getZHandleHitTarget();
        const zHits = zTarget ? this.raycaster.intersectObject(zTarget, false) : [];
        if (zHits.length > 0 && this.sandbox.getSelectedId() !== null) {
          const propId = this.sandbox.getSelectedId()!;
          const startPos = this.sandbox.beginDrag(propId);
          if (startPos) {
            this.activePropId = propId;
            this.activePropDragZ = true;
            this.propDragWasShift = false;
            this.propDragStartPos.copy(startPos);
            this.propDragStartZParam = this.closestParamOnAxis(this.raycaster.ray, startPos, new THREE.Vector3(0, 1, 0));
            // Camera-facing vertical plane: lets you lift up in Z AND carry the object around in mid-air simultaneously!
            const camDir = new THREE.Vector3();
            this.camera.getWorldDirection(camDir);
            camDir.y = 0;
            if (camDir.lengthSq() > 0.02) {
              camDir.normalize().negate();
              this.propDragPlane.setFromNormalAndCoplanarPoint(camDir, startPos);
            } else {
              this.propDragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1), startPos);
            }
            const hitPt = new THREE.Vector3();
            if (this.raycaster.ray.intersectPlane(this.propDragPlane, hitPt)) {
              this.propDragOffset.subVectors(startPos, hitPt);
            } else {
              this.propDragOffset.set(0, 0, 0);
            }
            this.lastPropDragTime = performance.now();
            this.camAnim = null;
            this.controls.enabled = false;
            dom.setPointerCapture(e.pointerId);
            dom.style.cursor = 'move';
            this.sandbox.setZHandleHovered(true);
            return;
          }
        }

        const propHits = this.raycaster.intersectObjects(this.sandbox.getHitTargets(), false);
        if (propHits.length > 0) {
          const propId = propHits[0].object.userData.propId as number;
          const startPos = this.sandbox.beginDrag(propId);
          if (startPos) {
            this.activePropId = propId;
            this.activePropDragZ = false;
            this.propDragWasShift = e.shiftKey;
            this.propDragStartPos.copy(startPos);
            this.propDragStartZParam = this.closestParamOnAxis(this.raycaster.ray, startPos, new THREE.Vector3(0, 1, 0));
            this.lastPropDragTime = performance.now();
            this.camAnim = null;
            this.controls.enabled = false;
            dom.setPointerCapture(e.pointerId);
            dom.style.cursor = e.shiftKey ? 'ns-resize' : 'grabbing';
            const liftPos = startPos.clone();
            liftPos.y += 4;
            this.propDragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), liftPos);
            const hitPt = new THREE.Vector3();
            if (this.raycaster.ray.intersectPlane(this.propDragPlane, hitPt)) {
              this.propDragOffset.subVectors(liftPos, hitPt);
            } else {
              this.propDragOffset.set(0, 0, 0);
            }
          }
        }
        return;
      }

      this.isDragging = true;
      this.activeHandle = handle;
      this.camAnim = null;
      this.controls.enabled = false;
      dom.setPointerCapture(e.pointerId);
      dom.style.cursor = 'grabbing';
      this.callbacks.onDragStateChange(true);

      const tipThree = cadToThree(this.fk.tip.x, this.fk.tip.y, this.fk.tip.z);
      this.dragStartTip.copy(tipThree);
      this.dragLockedYaw = this.fk.joints.yaw;
      this.dragLockedZ = this.fk.tip.z;

      if (handle === 'orb') {
        if (this.dragMode === 'planeRZ') {
          const normal = cadToThree(Math.cos(this.dragLockedYaw), -Math.sin(this.dragLockedYaw), 0).normalize();
          this.dragPlane.setFromNormalAndCoplanarPoint(normal, tipThree);
        } else if (this.dragMode === 'planePlatform') {
          const pt = new THREE.Vector3(tipThree.x, this.params.Zplatform, tipThree.z);
          this.dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), pt);
        } else if (this.dragMode === 'planeZ') {
          this.dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), tipThree);
        } else {
          // Free 3D: camera-aligned plane through tip (Shift switches to vertical Z axis)
          const camDir = new THREE.Vector3();
          this.camera.getWorldDirection(camDir);
          this.dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), tipThree);
        }

        const hitPt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.dragPlane, hitPt)) {
          this.dragOffset.subVectors(tipThree, hitPt);
        } else {
          this.dragOffset.set(0, 0, 0);
        }
      } else {
        // Pure axis drag
        this.dragAxisOrigin.copy(tipThree);
        if (handle === 'x') this.dragAxisDir.copy(cadToThree(1, 0, 0));
        else if (handle === 'y') this.dragAxisDir.copy(cadToThree(0, 1, 0));
        else if (handle === 'z') this.dragAxisDir.copy(cadToThree(0, 0, 1));
        else if (handle === 'r') {
          this.dragAxisDir.copy(cadToThree(Math.sin(this.dragLockedYaw), Math.cos(this.dragLockedYaw), 0)).normalize();
        }
        this.dragStartParam = this.closestParamOnAxis(this.raycaster.ray, this.dragAxisOrigin, this.dragAxisDir);
      }
    });

    dom.addEventListener('pointermove', (e: PointerEvent) => {
      this.updatePointerNDC(e);

      // Dragging a physical work-field object:
      // - Blue Z↑ arrow: free vertical camera-plane lift + mid-air carry!
      // - Object body: horizontal X–Y glide (hold Shift or scroll wheel to lift/lower Z while carrying!)
      if (this.activePropId !== null) {
        const now = performance.now();
        const dtSec = Math.max(0.004, (now - this.lastPropDragTime) / 1000);
        this.lastPropDragTime = now;
        const target = new THREE.Vector3();

        if (this.activePropDragZ) {
          const hitPt = new THREE.Vector3();
          if (this.raycaster.ray.intersectPlane(this.propDragPlane, hitPt)) {
            target.copy(hitPt).add(this.propDragOffset);
          } else {
            const currParam = this.closestParamOnAxis(this.raycaster.ray, this.propDragStartPos, new THREE.Vector3(0, 1, 0));
            target.copy(this.propDragStartPos).addScaledVector(new THREE.Vector3(0, 1, 0), currParam - this.propDragStartZParam);
          }
          dom.style.cursor = 'move';
        } else {
          // Smoothly re-anchor when toggling Shift mid-drag so the object never jumps!
          if (e.shiftKey !== this.propDragWasShift) {
            this.propDragWasShift = e.shiftKey;
            const currPos = this.sandbox.getPropPosition(this.activePropId);
            if (currPos) {
              this.propDragStartPos.copy(currPos);
              this.propDragStartZParam = this.closestParamOnAxis(this.raycaster.ray, currPos, new THREE.Vector3(0, 1, 0));
              this.propDragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), currPos);
              const hitPt = new THREE.Vector3();
              if (this.raycaster.ray.intersectPlane(this.propDragPlane, hitPt)) {
                this.propDragOffset.subVectors(currPos, hitPt);
              }
            }
          }

          if (e.shiftKey) {
            const currParam = this.closestParamOnAxis(this.raycaster.ray, this.propDragStartPos, new THREE.Vector3(0, 1, 0));
            const deltaZ = currParam - this.propDragStartZParam;
            target.copy(this.propDragStartPos).addScaledVector(new THREE.Vector3(0, 1, 0), deltaZ);
            dom.style.cursor = 'ns-resize';
          } else {
            const hitPt = new THREE.Vector3();
            if (!this.raycaster.ray.intersectPlane(this.propDragPlane, hitPt)) return;
            target.copy(hitPt).add(this.propDragOffset);
            dom.style.cursor = 'grabbing';
          }
        }
        this.sandbox.updateDragPosition(this.activePropId, target, dtSec);
        return;
      }

      if (!this.isDragging) {
        const h = this.pickHandle();
        if (h !== this.hoveredHandle) {
          this.hoveredHandle = h;
          this.updateHoverHighlight();
        }
        if (h) {
          this.sandbox.setZHandleHovered(false);
          dom.style.cursor = 'grab';
        } else {
          const zTarget = this.sandbox.getZHandleHitTarget();
          const zHover = zTarget ? this.raycaster.intersectObject(zTarget, false).length > 0 : false;
          this.sandbox.setZHandleHovered(zHover);
          if (zHover) {
            dom.style.cursor = 'ns-resize';
          } else {
            const propHover = this.raycaster.intersectObjects(this.sandbox.getHitTargets(), false).length > 0;
            dom.style.cursor = propHover ? 'grab' : '';
          }
        }
        return;
      }

      let targetThree = new THREE.Vector3();

      if (this.activeHandle === 'orb') {
        if (this.dragMode === 'free3d' && e.shiftKey) {
          // Shift-drag in Free 3D moves purely vertically along Z
          const t = this.closestParamOnAxis(this.raycaster.ray, this.dragStartTip, new THREE.Vector3(0, 1, 0));
          targetThree.copy(this.dragStartTip).addScaledVector(new THREE.Vector3(0, 1, 0), t);
        } else {
          const hitPt = new THREE.Vector3();
          if (!this.raycaster.ray.intersectPlane(this.dragPlane, hitPt)) return;
          targetThree.copy(hitPt).add(this.dragOffset);
        }
      } else {
        const currParam = this.closestParamOnAxis(this.raycaster.ray, this.dragAxisOrigin, this.dragAxisDir);
        const delta = currParam - this.dragStartParam;
        targetThree.copy(this.dragStartTip).addScaledVector(this.dragAxisDir, delta);
      }

      const targetCad = threeToCad(targetThree);

      if (this.dragMode === 'planePlatform') {
        targetCad.z = this.params.Zplatform;
      } else if (this.dragMode === 'planeZ') {
        targetCad.z = this.dragLockedZ;
      }

      const lockedYaw = this.dragMode === 'planeRZ' ? this.dragLockedYaw : undefined;
      this.callbacks.onTipDrag(targetCad, lockedYaw);
    });

    const endDrag = (e: PointerEvent) => {
      if (this.activePropId !== null) {
        this.sandbox.endDrag(this.activePropId);
        this.activePropId = null;
        this.activePropDragZ = false;
        this.sandbox.setZHandleHovered(false);
        this.controls.enabled = true;
        try {
          dom.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore if not captured
        }
        dom.style.cursor = '';
        return;
      }
      if (!this.isDragging) return;
      this.isDragging = false;
      this.activeHandle = null;
      this.controls.enabled = true;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      dom.style.cursor = this.hoveredHandle ? 'grab' : '';
      this.ghostGroup.visible = false;
      this.callbacks.onDragStateChange(false);
    };

    dom.addEventListener('pointerup', endDrag);
    dom.addEventListener('pointercancel', endDrag);

    // Mouse wheel while dragging an object body smoothly raises/lowers its Z height as you move it around!
    dom.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (this.activePropId === null) return;
        e.preventDefault();
        const currPos = this.sandbox.getPropPosition(this.activePropId);
        if (!currPos) return;
        const stepZ = e.deltaY < 0 ? 12 : -12;
        const nextPos = currPos.clone();
        nextPos.y += stepZ;
        this.sandbox.updateDragPosition(this.activePropId, nextPos, 0.016);
        const updated = this.sandbox.getPropPosition(this.activePropId);
        if (updated && !this.activePropDragZ) {
          this.propDragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), updated);
          const hitPt = new THREE.Vector3();
          if (this.raycaster.ray.intersectPlane(this.propDragPlane, hitPt)) {
            this.propDragOffset.subVectors(updated, hitPt);
          }
        }
      },
      { passive: false }
    );
  }

  private updateHoverHighlight() {
    const orbActive = this.hoveredHandle === 'orb' || this.activeHandle === 'orb';
    this.matTipOrb.emissiveIntensity = orbActive ? 1.1 : 0.55;
    this.tipOrb.scale.setScalar(orbActive ? 1.18 : 1.0);
    this.matTipHalo.opacity = orbActive ? 1.0 : 0.68;

    for (const k of ['x', 'y', 'z', 'r'] as const) {
      const active = this.hoveredHandle === k || this.activeHandle === k;
      this.axisHandles[k].mat.emissiveIntensity = active ? 1.1 : 0.35;
      this.axisHandles[k].group.scale.setScalar(active ? 1.16 : 1.0);
    }
  }

  private handleResize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private animate = () => {
    this.animFrameId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const frameDtSec = Math.min(0.033, Math.max(0.001, (now - this.lastAnimTime) / 1000));
    this.lastAnimTime = now;

    if (this.camAnim) {
      this.camAnim.t = Math.min(1, this.camAnim.t + 0.065);
      const ease = 1 - Math.pow(1 - this.camAnim.t, 3);
      this.camera.position.lerpVectors(this.camAnim.startPos, this.camAnim.endPos, ease);
      this.controls.target.lerpVectors(this.camAnim.startTarget, this.camAnim.endTarget, ease);
      if (this.camAnim.t >= 1) this.camAnim = null;
    }

    // Step 240Hz Work-Field Physics Sandbox with live robot arm capsule colliders & velocities!
    if (this.fk && this.sandbox.getCount() > 0) {
      const tipT = cadToThree(this.fk.tip.x, this.fk.tip.y, this.fk.tip.z);
      const wristT = cadToThree(this.fk.wrist.x, this.fk.wrist.y, this.fk.wrist.z);
      const elbowT = cadToThree(this.fk.elbow.x, this.fk.elbow.y, this.fk.elbow.z);
      const shoulderT = cadToThree(this.fk.shoulder.x, this.fk.shoulder.y, this.fk.shoulder.z);

      const invDt = 1 / frameDtSec;
      const tipVel = this.prevArmTipThree
        ? tipT.clone().sub(this.prevArmTipThree).multiplyScalar(invDt).clampLength(0, 1200)
        : new THREE.Vector3();
      const wristVel = this.prevArmWristThree
        ? wristT.clone().sub(this.prevArmWristThree).multiplyScalar(invDt).clampLength(0, 1200)
        : new THREE.Vector3();
      const elbowVel = this.prevArmElbowThree
        ? elbowT.clone().sub(this.prevArmElbowThree).multiplyScalar(invDt).clampLength(0, 1200)
        : new THREE.Vector3();

      this.prevArmTipThree = tipT.clone();
      this.prevArmWristThree = wristT.clone();
      this.prevArmElbowThree = elbowT.clone();

      const armSegments: ArmColliderSegment[] = [
        { a: tipT, b: new THREE.Vector3(tipT.x, wristT.y, tipT.z), radius: 9, vel: tipVel },
        { a: wristT, b: new THREE.Vector3(tipT.x, wristT.y, tipT.z), radius: 11, vel: wristVel },
        { a: elbowT, b: wristT, radius: 10, vel: wristVel.clone().add(elbowVel).multiplyScalar(0.5) },
        { a: shoulderT, b: elbowT, radius: 13, vel: elbowVel.clone().multiplyScalar(0.5) },
      ];
      this.sandbox.step(frameDtSec, armSegments);
    } else if (this.fk) {
      this.prevArmTipThree = cadToThree(this.fk.tip.x, this.fk.tip.y, this.fk.tip.z);
      this.prevArmWristThree = cadToThree(this.fk.wrist.x, this.fk.wrist.y, this.fk.wrist.z);
      this.prevArmElbowThree = cadToThree(this.fk.elbow.x, this.fk.elbow.y, this.fk.elbow.z);
    }

    // Billboard tip halo toward camera
    this.tipHalo.quaternion.copy(this.camera.quaternion);

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    cancelAnimationFrame(this.animFrameId);
    this.resizeObserver.disconnect();
    this.renderer.dispose();
  }
}
