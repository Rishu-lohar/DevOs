import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getGitHubIdentity,
  getGitHubRepositoryDetail,
  getGitHubWorkspace,
  GitHubIntegrationError,
  verifyGitHubCollaborator,
  verifyGitHubRepository,
} from "@/lib/github";
import { canManageProject, canEditProject, getProjectAccess } from "@/lib/project-access";

const updateSchema = z.object({
  projectId: z.string().trim().min(1),
  repositoryFullName: z.string().trim().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).nullable().optional(),
  connectOwnAccount: z.boolean().optional(),
}).refine((value) => Number(value.repositoryFullName !== undefined) + Number(Boolean(value.connectOwnAccount)) === 1, {
  message: "Choose a repository or connect your own GitHub account",
});

export async function GET(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const projectId = new URL(request.url).searchParams.get("projectId")?.trim();
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });

  try {
    const access = await getProjectAccess(projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!access.role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const [github, member] = await Promise.all([
      canManageProject(access.role) ? getGitHubWorkspace() : Promise.resolve(null),
      db.user.findUnique({
        where: { id: currentUser.id },
        select: { githubUsername: true },
      }),
    ]);
    const repositoryDetail =
      canManageProject(access.role) &&
      github?.status === "connected" &&
      access.project.githubRepositoryFullName
        ? await getGitHubRepositoryDetail(access.project.githubRepositoryFullName)
        : null;
    return NextResponse.json({
      repositoryFullName: access.project.githubRepositoryFullName,
      connectedByLogin: access.project.githubAccountLogin,
      githubUsername: member?.githubUsername ?? null,
      github,
      repositoryDetail,
    });
  } catch (error) {
    console.error("Project GitHub status error:", error);
    return NextResponse.json({ error: "Unable to load project GitHub status" }, { status: 502 });
  }
}

export async function PATCH(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid GitHub settings" }, { status: 400 });
  }

  try {
    const access = await getProjectAccess(parsed.data.projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!access.role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    if (parsed.data.connectOwnAccount) {
      if (!canEditProject(access.role)) {
        return NextResponse.json({ error: "Members can connect GitHub; Viewers cannot make changes" }, { status: 403 });
      }
      const identity = await getGitHubIdentity();
      if (access.project.githubRepositoryFullName) {
        const permission = await verifyGitHubCollaborator(
          access.project.githubRepositoryFullName,
          identity.login,
        );
        if (permission !== "write" && permission !== "admin" && permission !== "maintain") {
          return NextResponse.json({ error: "Your GitHub account does not have repository write access" }, { status: 422 });
        }
      }
      await db.user.update({
        where: { id: currentUser.id },
        data: { githubUsername: identity.login },
      });
      return NextResponse.json({ githubUsername: identity.login, verified: true });
    }

    if (!canManageProject(access.role)) {
      return NextResponse.json({ error: "Owner or Admin role is required to select the repository" }, { status: 403 });
    }
    if (!parsed.data.repositoryFullName) {
      await db.project.update({
        where: { id: parsed.data.projectId },
        data: { githubRepositoryFullName: null, githubAccountLogin: null },
      });
      return NextResponse.json({ repositoryFullName: null });
    }

    const [repository, identity] = await Promise.all([
      verifyGitHubRepository(parsed.data.repositoryFullName),
      getGitHubIdentity(),
    ]);
    if (!repository.canPush) {
      return NextResponse.json({ error: "Connected GitHub account needs write access to this repository" }, { status: 422 });
    }
    await db.project.update({
      where: { id: parsed.data.projectId },
      data: {
        githubRepositoryFullName: repository.fullName,
        githubAccountLogin: identity.login,
      },
    });
    return NextResponse.json({
      repositoryFullName: repository.fullName,
      connectedByLogin: identity.login,
    });
  } catch (error) {
    if (error instanceof GitHubIntegrationError) {
      const status = error.code === "unauthenticated" ? 401
        : error.code === "not_connected" ? 409
          : error.code === "missing_token" || error.code === "scope" ? 403
            : error.code === "not_found" ? 404 : 502;
      return NextResponse.json({ error: error.code }, { status });
    }
    console.error("Project GitHub update error:", error);
    return NextResponse.json({ error: "Unable to update project GitHub settings" }, { status: 502 });
  }
}
