/**
 * AquaNova Leak Intelligence Engine (Independent Deterministic Rule & Residual Engine)
 *
 * IMPORTANT:
 *  - This module receives ONLY noisy sensor telemetry packets and known authorized demand.
 *  - It NEVER accesses ground-truth fault locations or leak sizes.
 *  - Uses deterministic hydraulic mass-balance & Darcy-Weisbach residual rules—NOT AI/ML.
 *  - Anomaly scores (0-100) are explicitly uncalibrated heuristic scores, not probabilities.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AquaNovaIntelligence = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const SEGMENTS = ['A-B', 'B-C', 'C-D'];
  const NODES = ['A', 'B', 'C', 'D'];

  const STATES = {
    NORMAL: 'Normal',
    MONITORING: 'Monitoring',
    TRANSIENT: 'Transient disturbance',
    SUSPECTED: 'Suspected leak',
    PERSISTENT: 'Persistent leak anomaly',
    SENSOR_FAULT: 'Sensor fault',
    INSUFFICIENT: 'Insufficient data',
    RECOVERY: 'Recovery'
  };

  class LeakIntelligenceEngine {
    constructor(options = {}) {
      this.options = {
        flowThresholdLpm: 1.25,       // unexplained mass-balance residual threshold
        pressResidualThresholdBar: 0.08, // pressure drop beyond expected baseline
        persistenceWindowS: 3.0,      // seconds anomaly must persist before alert
        recoveryWindowS: 2.0,         // seconds clean readings needed to confirm recovery
        emaAlpha: 0.35,               // exponential smoothing factor for noise filtering
        expectedSegDropBar: 0.06,     // baseline friction drop estimate at ~20 L/min
        ...options
      };
      this.reset();
    }

    reset() {
      this.history = [];
      this.smoothedFlow = { A: null, B: null, C: null, D: null };
      this.smoothedPress = { A: null, B: null, C: null, D: null };
      this.lastSeenRaw = { A: null, B: null, C: null, D: null };
      this.stuckCount = { A: 0, B: 0, C: 0, D: 0 };
      this.baselinePress = { A: 3.30, B: 3.24, C: 3.18, D: 3.12 };
      this.segmentPersistS = { 'A-B': 0, 'B-C': 0, 'C-D': 0 };
      this.cleanRecoveryS = 0;
      this.wasInAlert = false;
      this.lastStatus = STATES.NORMAL;
      this.firstAlertTimeS = null;
      this.lastEvalTimeS = 0;
      this.incidents = [];
      this.trendStats = {
        transientCount: 0,
        connectivityDrops: 0,
        residualSlope: 0,
        sensorDriftEvents: 0
      };
    }

    setOptions(partial) {
      this.options = { ...this.options, ...partial };
    }

    evaluate(telemetry) {
      const t = telemetry.timestampS;
      const dt = Math.max(0.05, t - this.lastEvalTimeS);
      this.lastEvalTimeS = t;

      const packets = telemetry.packets || [];
      const auth = telemetry.reportedAuthDemandLpm || { 'A-B': 0, 'B-C': 0, 'C-D': 0 };
      const isolated = telemetry.isolatedSegments || { 'A-B': false, 'B-C': false, 'C-D': false };

      const byNode = {};
      let offlineNodes = [];
      let faultyNodes = [];
      let staleLatency = telemetry.latencyS || 0;

      packets.forEach(p => {
        byNode[p.nodeId] = p;
        if (!p.connected || p.flowLpm === null || p.pressureBar === null) {
          offlineNodes.push(p.nodeId);
          this.trendStats.connectivityDrops += (!p.connected ? 1 : 0);
        } else {
          // Stuck-value detector (real physical sensors exhibit micro-noise)
          const prev = this.lastSeenRaw[p.nodeId];
          if (prev !== null && prev.flow === p.flowLpm && prev.press === p.pressureBar) {
            this.stuckCount[p.nodeId] += 1;
          } else {
            this.stuckCount[p.nodeId] = 0;
          }
          this.lastSeenRaw[p.nodeId] = { flow: p.flowLpm, press: p.pressureBar };

          if (this.stuckCount[p.nodeId] >= 4 || p.sensorStatus === 'STUCK' || p.sensorStatus === 'DRIFT') {
            faultyNodes.push(p.nodeId);
            if (p.sensorStatus === 'DRIFT') this.trendStats.sensorDriftEvents += 1;
          }

          // EMA noise filtering
          const a = this.options.emaAlpha;
          this.smoothedFlow[p.nodeId] = this.smoothedFlow[p.nodeId] === null
            ? p.flowLpm
            : a * p.flowLpm + (1 - a) * this.smoothedFlow[p.nodeId];
          this.smoothedPress[p.nodeId] = this.smoothedPress[p.nodeId] === null
            ? p.pressureBar
            : a * p.pressureBar + (1 - a) * this.smoothedPress[p.nodeId];
        }
      });

      const validCount = NODES.filter(n => !offlineNodes.includes(n) && byNode[n] && byNode[n].flowLpm !== null).length;

      // Global pressure spike detector (distinguish transient hammer wave from localized loss)
      const avgP = NODES.reduce((s, n) => s + (this.smoothedPress[n] || 0), 0) / Math.max(1, validCount);
      const inletDeltaP = this.smoothedPress.A !== null ? Math.abs(this.smoothedPress.A - this.baselinePress.A) : 0;

      // Evaluate each adjacent segment independently using mass balance & pressure residual
      const segmentMetrics = [];
      let totalEstimatedLossLpm = 0;

      for (let i = 0; i < 3; i++) {
        const seg = SEGMENTS[i];
        const upId = NODES[i];
        const downId = NODES[i + 1];
        const upOk = !offlineNodes.includes(upId) && this.smoothedFlow[upId] !== null;
        const downOk = !offlineNodes.includes(downId) && this.smoothedFlow[downId] !== null;

        if (!upOk || !downOk || isolated[seg]) {
          this.segmentPersistS[seg] = 0;
          segmentMetrics.push({
            segment: seg,
            upId,
            downId,
            available: false,
            isolated: Boolean(isolated[seg]),
            qIn: upOk ? this.smoothedFlow[upId] : null,
            qOut: downOk ? this.smoothedFlow[downId] : null,
            authDemand: auth[seg] || 0,
            unexplainedLossLpm: 0,
            observedDropBar: 0,
            expectedDropBar: this.options.expectedSegDropBar,
            pressureResidualBar: 0,
            anomalyScore: 0,
            persistS: 0
          });
          continue;
        }

        const qIn = this.smoothedFlow[upId];
        const qOut = this.smoothedFlow[downId];
        const authQ = auth[seg] || 0;
        const unexplainedLossLpm = qIn - qOut - authQ;

        const observedDropBar = this.smoothedPress[upId] - this.smoothedPress[downId];
        // Scale expected friction drop roughly with Q^2 relative to 20 L/min baseline
        const expectedDropBar = this.options.expectedSegDropBar * Math.pow(Math.max(0.2, qIn / 20.0), 1.85);
        const pressureResidualBar = observedDropBar - expectedDropBar;

        // Evidence fusion -> uncalibrated heuristic anomaly score (0..100)
        const flowExcess = Math.max(0, unexplainedLossLpm - this.options.flowThresholdLpm * 0.45);
        const flowTerm = Math.min(68, (flowExcess / Math.max(0.5, this.options.flowThresholdLpm)) * 38);
        const pressTerm = Math.min(32, (Math.max(0, pressureResidualBar) / Math.max(0.03, this.options.pressResidualThresholdBar)) * 22);
        const sensorPenalty = (faultyNodes.includes(upId) || faultyNodes.includes(downId)) ? 0.55 : 1.0;

        let rawScore = (flowTerm + pressTerm) * sensorPenalty;
        rawScore = Math.max(0, Math.min(100, rawScore));

        const overThresh = unexplainedLossLpm >= this.options.flowThresholdLpm &&
                           !(faultyNodes.includes(upId) || faultyNodes.includes(downId));

        if (overThresh) {
          this.segmentPersistS[seg] += dt;
        } else {
          // Hysteresis decay rather than instant reset
          this.segmentPersistS[seg] = Math.max(0, this.segmentPersistS[seg] - dt * 1.4);
        }

        if (unexplainedLossLpm >= this.options.flowThresholdLpm * 0.8 && !faultyNodes.includes(upId) && !faultyNodes.includes(downId)) {
          totalEstimatedLossLpm += Math.max(0, unexplainedLossLpm);
        }

        segmentMetrics.push({
          segment: seg,
          upId,
          downId,
          available: true,
          isolated: false,
          qIn,
          qOut,
          authDemand: authQ,
          unexplainedLossLpm,
          observedDropBar,
          expectedDropBar,
          pressureResidualBar,
          anomalyScore: Math.round(rawScore),
          persistS: this.segmentPersistS[seg]
        });
      }

      // Rank segments by anomaly score & persistence
      const ranked = [...segmentMetrics].filter(m => m.available).sort((a, b) => (b.anomalyScore + b.persistS * 12) - (a.anomalyScore + a.persistS * 12));
      const top = ranked[0] || null;
      const maxScore = top ? top.anomalyScore : 0;

      // Determine overall engine state (8 honest states)
      const activeLeakingSegs = segmentMetrics.filter(m => m.available && m.persistS >= this.options.persistenceWindowS);
      const anyMonitoringSeg = segmentMetrics.some(m => m.available && m.unexplainedLossLpm >= this.options.flowThresholdLpm * 0.85);
      const globalTransient = inletDeltaP > 0.14 && !anyMonitoringSeg;

      let status = STATES.NORMAL;
      let suspectedSegments = [];
      let evidence = [];
      let recommendation = 'Continue routine distributed monitoring. All segments within expected mass balance.';

      if (validCount < 2) {
        status = STATES.INSUFFICIENT;
        evidence.push(`Only ${validCount} of 4 sensor nodes are reporting valid telemetry.`);
        recommendation = 'Restore telemetry link or power to offline nodes before relying on automated localization.';
      } else if (faultyNodes.length > 0 && activeLeakingSegs.length === 0) {
        status = STATES.SENSOR_FAULT;
        evidence.push(`Abnormal sensor behavior detected on Node ${faultyNodes.join(', ')}.`);
        evidence.push('Mass-balance alert suppressed to avoid misclassifying sensor fault as a pipe rupture.');
        recommendation = `Inspect and recalibrate Node ${faultyNodes.join(', ')} transducer/flow meter before scheduling excavation.`;
      } else if (activeLeakingSegs.length > 0) {
        status = STATES.PERSISTENT;
        suspectedSegments = activeLeakingSegs.map(m => m.segment);
        this.wasInAlert = true;
        this.cleanRecoveryS = 0;
        if (this.firstAlertTimeS === null) this.firstAlertTimeS = t;
        activeLeakingSegs.forEach(m => {
          evidence.push(`Segment ${m.segment}: ${m.qIn.toFixed(1)} L/min in vs ${m.qOut.toFixed(1)} L/min out (auth demand ${m.authDemand.toFixed(1)} L/min).`);
          evidence.push(`Unexplained loss: ${m.unexplainedLossLpm.toFixed(2)} L/min; ΔP residual: ${m.pressureResidualBar >= 0 ? '+' : ''}${m.pressureResidualBar.toFixed(3)} bar.`);
          evidence.push(`Anomaly persisted ${m.persistS.toFixed(1)}s (threshold ${this.options.persistenceWindowS.toFixed(1)}s).`);
        });
        recommendation = `Dispatch inspection team to verify suspected segment ${suspectedSegments.join(', ')}. Confirm physical leak before operator-authorized isolation.`;
      } else if (anyMonitoringSeg && top && top.persistS > 0.3) {
        status = STATES.SUSPECTED;
        suspectedSegments = [top.segment];
        evidence.push(`Possible unexplained flow drop in ${top.segment}: ${top.unexplainedLossLpm.toFixed(2)} L/min.`);
        evidence.push(`Evaluating persistence: ${top.persistS.toFixed(1)}s / ${this.options.persistenceWindowS.toFixed(1)}s.`);
        recommendation = `Hold automated alert until anomaly persists past ${this.options.persistenceWindowS.toFixed(1)}s to filter transient noise.`;
      } else if (globalTransient) {
        status = STATES.TRANSIENT;
        this.trendStats.transientCount += 1;
        evidence.push(`Upstream pressure fluctuated by ${inletDeltaP.toFixed(2)} bar relative to baseline.`);
        evidence.push('Mass balance across adjacent segments stayed consistent—no sustained loss confirmed.');
        recommendation = 'Transient disturbance filtered. No excavation or valve closure recommended.';
      } else if (this.wasInAlert) {
        this.cleanRecoveryS += dt;
        if (this.cleanRecoveryS < this.options.recoveryWindowS) {
          status = STATES.RECOVERY;
          evidence.push(`Balanced flow restored (${this.cleanRecoveryS.toFixed(1)}s / ${this.options.recoveryWindowS.toFixed(1)}s verification window).`);
          recommendation = 'Verifying sustained post-repair stability before clearing incident.';
        } else {
          this.wasInAlert = false;
          this.firstAlertTimeS = null;
          status = STATES.NORMAL;
        }
      } else if (staleLatency > 1.5 || offlineNodes.length > 0) {
        status = STATES.MONITORING;
        evidence.push(offlineNodes.length > 0
          ? `Node ${offlineNodes.join(', ')} offline; remaining adjacent segments monitored.`
          : `Elevated telemetry latency (${staleLatency.toFixed(1)}s).`);
        recommendation = 'Check gateway connectivity while continuing reduced-coverage monitoring.';
      }

      // Maintain rolling history (last ~120 samples)
      const record = {
        t,
        status,
        maxScore,
        totalEstimatedLossLpm,
        suspectedSegments,
        segmentMetrics
      };
      this.history.push(record);
      if (this.history.length > 120) this.history.shift();

      // Experimental trend analysis -> maintenance priority score (0-100)
      if (this.history.length >= 12) {
        const half = Math.floor(this.history.length / 2);
        const firstAvg = this.history.slice(0, half).reduce((s, r) => s + r.totalEstimatedLossLpm, 0) / half;
        const secondAvg = this.history.slice(half).reduce((s, r) => s + r.totalEstimatedLossLpm, 0) / (this.history.length - half);
        this.trendStats.residualSlope = secondAvg - firstAvg;
      }
      const priorityScore = Math.min(100, Math.round(
        (activeLeakingSegs.length > 0 ? 55 : 0) +
        Math.max(0, this.trendStats.residualSlope * 10) +
        Math.min(20, this.trendStats.transientCount * 0.4) +
        Math.min(20, this.trendStats.connectivityDrops * 0.5) +
        (faultyNodes.length > 0 ? 25 : 0)
      ));

      // Log incident transitions
      if (status !== this.lastStatus) {
        this.incidents.unshift({
          timestampS: t,
          from: this.lastStatus,
          to: status,
          segment: suspectedSegments.join(', ') || 'Network',
          estLossLpm: totalEstimatedLossLpm,
          note: evidence[0] || recommendation
        });
        if (this.incidents.length > 25) this.incidents.pop();
        this.lastStatus = status;
      }

      return {
        timestampS: t,
        status,
        anomalyScore: maxScore, // Explicitly uncalibrated heuristic score
        suspectedSegments,
        estimatedLossLpm: totalEstimatedLossLpm,
        segmentMetrics,
        offlineNodes,
        faultyNodes,
        validCount,
        latencyS: staleLatency,
        evidence: evidence.length ? evidence : [
          `All ${validCount} connected nodes reporting balanced flow and expected friction gradient.`,
          `Average system pressure: ${avgP.toFixed(2)} bar.`
        ],
        recommendation,
        priorityScore,
        trendStats: { ...this.trendStats },
        incidents: this.incidents,
        firstAlertTimeS: this.firstAlertTimeS
      };
    }
  }

  return {
    LeakIntelligenceEngine,
    STATES,
    SEGMENTS,
    NODES
  };
});
