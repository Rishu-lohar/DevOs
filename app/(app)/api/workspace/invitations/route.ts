import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProject, getProjectAccess } from "@/lib/project-access";
import { escapeHtml, getAppBaseUrl, sendBrevoEmail } from "@/lib/brevo";

const invitationRequestSchema = z.object({
  projectId: z.string().trim().min(1),
  email: z.string().trim().email().max(320),
  role: z.enum(["ADMIN", "MEMBER", "VIEWER"]),
});

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function deliverInvitation(
  appBaseUrl: string,
  invitation: { email: string; role: string; project: { name: string } },
  token: string,
) {
  const link = new URL("/workspace/invitations/accept", appBaseUrl);
  link.searchParams.set("token", token);
  const safeProject = escapeHtml(invitation.project.name);
  const safeRole = escapeHtml(invitation.role.toLowerCase());
  const safeLink = escapeHtml(link.toString());

  await sendBrevoEmail({
    to: invitation.email,
    subject: `Invitation to join ${invitation.project.name} on DevHub`,
    htmlContent: `<p>You have been invited to join <strong>${safeProject}</strong> as a ${safeRole}.</p><p><a href="${safeLink}">Accept or reject this invitation</a></p><p>This link expires in 7 days and can be used once.</p>`,
    textContent: `You have been invited to join ${invitation.project.name} as a ${invitation.role.toLowerCase()}. Accept or reject: ${link.toString()}. This link expires in 7 days.`,
  });
}

export async function GET(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const projectId = new URL(request.url).searchParams.get("projectId")?.trim();
  if (!projectId) return NextResponse.json({ error: "projectId is required" }, { status: 400 });
  const access = await getProjectAccess(projectId, currentUser.id);
  if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (!canManageProject(access.role)) {
    return NextResponse.json({ error: "Owner or Admin role is required" }, { status: 403 });
  }

  try {
    const now = new Date();
    await db.invitation.updateMany({
      where: { projectId, status: "PENDING", expiresAt: { lte: now } },
      data: { status: "EXPIRED", tokenHash: null },
    });
    const invitations = await db.invitation.findMany({
      where: { projectId },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ invitations });
  } catch (error) {
    console.error("Project invitation list error:", error);
    return NextResponse.json({ error: "Unable to load invitations" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = invitationRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid invitation" },
      { status: 400 },
    );
  }

  const { projectId, role } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  const access = await getProjectAccess(projectId, currentUser.id);
  if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (!canManageProject(access.role)) {
    return NextResponse.json({ error: "Owner or Admin role is required to invite members" }, { status: 403 });
  }
  if (access.role === "ADMIN" && role === "ADMIN") {
    return NextResponse.json({ error: "Only the Owner can invite an Admin" }, { status: 403 });
  }
  if (email === currentUser.email.toLowerCase()) {
    return NextResponse.json({ error: "You already have access to this project" }, { status: 409 });
  }
  let appBaseUrl: string;
  try {
    appBaseUrl = getAppBaseUrl(request.url);
  } catch {
    return NextResponse.json({ error: "Set DEVHUB_APP_URL to a trusted HTTPS origin before sending invitations" }, { status: 503 });
  }

  try {
    const [existingUser, existingMember, previousInvitation] = await Promise.all([
      db.user.findUnique({ where: { email }, select: { id: true } }),
      db.projectMember.findFirst({
        where: { projectId, user: { email } },
        select: { id: true },
      }),
      db.invitation.findUnique({
        where: { projectId_email: { projectId, email } },
        select: { id: true, status: true, expiresAt: true },
      }),
    ]);
    if (existingMember || existingUser?.id === access.project.userId) {
      return NextResponse.json({ error: "This user is already a project member" }, { status: 409 });
    }
    if (
      previousInvitation?.status === "PENDING" &&
      previousInvitation.expiresAt &&
      previousInvitation.expiresAt > new Date()
    ) {
      return NextResponse.json(
        { error: "A pending invitation already exists; use resend instead" },
        { status: 409 },
      );
    }

    const token = randomBytes(32).toString("base64url");
    const data = {
      email,
      role,
      status: "PENDING" as const,
      invitedById: currentUser.id,
      invitedUserId: existingUser?.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    };
    const invitation = previousInvitation
      ? await db.invitation.update({
          where: { id: previousInvitation.id },
          data,
          select: { id: true, email: true, role: true, status: true, expiresAt: true, project: { select: { name: true } } },
        })
      : await db.invitation.create({
          data: { ...data, projectId },
          select: { id: true, email: true, role: true, status: true, expiresAt: true, project: { select: { name: true } } },
        });

    try {
      await deliverInvitation(appBaseUrl, invitation, token);
    } catch (error) {
      await db.invitation.update({
        where: { id: invitation.id },
        data: { status: "CANCELLED", tokenHash: null },
      });
      if (error instanceof Error && "code" in error) {
        const code = error.code;
        if (code === "not_configured") {
          return NextResponse.json({ error: "Brevo email delivery is not configured" }, { status: 503 });
        }
        if (code === "rejected") {
          return NextResponse.json({ error: "Brevo rejected the invitation email" }, { status: 502 });
        }
        if (code === "unavailable") {
          return NextResponse.json({ error: "Brevo email service is temporarily unavailable" }, { status: 502 });
        }
      }
      throw error;
    }

    let activityWarning: string | null = null;
    try {
      await db.activityLog.create({
        data: {
          projectId,
          userId: currentUser.id,
          type: "INVITATION_SENT",
          message: `Invited ${email} as ${role.toLowerCase()}`,
        },
      });
    } catch (error) {
      activityWarning = "Email sent, but the project activity record could not be saved.";
      console.error("Invitation activity log failed:", error);
    }

    return NextResponse.json(
      { invitation: { id: invitation.id, email: invitation.email, role: invitation.role, status: invitation.status, expiresAt: invitation.expiresAt }, delivery: "sent", warning: activityWarning },
      { status: 201 },
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "An invitation already exists for this email and project" },
        { status: 409 },
      );
    }

    console.error("Project invitation error:", error);
    return NextResponse.json({ error: "Failed to send invitation" }, { status: 500 });
  }
}
