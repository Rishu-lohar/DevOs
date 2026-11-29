/**
 * Intelligence Engine — Delivery Forecast (Monte Carlo)
 * Pure TypeScript. No DB/HTTP/UI imports.
 *
 * Schedule model: serial per-developer queue respecting DAG dependencies.
 * Duration: lognormal with Empirical-Bayes calibrated parameters.
 */

import type {
  IntelligenceInput,
  ForecastResult,
  TaskCriticality,
  MilestoneRisk,
  NormalizedTask,
} from "./types";
import { buildDag, effectiveDuration } from "./dag";
import {
  extractSamples,
  calibrateMembers,
  detectDrift,
  mulberry32,
  boxMuller,
  computeConformalCorrection,
} from "./calibration";

const DEFAULT_HOURS_PER_DAY = 8;
const DEFAULT_RUNS = 2000;
const SEED = 0xdeadbeef;
// Skill mismatch slowdown multiplier (modest, documented)
const SKILL_MISMATCH_MULTIPLIER = 1.15;

// ── Working day calendar ─────────────────────────────────────────────

/**
 * Add `hours` working hours to `startDate` at `hoursPerDay` per day.
 * Skips weekends (Sat=6, Sun=0).
 */
export function addWorkingHours(
  startDate: Date,
  hours: number,
  hoursPerDay: number,
): Date {
  if (hours <= 0) return new Date(startDate);
  let remaining = hours;
  const result = new Date(startDate);

  while (remaining > 0) {
    result.setDate(result.getDate() + 1);
    const dow = result.getDay();
    if (dow === 0 || dow === 6) continue; // skip weekend
    remaining -= hoursPerDay;
  }
  return result;
}

/**
 * Working hours between two dates (Mon–Fri).
 */
export function workingHoursBetween(
  from: Date,
  to: Date,
  hoursPerDay: number,
): number {
  if (to <= from) return 0;
  let hours = 0;
  const cursor = new Date(from);
  while (cursor < to) {
    cursor.setDate(cursor.getDate() + 1);
    const dow = cursor.getDay();
    if (dow !== 0 && dow !== 6) hours += hoursPerDay;
  }
  return hours;
}

// ── Single simulation run ────────────────────────────────────────────

interface SimRun {
  finishDate: Date;
  criticalChain: Set<string>;
  taskFinishTimes: Map<string, number>; // hours from now
}

function simulateOnce(
  tasks: NormalizedTask[],
  memberIds: string[],
  calibrations: Map<string, { mu: number; sigma: number }>,
  taskSkillMatch: Map<string, boolean>, // taskId → has skill match
  hoursPerDay: number,
  randNormal: () => number,
  now: Date,
): SimRun {
  const remaining = tasks.filter((t) => t.status !== "DONE");

  // Developer availability: when each dev finishes their current task
  const devAvailable = new Map<string, number>();
  for (const id of memberIds) devAvailable.set(id, 0);

  // For unassigned tasks, treat as unlimited parallel (optimistic)
  const taskFinishTimes = new Map<string, number>();
  // DONE tasks finish at 0
  for (const t of tasks) {
    if (t.status === "DONE") taskFinishTimes.set(t.id, 0);
  }

  // Build predecessor finish time lookup
  function getPredsFinish(task: NormalizedTask): number {
    return task.dependsOnIds.reduce((max, depId) => {
      const f = taskFinishTimes.get(depId) ?? 0;
      return Math.max(max, f);
    }, 0);
  }

  // Topological processing (we process tasks one by one in dependency order)
  // Build a simple ordering: tasks with no unfinished predecessors first
  const processed = new Set<string>(
    tasks.filter((t) => t.status === "DONE").map((t) => t.id),
  );
  const queue = [...remaining];
  let iterations = 0;
  const maxIterations = remaining.length * remaining.length + 10;

  while (queue.length > 0 && iterations++ < maxIterations) {
    const idx = queue.findIndex((t) =>
      t.dependsOnIds.every(
        (depId) => processed.has(depId) || !tasks.find((x) => x.id === depId),
      ),
    );
    if (idx === -1) {
      // Remaining tasks can't be scheduled (cycle or missing deps), assign large value
      for (const t of queue) {
        taskFinishTimes.set(t.id, 1e9);
        processed.add(t.id);
      }
      break;
    }

    const task = queue.splice(idx, 1)[0]!;
    const cal = calibrations.get(task.assigneeId ?? "__unassigned__") ??
      calibrations.get("__unassigned__") ?? { mu: 0.223, sigma: 0.45 };

    // Lognormal sample
    const z = randNormal();
    const baseEst = effectiveDuration(task, 4);
    let sampled = baseEst * Math.exp(cal.mu + cal.sigma * z);
    if (sampled < 0.1) sampled = 0.1;

    // Skill mismatch penalty
    if (task.assigneeId && taskSkillMatch.get(task.id) === false) {
      sampled *= SKILL_MISMATCH_MULTIPLIER;
    }

    // Schedule
    const predsFinish = getPredsFinish(task);
    if (task.assigneeId) {
      const devReady = devAvailable.get(task.assigneeId) ?? 0;
      const startTime = Math.max(devReady, predsFinish);
      const finishTime = startTime + sampled;
      devAvailable.set(task.assigneeId, finishTime);
      taskFinishTimes.set(task.id, finishTime);
    } else {
      // Unassigned: optimistic parallel
      const finishTime = predsFinish + sampled;
      taskFinishTimes.set(task.id, finishTime);
    }

    processed.add(task.id);
  }

  const makespan = Math.max(0, ...Array.from(taskFinishTimes.values()).filter(v => v < 1e8));
  const finishDate = addWorkingHours(now, makespan, hoursPerDay);

  // Identify critical chain: tasks on the longest path in this run
  const criticalChain = new Set<string>();
  // Simple: tasks whose finish time equals makespan (within epsilon)
  const eps = 0.001;
  for (const [id, ft] of taskFinishTimes) {
    if (Math.abs(ft - makespan) < eps) {
      criticalChain.add(id);
      // Add predecessors on the critical chain
      let cur = id;
      let found = true;
      while (found) {
        found = false;
        const task = tasks.find((t) => t.id === cur);
        if (!task) break;
        for (const depId of task.dependsOnIds) {
          const depFinish = taskFinishTimes.get(depId) ?? 0;
          const depEst = effectiveDuration(task, 4);
          const startOfCur = (taskFinishTimes.get(cur) ?? 0) - depEst;
          if (Math.abs(depFinish - startOfCur) < 1) {
            if (!criticalChain.has(depId)) {
              criticalChain.add(depId);
              cur = depId;
              found = true;
              break;
            }
          }
        }
      }
    }
  }

  return { finishDate, criticalChain, taskFinishTimes };
}

// ── Main forecast function ────────────────────────────────────────────

export function computeForecast(
  input: IntelligenceInput,
  scenarioOverrides?: Partial<{
    taskAssignments: Record<string, string | null>;
    deadline: Date;
    additionalMembers: string[];
  }>,
): ForecastResult {
  const now = new Date();
  const hoursPerDay = input.hoursPerDay ?? DEFAULT_HOURS_PER_DAY;
  const runs = input.simulationRuns ?? DEFAULT_RUNS;

  const tasks = input.tasks;
  const isScenario = !!scenarioOverrides;

  // Apply scenario overrides to task assignments
  let effectiveTasks = tasks;
  if (scenarioOverrides?.taskAssignments) {
    effectiveTasks = tasks.map((t) => {
      const newAssignee = scenarioOverrides.taskAssignments![t.id];
      if (newAssignee !== undefined) return { ...t, assigneeId: newAssignee ?? undefined };
      return t;
    });
  }

  // Check for cycles
  const dagResult = buildDag(effectiveTasks);
  if (dagResult.error !== null) {
    return {
      p50: null, p80: null, p90: null,
      onTimeProb: null,
      expectedRemainingHours: 0,
      taskCriticality: [],
      milestoneRisks: [],
      driftStatus: { status: "insufficient_data", signal: 0, threshold: 4, sampleCount: 0 },
      memberCalibrations: [],
      dataQuality: { completedTasksWithTiming: 0, memberCalibrationSamples: {}, note: "" },
      conformalApplied: false,
      conformalNote: "",
      cycleError: dagResult.error,
      warnings: [dagResult.error],
    };
  }

  // Calibration
  const samples = extractSamples(effectiveTasks);
  const memberIds = input.members.map((m) => m.id);
  const calibrations = calibrateMembers(memberIds, samples);
  const drift = detectDrift(effectiveTasks);

  // Skill matching: infer from task title/description keywords vs member skills
  const taskSkillMatch = new Map<string, boolean>();
  for (const task of effectiveTasks) {
    if (!task.assigneeId) { taskSkillMatch.set(task.id, true); continue; }
    const member = input.members.find((m) => m.id === task.assigneeId);
    if (!member || member.skills.length === 0) { taskSkillMatch.set(task.id, true); continue; }
    const taskText = `${task.title} ${task.description ?? ""}`.toLowerCase();
    const hasMatch = member.skills.some((skill) =>
      taskText.includes(skill.toLowerCase()),
    );
    taskSkillMatch.set(task.id, hasMatch);
  }

  // Check for unassigned tasks
  const unassigned = effectiveTasks.filter(
    (t) => !t.assigneeId && t.status !== "DONE",
  );
  const unassignedWarning =
    unassigned.length > 0
      ? `${unassigned.length} task(s) are unassigned. They are treated as running in unlimited parallel, which is optimistic. Assign them for a more accurate forecast.`
      : null;

  // Monte Carlo simulation
  const rand = mulberry32(SEED);
  const randNormal = boxMuller(rand);

  const finishDates: Date[] = [];
  const criticalityCounts = new Map<string, number>();
  for (const t of effectiveTasks) criticalityCounts.set(t.id, 0);

  const milestoneFinishDates = new Map<string, Date[]>();
  for (const ms of input.milestones) {
    milestoneFinishDates.set(ms.id, []);
  }

  for (let i = 0; i < runs; i++) {
    const run = simulateOnce(
      effectiveTasks,
      memberIds,
      calibrations,
      taskSkillMatch,
      hoursPerDay,
      randNormal,
      now,
    );
    finishDates.push(run.finishDate);
    for (const id of run.criticalChain) {
      criticalityCounts.set(id, (criticalityCounts.get(id) ?? 0) + 1);
    }

    // Milestone finish: when are all milestone tasks done?
    for (const ms of input.milestones) {
      const msTasks = effectiveTasks.filter(
        (t) => t.milestoneId === ms.id && t.status !== "DONE",
      );
      if (msTasks.length === 0) {
        milestoneFinishDates.get(ms.id)!.push(new Date(0));
        continue;
      }
      const latestFinish = Math.max(
        ...msTasks.map((t) => run.taskFinishTimes.get(t.id) ?? 0),
      );
      milestoneFinishDates
        .get(ms.id)!
        .push(addWorkingHours(now, latestFinish, hoursPerDay));
    }
  }

  // Sort finish dates
  finishDates.sort((a, b) => a.getTime() - b.getTime());

  // Apply conformal correction (using documented fallback)
  const conformal = computeConformalCorrection([]); // no historical residuals yet
  
  function percentile(arr: Date[], p: number): Date {
    const idx = Math.min(
      Math.floor((p / 100) * arr.length),
      arr.length - 1,
    );
    let d = arr[idx]!;
    // Apply conformal multiplier to P80/P90 (add extra buffer days)
    if (!conformal.applied && p >= 80) {
      const extraDays = Math.round((conformal.adjustedMultiplier - 1) * 30); // conservative
      d = new Date(d);
      d.setDate(d.getDate() + extraDays);
    }
    return d;
  }

  const p50 = percentile(finishDates, 50);
  const p80 = percentile(finishDates, 80);
  const p90 = percentile(finishDates, 90);

  // On-time probability
  let onTimeProb: number | null = null;
  const effectiveDeadline = scenarioOverrides?.deadline ?? input.deadline?.date ?? null;
  if (effectiveDeadline) {
    const onTime = finishDates.filter((d) => d <= effectiveDeadline).length;
    onTimeProb = onTime / runs;
  }

  // Completion distribution buckets (up to 12 bins)
  const completionDistribution: {
    date: string;
    label: string;
    count: number;
    cumulativePct: number;
  }[] = [];
  if (finishDates.length > 0) {
    const minTs = finishDates[0]!.getTime();
    const maxTs = finishDates[finishDates.length - 1]!.getTime();
    const span = Math.max(1, maxTs - minTs);
    const numBins = Math.min(12, Math.max(1, Math.ceil(span / (1000 * 3600 * 24)) + 1));
    const binCounts = new Array<number>(numBins).fill(0);
    for (const d of finishDates) {
      const idx = Math.min(
        numBins - 1,
        Math.floor(((d.getTime() - minTs) / span) * numBins),
      );
      binCounts[idx]! += 1;
    }
    let cumulative = 0;
    for (let i = 0; i < numBins; i++) {
      const binTs = minTs + ((i + 0.5) / numBins) * span;
      const binDate = new Date(binTs);
      const count = binCounts[i]!;
      cumulative += count;
      completionDistribution.push({
        date: binDate.toISOString().slice(0, 10),
        label: binDate.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        }),
        count,
        cumulativePct: Math.round((cumulative / runs) * 100),
      });
    }
  }

  // Expected remaining hours
  const expectedRemainingHours =
    effectiveTasks
      .filter((t) => t.status !== "DONE")
      .reduce((sum, t) => sum + (t.estimate ?? 4), 0) * Math.exp(0.223); // prior-adjusted

  // Task criticality indices
  const taskCriticality: TaskCriticality[] = [];
  for (const [taskId, count] of criticalityCounts) {
    taskCriticality.push({ taskId, criticalityIndex: count / runs });
  }

  // Milestone risks
  const milestoneRisks: MilestoneRisk[] = [];
  for (const ms of input.milestones) {
    if (!ms.dueDate) {
      milestoneRisks.push({
        milestoneId: ms.id,
        title: ms.title,
        dueDate: null,
        missProb: 0,
      });
      continue;
    }
    const dates = milestoneFinishDates.get(ms.id) ?? [];
    const missed = dates.filter((d) => d > ms.dueDate!).length;
    milestoneRisks.push({
      milestoneId: ms.id,
      title: ms.title,
      dueDate: ms.dueDate,
      missProb: dates.length > 0 ? missed / dates.length : 0,
    });
  }

  // Data quality report
  const memberCalibrationSamples: Record<string, number> = {};
  for (const [userId, cal] of calibrations) {
    if (userId !== "__unassigned__") {
      memberCalibrationSamples[userId] = cal.sampleCount;
    }
  }

  const warnings: string[] = [];
  if (unassignedWarning) warnings.push(unassignedWarning);
  if (drift.status === "warning") {
    warnings.push(`Drift detected (CUSUM=${drift.signal}): ${drift.suggestedAction}`);
  }
  if (!conformal.applied) {
    warnings.push(conformal.note);
  }

  return {
    p50,
    p80,
    p90,
    onTimeProb,
    expectedRemainingHours,
    completionDistribution,
    taskCriticality,
    milestoneRisks,
    driftStatus: drift,
    memberCalibrations: Array.from(calibrations.values()).filter(
      (c) => c.userId !== "__unassigned__",
    ),
    dataQuality: {
      completedTasksWithTiming: samples.length,
      memberCalibrationSamples,
      note:
        samples.length === 0
          ? "No timing data yet. Cold-start prior used (bias=1.25×, sigma=0.45). Estimates are conservative."
          : `${samples.length} completed task(s) with timing used for calibration.`,
    },
    conformalApplied: conformal.applied,
    conformalNote: conformal.note,
    cycleError: null,
    unassignedWarning,
    isScenario,
    warnings,
  };
}

