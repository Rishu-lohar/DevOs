import type { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthenticatedPrismaUserSafe } from "@/lib/auth";
import { db } from "@/lib/db";
import { projectRelations, updateProjectSchema } from "@/lib/project-validation";
import { canManageProject, getProjectAccess } from "@/lib/project-access";

type RouteContext = { params: Promise<{ projectId: string }> };

function createPublicSlug(name: string) {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "project";

  return `${base}-${randomBytes(5).toString("hex")}`;
}

export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await getAuthenticatedPrismaUserSafe();
  if (auth.unavailable) {
    return NextResponse.json({ error: "Authentication service temporarily unavailable. Please retry." }, { status: 503 });
  }
  const currentUser = auth.user;
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { projectId } = await params;
  try {
    const access = await getProjectAccess(projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!access.role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const project = await db.project.findUnique({
      where: { id: projectId },
      include: {
        user: { select: { id: true, name: true } },
        members: {
          select: {
            role: true,
            user: { select: { id: true, name: true, jobTitle: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        milestones: {
          select: { id: true, title: true, dueDate: true, status: true },
          orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
        },
        tasks: {
          include: {
            user: { select: { id: true, name: true } },
            assignee: { select: { id: true, name: true } },
            milestone: { select: { id: true, title: true } },
            dependsOn: {
              select: { dependsOnTask: { select: { id: true, title: true } } },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const latestPlan = await db.aIExecution.findFirst({
      where: { projectId, type: "workspace-plan", status: "COMPLETED" },
      select: { metadata: true },
      orderBy: { createdAt: "desc" },
    });
    const metadata = latestPlan?.metadata && typeof latestPlan.metadata === "object" && !Array.isArray(latestPlan.metadata)
      ? latestPlan.metadata as Record<string, unknown>
      : {};
    const projectContext = {
      projectType: metadata.projectType === "team" || metadata.mode === "manager"
        ? "team"
        : metadata.projectType === "individual" || metadata.mode === "individual"
          ? "individual"
          : null,
      requirements: typeof metadata.projectRequirements === "string" ? metadata.projectRequirements : null,
      technologyStack: Array.isArray(metadata.technologyStack)
        ? metadata.technologyStack.filter((item): item is string => typeof item === "string")
        : [],
    };
    return NextResponse.json({ ...project, projectContext, currentUserRole: access.role, currentUserId: currentUser.id });
  } catch (error) {
    console.error("Project fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch project" }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = await getAuthenticatedPrismaUserSafe();
  if (auth.unavailable) {
    return NextResponse.json({ error: "Authentication service temporarily unavailable. Please retry." }, { status: 503 });
  }
  const currentUser = auth.user;
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { projectId } = await params;
  const body: unknown = await request.json().catch(() => undefined);
  const result = updateProjectSchema.safeParse(body);
  if (!result.success) {
    return NextResponse.json(
      { error: result.error.issues[0]?.message ?? "Invalid project data" },
      { status: 400 },
    );
  }

  try {
    const access = await getProjectAccess(projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!canManageProject(access.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const publicFields = [
      "isPublic",
      "publicTechnologies",
      "showPublicOwner",
      "shareGithubRepository",
    ] as const;
    if (
      publicFields.some((field) => field in result.data) &&
      access.role !== "OWNER"
    ) {
      return NextResponse.json(
        { error: "Only the project Owner can manage public portfolio settings" },
        { status: 403 },
      );
    }

    const updateData: Prisma.ProjectUpdateInput = { ...result.data };
    if (updateData.isPublic) {
      const currentProject = await db.project.findUnique({
        where: { id: projectId },
        select: { name: true, publicSlug: true },
      });
      if (!currentProject) {
        return NextResponse.json({ error: "Project not found" }, { status: 404 });
      }
      if (!currentProject.publicSlug) {
        updateData.publicSlug = createPublicSlug(
          result.data.name ?? currentProject.name,
        );
      }
    }

    const project = await db.project.update({
      where: { id: projectId },
      data: updateData,
      include: projectRelations,
    });
    return NextResponse.json(project);
  } catch (error) {
    console.error("Project update error:", error);
    return NextResponse.json({ error: "Failed to update project" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const auth = await getAuthenticatedPrismaUserSafe();
  if (auth.unavailable) {
    return NextResponse.json({ error: "Authentication service temporarily unavailable. Please retry." }, { status: 503 });
  }
  const currentUser = auth.user;
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { projectId } = await params;
  try {
    const access = await getProjectAccess(projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (access.role !== "OWNER") {
      return NextResponse.json({ error: "Only the project Owner can delete this project" }, { status: 403 });
    }

    const project = await db.project.findUnique({
      where: { id: projectId },
      select: { id: true, userId: true, _count: { select: { tasks: true } } },
    });
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (project._count.tasks > 0) {
      return NextResponse.json(
        { error: "Delete or move this project's tasks before deleting the project" },
        { status: 409 },
      );
    }

    await db.project.delete({ where: { id: projectId } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Project delete error:", error);
    return NextResponse.json({ error: "Failed to delete project" }, { status: 500 });
  }
}
