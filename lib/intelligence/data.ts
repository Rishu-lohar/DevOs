/**
 * Intelligence Engine — DB data normalizer
 * Server-side only. Fetches project data from DB and GitHub.
 * Maps Prisma types → IntelligenceInput.
 */
import "server-only";

import { db } from "@/lib/db";
import type { IntelligenceInput, NormalizedTask, NormalizedMember, NormalizedMilestone, GitHubSignals } from "@/lib/intelligence/types";
import { getOptionalGitHubAccessToken } from "@/lib/github";

type TaskStatus = "TODO" | "IN_PROGRESS" | "DONE" | "BLOCKED";

function coerceStatus(s: string): TaskStatus {
  if (s === "TODO" || s === "IN_PROGRESS" || s === "DONE" || s === "BLOCKED") {
    return s;
  }
  return "TODO";
}

function coercePriority(p: string | null | undefined) {
  if (p === "urgent" || p === "high" || p === "medium" || p === "low") return p;
  return null;
}

type MilestoneStatusEnum = "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "LATE";
function coerceMilestoneStatus(s: string): MilestoneStatusEnum {
  if (s === "PLANNED" || s === "IN_PROGRESS" || s === "COMPLETED" || s === "LATE") return s;
  return "PLANNED";
}

/**
 * Fetch and normalize all project data for the Intelligence Engine.
 */
export async function fetchIntelligenceInput(
  projectId: string,
  supabaseUserId: string,
  currentUserId: string,
  options?: { hoursPerDay?: number; simulationRuns?: number },
): Promise<IntelligenceInput> {
  // Fetch project + tasks + members + milestones in a single query
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      description: true,
      userId: true,
      githubRepositoryFullName: true,
      githubAccountLogin: true,
      milestones: {
        select: {
          id: true,
          title: true,
          dueDate: true,
          status: true,
        },
        orderBy: { dueDate: "asc" },
      },
      members: {
        select: {
          userId: true,
          role: true,
          user: {
            select: { id: true, name: true, skills: true },
          },
        },
      },
      user: {
        select: { id: true, name: true, skills: true },
      },
      tasks: {
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          priority: true,
          estimate: true,
          dueDate: true,
          assigneeId: true,
          milestoneId: true,
          startedAt: true,
          completedAt: true,
          githubPullRequestState: true,
          githubIssueState: true,
          dependsOn: {
            select: { dependsOnTaskId: true },
          },
        },
      },
    },
  });

  if (!project) throw new Error("Project not found");

  // Build member list (owner + project members, deduped)
  const memberMap = new Map<string, NormalizedMember>();
  const ownerMember: NormalizedMember = {
    id: project.user.id,
    name: project.user.name,
    skills: project.user.skills,
  };
  memberMap.set(ownerMember.id, ownerMember);
  for (const m of project.members) {
    if (!memberMap.has(m.user.id)) {
      memberMap.set(m.user.id, {
        id: m.user.id,
        name: m.user.name,
        skills: m.user.skills,
      });
    }
  }
  const members: NormalizedMember[] = Array.from(memberMap.values());

  // Normalize tasks
  const tasks: NormalizedTask[] = project.tasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    status: coerceStatus(t.status),
    priority: coercePriority(t.priority),
    estimate: t.estimate,
    dueDate: t.dueDate ?? null,
    milestoneId: t.milestoneId ?? null,
    assigneeId: t.assigneeId ?? null,
    startedAt: t.startedAt ?? null,
    completedAt: t.completedAt ?? null,
    githubPullRequestState: t.githubPullRequestState ?? null,
    githubIssueState: t.githubIssueState ?? null,
    dependsOnIds: t.dependsOn.map((d) => d.dependsOnTaskId),
  }));

  // Normalize milestones
  const milestones: NormalizedMilestone[] = project.milestones.map((m) => ({
    id: m.id,
    title: m.title,
    dueDate: m.dueDate ?? null,
    status: coerceMilestoneStatus(m.status),
  }));

  // Find project deadline from milestones (latest with a dueDate)
  const latestMilestoneDue = milestones
    .filter((m) => m.dueDate)
    .sort((a, b) => (b.dueDate?.getTime() ?? 0) - (a.dueDate?.getTime() ?? 0))[0];
  const deadline = latestMilestoneDue?.dueDate
    ? { date: latestMilestoneDue.dueDate, label: latestMilestoneDue.title }
    : null;

  // GitHub signals (best-effort, degrade gracefully)
  let github: GitHubSignals = {
    openPRCount: null,
    failedChecks: null,
    staleBranchCount: null,
    hasReadme: null,
    securityAlerts: null,
    defaultBranch: null,
  };

  if (project.githubRepositoryFullName) {
    try {
      const token = await getOptionalGitHubAccessToken(supabaseUserId);
      if (token) {
        github = await fetchGitHubSignals(
          token,
          project.githubRepositoryFullName,
        );
      }
    } catch {
      // Degrade gracefully — signals remain null
    }
  }

  return {
    projectId,
    projectName: project.name,
    tasks,
    members,
    milestones,
    deadline,
    github,
    hoursPerDay: options?.hoursPerDay ?? 8,
    simulationRuns: options?.simulationRuns ?? 2000,
    currentUserId,
  };
}

/** Fetch GitHub signals for readiness analysis. */
async function fetchGitHubSignals(
  token: string,
  repoFullName: string,
): Promise<GitHubSignals> {
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };

  const base = `https://api.github.com/repos/${repoFullName}`;

  const [prRes, branchRes, repoRes] = await Promise.allSettled([
    fetch(`${base}/pulls?state=open&per_page=100`, { headers, cache: "no-store" }),
    fetch(`${base}/branches?per_page=100`, { headers, cache: "no-store" }),
    fetch(`${base}`, { headers, cache: "no-store" }),
  ]);

  let openPRCount: number | null = null;
  let staleBranchCount: number | null = null;
  let hasReadme: boolean | null = null;
  let defaultBranch: string | null = null;
  let failedChecks: number | null = null;
  const securityAlerts: number | null = null;

  if (prRes.status === "fulfilled" && prRes.value.ok) {
    const prs: unknown[] = await prRes.value.json();
    openPRCount = Array.isArray(prs) ? prs.length : null;
  }

  if (repoRes.status === "fulfilled" && repoRes.value.ok) {
    const repo: { default_branch?: string; has_readme?: boolean } =
      await repoRes.value.json();
    defaultBranch = repo.default_branch ?? null;

    // Check for README
    if (defaultBranch) {
      try {
        const readmeRes = await fetch(`${base}/readme`, { headers, cache: "no-store" });
        hasReadme = readmeRes.ok;
      } catch {
        hasReadme = null;
      }
    }
  }

  if (branchRes.status === "fulfilled" && branchRes.value.ok) {
    const branches: { name: string }[] = await branchRes.value.json();
    if (Array.isArray(branches) && defaultBranch) {
      // Branches other than default = potentially stale (simple heuristic)
      const nonDefault = branches.filter((b) => b.name !== defaultBranch);
      staleBranchCount = nonDefault.length;
    }
  }

  // CI check status (get latest commit SHA on default branch)
  if (defaultBranch) {
    try {
      const checkRes = await fetch(
        `${base}/commits/${defaultBranch}/check-runs?per_page=100`,
        { headers, cache: "no-store" },
      );
      if (checkRes.ok) {
        const data: { check_runs?: { conclusion: string }[] } =
          await checkRes.json();
        const failed =
          data.check_runs?.filter(
            (r) =>
              r.conclusion === "failure" ||
              r.conclusion === "timed_out" ||
              r.conclusion === "cancelled",
          ).length ?? null;
        failedChecks = failed;
      }
    } catch {
      failedChecks = null;
    }
  }

  return {
    openPRCount,
    failedChecks,
    staleBranchCount,
    hasReadme,
    securityAlerts,
    defaultBranch,
  };
}

