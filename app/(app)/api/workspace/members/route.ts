import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { escapeHtml, sendBrevoEmail } from "@/lib/brevo";
import { canManageProject, getProjectAccess } from "@/lib/project-access";
import { verifyGitHubCollaborator, verifyGitHubUsername } from "@/lib/github";

const memberUpdateSchema = z.object({
  projectId: z.string().trim().min(1),
  userId: z.string().trim().min(1),
  role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).optional(),
  githubUsername: z.string().trim().max(39).regex(/^[A-Za-z0-9-]+$/).nullable().optional(),
}).refine((value) => Number(Boolean(value.role)) + Number(value.githubUsername !== undefined) === 1, {
  message: "Update either the role or GitHub username",
});

const memberRemoveSchema = z.object({
  projectId: z.string().trim().min(1),
  userId: z.string().trim().min(1),
});

export async function PATCH(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = memberUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid member update" }, { status: 400 });
  }

  try {
    const access = await getProjectAccess(parsed.data.projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!canManageProject(access.role)) {
      return NextResponse.json({ error: "Owner or Admin role is required" }, { status: 403 });
    }

    const [target, membership] = await Promise.all([
      db.user.findUnique({
        where: { id: parsed.data.userId },
        select: { id: true, email: true, githubUsername: true },
      }),
      db.projectMember.findUnique({
        where: {
          projectId_userId: {
            projectId: parsed.data.projectId,
            userId: parsed.data.userId,
          },
        },
        select: { role: true },
      }),
    ]);
    if (!target || (!membership && access.project.userId !== target.id)) {
      return NextResponse.json({ error: "Project member not found" }, { status: 404 });
    }
    if (access.project.userId === target.id) {
      return NextResponse.json({ error: "The project Owner cannot be modified" }, { status: 403 });
    }
    if (access.role === "ADMIN" && (membership?.role === "ADMIN" || parsed.data.role === "ADMIN")) {
      return NextResponse.json({ error: "Only the Owner can manage Admin roles" }, { status: 403 });
    }

    if (parsed.data.role) {
      const updated = await db.projectMember.update({
        where: {
          projectId_userId: {
            projectId: parsed.data.projectId,
            userId: parsed.data.userId,
          },
        },
        data: { role: parsed.data.role },
        select: { role: true },
      });
      await db.notification.create({
        data: {
          userId: target.id,
          projectId: parsed.data.projectId,
          type: "PROJECT",
          title: "Project role updated",
          message: `Your role in ${access.project.name} is now ${updated.role.toLowerCase()}.`,
        },
      });
      try {
        await sendBrevoEmail({
          to: target.email,
          subject: `Your role changed in ${access.project.name}`,
          htmlContent: `<p>Your role in ${escapeHtml(access.project.name)} is now ${escapeHtml(updated.role.toLowerCase())}.</p>`,
          textContent: `Your role in ${access.project.name} is now ${updated.role.toLowerCase()}.`,
        });
      } catch (error) {
        console.error("Member role email alert failed", {
          code: error instanceof Error && "code" in error ? error.code : "unexpected",
        });
      }
      return NextResponse.json({ role: updated.role });
    }

    const username = parsed.data.githubUsername;
    if (username && access.project.githubRepositoryFullName) {
      const verifiedLogin = await verifyGitHubUsername(username);
      const permission = await verifyGitHubCollaborator(
        access.project.githubRepositoryFullName,
        verifiedLogin,
      );
      if (permission !== "write" && permission !== "admin" && permission !== "maintain") {
        return NextResponse.json({ error: "GitHub account does not have repository write access" }, { status: 422 });
      }
    } else if (username) {
      const verifiedLogin = await verifyGitHubUsername(username);
      if (verifiedLogin.toLowerCase() !== username.toLowerCase()) {
        return NextResponse.json({ error: "GitHub username did not match the verified account" }, { status: 422 });
      }
    }

    const updated = await db.user.update({
      where: { id: target.id },
      data: { githubUsername: username },
      select: { githubUsername: true },
    });
    return NextResponse.json({ githubUsername: updated.githubUsername });
  } catch (error) {
    console.error("Project member update error:", error);
    return NextResponse.json({ error: "Unable to update project member" }, { status: 502 });
  }
}

export async function DELETE(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = memberRemoveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid member removal" }, { status: 400 });
  }

  try {
    const access = await getProjectAccess(parsed.data.projectId, currentUser.id);
    if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!canManageProject(access.role)) {
      return NextResponse.json({ error: "Owner or Admin role is required" }, { status: 403 });
    }
    if (access.project.userId === parsed.data.userId) {
      return NextResponse.json({ error: "The project Owner cannot be removed" }, { status: 403 });
    }

    const membership = await db.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId: parsed.data.projectId,
          userId: parsed.data.userId,
        },
      },
      select: { role: true, user: { select: { id: true, email: true } } },
    });
    if (!membership) return NextResponse.json({ error: "Project member not found" }, { status: 404 });
    if (access.role === "ADMIN" && membership.role === "ADMIN") {
      return NextResponse.json({ error: "Only the Owner can remove an Admin" }, { status: 403 });
    }

    await db.$transaction([
      db.notification.create({
        data: {
          userId: membership.user.id,
          projectId: parsed.data.projectId,
          type: "PROJECT",
          title: "Removed from project",
          message: `You no longer have access to ${access.project.name}.`,
        },
      }),
      db.projectMember.delete({
        where: {
          projectId_userId: {
            projectId: parsed.data.projectId,
            userId: parsed.data.userId,
          },
        },
      }),
    ]);
    try {
      await sendBrevoEmail({
        to: membership.user.email,
        subject: `Project access changed: ${access.project.name}`,
        htmlContent: `<p>Your access to ${escapeHtml(access.project.name)} has been removed.</p>`,
        textContent: `Your access to ${access.project.name} has been removed.`,
      });
    } catch (error) {
      console.error("Member removal email alert failed", {
        code: error instanceof Error && "code" in error ? error.code : "unexpected",
      });
    }
    return NextResponse.json({ removed: true });
  } catch (error) {
    console.error("Project member removal error:", error);
    return NextResponse.json({ error: "Unable to remove project member" }, { status: 500 });
  }
}
