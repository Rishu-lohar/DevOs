/**
 * Intelligence Engine — Shared Types
 * Pure TypeScript, no DB/HTTP/UI imports.
 */

// ── Input types (normalized from DB) ────────────────────────────────

export type TaskStatus = "TODO" | "IN_PROGRESS" | "DONE" | "BLOCKED";
export type TaskPriority = "urgent" | "high" | "medium" | "low";

export interface NormalizedTask {
  id: string;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority?: TaskPriority | null;
  /** Estimate in hours (1–160), null = unknown */
  estimate: number | null;
  dueDate?: Date | null;
  milestoneId?: string | null;
  assigneeId?: string | null;
  startedAt?: Date | null;
  completedAt?: Date | null;
  githubPullRequestState?: string | null;
  githubIssueState?: string | null;
  /** IDs of tasks this task DEPENDS ON (must complete before this one) */
  dependsOnIds: string[];
}

export interface NormalizedMember {
  id: string;
  name: string;
  skills: string[];
}

export interface NormalizedMilestone {
  id: string;
  title: string;
  dueDate?: Date | null;
  status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "LATE";
}

export interface ProjectDeadline {
  date: Date;
  label: string;
}

export interface GitHubSignals {
  /** null = GitHub not connected or repo not linked */
  openPRCount: number | null;
  failedChecks: number | null;
  staleBranchCount: number | null;
  hasReadme: boolean | null;
  securityAlerts: number | null;
  defaultBranch?: string | null;
}

export interface IntelligenceInput {
  projectId: string;
  projectName: string;
  tasks: NormalizedTask[];
  members: NormalizedMember[];
  milestones: NormalizedMilestone[];
  deadline?: ProjectDeadline | null;
  github: GitHubSignals;
  /** Working hours per day, default 8 */
  hoursPerDay?: number;
  /** Monte Carlo simulation runs, default 2000 */
  simulationRuns?: number;
  /** Current user ID for skill-fit scoring */
  currentUserId?: string | null;
}

// ── Output types ─────────────────────────────────────────────────────

export interface DataQuality {
  completedTasksWithTiming: number;
  memberCalibrationSamples: Record<string, number>;
  note: string;
}

export interface MemberCalibration {
  userId: string;
  /** Empirical-Bayes shrunk log-bias (mu) */
  mu: number;
  /** Empirical-Bayes pooled sigma */
  sigma: number;
  sampleCount: number;
  /** true = cold-start prior was used */
  isColdStart: boolean;
}

export interface DriftStatus {
  status: "ok" | "warning" | "insufficient_data";
  signal: number;
  /** CUSUM threshold */
  threshold: number;
  sampleCount: number;
  suggestedAction?: string;
}

export interface TaskCriticality {
  taskId: string;
  /** fraction of Monte Carlo runs where task is on critical chain [0,1] */
  criticalityIndex: number;
}

export interface MilestoneRisk {
  milestoneId: string;
  title: string;
  dueDate?: Date | null;
  /** P(milestone missed) based on simulation */
  missProb: number;
}

export interface CompletionBucket {
  date: string;
  label: string;
  count: number;
  cumulativePct: number;
}

export interface ForecastResult {
  p50: Date | null;
  p80: Date | null;
  p90: Date | null;
  /** P(finish before deadline), null if no deadline */
  onTimeProb: number | null;
  expectedRemainingHours: number;
  completionDistribution?: CompletionBucket[];
  taskCriticality: TaskCriticality[];
  milestoneRisks: MilestoneRisk[];
  driftStatus: DriftStatus;
  memberCalibrations: MemberCalibration[];
  dataQuality: DataQuality;
  /** true when conformal step could be applied */
  conformalApplied: boolean;
  conformalNote: string;
  cycleError?: string | null;
  unassignedWarning?: string | null;
  isScenario?: boolean;
  warnings: string[];
}

export interface PrioritizedTask {
  taskId: string;
  title: string;
  status: TaskStatus;
  score: number;
  /** Each factor's normalized contribution [0,1] */
  factors: {
    criticality: number;
    unblockValue: number;
    deadlinePressure: number;
    uncertainty: number;
    failureSignal: number;
    skillFit: number;
  };
  blockers: string[];
  /** Plain-language reason (populated by caller using LLM or template) */
  reason: string;
  expectedImpact: string;
  isEligible: boolean;
  ineligibleReason?: string;
}

export interface PrioritizationResult {
  nextBestTask: PrioritizedTask | null;
  rankedTasks: PrioritizedTask[];
  weights: {
    criticality: number;
    unblockValue: number;
    deadlinePressure: number;
    uncertainty: number;
    failureSignal: number;
    skillFit: number;
  };
}

export interface ReadinessSignal {
  key: string;
  label: string;
  value: number | null;
  normalized: number | null;
  weight: number;
  contribution: number;
  status: "pass" | "warn" | "fail" | "unavailable";
  note: string;
}

export type ReadinessStatus =
  | "Not Ready"
  | "Needs Attention"
  | "Almost Ready"
  | "Ready for Review";

export interface ReadinessResult {
  score: number;
  status: ReadinessStatus;
  signals: ReadinessSignal[];
  criticalBlockers: string[];
  recommendedFixes: string[];
  /** Advisory disclaimer */
  disclaimer: string;
}

