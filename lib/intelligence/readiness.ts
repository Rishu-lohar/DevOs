/**
 * Intelligence Engine — Project Readiness & Risk
 * Pure TypeScript. No DB/HTTP/UI imports.
 *
 * Transparent heuristic score — NEVER presented as validated.
 * Missing data = "unavailable", never counted as passed.
 */

import type {
  IntelligenceInput,
  ReadinessResult,
  ReadinessSignal,
  ReadinessStatus,
} from "./types";
import type { ForecastResult } from "./types";

const DISCLAIMER =
  "Advisory only. This readiness score is a heuristic and has not been empirically validated. " +
  "It should inform, not replace, human judgment before publishing or deploying.";

// ── Signal definitions with weights ─────────────────────────────────
// Total weights sum to 1.0

type SignalDef = {
  key: string;
  label: string;
  weight: number;
};

const SIGNAL_DEFS: SignalDef[] = [
  { key: "task_completion", label: "Task Completion", weight: 0.25 },
  { key: "remaining_work", label: "Remaining Work", weight: 0.15 },
  { key: "ci_checks", label: "CI/CD Checks", weight: 0.12 },
  { key: "open_prs", label: "Open Pull Requests", weight: 0.10 },
  { key: "stale_branches", label: "Stale Branches", weight: 0.08 },
  { key: "readme_docs", label: "README / Docs", weight: 0.08 },
  { key: "security_alerts", label: "Security Alerts", weight: 0.08 },
  { key: "blockers", label: "Unresolved Blockers", weight: 0.08 },
  { key: "forecast_risk", label: "Forecast Risk", weight: 0.06 },
];

function computeSignal(
  key: string,
  input: IntelligenceInput,
  forecast: ForecastResult | null,
  weight: number,
): ReadinessSignal {
  const { tasks, github } = input;
  const label = SIGNAL_DEFS.find((s) => s.key === key)?.label ?? key;

  switch (key) {
    case "task_completion": {
      const total = tasks.length;
      if (total === 0) {
        return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "No tasks." };
      }
      const done = tasks.filter((t) => t.status === "DONE").length;
      const pct = done / total;
      // Estimate-weighted completion
      const totalEst = tasks.reduce((s, t) => s + (t.estimate ?? 4), 0);
      const doneEst = tasks.filter((t) => t.status === "DONE").reduce((s, t) => s + (t.estimate ?? 4), 0);
      const weighted = totalEst > 0 ? doneEst / totalEst : pct;
      const status = weighted >= 0.9 ? "pass" : weighted >= 0.6 ? "warn" : "fail";
      return {
        key, label, value: Math.round(weighted * 100), normalized: weighted, weight,
        contribution: weight * weighted, status,
        note: `${Math.round(weighted * 100)}% of estimated hours complete (${done}/${total} tasks done).`,
      };
    }

    case "remaining_work": {
      const remaining = tasks.filter((t) => t.status !== "DONE");
      const hrs = remaining.reduce((s, t) => s + (t.estimate ?? 4), 0);
      // 0h remaining = 1.0, 160h+ remaining = 0.0
      const normalized = Math.max(0, 1 - hrs / 160);
      const status = hrs === 0 ? "pass" : hrs <= 40 ? "warn" : "fail";
      return {
        key, label, value: hrs, normalized, weight, contribution: weight * normalized, status,
        note: `${hrs}h of estimated work remaining.`,
      };
    }

    case "ci_checks": {
      if (github.failedChecks === null) {
        return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "GitHub not connected or no CI data." };
      }
      const normalized = github.failedChecks === 0 ? 1 : 0;
      return {
        key, label, value: github.failedChecks, normalized, weight,
        contribution: weight * normalized,
        status: github.failedChecks === 0 ? "pass" : "fail",
        note: github.failedChecks === 0 ? "All CI checks passing." : `${github.failedChecks} CI check(s) failing.`,
      };
    }

    case "open_prs": {
      if (github.openPRCount === null) {
        return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "GitHub not connected." };
      }
      // 0 open PRs = ideal (all merged or none needed)
      // 1–2 = acceptable, 3+ = warn
      const normalized = github.openPRCount === 0 ? 1 : github.openPRCount <= 2 ? 0.6 : 0.2;
      const status = github.openPRCount === 0 ? "pass" : github.openPRCount <= 2 ? "warn" : "fail";
      return {
        key, label, value: github.openPRCount, normalized, weight,
        contribution: weight * normalized, status,
        note: `${github.openPRCount} open PR(s). Merge or close before publishing.`,
      };
    }

    case "stale_branches": {
      if (github.staleBranchCount === null) {
        return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "GitHub not connected." };
      }
      const normalized = github.staleBranchCount === 0 ? 1 : github.staleBranchCount <= 3 ? 0.5 : 0;
      const status = github.staleBranchCount === 0 ? "pass" : "warn";
      return {
        key, label, value: github.staleBranchCount, normalized, weight,
        contribution: weight * normalized, status,
        note: `${github.staleBranchCount} stale branch(es) detected.`,
      };
    }

    case "readme_docs": {
      if (github.hasReadme === null) {
        return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "GitHub not connected or README check unavailable." };
      }
      const normalized = github.hasReadme ? 1 : 0;
      return {
        key, label, value: github.hasReadme ? 1 : 0, normalized, weight,
        contribution: weight * normalized,
        status: github.hasReadme ? "pass" : "warn",
        note: github.hasReadme ? "README detected." : "No README found. Add documentation before publishing.",
      };
    }

    case "security_alerts": {
      if (github.securityAlerts === null) {
        return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "Security alerts unavailable (requires GitHub Advanced Security)." };
      }
      const normalized = github.securityAlerts === 0 ? 1 : 0;
      return {
        key, label, value: github.securityAlerts, normalized, weight,
        contribution: weight * normalized,
        status: github.securityAlerts === 0 ? "pass" : "fail",
        note: github.securityAlerts === 0 ? "No security alerts." : `${github.securityAlerts} security alert(s) detected. Resolve before publishing.`,
      };
    }

    case "blockers": {
      const blocked = tasks.filter((t) => t.status === "BLOCKED").length;
      const normalized = blocked === 0 ? 1 : 0;
      return {
        key, label, value: blocked, normalized, weight,
        contribution: weight * normalized,
        status: blocked === 0 ? "pass" : "fail",
        note: blocked === 0 ? "No blocked tasks." : `${blocked} task(s) are blocked.`,
      };
    }

    case "forecast_risk": {
      if (!forecast || forecast.onTimeProb === null) {
        return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "No deadline set for forecast risk." };
      }
      const normalized = forecast.onTimeProb;
      const status = normalized >= 0.8 ? "pass" : normalized >= 0.5 ? "warn" : "fail";
      return {
        key, label, value: Math.round(normalized * 100), normalized, weight,
        contribution: weight * normalized, status,
        note: `P(on-time) = ${Math.round(normalized * 100)}%.`,
      };
    }

    default:
      return { key, label, value: null, normalized: null, weight, contribution: 0, status: "unavailable", note: "Unknown signal." };
  }
}

function computeReadinessStatus(score: number): ReadinessStatus {
  if (score >= 0.85) return "Ready for Review";
  if (score >= 0.65) return "Almost Ready";
  if (score >= 0.40) return "Needs Attention";
  return "Not Ready";
}

export function computeReadiness(
  input: IntelligenceInput,
  forecast: ForecastResult | null,
): ReadinessResult {
  const signals: ReadinessSignal[] = SIGNAL_DEFS.map((def) =>
    computeSignal(def.key, input, forecast, def.weight),
  );

  // Score = sum of contributions from non-unavailable signals
  // Normalize weight to only available signals
  const availableWeight = signals
    .filter((s) => s.status !== "unavailable")
    .reduce((sum, s) => sum + s.weight, 0);

  const rawScore = signals.reduce((sum, s) => sum + s.contribution, 0);

  // If some signals unavailable, rescale score to available weight
  const score =
    availableWeight > 0 ? Math.min(1, rawScore / availableWeight) : 0;

  const status = computeReadinessStatus(score);

  // Critical blockers (fail or high-weight warn signals)
  const criticalBlockers: string[] = [];
  for (const sig of signals) {
    if (sig.status === "fail" && sig.weight >= 0.08) {
      criticalBlockers.push(sig.note);
    }
  }

  // Recommended fixes
  const recommendedFixes: string[] = [];
  for (const sig of signals) {
    if (sig.status === "fail" || sig.status === "warn") {
      recommendedFixes.push(sig.note);
    }
  }

  return {
    score: Math.round(score * 100) / 100,
    status,
    signals,
    criticalBlockers,
    recommendedFixes,
    disclaimer: DISCLAIMER,
  };
}

