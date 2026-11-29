import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  createGitHubIssue,
  findGitHubIssueByMarker,
  getGitHubIdentity,
  getGitHubIssue,
  getGitHubPullRequest,
  GitHubIntegrationError,
  verifyGitHubCollaborator,
} from "@/lib/github";
import { canEditProject, canManageProject, getProjectAccess } from "@/lib/project-access";

const linkSchema = z.object({
  taskId: z.string().trim().min(1),
  pullRequestUrl: z.string().url().max(500),
});

const syncSchema = z.object({ projectId: z.string().trim().min(1) });

export async function PATCH(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = linkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid pull request link" }, { status: 400 });
  }

  try {
    const task = await db.task.findUnique({
      where: { id: parsed.data.taskId },
      select: { id: true, projectId: true, userId: true, assigneeId: true },
    });
    if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
    const access = await getProjectAccess(task.projectId, currentUser.id);
    if (!access || !canEditProject(access.role)) {
      return NextResponse.json({ error: "Member role or higher is required" }, { status: 403 });
    }
    if (
      !canManageProject(access.role) &&
      task.userId !== currentUser.id &&
      task.assigneeId !== currentUser.id
    ) {
      return NextResponse.json({ error: "Only the task creator, assignee, or an Admin can link a pull request" }, { status: 403 });
    }
    const project = await db.project.findUnique({
      where: { id: task.projectId },
      select: { githubRepositoryFullName: true },
    });
    if (!project?.githubRepositoryFullName) {
      return NextResponse.json({ error: "Select a GitHub repository first" }, { status: 409 });
    }

    const url = new URL(parsed.data.pullRequestUrl);
    const expectedPrefix = `https://github.com/${project.githubRepositoryFullName.toLowerCase()}/pull/`;
    const match = url.protocol === "https:" &&
      url.hostname.toLowerCase() === "github.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname.toLowerCase().startsWith(expectedPrefix.replace("https://github.com", ""));
    const number = Number(url.pathname.split("/").at(-1));
    if (!match || !Number.isSafeInteger(number) || number < 1 || url.search || url.hash) {
      return NextResponse.json({ error: "Pull request must be a URL in the selected GitHub repository" }, { status: 400 });
    }

    const pullRequest = await getGitHubPullRequest(project.githubRepositoryFullName, number);
    await db.task.update({
      where: { id: task.id },
      data: {
        githubRepositoryFullName: project.githubRepositoryFullName,
        githubPullRequestNumber: pullRequest.number,
        githubPullRequestUrl: pullRequest.htmlUrl,
        githubPullRequestState: pullRequest.state,
      },
    });
    return NextResponse.json({
      pullRequest: {
        number: pullRequest.number,
        url: pullRequest.htmlUrl,
        state: pullRequest.state,
      },
    });
  } catch (error) {
    if (error instanceof GitHubIntegrationError) {
      return NextResponse.json({ error: error.code }, { status: error.code === "not_found" ? 404 : 502 });
    }
    console.error("Task pull request link error:", error);
    return NextResponse.json({ error: "Unable to verify pull request" }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const body: unknown = await request.json().catch(() => undefined);
  const parsed = syncSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "projectId is required" }, { status: 400 });
  }

  try {
    const access = await getProjectAccess(parsed.data.projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!canManageProject(access.role)) {
      return NextResponse.json({ error: "Owner or Admin role is required to sync GitHub records" }, { status: 403 });
    }
    const repository = access.project.githubRepositoryFullName;
    if (!repository) return NextResponse.json({ error: "Select a GitHub repository first" }, { status: 409 });
    const identity = await getGitHubIdentity();
    if (
      !access.project.githubAccountLogin ||
      identity.login.toLowerCase() !== access.project.githubAccountLogin.toLowerCase()
    ) {
      return NextResponse.json({ error: "Connect the GitHub account configured for this project" }, { status: 403 });
    }

    const tasks = await db.task.findMany({
      where: {
        projectId: parsed.data.projectId,
        OR: [
          { githubIssueNumber: { not: null } },
          { githubIssueRequired: true },
          { githubPullRequestNumber: { not: null } },
        ],
      },
      select: {
        id: true,
        title: true,
        description: true,
        githubIssueNumber: true,
        githubIssueRequired: true,
        githubRepositoryFullName: true,
        githubPullRequestNumber: true,
        assignee: { select: { githubUsername: true } },
      },
      take: 100,
      orderBy: { createdAt: "asc" },
    });

    const syncResults: Array<{ taskId: string; updated: boolean; error?: string }> = [];
    for (const task of tasks) {
      try {
        const taskRepository = task.githubRepositoryFullName ?? repository;
        let issue = task.githubIssueNumber ? await getGitHubIssue(taskRepository, task.githubIssueNumber) : null;
        if (task.githubIssueRequired && !issue) {
          const username = task.assignee?.githubUsername;
          if (!username) throw new Error("assignee_not_mapped");
          const permission = await verifyGitHubCollaborator(taskRepository, username);
          if (permission !== "write" && permission !== "admin" && permission !== "maintain") {
            throw new Error("assignee_access_missing");
          }
          const marker = `DevHub task: ${task.id}`;
          issue = await findGitHubIssueByMarker(taskRepository, marker) ??
            await createGitHubIssue(taskRepository, {
              title: task.title,
              body: `${task.description ?? ""}\n\n---\n${marker}`,
              assignee: username,
            });
        }
        const pullRequest = task.githubPullRequestNumber
          ? await getGitHubPullRequest(taskRepository, task.githubPullRequestNumber)
          : null;
        await db.task.update({
          where: { id: task.id },
          data: {
            ...(issue ? {
              githubRepositoryFullName: taskRepository,
              githubIssueNumber: issue.number,
              githubIssueUrl: issue.htmlUrl,
              githubIssueState: issue.state,
            } : {}),
            ...(pullRequest
              ? {
                  githubPullRequestUrl: pullRequest.htmlUrl,
                  githubPullRequestState: pullRequest.state,
                }
              : {}),
          },
        });
        syncResults.push({ taskId: task.id, updated: true });
      } catch (error) {
        const code = error instanceof GitHubIntegrationError
          ? error.code
          : error instanceof Error && error.message === "assignee_not_mapped"
            ? "assignee_not_mapped"
            : error instanceof Error && error.message === "assignee_access_missing"
              ? "assignee_access_missing"
              : "unavailable";
        syncResults.push({ taskId: task.id, updated: false, error: code });
      }
    }
    return NextResponse.json({
      synced: syncResults.filter((result) => result.updated).length,
      failed: syncResults.filter((result) => !result.updated).length,
      results: syncResults,
    });
  } catch (error) {
    console.error("GitHub task sync error:", error);
    return NextResponse.json({ error: "Unable to sync GitHub task records" }, { status: 502 });
  }
}
