/**
 * AquaNova — Reproducible Seeded Validation Suite
 * Runs deterministic simulation benchmarks across leak sizes, locations, demands,
 * transients, noise levels, and sensor faults.
 *
 * All outputs are SIMULATION BENCHMARKS—not physical field validation results.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./hydraulics.js'), require('./intelligence.js'));
  } else {
    root.AquaNovaValidation = factory(root.AquaNovaHydraulics, root.AquaNovaIntelligence);
  }
})(typeof self !== 'undefined' ? self : this, function (H, I) {
  const TEST_CASES = [
    { name: 'Baseline Normal (low noise)', type: 'normal', noise: 0.8, seed: 101 },
    { name: 'Baseline Normal (high noise)', type: 'normal', noise: 2.2, seed: 102 },
    { name: 'Authorized Demand B-C (6 L/min)', type: 'demand', seg: 'B-C', demand: 6, noise: 1.0, seed: 103 },
    { name: 'Authorized Demand C-D (4 L/min)', type: 'demand', seg: 'C-D', demand: 4, noise: 1.2, seed: 104 },
    { name: 'Transient Valve Hammer', type: 'transient', noise: 1.0, seed: 105 },
    { name: 'Pump Pressure Ripple', type: 'pump', noise: 1.0, seed: 106 },
    { name: 'Small Leak A-B (3.0 mm)', type: 'leak', seg: 'A-B', mm: 3.0, noise: 1.0, seed: 201 },
    { name: 'Moderate Leak A-B (4.5 mm)', type: 'leak', seg: 'A-B', mm: 4.5, noise: 1.2, seed: 202 },
    { name: 'Major Leak A-B (6.5 mm)', type: 'leak', seg: 'A-B', mm: 6.5, noise: 1.5, seed: 203 },
    { name: 'Small Leak B-C (3.0 mm)', type: 'leak', seg: 'B-C', mm: 3.0, noise: 1.0, seed: 204 },
    { name: 'Moderate Leak B-C (4.5 mm)', type: 'leak', seg: 'B-C', mm: 4.5, noise: 1.2, seed: 205 },
    { name: 'Major Leak B-C (6.5 mm)', type: 'leak', seg: 'B-C', mm: 6.5, noise: 1.5, seed: 206 },
    { name: 'Leak B-C + Demand (4 L/min)', type: 'leak_demand', seg: 'B-C', mm: 4.5, demand: 4, noise: 1.2, seed: 207 },
    { name: 'Small Leak C-D (3.0 mm)', type: 'leak', seg: 'C-D', mm: 3.0, noise: 1.0, seed: 208 },
    { name: 'Moderate Leak C-D (4.5 mm)', type: 'leak', seg: 'C-D', mm: 4.5, noise: 1.2, seed: 209 },
    { name: 'Major Leak C-D (6.5 mm)', type: 'leak', seg: 'C-D', mm: 6.5, noise: 1.5, seed: 210 },
    { name: 'Dual Leak (A-B + C-D)', type: 'multi', map: { 'A-B': 4.0, 'C-D': 4.0 }, noise: 1.0, seed: 211 },
    { name: 'Sensor Fault: Stuck Node B', type: 'sensor', node: 'B', mode: 'stuck', noise: 1.0, seed: 301 },
    { name: 'Sensor Fault: Dropout Node C', type: 'sensor', node: 'C', mode: 'dropout', noise: 1.0, seed: 302 },
    { name: 'Sensor Fault: Drift Node B', type: 'sensor', node: 'B', mode: 'drift', noise: 1.0, seed: 303 },
    { name: 'High Noise Leak B-C (5.0 mm)', type: 'leak', seg: 'B-C', mm: 5.0, noise: 3.0, seed: 304 },
    { name: 'Delayed Telemetry Leak C-D', type: 'delay', seg: 'C-D', mm: 4.5, delayS: 1.5, noise: 1.0, seed: 305 },
    { name: 'Low Pressure Leak B-C (2.0 bar)', type: 'lowp', seg: 'B-C', mm: 4.5, pBar: 2.0, noise: 1.0, seed: 306 },
    { name: 'Comm Loss Node D (Normal)', type: 'comm', node: 'D', noise: 1.0, seed: 307 }
  ];

  function runValidationSuite(options = {}) {
    const dt = 0.5;
    const steps = 28; // 14s simulated time per test case
    const results = [];

    let leakTests = 0, truePos = 0, falseNeg = 0, localizedExact = 0;
    let nonLeakTests = 0, falsePos = 0;
    let sensorTests = 0, sensorHandled = 0;
    let latencies = [];
    let absErrors = [];

    TEST_CASES.forEach(tc => {
      const sim = new H.HydraulicSimulator({
        sensorNoiseFlowPct: tc.noise,
        supplyPressureBar: tc.pBar || 3.30
      }, tc.seed);
      const engine = new I.LeakIntelligenceEngine(options);

      // Warm up 4 baseline steps
      for (let w = 0; w < 4; w++) {
        engine.evaluate(sim.step(dt).telemetry);
      }

      const injectAt = sim.timeS;
      if (tc.type === 'leak') sim.injectLeak(tc.seg, tc.mm);
      else if (tc.type === 'demand') sim.setAuthorizedDemand(tc.seg, tc.demand);
      else if (tc.type === 'leak_demand') { sim.injectLeak(tc.seg, tc.mm); sim.setAuthorizedDemand(tc.seg, tc.demand); }
      else if (tc.type === 'multi') sim.injectMultiLeak(tc.map);
      else if (tc.type === 'transient') sim.triggerValveTransient(3.5, 0.42);
      else if (tc.type === 'pump') sim.setPumpFluctuation(0.28);
      else if (tc.type === 'sensor') sim.injectSensorFault(tc.node, tc.mode);
      else if (tc.type === 'delay') { sim.setTelemetryDelay(tc.delayS); sim.injectLeak(tc.seg, tc.mm); }
      else if (tc.type === 'lowp') sim.injectLeak(tc.seg, tc.mm);
      else if (tc.type === 'comm') sim.setCommLoss(tc.node);

      let finalEval = null;
      let lastTruth = null;
      let detectLatencyS = null;

      for (let s = 0; s < steps; s++) {
        const out = sim.step(dt);
        lastTruth = out.truth;
        finalEval = engine.evaluate(out.telemetry);
        if (detectLatencyS === null && finalEval.status === I.STATES.PERSISTENT) {
          detectLatencyS = finalEval.timestampS - injectAt;
        }
      }

      const isLeakCase = ['leak', 'leak_demand', 'multi', 'delay', 'lowp'].includes(tc.type);
      const isSensorCase = ['sensor', 'comm'].includes(tc.type);
      const predictedAlert = finalEval.status === I.STATES.PERSISTENT;
      const expectedSegs = tc.type === 'multi' ? Object.keys(tc.map) : (isLeakCase ? [tc.seg] : []);
      const predSegs = finalEval.suspectedSegments;

      let passed = false;
      let errLpm = null;

      if (isLeakCase) {
        leakTests++;
        if (predictedAlert) {
          truePos++;
          if (detectLatencyS !== null) latencies.push(detectLatencyS);
          const match = expectedSegs.every(e => predSegs.includes(e)) && predSegs.length === expectedSegs.length;
          if (match) localizedExact++;
          errLpm = Math.abs(finalEval.estimatedLossLpm - lastTruth.totalTrueLeakLpm);
          absErrors.push(errLpm);
          passed = match;
        } else {
          falseNeg++;
        }
      } else if (isSensorCase) {
        sensorTests++;
        const handled = !predictedAlert; // did not falsely declare pipe rupture
        if (handled) sensorHandled++;
        passed = handled;
      } else {
        nonLeakTests++;
        if (predictedAlert) falsePos++;
        else passed = true;
      }

      results.push({
        name: tc.name,
        type: tc.type,
        expected: expectedSegs.length ? expectedSegs.join(', ') : (isSensorCase ? 'No false leak' : 'Normal/Filtered'),
        predicted: finalEval.status === I.STATES.PERSISTENT ? predSegs.join(', ') : finalEval.status,
        trueLossLpm: Number(lastTruth.totalTrueLeakLpm.toFixed(2)),
        estLossLpm: Number(finalEval.estimatedLossLpm.toFixed(2)),
        errorLpm: errLpm !== null ? Number(errLpm.toFixed(2)) : null,
        latencyS: detectLatencyS !== null ? Number(detectLatencyS.toFixed(1)) : null,
        passed
      });
    });

    const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

    return {
      totalTests: TEST_CASES.length,
      passedCount: results.filter(r => r.passed).length,
      detectionRatePct: leakTests ? Number(((truePos / leakTests) * 100).toFixed(1)) : 0,
      falsePositiveRatePct: nonLeakTests ? Number(((falsePos / nonLeakTests) * 100).toFixed(1)) : 0,
      falseNegativeRatePct: leakTests ? Number(((falseNeg / leakTests) * 100).toFixed(1)) : 0,
      localizationAccuracyPct: leakTests ? Number(((localizedExact / leakTests) * 100).toFixed(1)) : 0,
      sensorFaultHandledPct: sensorTests ? Number(((sensorHandled / sensorTests) * 100).toFixed(1)) : 0,
      avgLatencyS: Number(avg(latencies).toFixed(2)),
      avgAbsErrorLpm: Number(avg(absErrors).toFixed(2)),
      results
    };
  }

  return { runValidationSuite, TEST_CASES };
});
