# AquaNova — Intelligent Water Infrastructure

> **"Water leaks are often invisible. Their impact shouldn't be."**  
> **Every Drop Accounted For.**

Developed by **Deep Datta Chaudhury** for **Inventathon 2.0 at IIT Guwahati**.

AquaNova is an interactive, physics-informed water pipeline monitoring digital twin featuring a **simplified 1D hydraulic simulation engine** (`src/hydraulics.js`), an **independent deterministic Leak Intelligence Engine** (`src/intelligence.js`), a **24-case seeded validation laboratory** (`src/validation.js`), and a synchronized **3-mode visualization platform** (`index.html`).

## Prototype Maturity & Scope
- **Working Software Simulation:** Hydraulic mass-balance solver, orifice leak discharge, Darcy–Weisbach friction loss, independent residual-based detection, Blind Test mode, Command Centre charts, Incident Lifecycle, Water Impact Calculator, 3D Digital Twin & Urban X-Ray view, 2D Schematic fallback, and 3-minute Judge Demonstration.
- **Proposed Hardware Architecture:** Modular ESP32 monitoring nodes with inline flow sensors, brass pressure transducers, signal conditioning PCB, power supply, cable glands, and wireless telemetry gateway.
- **Simulated Results Only:** All validation metrics, leak rates, latencies, and INR cost figures are deterministic simulation benchmarks—not physical field measurements.
- **Unvalidated / Roadmap:** Physical sensor calibration, waterproofing certification (IP65 target), RF range in underground chambers, battery life, and real-world campus trials.

## System Architecture
```
[Water Supply] -> [Pump] -> [Node A] --(A-B)--> [Node B] --(B-C)--> [Node C] --(C-D)--> [Node D] -> [Outlet Valve]
                                |                  |                  |                  |
                          Flow + Pressure    Flow + Pressure    Flow + Pressure    Flow + Pressure
                                \__________________|__________________|__________________/
                                                   v
                                    [Telemetry Packets (noisy/delayed)]
                                                   v
                              [AquaNova Leak Intelligence Engine]
                              - Independent of ground-truth fault!
                              - Mass balance + Darcy-Weisbach residuals
                              - EMA filtering + persistence + hysteresis
                              - Sensor fault & transient suppression
                                                   v
                      [Mode A: Urban X-Ray] [Mode B: Digital Twin] [Mode C: Command Centre]
```

## Run Tests Locally
```bash
node tests/run_tests.mjs
```

### Verified Simulation Benchmark (`node tests/run_tests.mjs`)
- **24 / 24** seeded simulation test cases passed
- **100%** simulated detection rate · **0%** false-positive rate · **100%** segment localization accuracy
- **100%** sensor fault handling (stuck/dropout/drift/comm loss suppressed from false rupture alerts)
- **3.0 s** average simulated detection latency · **0.29 L/min** average absolute leak estimation error

## GitHub Pages Deployment
1. Extract this repository bundle into your `32BASED-Water-Leak-Detection-System` repo folder.
2. Verify tests pass: `node tests/run_tests.mjs`
3. Commit and push:
   ```bash
   git add .
   git commit -m "Upgrade AquaNova with modular hydraulic engine, independent detector & 3-mode digital twin"
   git push origin main
   ```
4. Ensure GitHub Pages serves from branch `main`, root `/`. No backend server is required.
