import test from "node:test";
import assert from "node:assert/strict";
import { buildDag, getTransitiveDependents, isEligible } from "./dag";
import {
  calibrateMember,
  calibrateMembers,
  computeConformalCorrection,
  detectDrift,
  extractSamples,
} from "./calibration";
import { computeForecast } from "./forecast";
import { computePrioritization, DEFAULT_WEIGHTS } from "./prioritization";
import { computeReadiness } from "./readiness";
import { runDemoIntelligence } from "./demo";
import type { IntelligenceInput, NormalizedTask } from "./types";

function makeInput(overrides: Partial<IntelligenceInput> = {}): IntelligenceInput {
  return {
    projectId: "proj-1",
    projectName: "Test Project",
    tasks: [],
    members: [
      { id: "u1", name: "Alice", skills: ["typescript", "react", "frontend"] },
      { id: "u2", name: "Bob", skills: ["backend", "database", "api"] },
    ],
    milestones: [],
    deadline: null,
    github: {
      openPRCount: null,
      failedChecks: null,
      staleBranchCount: null,
      hasReadme: null,
      securityAlerts: null,
    },
    currentUserId: "u1",
    simulationRuns: 200,
    ...overrides,
  };
}

test("DAG: topological sort, critical path, transitive dependents, and cycle detection", () => {
  const tasks: NormalizedTask[] = [
    { id: "t1", title: "A", status: "TODO", estimate: 4, dependsOnIds: [] },
    { id: "t2", title: "B", status: "TODO", estimate: 10, dependsOnIds: ["t1"] },
    { id: "t3", title: "C", status: "TODO", estimate: 2, dependsOnIds: ["t1"] },
    { id: "t4", title: "D", status: "TODO", estimate: 5, dependsOnIds: ["t2", "t3"] },
  ];

  const dag = buildDag(tasks);
  assert.equal(dag.error, null);
  assert.ok("nodes" in dag);
  assert.equal(dag.makespan, 19); // 4 + 10 + 5
  assert.equal(dag.nodes.get("t2")?.onCriticalPath, true);
  assert.equal(dag.nodes.get("t3")?.onCriticalPath, false);

  const depsOfT1 = getTransitiveDependents("t1", dag.nodes);
  assert.deepEqual(new Set(["t2", "t3", "t4"]), depsOfT1);

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  assert.equal(isEligible("t1", dag.nodes, taskMap).eligible, true);
  assert.equal(isEligible("t2", dag.nodes, taskMap).eligible, false);

  // Cycle detection
  const cyclic: NormalizedTask[] = [
    { id: "a", title: "A", status: "TODO", estimate: 4, dependsOnIds: ["b"] },
    { id: "b", title: "B", status: "TODO", estimate: 4, dependsOnIds: ["a"] },
  ];
  const cycleRes = buildDag(cyclic);
  assert.ok(cycleRes.error !== null);
  assert.match(cycleRes.error, /Circular dependency/i);
});

test("Calibration: cold-start prior and Empirical-Bayes shrinkage", () => {
  const cold = calibrateMember("u1", [], 0.223, 0.45);
  assert.equal(cold.isColdStart, true);
  assert.equal(cold.sampleCount, 0);
  assert.equal(cold.mu, 0.223);

  const now = Date.now();
  const tasks: NormalizedTask[] = [
    {
      id: "t1",
      title: "Done 1",
      status: "DONE",
      estimate: 4,
      assigneeId: "u1",
      startedAt: new Date(now - 8 * 3600 * 1000),
      completedAt: new Date(now), // 8h actual vs 4h est => ln(2) ≈ 0.693
      dependsOnIds: [],
    },
    {
      id: "t2",
      title: "Done 2",
      status: "DONE",
      estimate: 4,
      assigneeId: "u1",
      startedAt: new Date(now - 8 * 3600 * 1000),
      completedAt: new Date(now),
      dependsOnIds: [],
    },
  ];
  const samples = extractSamples(tasks);
  assert.equal(samples.length, 2);

  const map = calibrateMembers(["u1", "u2"], samples);
  const u1 = map.get("u1")!;
  const u2 = map.get("u2")!;
  assert.equal(u1.isColdStart, false);
  assert.equal(u1.sampleCount, 2);
  assert.equal(u2.isColdStart, true);
  assert.ok(Number.isFinite(u1.mu) && Number.isFinite(u1.sigma));
});

test("CUSUM drift detection: insufficient data, ok, and warning", () => {
  const now = Date.now();
  const few = detectDrift([]);
  assert.equal(few.status, "insufficient_data");

  const okTasks: NormalizedTask[] = Array.from({ length: 6 }, (_, i) => ({
    id: `ok-${i}`,
    title: "OK",
    status: "DONE",
    estimate: 4,
    startedAt: new Date(now - 4 * 3600 * 1000),
    completedAt: new Date(now), // 4h actual == 4h est => ln(1)=0
    dependsOnIds: [],
  }));
  assert.equal(detectDrift(okTasks).status, "ok");

  const badTasks: NormalizedTask[] = Array.from({ length: 8 }, (_, i) => ({
    id: `bad-${i}`,
    title: "Late",
    status: "DONE",
    estimate: 2,
    startedAt: new Date(now - 16 * 3600 * 1000),
    completedAt: new Date(now), // 16h actual vs 2h est => ln(8) ≈ 2.08
    dependsOnIds: [],
  }));
  const drift = detectDrift(badTasks);
  assert.equal(drift.status, "warning");
  assert.ok(drift.signal > drift.threshold);
});

test("Conformal recalibration: fallback vs >=10 samples", () => {
  const fallback = computeConformalCorrection([1, 2, 3]);
  assert.equal(fallback.applied, false);
  assert.ok(fallback.adjustedMultiplier > 1);

  const calibrated = computeConformalCorrection([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(calibrated.applied, true);
});

test("Monte Carlo forecast: determinism, quantiles, unassigned warning, and What-If", () => {
  const deadline = new Date(Date.now() + 20 * 24 * 3600 * 1000);
  const input = makeInput({
    deadline: { date: deadline, label: "Release" },
    tasks: [
      { id: "t1", title: "API endpoint", status: "TODO", estimate: 8, assigneeId: "u2", dependsOnIds: [] },
      { id: "t2", title: "React UI", status: "TODO", estimate: 12, assigneeId: "u1", dependsOnIds: ["t1"] },
      { id: "t3", title: "Unassigned docs", status: "TODO", estimate: 4, assigneeId: null, dependsOnIds: [] },
    ],
  });

  const f1 = computeForecast(input);
  const f2 = computeForecast(input);
  assert.equal(f1.cycleError, null);
  assert.ok(f1.p50 && f1.p80 && f1.p90);
  assert.ok(f1.p50!.getTime() <= f1.p80!.getTime());
  assert.ok(f1.p80!.getTime() <= f1.p90!.getTime());
  assert.equal(f1.onTimeProb, f2.onTimeProb);
  assert.ok(f1.unassignedWarning !== null);
  assert.ok((f1.completionDistribution?.length ?? 0) > 0);

  // What-If: tight deadline lowers on-time probability without mutating input
  const tightDeadline = new Date(Date.now() + 2 * 24 * 3600 * 1000);
  const scenario = computeForecast(input, { deadline: tightDeadline });
  assert.equal(scenario.isScenario, true);
  assert.ok((scenario.onTimeProb ?? 1) <= (f1.onTimeProb ?? 0));
});

test("Prioritization: excludes DONE, respects dependencies, handles BLOCKED & empty inputs", () => {
  const emptyPrio = computePrioritization(makeInput({ tasks: [] }), []);
  assert.equal(emptyPrio.nextBestTask, null);
  assert.equal(emptyPrio.rankedTasks.length, 0);

  const input = makeInput({
    tasks: [
      { id: "done-1", title: "Done task", status: "DONE", estimate: 4, dependsOnIds: [] },
      { id: "blk-1", title: "Blocked task", status: "BLOCKED", estimate: 4, dependsOnIds: [] },
      { id: "t1", title: "React frontend form", status: "TODO", estimate: 8, dependsOnIds: [] },
      { id: "t2", title: "Downstream task", status: "TODO", estimate: 16, dependsOnIds: ["t1"] },
    ],
  });

  const prio = computePrioritization(input, [
    { taskId: "t1", criticalityIndex: 0.9 },
    { taskId: "t2", criticalityIndex: 0.9 },
  ]);

  // DONE excluded
  assert.equal(prio.rankedTasks.some((t) => t.taskId === "done-1"), false);
  // t1 is eligible, t2 is ineligible because it depends on t1
  const t2 = prio.rankedTasks.find((t) => t.taskId === "t2")!;
  assert.equal(t2.isEligible, false);
  // nextBestTask should not be BLOCKED and must be eligible
  assert.equal(prio.nextBestTask?.taskId, "t1");
  // Weights sum to 1.0
  const weightSum = Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(weightSum - 1.0) < 1e-9);
});

test("Readiness: missing signals are unavailable, never counted as passed", () => {
  const input = makeInput({
    tasks: [
      { id: "t1", title: "Task 1", status: "DONE", estimate: 10, dependsOnIds: [] },
      { id: "t2", title: "Task 2", status: "BLOCKED", estimate: 10, dependsOnIds: [] },
    ],
    github: {
      openPRCount: null,
      failedChecks: null,
      staleBranchCount: null,
      hasReadme: null,
      securityAlerts: null,
    },
  });

  const readiness = computeReadiness(input, null);
  const ci = readiness.signals.find((s) => s.key === "ci_checks")!;
  assert.equal(ci.status, "unavailable");
  assert.equal(ci.contribution, 0);
  assert.ok(readiness.criticalBlockers.length >= 1); // blocked task
  assert.match(readiness.disclaimer, /Advisory only/i);
});

test("Demo intelligence runs cleanly end-to-end", () => {
  const demo = runDemoIntelligence();
  assert.equal(demo.forecast.cycleError, null);
  assert.ok(demo.prioritization.nextBestTask !== null);
  assert.ok(demo.readiness.score >= 0 && demo.readiness.score <= 1);
});

