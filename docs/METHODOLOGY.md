# AquaNova Technical Methodology & Hardware Roadmap

## 1. Simplified Hydraulic Model (`src/hydraulics.js`)
- Internal calculations use strict SI units (`m`, `m^3/s`, `Pa`, `kg/m^3`); UI displays `L/min` and `bar`.
- Cross-sectional area: $A = \pi D^2 / 4$
- Mean pipe velocity: $v = Q / A$
- Darcy–Weisbach frictional head loss (with Swamee–Jain approximation for turbulent flow): $h_f = f (L / D) (v^2 / 2g)$
- Orifice leak discharge: $Q_{\text{leak}} = C_d A_{\text{leak}} \sqrt{2 \Delta P / \rho}$
- Mass balance per segment: $Q_{\text{loss}} = Q_{\text{upstream}} - Q_{\text{downstream}} - Q_{\text{authorized demand}}$
- Baseline configuration: 50 mm ID pipe, 12 m per segment, 20.0 L/min inlet demand, 3.30 bar inlet supply pressure, $C_d = 0.62$.

## 2. Independent Leak Intelligence Engine (`src/intelligence.js`)
- Consumes **only** noisy/delayed/faulty telemetry packets and reported authorized demand—never ground-truth fault states.
- Applies exponential moving average (EMA) noise filtering, stuck-value detection, dropout/offline checks, adjacent-node mass-balance residual calculation, Darcy–Weisbach expected vs. observed pressure drop residual, persistence timing, hysteresis decay, and post-repair recovery verification.
- Returns one of 8 states: `Normal`, `Monitoring`, `Transient disturbance`, `Suspected leak`, `Persistent leak anomaly`, `Sensor fault`, `Insufficient data`, `Recovery`.
- Uses deterministic rules (not AI/ML). Anomaly scores (0–100) are uncalibrated heuristic indicators, not statistical probabilities.

## 3. Physical ESP32 Hardware & Field Validation Roadmap
1. **Bench Calibration:** Test turbine/ultrasonic flow meters with gravimetric bucket calibration across 2–30 L/min; deadweight-calibrate pressure transducers across 0–5 bar.
2. **ESP32 Firmware:** Implement debounced pulse interrupts, oversampled ADC readings, watchdog recovery, ring-buffer offline logging, and MQTT/LoRaWAN gateway packets.
3. **Lab Pipe Loop:** Build a pressurized PVC/acrylic test rig with brass ball valves at segments A–B, B–C, and C–D to measure real orifice discharge vs. model predictions and tune false-alarm thresholds.
4. **Power & Enclosure Validation:** Verify thermal cycling, waterproofing seals (IP65 target), RF attenuation inside underground valve chambers, and LiFePO4 battery runtime.
5. **Campus Pilot:** Deploy on a single isolated hostel/department DMA branch with manual operator-authorized isolation safeguards.
