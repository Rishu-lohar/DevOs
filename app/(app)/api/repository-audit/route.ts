import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUserSafe } from "@/lib/auth";
import { getAiAgentHeaders } from "@/lib/ai-agent-auth";
import { getAiBackendUrl } from "@/lib/ai-agent-config";
import {
  getGitHubDependabotAlertsForAudit,
  getGitHubSourceSnapshotForAudit,
  GitHubIntegrationError,
} from "@/lib/github";
import { db } from "@/lib/db";
import {
  scoreRepositoryAudit,
  type DependencyScanStatus,
  type DependencyVulnerability,
} from "@/lib/repository-audit";

export const runtime = "nodejs";
const AI_BACKEND_URL = getAiBackendUrl();
const requestSchema = z.object({
  repository: z.string().trim().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
});

function githubErrorStatus(error: GitHubIntegrationError) {
  switch (error.code) {
    case "unauthenticated": return 401;
    case "not_connected": return 409;
    case "missing_token":
    case "scope":
    case "permission": return 403;
    case "rate_limit": return 429;
    case "not_found": return 404;
    default: return 502;
  }
}

export async function GET() {
  const auth = await getAuthenticatedPrismaUserSafe();
  if (auth.unavailable) {
    return NextResponse.json({ error: "Authentication service temporarily unavailable" }, { status: 503 });
  }
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  try {
    const executions = await db.aIExecution.findMany({
      where: { userId: auth.user.id, type: "repository-audit" },
      select: { id: true, response: true, metadata: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    const reports = executions.flatMap((execution) => {
      if (!execution.response) return [];
      try {
        const parsed: unknown = JSON.parse(execution.response);
        return [{ id: execution.id, createdAt: execution.createdAt, ...parsed as Record<string, unknown> }];
      } catch {
        return [];
      }
    });
    return NextResponse.json({ reports }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Unable to load audit history" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedPrismaUserSafe();
  if (auth.unavailable) {
    return NextResponse.json({ error: "Authentication service temporarily unavailable" }, { status: 503 });
  }
  const user = auth.user;
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  if (!user.supabaseId) return NextResponse.json({ error: "GitHub authorization could not be verified" }, { status: 503 });

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid repository name" }, { status: 400 });

  try {
    const snapshot = await getGitHubSourceSnapshotForAudit(user.supabaseId, parsed.data.repository);
    let dependencyScanStatus: DependencyScanStatus = "not_checked";
    let vulnerabilities: DependencyVulnerability[] = [];
    let dependencyLimitation = "GitHub Dependabot alerts could not be checked.";
    try {
      const dependabot = await getGitHubDependabotAlertsForAudit(user.supabaseId, snapshot.fullName);
      dependencyScanStatus = dependabot.truncated ? "warning" : "passed";
      dependencyLimitation = dependabot.truncated ? "Only the first 100 open Dependabot alerts were returned." : "";
      vulnerabilities = dependabot.alerts.map((alert) => ({
        id: alert.id,
        packageName: alert.packageName,
        version: alert.versionRange,
        summary: `${alert.summary}${alert.fixedVersion ? ` Fixed in ${alert.fixedVersion}.` : ""}`,
        severity: alert.severity,
        filePath: alert.manifestPath,
      }));
    } catch (error) {
      dependencyLimitation = error instanceof GitHubIntegrationError
        ? `GitHub Dependabot alerts were not available (${error.code}).`
        : "GitHub Dependabot alerts were unavailable.";
    }

    const report = scoreRepositoryAudit(snapshot, vulnerabilities, new Date().toISOString(), dependencyScanStatus);
    if (dependencyLimitation) {
      report.findings.push({
        id: "dependency-advisories-not-checked",
        title: "Dependency advisory coverage is limited",
        severity: "low",
        status: "warning",
        evidence: dependencyLimitation,
        recommendation: "Enable GitHub Dependabot alerts and grant the connected account permission to read them.",
      });
    }

    let aiExplanation: string | null = null;
    let aiStatus: "available" | "unavailable" = "unavailable";
    try {
      const aiResponse = await fetch(`${AI_BACKEND_URL}/chat`, {
        method: "POST",
        headers: getAiAgentHeaders(),
        body: JSON.stringify({
          message: "Explain this repository audit in plain language. Summarize passed, warning, failed, and not-checked items. Prioritize the highest severity findings. Give practical fix recommendations. Use only the supplied report; do not claim checks ran when they are marked not checked, and do not claim the repository is bug-free or fully secure.",
          context: JSON.stringify({
            repository: report.repository,
            score: report.score,
            verdict: report.verdict,
            categories: report.categories,
            findings: report.findings,
            scope: report.scope,
          }),
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(45_000),
      });
      if (aiResponse.ok) {
        const payload: unknown = await aiResponse.json();
        if (payload && typeof payload === "object" && "reply" in payload && typeof payload.reply === "string") {
          aiExplanation = payload.reply.slice(0, 10_000);
          aiStatus = "available";
        }
      }
    } catch {
      // Static findings remain available if the local explanation service is offline.
    }

    const result = { report, aiExplanation, aiStatus };
    const execution = await db.aIExecution.create({
      data: {
        userId: user.id,
        type: "repository-audit",
        prompt: report.repository.fullName,
        response: JSON.stringify(result),
        status: "COMPLETED",
        metadata: { repository: report.repository.fullName, score: report.score, verdict: report.verdict, aiStatus },
        finishedAt: new Date(),
      },
      select: { id: true, createdAt: true },
    });
    return NextResponse.json({ ...result, id: execution.id, createdAt: execution.createdAt }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof GitHubIntegrationError) {
      return NextResponse.json({ error: error.code }, { status: githubErrorStatus(error) });
    }
    console.error("Repository audit failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "repository_audit_failed" }, { status: 502 });
  }
}
