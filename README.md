<p align="center">
  <img src="docs/Armacron%20flexing%20arm%20wordmark.png" alt="ARMACRON" width="560" />
</p>

# ARMACRON

Desktop **NEMA 17 + GT2 Parallelogram Robot Arm** (`150 / 150 mm` Max-Volume Hybrid architecture) with an interactive 3D kinematics, work-envelope, CAD/DXF exporter, and rigid-body physics sandbox simulator.

## Live Simulator

- **GitHub Pages:** https://leafcutterlabs.github.io/ARMACRON/

## Repository Layout

- `software/simulator/` — Interactive 3D Three.js + TypeScript kinematics & work-envelope simulator (includes Hybrid, Custom, Freenove, and SR102 comparisons, X-Ray / Section Cut Plate, 1:1 DXF exporter, and 3D Work Field Objects physics sandbox).
- `hardware/cad/` — Exported 1:1 mm DXF linkage templates (`hybrid-purple-triplate-no4-*.dxf`) and the interactive split V-race slewing ring assembly (`slewing-ring-assembly.html`).
- `docs/` — Project documentation, build notes, and BOMs.
- `media/` — Photos, renders, and build videos.

## Run Simulator Locally

```bash
cd software/simulator
npm install
npm run dev
```

Build for production:

```bash
cd software/simulator
npm run build
```
