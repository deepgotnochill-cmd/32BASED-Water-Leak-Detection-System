import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const H = require('../src/hydraulics.js');
const I = require('../src/intelligence.js');
const V = require('../src/validation.js');

console.log('Running AquaNova Engineering Test Suite...\n');

// Test 1: Mass conservation under baseline normal flow
{
  const sim = new H.HydraulicSimulator({}, 1);
  const out = sim.step(0.5);
  const qA = out.truth.nodes[0].flowLpm;
  const qD = out.truth.nodes[3].flowLpm;
  assert.ok(Math.abs(qA - 20.0) < 0.01, `Expected baseline inlet flow ~20 L/min, got ${qA}`);
  assert.ok(Math.abs(qA - qD) < 0.01, `Mass not conserved in normal flow: ${qA} vs ${qD}`);
  assert.ok(out.truth.nodes[0].pressureBar > out.truth.nodes[3].pressureBar, 'Pressure must drop along pipe direction');
  console.log('✓ Test 1: Mass conservation & Darcy-Weisbach pressure drop (Normal)');
}

// Test 2: Orifice leak increases upstream flow & drops downstream pressure
{
  const sim = new H.HydraulicSimulator({}, 2);
  sim.injectLeak('B-C', 4.5);
  const out = sim.step(0.5);
  const qB = out.truth.nodes[1].flowLpm;
  const qC = out.truth.nodes[2].flowLpm;
  const leak = out.truth.segmentLeaksLpm['B-C'];
  assert.ok(leak > 2.0, `Expected measurable orifice leak, got ${leak}`);
  assert.ok(Math.abs((qB - qC) - leak) < 0.02, 'Segment mass balance violated during leak');
  console.log(`✓ Test 2: Orifice leak B-C physics (4.5 mm => ${leak.toFixed(2)} L/min)`);
}

// Test 3: Independent Leak Intelligence detects B-C without ground-truth access
{
  const sim = new H.HydraulicSimulator({}, 3);
  const engine = new I.LeakIntelligenceEngine();
  for (let i = 0; i < 4; i++) engine.evaluate(sim.step(0.5).telemetry);
  sim.injectLeak('B-C', 4.5);
  let res;
  for (let i = 0; i < 16; i++) res = engine.evaluate(sim.step(0.5).telemetry);
  assert.equal(res.status, I.STATES.PERSISTENT, `Expected Persistent leak anomaly, got ${res.status}`);
  assert.deepEqual(res.suspectedSegments, ['B-C'], `Expected B-C, got ${res.suspectedSegments}`);
  console.log(`✓ Test 3: Independent localization matched B-C (est ${res.estimatedLossLpm.toFixed(2)} L/min)`);
}

// Test 4: Legitimate consumer demand is NOT classified as a leak
{
  const sim = new H.HydraulicSimulator({}, 4);
  const engine = new I.LeakIntelligenceEngine();
  sim.setAuthorizedDemand('B-C', 5.0);
  let res;
  for (let i = 0; i < 20; i++) res = engine.evaluate(sim.step(0.5).telemetry);
  assert.notEqual(res.status, I.STATES.PERSISTENT, 'Authorized demand must not trigger persistent leak');
  console.log(`✓ Test 4: Authorized demand (5 L/min) correctly ignored (${res.status})`);
}

// Test 5: Sensor failure is NOT misclassified as a pipe rupture
{
  const sim = new H.HydraulicSimulator({}, 5);
  const engine = new I.LeakIntelligenceEngine();
  for (let i = 0; i < 4; i++) engine.evaluate(sim.step(0.5).telemetry);
  sim.injectSensorFault('B', 'stuck');
  let res;
  for (let i = 0; i < 18; i++) res = engine.evaluate(sim.step(0.5).telemetry);
  assert.equal(res.status, I.STATES.SENSOR_FAULT, `Expected Sensor fault, got ${res.status}`);
  console.log('✓ Test 5: Stuck sensor fault suppressed (not misclassified as pipe rupture)');
}

// Test 6: Simulated isolation + repair returns system to Normal recovery
{
  const sim = new H.HydraulicSimulator({}, 6);
  const engine = new I.LeakIntelligenceEngine();
  for (let i = 0; i < 4; i++) engine.evaluate(sim.step(0.5).telemetry);
  sim.injectLeak('C-D', 5.0);
  for (let i = 0; i < 14; i++) engine.evaluate(sim.step(0.5).telemetry);
  sim.repairSegment('C-D');
  let res;
  for (let i = 0; i < 18; i++) res = engine.evaluate(sim.step(0.5).telemetry);
  assert.equal(res.status, I.STATES.NORMAL, `Expected Normal after repair recovery, got ${res.status}`);
  console.log('✓ Test 6: Repair workflow restores baseline Normal state');
}

// Test 7: Full 24-case reproducible seeded validation benchmark
{
  const summary = V.runValidationSuite();
  console.log('\n--- Validation Benchmark Summary (24 Simulated Cases) ---');
  console.log(`Passed:                ${summary.passedCount} / ${summary.totalTests}`);
  console.log(`Detection Rate:        ${summary.detectionRatePct}%`);
  console.log(`False Positive Rate:   ${summary.falsePositiveRatePct}%`);
  console.log(`False Negative Rate:   ${summary.falseNegativeRatePct}%`);
  console.log(`Localization Accuracy: ${summary.localizationAccuracyPct}%`);
  console.log(`Sensor Fault Handled:  ${summary.sensorFaultHandledPct}%`);
  console.log(`Avg Detection Latency: ${summary.avgLatencyS} s (simulated)`);
  console.log(`Avg Abs Leak Error:    ${summary.avgAbsErrorLpm} L/min`);
  const failed = summary.results.filter(r => !r.passed);
  if (failed.length) {
    console.log('\nCases not passing strict match:');
    failed.forEach(f => console.log(`  - ${f.name}: expected "${f.expected}", got "${f.predicted}"`));
  }
  assert.ok(summary.detectionRatePct >= 85, 'Detection rate should be >= 85%');
  assert.ok(summary.falsePositiveRatePct <= 10, 'False positive rate should be <= 10%');
}
console.log('\nALL ASSERTIONS PASSED.');
