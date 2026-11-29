/**
 * Intelligence Engine — Adaptive Task Prioritization
 * Pure TypeScript. No DB/HTTP/UI imports.
 *
 * Score(t) = w1·Criticality + w2·UnblockValue + w3·DeadlinePressure
 *           + w4·Uncertainty + w5·FailureSignal + w6·SkillFit
 * All factors normalized to [0,1]. Weights are fixed and documented.
 */

import type {
  IntelligenceInput,
  NormalizedTask,
  PrioritizationResult,
  PrioritizedTask,
  TaskCriticality,
} from "./types";
import { buildDag, getTransitiveDependents, isEligible } from "./dag";

// ── Fixed documented weights ─────────────────────────────────────────
export const DEFAULT_WEIGHTS = {
  criticality: 0.25,
  unblockValue: 0.20,
  deadlinePressure: 0.20,
  uncertainty: 0.15,
  failureSignal: 0.12,
  skillFit: 0.08,
} as const;

// Skill vocabulary — keywords mapped to skills for inference
const SKILL_KEYWORDS: Record<string, string[]> = {
  frontend: ["react", "ui", "component", "page", "layout", "css", "style", "design"],
  backend: ["api", "server", "route", "endpoint", "database", "db", "query", "schema"],
  database: ["sql", "query", "migration", "schema", "prisma", "postgres", "mysql"],
  devops: ["deploy", "docker", "ci", "cd", "pipeline", "build", "infrastructure"],
  testing: ["test", "spec", "mock", "unit", "integration", "coverage", "e2e"],
  typescript: ["typescript", "ts", "type", "interface", "generic"],
  python: ["python", "py", "django", "flask", "fastapi"],
  security: ["auth", "authentication", "authorization", "rbac", "permission", "token"],
};

/**
 * Infer skill tags from task title + description.
 */
function inferTaskSkills(task: NormalizedTask): string[] {
  const text = `${task.title} ${task.description ?? ""}`.toLowerCase();
  const skills: string[] = [];
  for (const [skill, keywords] of Object.entries(SKILL_KEYWORDS)) {
    if (keywords.some((kw) => text.includes(kw))) {
      skills.push(skill);
    }
  }
  return skills;
}

/**
 * Compute skill fit [0,1] between task and user's skills.
 * Returns 0.5 (neutral) when unknown.
 */
function computeSkillFit(
  task: NormalizedTask,
  userSkills: string[],
): number {
  const taskSkills = inferTaskSkills(task);
  if (taskSkills.length === 0 || userSkills.length === 0) return 0.5; // neutral
  const userSkillsLower = userSkills.map((s) => s.toLowerCase());
  const matches = taskSkills.filter((ts) =>
    userSkillsLower.some(
      (us) => us.includes(ts) || ts.includes(us),
    ),
  ).length;
  return matches / taskSkills.length;
}

/**
 * Compute deadline pressure [0,1].
 * Increases as slack shrinks. 1.0 = overdue, 0.0 = no deadline.
 */
function computeDeadlinePressure(
  task: NormalizedTask,
  now: Date,
  projectDeadline?: Date | null,
): number {
  const dueDate = task.dueDate ?? projectDeadline;
  if (!dueDate) return 0;
  const slackMs = dueDate.getTime() - now.getTime();
  if (slackMs <= 0) return 1.0;
  const slackDays = slackMs / (1000 * 3600 * 24);
  // Pressure = 1 - clamp(slack/30, 0, 1) → full pressure if due within 30 days
  return Math.min(1, Math.max(0, 1 - slackDays / 30));
}

/**
 * Compute failure signal [0,1] from GitHub state and blocked status.
 */
function computeFailureSignal(task: NormalizedTask): number {
  let signal = 0;
  if (task.status === "BLOCKED") signal += 0.6;
  if (task.githubPullRequestState === "closed" && task.githubIssueState === "open") {
    signal += 0.3;
  }
  if (task.githubIssueState === "closed" && task.status !== "DONE") {
    signal += 0.2;
  }
  return Math.min(1, signal);
}

/**
 * Generate a template reason for a task's priority.
 */
function generateReason(
  task: NormalizedTask,
  factors: PrioritizedTask["factors"],
  topFactor: keyof PrioritizedTask["factors"],
  blockers: string[],
): string {
  const parts: string[] = [];

  if (blockers.length > 0) {
    return `This task is blocked by ${blockers.length} unfinished predecessor(s). Resolve those first.`;
  }

  if (topFactor === "criticality" && factors.criticality > 0.5) {
    parts.push("This task is on the critical path");
  } else if (topFactor === "unblockValue" && factors.unblockValue > 0.3) {
    parts.push("Completing this task unblocks significant downstream work");
  } else if (topFactor === "deadlinePressure" && factors.deadlinePressure > 0.5) {
    parts.push("This task has an approaching deadline");
  } else if (topFactor === "uncertainty" && factors.uncertainty > 0.5) {
    parts.push("This task has high estimation uncertainty — tackle it early to expose risk");
  } else if (topFactor === "failureSignal" && factors.failureSignal > 0.3) {
    parts.push("This task has failure signals (blocked or mismatched GitHub state)");
  } else if (topFactor === "skillFit" && factors.skillFit > 0.7) {
    parts.push("This task matches your skills well");
  } else {
    parts.push("This task is the highest-priority available work");
  }

  const priorityLabel =
    task.priority === "urgent"
      ? " and is marked urgent"
      : task.priority === "high"
        ? " and is marked high priority"
        : "";
  if (priorityLabel) parts.push(priorityLabel);

  return parts.join(", ") + ".";
}

/**
 * Compute adaptive task prioritization.
 */
export function computePrioritization(
  input: IntelligenceInput,
  taskCriticality: TaskCriticality[],
  weights = DEFAULT_WEIGHTS,
): PrioritizationResult {
  const now = new Date();
  const tasks = input.tasks;
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  // Build DAG for dependency analysis
  const dagResult = buildDag(tasks);
  const dagNodes = "nodes" in dagResult ? dagResult.nodes : new Map();

  const criticalityMap = new Map(
    taskCriticality.map((tc) => [tc.taskId, tc.criticalityIndex]),
  );

  // Total remaining hours for unblock value normalization
  const totalRemainingHours = tasks
    .filter((t) => t.status !== "DONE")
    .reduce((sum, t) => sum + (t.estimate ?? 4), 0);

  // Find current user's skills
  const currentUser = input.members.find((m) => m.id === input.currentUserId);
  const userSkills = currentUser?.skills ?? [];

  // Max uncertainty for normalization (use max sigma from calibrations)
  // We use estimate as proxy for uncertainty: higher estimate = more variance
  const maxEstimate = Math.max(
    1,
    ...tasks.filter((t) => t.status !== "DONE").map((t) => t.estimate ?? 4),
  );

  const projectDeadline = input.deadline?.date ?? null;

  const prioritized: PrioritizedTask[] = [];

  for (const task of tasks) {
    if (task.status === "DONE") continue;

    // Eligibility check
    const { eligible, blockedBy } = isEligible(task.id, dagNodes, taskMap);
    const blockerTitles = blockedBy
      .map((id) => taskMap.get(id)?.title ?? id)
      .slice(0, 3);

    // ── Factor computation ───────────────────────────────────────────

    // 1. Criticality
    const criticality = criticalityMap.get(task.id) ?? 0;

    // 2. Unblock Value = transitive dependent hours / total remaining
    let unblockValue = 0;
    if (dagNodes.size > 0) {
      const dependents = getTransitiveDependents(task.id, dagNodes);
      const dependentHours = Array.from(dependents)
        .map((id) => taskMap.get(id)?.estimate ?? 4)
        .reduce((a, b) => a + b, 0);
      unblockValue =
        totalRemainingHours > 0
          ? Math.min(1, dependentHours / totalRemainingHours)
          : 0;
    }

    // 3. Deadline pressure
    const deadlinePressure = computeDeadlinePressure(task, now, projectDeadline);

    // 4. Uncertainty = estimate relative to max (high estimate = more uncertain)
    const estimate = task.estimate ?? 4;
    const uncertainty = Math.min(1, estimate / maxEstimate);

    // 5. Failure signal
    const failureSignal = computeFailureSignal(task);

    // 6. Skill fit
    const skillFit = computeSkillFit(task, userSkills);

    const factors = {
      criticality,
      unblockValue,
      uncertainty,
      deadlinePressure,
      failureSignal,
      skillFit,
    };

    // Guard against NaN/division by zero
    for (const key of Object.keys(factors) as (keyof typeof factors)[]) {
      if (!Number.isFinite(factors[key])) factors[key] = 0;
    }

    // Weighted score
    const score =
      weights.criticality * criticality +
      weights.unblockValue * unblockValue +
      weights.deadlinePressure * deadlinePressure +
      weights.uncertainty * uncertainty +
      weights.failureSignal * failureSignal +
      weights.skillFit * skillFit;

    // Top contributing factor
    const topFactor = (
      Object.entries(factors) as [keyof typeof factors, number][]
    ).sort((a, b) => weights[b[0]] * b[1] - weights[a[0]] * a[1])[0]![0];

    const reason = eligible
      ? generateReason(task, factors, topFactor, [])
      : generateReason(task, factors, topFactor, blockerTitles);

    const expectedImpact = unblockValue > 0.1
      ? `Unblocks ~${Math.round(unblockValue * totalRemainingHours)}h of downstream work`
      : criticality > 0.3
        ? "On critical path — directly affects project completion date"
        : "Advances project progress";

    prioritized.push({
      taskId: task.id,
      title: task.title,
      status: task.status,
      score: Math.min(1, Math.max(0, score)),
      factors,
      blockers: blockerTitles,
      reason,
      expectedImpact,
      isEligible: eligible,
      ineligibleReason: eligible
        ? undefined
        : `Waiting on: ${blockerTitles.join(", ")}`,
    });
  }

  // Sort: eligible first, then by score descending
  prioritized.sort((a, b) => {
    if (a.isEligible !== b.isEligible) return a.isEligible ? -1 : 1;
    return b.score - a.score;
  });

  const nextBestTask =
    prioritized.find((t) => t.isEligible && t.status !== "BLOCKED") ?? null;

  return {
    nextBestTask,
    rankedTasks: prioritized,
    weights,
  };
}

