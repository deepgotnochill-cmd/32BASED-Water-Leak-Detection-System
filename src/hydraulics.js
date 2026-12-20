/**
 * AquaNova — Simplified Hydraulic Simulation Engine (SI units internally)
 *
 * NOTE: This is a simplified 1D steady/quasi-steady hydraulic model for educational
 * and demonstration purposes—NOT a validated computational fluid dynamics (CFD) solver.
 *
 * Core relationships:
 *  - Pipe cross-sectional area: A = pi * D^2 / 4
 *  - Mean velocity:             v = Q / A
 *  - Darcy-Weisbach head loss:  h_f = f * (L / D) * (v^2 / (2 * g))
 *  - Orifice discharge (leak):  Q_leak = Cd * A_leak * sqrt(2 * max(dP, 0) / rho)
 *  - Mass balance per segment:  Q_loss = Q_up - Q_down - Q_auth_demand
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AquaNovaHydraulics = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const G = 9.80665; // m/s^2
  const SEGMENTS = ['A-B', 'B-C', 'C-D'];
  const NODES = ['A', 'B', 'C', 'D'];

  const DEFAULT_CONFIG = {
    pipeDiameterM: 0.05,        // 50 mm internal diameter
    segmentLengthM: 12.0,       // 12 m per monitored segment
    waterDensity: 998.2,        // kg/m^3 at ~20 deg C
    roughnessM: 0.000015,       // smooth PVC/acrylic roughness (m)
    frictionFactor: 0.022,      // nominal Darcy-Weisbach f (adjusted weakly by Re)
    dischargeCoeff: 0.62,       // orifice Cd
    supplyPressureBar: 3.30,    // ~3.3 bar inlet baseline (matches AquaNova PDF)
    baseDemandLpm: 20.0,        // ~20.0 L/min baseline outlet flow (matches AquaNova PDF)
    sensorNoiseFlowPct: 1.2,    // % 1-sigma noise on flow sensors
    sensorNoisePressPct: 0.8,   // % 1-sigma noise on pressure transducers
    samplingHz: 2.0,            // simulated telemetry sampling rate
    localCostInrPerKL: 45,      // editable illustrative municipal/campus tariff (INR per 1000 L)
    tankCapacityL: 1000         // overhead tank equivalent for impact analogies
  };

  function lpmToM3s(lpm) { return lpm / 60000; }
  function m3sToLpm(m3s) { return m3s * 60000; }
  function barToPa(bar) { return bar * 100000; }
  function paToBar(pa) { return pa / 100000; }

  // Deterministic seeded PRNG (Mulberry32) for reproducible validation benchmarks
  function createRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussianNoise(rng) {
    const u1 = Math.max(1e-7, rng());
    const u2 = rng();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }

  function pipeAreaM2(diameterM) {
    return (Math.PI * diameterM * diameterM) / 4.0;
  }

  function frictionHeadLossM(flowM3s, cfg) {
    const A = pipeAreaM2(cfg.pipeDiameterM);
    const v = flowM3s / A;
    // Slight Reynolds-inspired adjustment around nominal f
    const kinVisc = 1.004e-6;
    const Re = Math.max(500, Math.abs(v) * cfg.pipeDiameterM / kinVisc);
    let f = cfg.frictionFactor;
    if (Re < 2300) {
      f = 64 / Re;
    } else {
      // Swamee-Jain approximation for turbulent pipe flow
      const relRough = cfg.roughnessM / cfg.pipeDiameterM;
      const denom = Math.log10(relRough / 3.7 + 5.74 / Math.pow(Re, 0.9));
      f = 0.25 / (denom * denom);
    }
    const hf = f * (cfg.segmentLengthM / cfg.pipeDiameterM) * (v * v) / (2 * G);
    return { hf, v, Re, f };
  }

  function orificeLeakM3s(orificeMm, pressurePa, cfg) {
    if (orificeMm <= 0 || pressurePa <= 0) return 0;
    const dM = orificeMm / 1000;
    const aLeak = (Math.PI * dM * dM) / 4;
    return cfg.dischargeCoeff * aLeak * Math.sqrt(Math.max(0, (2 * pressurePa) / cfg.waterDensity));
  }

  class HydraulicSimulator {
    constructor(config = {}, seed = 42) {
      this.config = { ...DEFAULT_CONFIG, ...config };
      this.rng = createRng(seed);
      this.timeS = 0;
      this.cumulativeLossL = 0;
      this.resetFaults();
      this.delayBuffer = [];
    }

    reset(seed = 42) {
      this.rng = createRng(seed);
      this.timeS = 0;
      this.cumulativeLossL = 0;
      this.delayBuffer = [];
      this.resetFaults();
    }

    resetFaults() {
      this.faultState = {
        leaks: { 'A-B': 0, 'B-C': 0, 'C-D': 0 }, // orifice diameter in mm
        authDemand: { 'A-B': 0, 'B-C': 0, 'C-D': 0 }, // legitimate L/min consumer take-off
        isolated: { 'A-B': false, 'B-C': false, 'C-D': false },
        pumpRippleAmpBar: 0,
        valveClosurePulseBar: 0,
        valvePulseRemainingS: 0,
        transientType: null, // 'valve' | 'pump' | null
        sensorFaultNode: null, // 'A' | 'B' | 'C' | 'D' | null
        sensorFaultMode: null, // 'stuck' | 'dropout' | 'drift' | null
        sensorDriftRate: 0,
        sensorDriftAccum: 0,
        commLossNode: null,
        telemetryDelayS: 0
      };
      this._lastNodeReadings = null;
    }

    setConfig(partial) {
      this.config = { ...this.config, ...partial };
    }

    injectLeak(segment, orificeMm) {
      if (SEGMENTS.includes(segment)) {
        this.faultState.leaks[segment] = Math.max(0, orificeMm);
      }
    }

    injectMultiLeak(orificeMap) {
      SEGMENTS.forEach(seg => {
        if (typeof orificeMap[seg] === 'number') {
          this.faultState.leaks[seg] = Math.max(0, orificeMap[seg]);
        }
      });
    }

    setAuthorizedDemand(segment, demandLpm) {
      if (SEGMENTS.includes(segment)) {
        this.faultState.authDemand[segment] = Math.max(0, demandLpm);
      }
    }

    triggerValveTransient(durationS = 3.5, peakBar = 0.42) {
      this.faultState.transientType = 'valve';
      this.faultState.valveClosurePulseBar = peakBar;
      this.faultState.valvePulseRemainingS = durationS;
    }

    setPumpFluctuation(ampBar) {
      this.faultState.pumpRippleAmpBar = Math.max(0, ampBar);
    }

    injectSensorFault(nodeId, mode) {
      this.faultState.sensorFaultNode = NODES.includes(nodeId) ? nodeId : null;
      this.faultState.sensorFaultMode = mode || null;
      this.faultState.sensorDriftAccum = 0;
      this.faultState.sensorDriftRate = mode === 'drift' ? 0.08 : 0; // L/min per second
    }

    setCommLoss(nodeId) {
      this.faultState.commLossNode = NODES.includes(nodeId) ? nodeId : null;
    }

    setTelemetryDelay(delayS) {
      this.faultState.telemetryDelayS = Math.max(0, delayS);
    }

    isolateSegment(segment, isIsolated) {
      if (SEGMENTS.includes(segment)) {
        this.faultState.isolated[segment] = Boolean(isIsolated);
      }
    }

    repairSegment(segment) {
      if (SEGMENTS.includes(segment)) {
        this.faultState.leaks[segment] = 0;
        this.faultState.isolated[segment] = false;
      }
    }

    getGroundTruth() {
      const activeLeaks = SEGMENTS.filter(s => this.faultState.leaks[s] > 0.05 && !this.faultState.isolated[s]);
      return {
        activeLeaks,
        leaksMm: { ...this.faultState.leaks },
        authDemandLpm: { ...this.faultState.authDemand },
        isolated: { ...this.faultState.isolated },
        hasTransient: this.faultState.valvePulseRemainingS > 0 || this.faultState.pumpRippleAmpBar > 0.05,
        sensorFaultNode: this.faultState.sensorFaultNode,
        sensorFaultMode: this.faultState.sensorFaultMode,
        commLossNode: this.faultState.commLossNode
      };
    }

    /**
     * Advance simulation by dt seconds and return:
     *  - truth: physical node pressures, flows, velocities, segment leaks (NOT passed to detector!)
     *  - telemetry: noisy/faulty sensor packets ONLY (what the Intelligence Engine actually receives)
     */
    step(dt = 0.5) {
      this.timeS += dt;
      const cfg = this.config;
      const fs = this.faultState;

      // Transient pressure disturbance at inlet
      let transientBar = 0;
      if (fs.valvePulseRemainingS > 0) {
        fs.valvePulseRemainingS = Math.max(0, fs.valvePulseRemainingS - dt);
        const phase = Math.sin((fs.valvePulseRemainingS / 3.5) * Math.PI);
        transientBar += fs.valveClosurePulseBar * Math.max(0, phase) * Math.cos(this.timeS * 4.5);
      }
      if (fs.pumpRippleAmpBar > 0) {
        transientBar += fs.pumpRippleAmpBar * Math.sin(this.timeS * 1.4);
      }

      const inletPBar = Math.max(0.5, cfg.supplyPressureBar + transientBar);
      const anyIsolated = SEGMENTS.some(s => fs.isolated[s]);

      // Base downstream demand (zero if line is manually isolated)
      const outletDemandM3s = anyIsolated ? 0 : lpmToM3s(cfg.baseDemandLpm);

      // Compute exact mass-conserving steady-state solve with 3 fixed-point iterations
      // so orifice discharge Q_leak uses actual local segment pressure.
      const segLeaksM3s = { 'A-B': 0, 'B-C': 0, 'C-D': 0 };
      const segAuthM3s = {
        'A-B': anyIsolated ? 0 : lpmToM3s(fs.authDemand['A-B']),
        'B-C': anyIsolated ? 0 : lpmToM3s(fs.authDemand['B-C']),
        'C-D': anyIsolated ? 0 : lpmToM3s(fs.authDemand['C-D'])
      };

      let nodePBar = [inletPBar, inletPBar, inletPBar, inletPBar];
      let nodeFlowM3s = [outletDemandM3s, outletDemandM3s, outletDemandM3s, outletDemandM3s];
      let segVel = [0, 0, 0];
      let segLossBar = [0, 0, 0];

      for (let iter = 0; iter < 4; iter++) {
        // Backward mass balance from D to A
        let q = outletDemandM3s;
        nodeFlowM3s[3] = q;

        for (let i = 2; i >= 0; i--) {
          const seg = SEGMENTS[i];
          const midP = barToPa(Math.max(0.1, (nodePBar[i] + nodePBar[i + 1]) * 0.5));
          const leakQ = fs.isolated[seg] ? 0 : orificeLeakM3s(fs.leaks[seg], midP, cfg);
          segLeaksM3s[seg] = leakQ;
          q += leakQ + segAuthM3s[seg];
          nodeFlowM3s[i] = q;
        }

        // Forward Darcy-Weisbach head loss from A to D
        nodePBar[0] = inletPBar;
        for (let i = 0; i < 3; i++) {
          const seg = SEGMENTS[i];
          const flowMid = Math.max(0, nodeFlowM3s[i] - 0.5 * (segLeaksM3s[seg] + segAuthM3s[seg]));
          const { hf, v } = frictionHeadLossM(flowMid, cfg);
          const dPBar = paToBar(cfg.waterDensity * G * hf);
          // Additional local minor loss across severe rupture opening (turbulence)
          const leakRatio = flowMid > 1e-6 ? segLeaksM3s[seg] / Math.max(flowMid, 1e-5) : 0;
          const minorLossBar = Math.min(0.65, leakRatio * 0.48);
          segLossBar[i] = dPBar + minorLossBar;
          segVel[i] = v;
          nodePBar[i + 1] = fs.isolated[seg]
            ? Math.max(0.05, nodePBar[i] * 0.1)
            : Math.max(0.1, nodePBar[i] - segLossBar[i]);
        }
      }

      // Accumulate true water lost during this step
      const totalTrueLeakLpm = SEGMENTS.reduce((sum, s) => sum + m3sToLpm(segLeaksM3s[s]), 0);
      this.cumulativeLossL += (totalTrueLeakLpm / 60) * dt;

      // Update sensor drift accumulator
      if (fs.sensorFaultMode === 'drift') {
        fs.sensorDriftAccum += fs.sensorDriftRate * dt;
      }

      // Build clean physical truth snapshot
      const truthNodes = NODES.map((id, idx) => ({
        id,
        flowLpm: m3sToLpm(nodeFlowM3s[idx]),
        pressureBar: nodePBar[idx],
        velocityMs: idx < 3 ? segVel[idx] : segVel[2]
      }));

      // Generate sensor telemetry with noise, faults, dropout, drift
      const rawPackets = truthNodes.map((tn, idx) => {
        const flowSigma = Math.max(0.05, tn.flowLpm * (cfg.sensorNoiseFlowPct / 100));
        const pressSigma = Math.max(0.01, tn.pressureBar * (cfg.sensorNoisePressPct / 100));
        let flow = Math.max(0, tn.flowLpm + gaussianNoise(this.rng) * flowSigma);
        let pressure = Math.max(0, tn.pressureBar + gaussianNoise(this.rng) * pressSigma);
        let connected = true;
        let sensorStatus = 'NOMINAL';

        if (fs.commLossNode === tn.id) {
          connected = false;
          sensorStatus = 'OFFLINE';
          flow = null;
          pressure = null;
        } else if (fs.sensorFaultNode === tn.id) {
          if (fs.sensorFaultMode === 'dropout') {
            sensorStatus = 'DROPOUT';
            flow = null;
            pressure = null;
          } else if (fs.sensorFaultMode === 'stuck' && this._lastNodeReadings) {
            sensorStatus = 'STUCK';
            flow = this._lastNodeReadings[idx].flowLpm;
            pressure = this._lastNodeReadings[idx].pressureBar;
          } else if (fs.sensorFaultMode === 'drift') {
            sensorStatus = 'DRIFT';
            flow = Math.max(0, flow - fs.sensorDriftAccum);
            pressure = Math.max(0, pressure - fs.sensorDriftAccum * 0.04);
          }
        }

        // Segment-level authorized demand meters (conceptual smart consumer meters)
        return {
          nodeId: tn.id,
          timestampS: this.timeS,
          flowLpm: flow !== null ? Number(flow.toFixed(3)) : null,
          pressureBar: pressure !== null ? Number(pressure.toFixed(4)) : null,
          connected,
          sensorStatus,
          ageS: fs.telemetryDelayS
        };
      });

      this._lastNodeReadings = truthNodes.map(n => ({ flowLpm: n.flowLpm, pressureBar: n.pressureBar }));

      // Handle delayed telemetry buffer
      let deliveredPackets = rawPackets;
      if (fs.telemetryDelayS > 0.05) {
        this.delayBuffer.push({ releaseAt: this.timeS + fs.telemetryDelayS, packets: rawPackets });
        const ready = this.delayBuffer.filter(item => item.releaseAt <= this.timeS);
        if (ready.length > 0) {
          deliveredPackets = ready[ready.length - 1].packets;
          this.delayBuffer = this.delayBuffer.filter(item => item.releaseAt > this.timeS);
        }
      } else {
        this.delayBuffer = [];
      }

      return {
        timestampS: this.timeS,
        truth: {
          nodes: truthNodes,
          segmentLeaksLpm: {
            'A-B': m3sToLpm(segLeaksM3s['A-B']),
            'B-C': m3sToLpm(segLeaksM3s['B-C']),
            'C-D': m3sToLpm(segLeaksM3s['C-D'])
          },
          segmentVelocityMs: {
            'A-B': segVel[0],
            'B-C': segVel[1],
            'C-D': segVel[2]
          },
          segmentLossBar: {
            'A-B': segLossBar[0],
            'B-C': segLossBar[1],
            'C-D': segLossBar[2]
          },
          totalTrueLeakLpm,
          cumulativeLossL: this.cumulativeLossL,
          authDemandLpm: { ...fs.authDemand },
          isolated: { ...fs.isolated },
          activeTransient: Math.abs(transientBar) > 0.04,
          transientBar
        },
        telemetry: {
          timestampS: this.timeS,
          packets: deliveredPackets,
          // Known authorized consumer demand reported separately to mass-balance engine
          reportedAuthDemandLpm: { ...fs.authDemand },
          isolatedSegments: { ...fs.isolated },
          latencyS: fs.telemetryDelayS
        }
      };
    }
  }

  return {
    HydraulicSimulator,
    DEFAULT_CONFIG,
    SEGMENTS,
    NODES,
    pipeAreaM2,
    frictionHeadLossM,
    orificeLeakM3s,
    lpmToM3s,
    m3sToLpm,
    barToPa,
    paToBar
  };
});
