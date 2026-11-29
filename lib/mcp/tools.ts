import "server-only";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@/lib/db";
import { getProjectAccess } from "@/lib/project-access";
import {
  getGitHubFileForMcp,
  getGitHubReadmeForMcp,
  getGitHubRepositoryForMcp,
  GitHubIntegrationError,
  listGitHubRepositoriesForMcp,
} from "@/lib/github";
import {
  listAuthorizedProjectFiles,
  ProjectFilesystemError,
  readAuthorizedProjectFile,
} from "@/lib/mcp/filesystem";
import {
  containsSensitiveContent,
  SensitiveToolOutputError,
} from "@/lib/mcp/sensitive-content";
import { fetchIntelligenceInput } from "@/lib/intelligence/data";
import { computeForecast } from "@/lib/intelligence/forecast";
import { computePrioritization } from "@/lib/intelligence/prioritization";
import { computeReadiness } from "@/lib/intelligence/readiness";

class ProjectAuthorizationError extends Error {
  constructor(readonly code: "not_found" | "forbidden") {
    super(code);
  }
}

async function requireProjectAccess(userId: string, projectId: string) {
  const access = await getProjectAccess(projectId, userId);
  if (!access) throw new ProjectAuthorizationError("not_found");
  if (!access.role) throw new ProjectAuthorizationError("forbidden");
  return access;
}

function safeToolError(error: unknown) {
  if (error instanceof ProjectAuthorizationError) {
    return error.code === "not_found" ? "Project not found." : "You are not a member of this project.";
  }
  if (error instanceof ProjectFilesystemError) return error.message;
  if (error instanceof SensitiveToolOutputError) return error.message;
  if (error instanceof GitHubIntegrationError) {
    switch (error.code) {
      case "unauthenticated":
        return "GitHub tools require a DevHub session cookie; connect GitHub in DevHub settings.";
      case "identity_mismatch":
        return "The GitHub session does not match the authenticated DevHub user.";
      case "not_connected":
        return "Connect a GitHub account in DevHub settings before using GitHub tools.";
      case "missing_token":
        return "The GitHub connection needs to be renewed.";
      case "scope":
        return "The GitHub connection needs repository read permission.";
      case "rate_limit":
        return "GitHub rate limit reached. Try again later.";
      case "not_found":
        return "The repository is not available to the connected GitHub account.";
      case "permission":
        return "The connected GitHub account lacks permission for this operation.";
      case "unavailable":
        return "GitHub is temporarily unavailable.";
    }
  }
  return "The tool could not complete the read request.";
}

async function executeReadTool(
  name: string,
  operation: () => Promise<unknown>,
) {
  try {
    const result = await operation();
    const text = JSON.stringify(result, null, 2);
    if (containsSensitiveContent(text)) throw new SensitiveToolOutputError();
    return {
      content: [{ type: "text" as const, text }],
    };
  } catch (error) {
    console.error(`MCP read tool "${name}" failed:`, error instanceof Error ? error.name : "UnknownError");
    return {
      content: [{ type: "text" as const, text: safeToolError(error) }],
      isError: true,
    };
  }
}

export function createDevHubMcpServer(userId: string, supabaseUserId: string) {
  const server = new McpServer({
    name: "devhub-readonly-tools",
    version: "1.0.0",
  });
  const readOnlyAnnotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
  };

  server.registerTool(
    "database_list_accessible_projects",
    {
      description:
        "List up to 50 project names and IDs owned by or shared with the authenticated user. Use this first to resolve a project name before requesting its details.",
      annotations: readOnlyAnnotations,
      inputSchema: {},
    },
    async () =>
      executeReadTool("database_list_accessible_projects", async () => {
        const projects = await db.project.findMany({
          where: {
            OR: [
              { userId },
              { members: { some: { userId } } },
            ],
          },
          orderBy: { createdAt: "desc" },
          take: 51,
          select: { id: true, name: true },
        });
        return {
          projects: projects.slice(0, 50),
          truncated: projects.length > 50,
        };
      }),
  );

  server.registerTool(
    "filesystem_list_project_files",
    {
      description: "List non-sensitive files under a project directory the authenticated user can access.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        projectId: z.string().min(1).max(128),
        path: z.string().max(512).default(""),
        maxDepth: z.number().int().min(0).max(3).default(2),
      },
    },
    async ({ projectId, path: relativePath, maxDepth }) =>
      executeReadTool("filesystem_list_project_files", async () => {
        await requireProjectAccess(userId, projectId);
        return listAuthorizedProjectFiles(projectId, relativePath, maxDepth);
      }),
  );

  server.registerTool(
    "filesystem_read_project_file",
    {
      description: "Read a UTF-8 text file in an authorized project's configured local directory. Credential files are blocked.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        projectId: z.string().min(1).max(128),
        path: z.string().min(1).max(512),
      },
    },
    async ({ projectId, path: relativePath }) =>
      executeReadTool("filesystem_read_project_file", async () => {
        await requireProjectAccess(userId, projectId);
        return readAuthorizedProjectFile(projectId, relativePath);
      }),
  );

  server.registerTool(
    "database_get_project",
    {
      description: "Read project details, milestones, and status for a project the authenticated user can access.",
      annotations: readOnlyAnnotations,
      inputSchema: { projectId: z.string().min(1).max(128) },
    },
    async ({ projectId }) =>
      executeReadTool("database_get_project", async () => {
        await requireProjectAccess(userId, projectId);
        return db.project.findUnique({
          where: { id: projectId },
          select: {
            id: true,
            name: true,
            description: true,
            status: true,
            createdAt: true,
            milestones: {
              select: { id: true, title: true, description: true, dueDate: true, status: true },
              orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
            },
          },
        });
      }),
  );

  server.registerTool(
    "database_list_project_tasks",
    {
      description: "List read-only task details for an authorized project.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        projectId: z.string().min(1).max(128),
        limit: z.number().int().min(1).max(100).default(50),
      },
    },
    async ({ projectId, limit }) =>
      executeReadTool("database_list_project_tasks", async () => {
        await requireProjectAccess(userId, projectId);
        return db.task.findMany({
          where: { projectId },
          orderBy: { createdAt: "desc" },
          take: limit,
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            priority: true,
            estimate: true,
            dueDate: true,
            completed: true,
            assignee: { select: { id: true, name: true } },
            milestone: { select: { id: true, title: true } },
            dependsOn: {
              select: {
                dependsOnTask: { select: { id: true, title: true } },
              },
            },
          },
        });
      }),
  );

  server.registerTool(
    "database_list_project_members",
    {
      description: "List names, roles, and available profile skills for authorized project members.",
      annotations: readOnlyAnnotations,
      inputSchema: { projectId: z.string().min(1).max(128) },
    },
    async ({ projectId }) =>
      executeReadTool("database_list_project_members", async () => {
        await requireProjectAccess(userId, projectId);
        const project = await db.project.findUnique({
          where: { id: projectId },
          select: {
            user: { select: { id: true, name: true, jobTitle: true, skills: true } },
            members: {
              select: {
                role: true,
                user: { select: { id: true, name: true, jobTitle: true, skills: true } },
              },
              orderBy: { createdAt: "asc" },
            },
          },
        });
        if (!project) throw new ProjectAuthorizationError("not_found");
        const members = new Map([
          [project.user.id, { ...project.user, role: "OWNER" }],
        ]);
        for (const membership of project.members) {
          if (!members.has(membership.user.id)) {
            members.set(membership.user.id, { ...membership.user, role: membership.role });
          }
        }
        return [...members.values()];
      }),
  );

  server.registerTool(
    "github_list_repositories",
    {
      description: "List repositories accessible to the authenticated user's connected GitHub account.",
      annotations: readOnlyAnnotations,
      inputSchema: {},
    },
    async () =>
      executeReadTool("github_list_repositories", async () => {
        const repositories = await listGitHubRepositoriesForMcp(supabaseUserId);
        return { repositoryCount: repositories.length, repositories };
      }),
  );

  server.registerTool(
    "github_get_repository",
    {
      description: "Read branches, recent commits, issues, and pull requests for a repository accessible to the connected GitHub account.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).max(250),
      },
    },
    async ({ repository }) =>
      executeReadTool("github_get_repository", async () =>
        getGitHubRepositoryForMcp(supabaseUserId, repository),
      ),
  );

  server.registerTool(
    "github_read_readme",
    {
      description: "Read the README content from a repository accessible to the authenticated user's connected GitHub account.",
      annotations: readOnlyAnnotations,
      inputSchema: { repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).max(250) },
    },
    async ({ repository }) => executeReadTool("github_read_readme", async () =>
      getGitHubReadmeForMcp(supabaseUserId, repository),
    ),
  );

  server.registerTool(
    "github_read_file",
    {
      description: "Read a UTF-8 text file by path from a repository accessible to the authenticated user's connected GitHub account.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).max(250),
        path: z.string().trim().min(1).max(512),
      },
    },
    async ({ repository, path }) => executeReadTool("github_read_file", async () =>
      getGitHubFileForMcp(supabaseUserId, repository, path),
    ),
  );

  server.registerTool(
    "get_delivery_forecast",
    {
      description:
        "Compute the probabilistic delivery forecast (P50/P80/P90 dates, on-time probability, milestone risks, drift status, and critical chain tasks) for an authorized project.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        projectId: z.string().min(1).max(128),
      },
    },
    async ({ projectId }) =>
      executeReadTool("get_delivery_forecast", async () => {
        await requireProjectAccess(userId, projectId);
        const input = await fetchIntelligenceInput(projectId, supabaseUserId, userId);
        const forecast = computeForecast(input);
        return {
          projectId,
          projectName: input.projectName,
          p50: forecast.p50?.toISOString() ?? null,
          p80: forecast.p80?.toISOString() ?? null,
          p90: forecast.p90?.toISOString() ?? null,
          onTimeProb: forecast.onTimeProb,
          expectedRemainingHours: Math.round(forecast.expectedRemainingHours * 10) / 10,
          milestoneRisks: forecast.milestoneRisks,
          driftStatus: forecast.driftStatus,
          dataQuality: forecast.dataQuality,
          conformalApplied: forecast.conformalApplied,
          conformalNote: forecast.conformalNote,
          cycleError: forecast.cycleError,
          warnings: forecast.warnings,
        };
      }),
  );

  server.registerTool(
    "get_next_best_task",
    {
      description:
        "Return the algorithmically ranked next best task and top prioritized tasks with factor breakdowns, blockers, and plain-language reasons for an authorized project.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        projectId: z.string().min(1).max(128),
      },
    },
    async ({ projectId }) =>
      executeReadTool("get_next_best_task", async () => {
        await requireProjectAccess(userId, projectId);
        const input = await fetchIntelligenceInput(projectId, supabaseUserId, userId);
        const forecast = computeForecast(input);
        const prioritization = computePrioritization(input, forecast.taskCriticality);
        return {
          projectId,
          projectName: input.projectName,
          nextBestTask: prioritization.nextBestTask,
          topRankedTasks: prioritization.rankedTasks.slice(0, 8),
          weights: prioritization.weights,
        };
      }),
  );

  server.registerTool(
    "get_project_readiness",
    {
      description:
        "Compute the advisory project readiness score, status (Not Ready / Needs Attention / Almost Ready / Ready for Review), signal breakdown, critical blockers, and recommended fixes before publishing.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        projectId: z.string().min(1).max(128),
      },
    },
    async ({ projectId }) =>
      executeReadTool("get_project_readiness", async () => {
        await requireProjectAccess(userId, projectId);
        const input = await fetchIntelligenceInput(projectId, supabaseUserId, userId);
        const forecast = computeForecast(input);
        const readiness = computeReadiness(input, forecast);
        return {
          projectId,
          projectName: input.projectName,
          ...readiness,
        };
      }),
  );

  server.registerTool(
    "get_project_risks",
    {
      description:
        "Summarize delivery delays, critical-path bottlenecks, blocked tasks, drift warnings, milestone miss probabilities, and readiness blockers for an authorized project.",
      annotations: readOnlyAnnotations,
      inputSchema: {
        projectId: z.string().min(1).max(128),
      },
    },
    async ({ projectId }) =>
      executeReadTool("get_project_risks", async () => {
        await requireProjectAccess(userId, projectId);
        const input = await fetchIntelligenceInput(projectId, supabaseUserId, userId);
        const forecast = computeForecast(input);
        const readiness = computeReadiness(input, forecast);
        const blockedTasks = input.tasks
          .filter((t) => t.status === "BLOCKED")
          .map((t) => ({ id: t.id, title: t.title }));
        const topCriticalTasks = forecast.taskCriticality
          .filter((tc) => tc.criticalityIndex > 0.25)
          .sort((a, b) => b.criticalityIndex - a.criticalityIndex)
          .slice(0, 5)
          .map((tc) => ({
            taskId: tc.taskId,
            title: input.tasks.find((t) => t.id === tc.taskId)?.title ?? tc.taskId,
            criticalityIndex: tc.criticalityIndex,
          }));
        return {
          projectId,
          projectName: input.projectName,
          cycleError: forecast.cycleError,
          driftStatus: forecast.driftStatus,
          milestoneRisks: forecast.milestoneRisks,
          blockedTasks,
          topCriticalTasks,
          criticalReadinessBlockers: readiness.criticalBlockers,
          warnings: forecast.warnings,
        };
      }),
  );

  return server;
}
