import * as THREE from 'three';

export type PropShape = 'ball' | 'cube' | 'cylinder';

export interface PlatformSurfaceBounds {
  enabled: boolean;
  minX: number; // CAD X
  maxX: number;
  minY: number; // CAD Y (forward = -Z_three)
  maxY: number;
  zTop: number; // CAD Z (up = +Y_three)
  baseRadius: number;
  baseHeight: number;
}

export interface ArmColliderSegment {
  a: THREE.Vector3; // Three.js world space
  b: THREE.Vector3;
  radius: number;
  vel: THREE.Vector3; // Three.js world velocity (mm/s)
}

export interface PhysicsPropInfo {
  id: number;
  shape: PropShape;
  sizeMm: number;
}

interface RigidProp {
  id: number;
  shape: PropShape;
  sizeMm: number;
  mass: number;
  restitution: number;
  linearFriction: number;
  pos: THREE.Vector3; // Three.js world space (X right, Y up, Z = -Y_cad)
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  quat: THREE.Quaternion;
  mesh: THREE.Group;
  shadow: THREE.Mesh;
  hitMesh: THREE.Mesh;
  grounded: boolean;
}

// Unit geometries shared across all instances (scaled smoothly by sizeMm!)
function createHollowTubeGeometry(): THREE.BufferGeometry {
  // Unit OD = 1.0 (R=0.5), ID = 0.62 (r=0.31), Height = 1.35 (Y in [-0.675, +0.675])
  const rOut = 0.5;
  const rIn = 0.31;
  const hh = 0.675;
  const b = 0.035; // subtle machined chamfer
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rIn + b, -hh),
    new THREE.Vector2(rOut - b, -hh),
    new THREE.Vector2(rOut, -hh + b),
    new THREE.Vector2(rOut, hh - b),
    new THREE.Vector2(rOut - b, hh),
    new THREE.Vector2(rIn + b, hh),
    new THREE.Vector2(rIn, hh - b),
    new THREE.Vector2(rIn, -hh + b),
    new THREE.Vector2(rIn + b, -hh),
  ];
  return new THREE.LatheGeometry(pts, 32);
}

export class PhysicsSandbox {
  public readonly rootGroup = new THREE.Group();
  private props: RigidProp[] = [];
  private nextId = 1;
  private selectedId: number | null = null;
  private draggedId: number | null = null;
  private dragExcludedStackIds = new Set<number>();

  private surface: PlatformSurfaceBounds = {
    enabled: true,
    minX: -170,
    maxX: 170,
    minY: 60,
    maxY: 340,
    zTop: 25,
    baseRadius: 72,
    baseHeight: 65,
  };

  // Shared geometries & materials
  private ballGeo = new THREE.SphereGeometry(0.5, 28, 22);
  private ballBandGeo = new THREE.TorusGeometry(0.502, 0.016, 8, 32);
  private cubeGeo = new THREE.BoxGeometry(1, 1, 1);
  private cubeEdgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
  private tubeGeo = createHollowTubeGeometry();
  private shadowGeo = new THREE.CircleGeometry(0.58, 24);
  private selectRingGeo = new THREE.RingGeometry(0.62, 0.72, 32);

  private matSteelBall = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.94,
    roughness: 0.12,
  });
  private matSteelBand = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    metalness: 0.6,
    roughness: 0.3,
  });
  private matCube = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    metalness: 0.32,
    roughness: 0.38,
  });
  private matCubeEdges = new THREE.LineBasicMaterial({
    color: 0xffedd5,
    transparent: true,
    opacity: 0.45,
  });
  private matTube = new THREE.MeshStandardMaterial({
    color: 0x14b8a6,
    metalness: 0.76,
    roughness: 0.24,
  });
  private matShadow = new THREE.MeshBasicMaterial({
    color: 0x020617,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });

  private selectRing: THREE.Mesh;
  private zHandleGroup = new THREE.Group();
  private zHandleHit!: THREE.Mesh;
  private zHandleShaftMat!: THREE.MeshStandardMaterial;
  private physicsPaused = false;

  private onSelectionChange?: (info: PhysicsPropInfo | null, count: number) => void;

  constructor(onSelectionChange?: (info: PhysicsPropInfo | null, count: number) => void) {
    this.onSelectionChange = onSelectionChange;
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.selectRingGeo.rotateX(-Math.PI / 2);

    this.selectRing = new THREE.Mesh(
      this.selectRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.selectRing.visible = false;
    this.selectRing.renderOrder = 8;
    this.rootGroup.add(this.selectRing);

    // Direct 3D Blue Z-Up Drag Arrow on top of the selected object so moving in Z is 1 click!
    this.zHandleShaftMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.5,
      roughness: 0.3,
    });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 26, 12), this.zHandleShaftMat);
    shaft.position.y = 13;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(4.6, 11, 16), this.zHandleShaftMat);
    cone.position.y = 30;
    this.zHandleHit = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 8.5, 42, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.zHandleHit.position.y = 20;
    this.zHandleHit.userData.propZHandle = true;
    this.zHandleGroup.add(shaft, cone, this.zHandleHit);
    this.zHandleGroup.visible = false;
    this.rootGroup.add(this.zHandleGroup);
  }

  public setPhysicsPaused(paused: boolean) {
    this.physicsPaused = paused;
    if (!paused) {
      for (const p of this.props) {
        p.grounded = false;
      }
    }
  }

  public getZHandleHitTarget(): THREE.Object3D | null {
    return this.zHandleGroup.visible ? this.zHandleHit : null;
  }

  public getSelectedId(): number | null {
    return this.selectedId;
  }

  public getPropPosition(id: number): THREE.Vector3 | null {
    const p = this.props.find((o) => o.id === id);
    return p ? p.pos.clone() : null;
  }

  public setZHandleHovered(hovered: boolean) {
    this.zHandleShaftMat.emissiveIntensity = hovered ? 1.15 : 0.5;
    this.zHandleGroup.scale.setScalar(hovered ? 1.18 : 1.0);
  }

  public setSurfaceBounds(bounds: PlatformSurfaceBounds) {
    const prevZ = this.surface.zTop;
    this.surface = { ...bounds };
    // Wake objects gently if platform height changed
    if (Math.abs(bounds.zTop - prevZ) > 0.2) {
      for (const p of this.props) {
        p.grounded = false;
        const surfY = this.getFloorYAt(p.pos.x, p.pos.z);
        const halfH = this.getHalfHeight(p);
        if (p.pos.y < surfY + halfH) {
          p.pos.y = surfY + halfH;
          if (p.vel.y < 0) p.vel.y = 0;
        }
      }
    }
  }

  public getFloorYAt(threeX: number, threeZ: number): number {
    if (!this.surface.enabled) return 0;
    const cadY = -threeZ;
    if (
      threeX >= this.surface.minX &&
      threeX <= this.surface.maxX &&
      cadY >= this.surface.minY &&
      cadY <= this.surface.maxY
    ) {
      return this.surface.zTop;
    }
    return 0;
  }

  private getHalfWidth(p: RigidProp): number {
    return p.sizeMm * 0.5;
  }

  private getHalfHeight(p: RigidProp): number {
    if (p.shape === 'cylinder') return p.sizeMm * 0.675;
    return p.sizeMm * 0.5;
  }

  private getBoundingRadius(p: RigidProp): number {
    if (p.shape === 'cube') return p.sizeMm * 0.56;
    if (p.shape === 'cylinder') return p.sizeMm * 0.52;
    return p.sizeMm * 0.5;
  }

  /** Highest support surface directly underneath (x, z) — platform/desk OR top face of another block/tube! */
  private getSupportYAt(threeX: number, threeZ: number, curY: number, excludeId: number, selfHalfH: number): number {
    let supportY = this.getFloorYAt(threeX, threeZ);
    for (const other of this.props) {
      if (other.id === excludeId || other.shape === 'ball') continue;
      const hw = this.getHalfWidth(other);
      const topY = other.pos.y + this.getHalfHeight(other);
      if (
        Math.abs(threeX - other.pos.x) <= hw * 0.96 &&
        Math.abs(threeZ - other.pos.z) <= hw * 0.96 &&
        curY >= topY + selfHalfH - 12 &&
        topY > supportY
      ) {
        supportY = topY;
      }
    }
    return supportY;
  }

  private computeMass(shape: PropShape, sizeMm: number): number {
    const s = sizeMm / 26;
    const density = shape === 'ball' ? 7.85 : shape === 'cylinder' ? 2.7 : 1.4; // Steel vs Aluminum tube vs PETG/Delrin block
    return Math.max(0.05, density * s * s * s);
  }

  public spawnProp(
    shape: PropShape,
    sizeMm: number,
    cadPos?: { x: number; y: number; z?: number }
  ): PhysicsPropInfo {
    const id = this.nextId++;
    const clampedSize = Math.max(12, Math.min(80, sizeMm));

    // Pick a clean non-overlapping spawn spot inside the work platform
    const idx = this.props.length;
    const defaultX = cadPos?.x ?? (((idx % 5) - 2) * 44 + (Math.random() - 0.5) * 14);
    const midY = this.surface.enabled ? (this.surface.minY + this.surface.maxY) * 0.48 : 195;
    const defaultY = cadPos?.y ?? (midY + (Math.floor(idx / 5) % 3 - 1) * 42);
    const floorY = this.getFloorYAt(defaultX, -defaultY);
    // Drop from ~90 mm height so steel balls immediately show their crisp bounce!
    const dropZ = cadPos?.z ?? floorY + clampedSize * 0.6 + (shape === 'ball' ? 95 : 55);

    const meshGroup = new THREE.Group();
    let hitMesh: THREE.Mesh;

    if (shape === 'ball') {
      const sphere = new THREE.Mesh(this.ballGeo, this.matSteelBall);
      sphere.castShadow = true;
      sphere.receiveShadow = true;
      const band1 = new THREE.Mesh(this.ballBandGeo, this.matSteelBand);
      const band2 = new THREE.Mesh(this.ballBandGeo, this.matSteelBand);
      band2.rotation.y = Math.PI / 2;
      meshGroup.add(sphere, band1, band2);
      hitMesh = sphere;
    } else if (shape === 'cube') {
      const box = new THREE.Mesh(this.cubeGeo, this.matCube);
      box.castShadow = true;
      box.receiveShadow = true;
      const edges = new THREE.LineSegments(this.cubeEdgesGeo, this.matCubeEdges);
      meshGroup.add(box, edges);
      hitMesh = box;
    } else {
      const tube = new THREE.Mesh(this.tubeGeo, this.matTube);
      tube.castShadow = true;
      tube.receiveShadow = true;
      meshGroup.add(tube);
      hitMesh = tube;
    }

    hitMesh.userData.propId = id;
    meshGroup.scale.setScalar(clampedSize);

    const shadow = new THREE.Mesh(this.shadowGeo, this.matShadow.clone());
    shadow.renderOrder = 5;

    const prop: RigidProp = {
      id,
      shape,
      sizeMm: clampedSize,
      mass: this.computeMass(shape, clampedSize),
      // Steel ball bounces lively like hardened chrome bearing steel on aluminum/acrylic (e = 0.78)!
      restitution: shape === 'ball' ? 0.78 : shape === 'cylinder' ? 0.38 : 0.26,
      linearFriction: shape === 'ball' ? 0.993 : shape === 'cylinder' ? 0.88 : 0.82,
      pos: new THREE.Vector3(defaultX, dropZ, -defaultY),
      vel: new THREE.Vector3((Math.random() - 0.5) * 18, 0, (Math.random() - 0.5) * 18),
      angVel: new THREE.Vector3(
        shape === 'cube' ? (Math.random() - 0.5) * 2.2 : 0,
        (Math.random() - 0.5) * 1.4,
        shape === 'cube' ? (Math.random() - 0.5) * 2.2 : 0
      ),
      quat: new THREE.Quaternion(),
      mesh: meshGroup,
      shadow,
      hitMesh,
      grounded: false,
    };

    if (shape === 'cube') {
      // Slight initial tilt so dropped cube bounces onto a corner and settles flat!
      prop.quat.setFromEuler(new THREE.Euler(0.18, Math.random() * 1.2, -0.15));
    }

    this.props.push(prop);
    this.rootGroup.add(meshGroup, shadow);
    this.syncPropVisual(prop);
    this.selectProp(id);

    return { id: prop.id, shape: prop.shape, sizeMm: prop.sizeMm };
  }

  public getHitTargets(): THREE.Object3D[] {
    return this.props.map((p) => p.hitMesh);
  }

  public getSelectedInfo(): PhysicsPropInfo | null {
    if (this.selectedId === null) return null;
    const p = this.props.find((o) => o.id === this.selectedId);
    return p ? { id: p.id, shape: p.shape, sizeMm: p.sizeMm } : null;
  }

  public getCount(): number {
    return this.props.length;
  }

  public selectProp(id: number | null) {
    this.selectedId = id;
    this.updateSelectionRing();
    this.onSelectionChange?.(this.getSelectedInfo(), this.props.length);
  }

  public setSelectedSize(sizeMm: number) {
    if (this.selectedId === null) return;
    const p = this.props.find((o) => o.id === this.selectedId);
    if (!p) return;
    const nextSize = Math.max(12, Math.min(80, sizeMm));
    p.sizeMm = nextSize;
    p.mass = this.computeMass(p.shape, nextSize);
    p.mesh.scale.setScalar(nextSize);
    const floorY = this.getFloorYAt(p.pos.x, p.pos.z);
    const halfH = this.getHalfHeight(p);
    if (p.pos.y < floorY + halfH) p.pos.y = floorY + halfH;
    p.grounded = false;
    this.syncPropVisual(p);
    this.updateSelectionRing();
    this.onSelectionChange?.({ id: p.id, shape: p.shape, sizeMm: p.sizeMm }, this.props.length);
  }

  public dropAllFromHeight() {
    for (const p of this.props) {
      const floorY = this.getFloorYAt(p.pos.x, p.pos.z);
      p.pos.y = floorY + this.getHalfHeight(p) + (p.shape === 'ball' ? 110 : 70);
      p.vel.set((Math.random() - 0.5) * 25, 0, (Math.random() - 0.5) * 25);
      p.grounded = false;
      if (p.shape === 'cube') {
        p.angVel.set((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 4);
      }
      this.syncPropVisual(p);
    }
  }

  public deleteSelected() {
    if (this.selectedId === null) return;
    const idx = this.props.findIndex((p) => p.id === this.selectedId);
    if (idx === -1) return;
    const [removed] = this.props.splice(idx, 1);
    this.rootGroup.remove(removed.mesh, removed.shadow);
    (removed.shadow.material as THREE.Material).dispose();
    const nextSel = this.props.length > 0 ? this.props[this.props.length - 1].id : null;
    this.selectProp(nextSel);
  }

  public clearAll() {
    for (const p of this.props) {
      this.rootGroup.remove(p.mesh, p.shadow);
      (p.shadow.material as THREE.Material).dispose();
    }
    this.props = [];
    this.draggedId = null;
    this.selectProp(null);
  }

  public beginDrag(id: number): THREE.Vector3 | null {
    const p = this.props.find((o) => o.id === id);
    if (!p) return null;
    this.draggedId = id;
    this.selectProp(id);
    p.vel.set(0, 0, 0);
    p.angVel.set(0, 0, 0);
    p.grounded = false;

    // Exclude self and any blocks currently resting above self so pulling out a bottom block lets the tower drop!
    this.dragExcludedStackIds.clear();
    this.dragExcludedStackIds.add(id);
    let added = true;
    while (added) {
      added = false;
      for (const other of this.props) {
        if (this.dragExcludedStackIds.has(other.id)) continue;
        for (const baseId of this.dragExcludedStackIds) {
          const base = this.props.find((o) => o.id === baseId);
          if (!base) continue;
          const maxSpan = this.getHalfWidth(base) + this.getHalfWidth(other);
          if (
            other.pos.y > base.pos.y + this.getHalfHeight(base) * 0.5 &&
            Math.abs(other.pos.x - base.pos.x) <= maxSpan &&
            Math.abs(other.pos.z - base.pos.z) <= maxSpan
          ) {
            this.dragExcludedStackIds.add(other.id);
            added = true;
            break;
          }
        }
      }
    }

    return p.pos.clone();
  }

  public updateDragPosition(id: number, targetThree: THREE.Vector3, dtSec: number) {
    const p = this.props.find((o) => o.id === id);
    if (!p) return;
    // Clamp gently inside workbench extents & auto-climb onto any lower Cube/Tube for effortless mouse stacking!
    let clampedX = Math.max(-420, Math.min(420, targetThree.x));
    let clampedZ = Math.max(-440, Math.min(360, targetThree.z));
    const halfH = this.getHalfHeight(p);
    const halfW = this.getHalfWidth(p);

    // Find the highest stackable Cube/Tube footprint underneath the dragged position
    let bestStack: RigidProp | null = null;
    let bestStackTopY = -Infinity;
    for (const other of this.props) {
      if (this.dragExcludedStackIds.has(other.id) || other.shape === 'ball') continue;
      const hwOther = this.getHalfWidth(other);
      const topY = other.pos.y + this.getHalfHeight(other);
      const reach = hwOther + (p.shape === 'ball' ? halfW * 0.3 : halfW * 0.45);
      if (
        Math.abs(clampedX - other.pos.x) <= reach &&
        Math.abs(clampedZ - other.pos.z) <= reach &&
        topY > bestStackTopY
      ) {
        bestStack = other;
        bestStackTopY = topY;
      }
    }

    let supportY = this.getFloorYAt(clampedX, clampedZ);
    if (bestStack && bestStackTopY > supportY) {
      supportY = bestStackTopY;
      // Soft magnetic center alignment when dragging a Cube/Tube directly over another block's center!
      if (p.shape !== 'ball' && Math.hypot(clampedX - bestStack.pos.x, clampedZ - bestStack.pos.z) <= 8) {
        clampedX = bestStack.pos.x;
        clampedZ = bestStack.pos.z;
        const eul = new THREE.Euler().setFromQuaternion(p.quat, 'YXZ');
        const snapX = p.shape === 'cube' ? Math.round(eul.x / (Math.PI / 2)) * (Math.PI / 2) : 0;
        const snapZ = p.shape === 'cube' ? Math.round(eul.z / (Math.PI / 2)) * (Math.PI / 2) : 0;
        p.quat.setFromEuler(new THREE.Euler(snapX, eul.y, snapZ, 'YXZ'));
      }
    }

    const minY = supportY + halfH + 0.5;
    const clampedY = Math.max(minY, Math.min(340, targetThree.y));

    const prev = p.pos.clone();
    p.pos.set(clampedX, clampedY, clampedZ);
    if (dtSec > 0.002) {
      const invDt = 1 / dtSec;
      // Smooth velocity estimate so releasing can gently toss the steel ball!
      p.vel.lerp(
        new THREE.Vector3(
          THREE.MathUtils.clamp((p.pos.x - prev.x) * invDt, -700, 700),
          THREE.MathUtils.clamp((p.pos.y - prev.y) * invDt, -400, 500),
          THREE.MathUtils.clamp((p.pos.z - prev.z) * invDt, -700, 700)
        ),
        0.45
      );
    }
    this.syncPropVisual(p);
    this.updateSelectionRing();
  }

  public endDrag(id: number) {
    if (this.draggedId === id) {
      const p = this.props.find((o) => o.id === id);
      if (p && p.shape !== 'ball') {
        const halfH = this.getHalfHeight(p);
        const floorY = this.getFloorYAt(p.pos.x, p.pos.z);
        const supportY = this.getSupportYAt(p.pos.x, p.pos.z, p.pos.y, p.id, halfH);
        // Cancel accidental lateral mouse-release fling when setting a block onto a stack!
        if (supportY > floorY + 1 && p.pos.y - (supportY + halfH) < 35) {
          p.vel.set(0, Math.min(0, p.vel.y * 0.15), 0);
          p.angVel.set(0, 0, 0);
        }
      }
      this.draggedId = null;
      this.dragExcludedStackIds.clear();
    }
  }

  // ============================================================================
  // Sub-stepped Rigid-Body Physics Step (60Hz * 4 substeps = 240Hz)
  // ============================================================================
  public step(frameDtSec: number, armSegments: ArmColliderSegment[]) {
    if (this.props.length === 0) return;
    if (this.physicsPaused) {
      for (const p of this.props) this.syncPropVisual(p);
      this.updateSelectionRing();
      return;
    }

    const clampedDt = Math.min(0.033, Math.max(0.001, frameDtSec));
    const subSteps = 4;
    const dt = clampedDt / subSteps;
    const gravity = -9810; // mm/s^2 (real 9.81 m/s^2)
    // Bounce cutoff strictly above single-substep gravity impulse (9810 * 0.0083 = ~81 mm/s) so objects ALWAYS settle cleanly!
    const bounceVelThreshold = Math.max(155, Math.abs(gravity * dt) * 2.4);

    const tmpClosest = new THREE.Vector3();
    const tmpDelta = new THREE.Vector3();
    const tmpRelVel = new THREE.Vector3();
    const tmpAxis = new THREE.Vector3();
    const tmpQ = new THREE.Quaternion();

    for (let s = 0; s < subSteps; s++) {
      // 1. Integrate gravity & positions + Floor / Platform / Base collisions
      for (const p of this.props) {
        if (p.id === this.draggedId) continue;

        const halfH = this.getHalfHeight(p);
        const prevSupportY = this.getSupportYAt(p.pos.x, p.pos.z, p.pos.y, p.id, halfH);
        const wasSupported = p.grounded && Math.abs(p.pos.y - (prevSupportY + halfH)) < 1.2;

        if (!wasSupported) {
          p.vel.y += gravity * dt;
        }
        p.pos.addScaledVector(p.vel, dt);

        // Floor / Raised Work Platform collision
        const floorY = this.getFloorYAt(p.pos.x, p.pos.z);
        const minCenterY = floorY + halfH;

        if (p.pos.y <= minCenterY) {
          p.pos.y = minCenterY;

          if (!wasSupported && p.vel.y < -bounceVelThreshold) {
            // Crisp bounce! Steel ball keeps ~78% vertical speed per bounce until energy dissipates!
            p.vel.y = -p.vel.y * p.restitution;
            p.grounded = false;
            if (p.shape === 'cube' && Math.abs(p.vel.y) > 90) {
              p.angVel.x += (Math.random() - 0.5) * 0.7;
              p.angVel.z += (Math.random() - 0.5) * 0.7;
            }
          } else {
            p.vel.y = 0;
            p.grounded = true;
          }

          // Surface friction (rolling for ball, sliding for cube/tube)
          const fric = Math.pow(p.linearFriction, dt * 60);
          p.vel.x *= fric;
          p.vel.z *= fric;
          if (Math.hypot(p.vel.x, p.vel.z) < 4.5) {
            p.vel.x = 0;
            p.vel.z = 0;
          }
        } else if (!wasSupported) {
          p.grounded = false;
        }

        // Raised Platform Side-Wall collision (so objects on desk bounce off the platform riser edge!)
        if (this.surface.enabled && p.pos.y < this.surface.zTop + halfH - 2) {
          const rBound = this.getBoundingRadius(p);
          const cadY = -p.pos.z;
          const insideX = p.pos.x > this.surface.minX - rBound && p.pos.x < this.surface.maxX + rBound;
          const insideY = cadY > this.surface.minY - rBound && cadY < this.surface.maxY + rBound;
          if (insideX && insideY) {
            const dL = Math.abs(p.pos.x - (this.surface.minX - rBound));
            const dR = Math.abs(this.surface.maxX + rBound - p.pos.x);
            const dF = Math.abs(cadY - (this.surface.minY - rBound));
            const dB = Math.abs(this.surface.maxY + rBound - cadY);
            const m = Math.min(dL, dR, dF, dB);
            if (m === dL) { p.pos.x = this.surface.minX - rBound; p.vel.x = -Math.abs(p.vel.x) * p.restitution; }
            else if (m === dR) { p.pos.x = this.surface.maxX + rBound; p.vel.x = Math.abs(p.vel.x) * p.restitution; }
            else if (m === dF) { p.pos.z = -(this.surface.minY - rBound); p.vel.z = Math.abs(p.vel.z) * p.restitution; }
            else { p.pos.z = -(this.surface.maxY + rBound); p.vel.z = -Math.abs(p.vel.z) * p.restitution; }
          }
        }

        // Robot Base Turret Cylinder collision (balls bounce right off the robot base!)
        const rBase = this.surface.baseRadius + this.getBoundingRadius(p);
        const horizDist = Math.hypot(p.pos.x, p.pos.z);
        if (horizDist < rBase && p.pos.y < this.surface.baseHeight + halfH) {
          if (horizDist > 1e-4) {
            const nx = p.pos.x / horizDist;
            const nz = p.pos.z / horizDist;
            p.pos.x = nx * rBase;
            p.pos.z = nz * rBase;
            const vn = p.vel.x * nx + p.vel.z * nz;
            if (vn < 0) {
              const imp = -(1 + p.restitution) * vn;
              p.vel.x += nx * imp;
              p.vel.z += nz * imp;
            }
          }
        }

        // Soft outer workbench boundary (±450 mm) so balls never roll into oblivion
        const bound = 450;
        if (p.pos.x < -bound) { p.pos.x = -bound; p.vel.x = Math.abs(p.vel.x) * p.restitution; }
        else if (p.pos.x > bound) { p.pos.x = bound; p.vel.x = -Math.abs(p.vel.x) * p.restitution; }
        if (p.pos.z < -bound) { p.pos.z = -bound; p.vel.z = Math.abs(p.vel.z) * p.restitution; }
        else if (p.pos.z > bound) { p.pos.z = bound; p.vel.z = -Math.abs(p.vel.z) * p.restitution; }

        // Rotation update: true no-slip rolling for Steel Ball, damped tumble + face-settling for Cube/Tube!
        if (p.shape === 'ball') {
          const r = p.sizeMm * 0.5;
          if (p.grounded || Math.abs(p.pos.y - minCenterY) < 2) {
            // Rolling angular velocity: omega = (up x v) / r = (vz / r, 0, -vx / r)
            p.angVel.set(p.vel.z / r, p.angVel.y * 0.96, -p.vel.x / r);
          }
          const angSpeed = p.angVel.length();
          if (angSpeed > 1e-4) {
            tmpAxis.copy(p.angVel).divideScalar(angSpeed);
            tmpQ.setFromAxisAngle(tmpAxis, angSpeed * dt);
            p.quat.premultiply(tmpQ).normalize();
          }
        } else {
          const angSpeed = p.angVel.length();
          if (angSpeed > 1e-4) {
            tmpAxis.copy(p.angVel).divideScalar(angSpeed);
            tmpQ.setFromAxisAngle(tmpAxis, angSpeed * dt);
            p.quat.premultiply(tmpQ).normalize();
          }
          p.angVel.multiplyScalar(Math.pow(p.grounded ? 0.78 : 0.97, dt * 60));

          // Settle cubes & tubes flat upright on floor cleanly when grounded (zero endless wobble!)
          if (p.grounded) {
            if (p.angVel.length() < 0.15) p.angVel.set(0, 0, 0);
            const eul = new THREE.Euler().setFromQuaternion(p.quat, 'YXZ');
            const snapX = p.shape === 'cube' ? Math.round(eul.x / (Math.PI / 2)) * (Math.PI / 2) : 0;
            const snapZ = p.shape === 'cube' ? Math.round(eul.z / (Math.PI / 2)) * (Math.PI / 2) : 0;
            const targetQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(snapX, eul.y, snapZ, 'YXZ'));
            if (p.quat.angleTo(targetQ) < 0.015) {
              p.quat.copy(targetQ);
            } else {
              p.quat.slerp(targetQ, Math.min(1, dt * 18));
            }
          }
        }
      }

      // 2. Object <-> Object Collisions (Exact Flat-Face Stacking for Cubes/Tubes + Sphere-Box + Ball-Ball!)
      // Process bottom-up so multi-high block towers resolve cleanly in a single pass!
      const sorted = [...this.props].sort((u, v) => u.pos.y - v.pos.y);
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const a = sorted[i];
          const b = sorted[j];
          if (a.id === this.draggedId && b.id === this.draggedId) continue;

          const invMassA = a.id === this.draggedId ? 0 : 1 / a.mass;
          const invMassB = b.id === this.draggedId ? 0 : 1 / b.mass;
          const invSum = invMassA + invMassB;
          if (invSum <= 0) continue;

          if (a.shape !== 'ball' && b.shape !== 'ball') {
            // Exact 3D AABB Separating Axis Resolution -> rock-solid Cube & Tube stacking!
            const hwA = this.getHalfWidth(a), hhA = this.getHalfHeight(a);
            const hwB = this.getHalfWidth(b), hhB = this.getHalfHeight(b);
            const dx = b.pos.x - a.pos.x;
            const dy = b.pos.y - a.pos.y;
            const dz = b.pos.z - a.pos.z;
            const penX = hwA + hwB - Math.abs(dx);
            const penY = hhA + hhB - Math.abs(dy);
            const penZ = hwA + hwB - Math.abs(dz);
            if (penX <= 0 || penY <= 0 || penZ <= 0) continue;

            if (penY <= penX && penY <= penZ) {
              // Vertical stacking contact (b is above a since sorted by y)
              const bot = dy >= 0 ? a : b;
              const top = dy >= 0 ? b : a;
              const botIsStatic = bot.id === this.draggedId || bot.grounded;
              if (botIsStatic) {
                top.pos.y = bot.pos.y + hhA + hhB;
              } else {
                const topInv = top === a ? invMassA : invMassB;
                const botInv = bot === a ? invMassA : invMassB;
                top.pos.y += penY * (topInv / invSum);
                bot.pos.y -= penY * (botInv / invSum);
              }

              const relVy = top.vel.y - bot.vel.y;
              if (relVy < -bounceVelThreshold) {
                const e = Math.min(top.restitution, bot.restitution);
                if (botIsStatic) {
                  top.vel.y = -relVy * e;
                } else {
                  const jImp = (-(1 + e) * relVy) / invSum;
                  top.vel.y += jImp * (top === a ? invMassA : invMassB);
                  bot.vel.y -= jImp * (bot === a ? invMassA : invMassB);
                }
              } else {
                top.vel.y = bot.vel.y;
                top.grounded = true;
              }

              // High stack friction so stacked blocks stay squarely locked unless pushed!
              const stackFric = Math.pow(0.76, dt * 60);
              const relVx = top.vel.x - bot.vel.x;
              const relVz = top.vel.z - bot.vel.z;
              top.vel.x = bot.vel.x + relVx * stackFric;
              top.vel.z = bot.vel.z + relVz * stackFric;
              if (Math.hypot(top.vel.x - bot.vel.x, top.vel.z - bot.vel.z) < 4) {
                top.vel.x = bot.vel.x;
                top.vel.z = bot.vel.z;
              }

              // Overhang tip check: if top center overhangs past lower block's edge, nudge it gently off!
              const botHW = this.getHalfWidth(bot);
              const offX = top.pos.x - bot.pos.x;
              const offZ = top.pos.z - bot.pos.z;
              if (Math.abs(offX) > botHW * 0.95) {
                top.vel.x += Math.sign(offX) * 260 * dt;
                top.grounded = false;
              }
              if (Math.abs(offZ) > botHW * 0.95) {
                top.vel.z += Math.sign(offZ) * 260 * dt;
                top.grounded = false;
              }
            } else if (penX <= penZ) {
              // Side collision along X
              const nx = dx >= 0 ? 1 : -1;
              a.pos.x -= nx * penX * (invMassA / invSum);
              b.pos.x += nx * penX * (invMassB / invSum);
              const relVx = (b.vel.x - a.vel.x) * nx;
              if (relVx < 0) {
                const e = Math.min(a.restitution, b.restitution);
                const jImp = (-(1 + e) * relVx) / invSum;
                a.vel.x -= nx * jImp * invMassA;
                b.vel.x += nx * jImp * invMassB;
              }
            } else {
              // Side collision along Z
              const nz = dz >= 0 ? 1 : -1;
              a.pos.z -= nz * penZ * (invMassA / invSum);
              b.pos.z += nz * penZ * (invMassB / invSum);
              const relVz = (b.vel.z - a.vel.z) * nz;
              if (relVz < 0) {
                const e = Math.min(a.restitution, b.restitution);
                const jImp = (-(1 + e) * relVz) / invSum;
                a.vel.z -= nz * jImp * invMassA;
                b.vel.z += nz * jImp * invMassB;
              }
            }
          } else if (a.shape === 'ball' && b.shape === 'ball') {
            // Pure Sphere-vs-Sphere clacking for two steel balls!
            tmpDelta.subVectors(b.pos, a.pos);
            const dist = tmpDelta.length();
            const minDist = this.getBoundingRadius(a) + this.getBoundingRadius(b);
            if (dist < minDist && dist > 1e-4) {
              const normal = tmpDelta.divideScalar(dist);
              const overlap = minDist - dist;
              a.pos.addScaledVector(normal, -overlap * (invMassA / invSum));
              b.pos.addScaledVector(normal, overlap * (invMassB / invSum));
              tmpRelVel.subVectors(b.vel, a.vel);
              const sepVel = tmpRelVel.dot(normal);
              if (sepVel < 0) {
                const e = Math.max(a.restitution, b.restitution) * 0.96;
                const jImp = (-(1 + e) * sepVel) / invSum;
                a.vel.addScaledVector(normal, -jImp * invMassA);
                b.vel.addScaledVector(normal, jImp * invMassB);
                a.grounded = false;
                b.grounded = false;
              }
            }
          } else {
            // Exact Closest-Point-on-Box vs Sphere: Steel Ball bounces cleanly off flat top & sides of Cubes/Tubes!
            const ball = a.shape === 'ball' ? a : b;
            const box = a.shape === 'ball' ? b : a;
            const ballInv = ball === a ? invMassA : invMassB;
            const boxInv = box === a ? invMassA : invMassB;
            const hw = this.getHalfWidth(box), hh = this.getHalfHeight(box);
            const rBall = ball.sizeMm * 0.5;

            tmpClosest.set(
              Math.max(box.pos.x - hw, Math.min(box.pos.x + hw, ball.pos.x)),
              Math.max(box.pos.y - hh, Math.min(box.pos.y + hh, ball.pos.y)),
              Math.max(box.pos.z - hw, Math.min(box.pos.z + hw, ball.pos.z))
            );
            tmpDelta.subVectors(ball.pos, tmpClosest);
            const dist = tmpDelta.length();
            if (dist < rBall && dist > 1e-4) {
              const normal = tmpDelta.divideScalar(dist);
              const overlap = rBall - dist;
              const boxStatic = box.id === this.draggedId || (box.grounded && normal.y > 0.7);
              if (boxStatic) {
                ball.pos.addScaledVector(normal, overlap);
              } else {
                ball.pos.addScaledVector(normal, overlap * (ballInv / invSum));
                box.pos.addScaledVector(normal, -overlap * (boxInv / invSum));
              }

              tmpRelVel.subVectors(ball.vel, box.vel);
              const sepVel = tmpRelVel.dot(normal);
              if (sepVel < 0) {
                const isTopBounce = normal.y > 0.7;
                if (isTopBounce && Math.abs(sepVel) < bounceVelThreshold) {
                  ball.vel.y = box.vel.y;
                  ball.grounded = true;
                } else {
                  const e = ball.restitution * 0.92;
                  if (boxStatic) {
                    ball.vel.addScaledVector(normal, -(1 + e) * sepVel);
                  } else {
                    const jImp = (-(1 + e) * sepVel) / invSum;
                    ball.vel.addScaledVector(normal, jImp * ballInv);
                    box.vel.addScaledVector(normal, -jImp * boxInv);
                  }
                  ball.grounded = false;
                }
              }
            }
          }
        }
      }

      // 3. Live Moving Robot Arm <-> Object Collisions (arm knocks, pushes, and bounces objects!)
      for (const p of this.props) {
        if (p.id === this.draggedId) continue;
        const pRad = this.getBoundingRadius(p);

        for (const seg of armSegments) {
          // Closest point on capsule segment [seg.a, seg.b] to p.pos
          const abX = seg.b.x - seg.a.x;
          const abY = seg.b.y - seg.a.y;
          const abZ = seg.b.z - seg.a.z;
          const abLenSq = abX * abX + abY * abY + abZ * abZ;
          let t = 0;
          if (abLenSq > 1e-4) {
            t = ((p.pos.x - seg.a.x) * abX + (p.pos.y - seg.a.y) * abY + (p.pos.z - seg.a.z) * abZ) / abLenSq;
            t = Math.max(0, Math.min(1, t));
          }
          tmpClosest.set(seg.a.x + abX * t, seg.a.y + abY * t, seg.a.z + abZ * t);
          tmpDelta.subVectors(p.pos, tmpClosest);
          const dist = tmpDelta.length();
          const minDist = pRad + seg.radius;

          if (dist < minDist && dist > 1e-4) {
            const normal = tmpDelta.divideScalar(dist);
            p.pos.addScaledVector(normal, minDist - dist);

            // Relative velocity of object w.r.t. infinite-mass robot arm link
            tmpRelVel.subVectors(p.vel, seg.vel);
            const vn = tmpRelVel.dot(normal);
            if (vn < 0) {
              const e = Math.min(0.85, p.restitution + 0.08);
              const imp = -(1 + e) * vn;
              p.vel.addScaledVector(normal, imp);
              // Transfer slight tangential nudge from arm motion
              p.vel.x += seg.vel.x * 0.12;
              p.vel.z += seg.vel.z * 0.12;
              if (p.shape !== 'ball') {
                p.angVel.y += (normal.z * seg.vel.x - normal.x * seg.vel.z) * 0.008;
              }
              p.grounded = false;
            }
          }
        }
      }
    }

    // Sync all meshes, shadows, and selection ring
    for (const p of this.props) {
      this.syncPropVisual(p);
    }
    this.updateSelectionRing();
  }

  private syncPropVisual(p: RigidProp) {
    p.mesh.position.copy(p.pos);
    p.mesh.quaternion.copy(p.quat);

    // Dynamic ground contact shadow directly underneath object (projects onto lower stacked blocks too!)
    const halfH = this.getHalfHeight(p);
    const supportY = this.getSupportYAt(p.pos.x, p.pos.z, p.pos.y, p.id, halfH);
    const heightAbove = Math.max(0, p.pos.y - halfH - supportY);
    const fade = Math.max(0.12, 1 - heightAbove / 220);
    const shadowScale = p.sizeMm * (0.95 + Math.min(0.5, heightAbove / 240));
    p.shadow.position.set(p.pos.x, supportY + 0.55, p.pos.z);
    p.shadow.scale.set(shadowScale, 1, shadowScale);
    (p.shadow.material as THREE.MeshBasicMaterial).opacity = 0.42 * fade;
  }

  private updateSelectionRing() {
    if (this.selectedId === null) {
      this.selectRing.visible = false;
      this.zHandleGroup.visible = false;
      return;
    }
    const p = this.props.find((o) => o.id === this.selectedId);
    if (!p) {
      this.selectRing.visible = false;
      this.zHandleGroup.visible = false;
      return;
    }
    const supportY = this.getSupportYAt(p.pos.x, p.pos.z, p.pos.y, p.id, this.getHalfHeight(p));
    this.selectRing.visible = true;
    this.selectRing.position.set(p.pos.x, supportY + 0.9, p.pos.z);
    this.selectRing.scale.setScalar(p.sizeMm);

    // Position blue vertical Z-lift arrow cleanly right on top of the selected object!
    this.zHandleGroup.visible = true;
    this.zHandleGroup.position.set(p.pos.x, p.pos.y + this.getHalfHeight(p) + 2, p.pos.z);
  }
}
