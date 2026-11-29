import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProject, getProjectAccess } from "@/lib/project-access";
import { escapeHtml, getAppBaseUrl, sendBrevoEmail } from "@/lib/brevo";

const actionSchema = z.object({ action: z.enum(["resend", "cancel"]) });
type RouteContext = { params: Promise<{ invitationId: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { invitationId } = await params;
  const body: unknown = await request.json().catch(() => undefined);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Choose resend or cancel" }, { status: 400 });
  }

  try {
    const invitation = await db.invitation.findUnique({
      where: { id: invitationId },
      select: {
        id: true,
        projectId: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        project: { select: { name: true } },
      },
    });
    if (!invitation) return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
    const access = await getProjectAccess(invitation.projectId, currentUser.id);
    if (!canManageProject(access?.role ?? null)) {
      return NextResponse.json({ error: "Owner or Admin role is required" }, { status: 403 });
    }

    if (parsed.data.action === "cancel") {
      if (invitation.status !== "PENDING") {
        return NextResponse.json({ error: "Only pending invitations can be cancelled" }, { status: 409 });
      }
      const updated = await db.invitation.update({
        where: { id: invitation.id },
        data: { status: "CANCELLED", tokenHash: null },
        select: { id: true, status: true },
      });
      return NextResponse.json({ invitation: updated });
    }

    if (invitation.status === "ACCEPTED") {
      return NextResponse.json({ error: "Accepted invitations cannot be resent" }, { status: 409 });
    }

    if (access?.role === "ADMIN" && invitation.role === "ADMIN") {
      return NextResponse.json({ error: "Only the Owner can resend an Admin invitation" }, { status: 403 });
    }
    let appBaseUrl: string;
    try {
      appBaseUrl = getAppBaseUrl(request.url);
    } catch {
      return NextResponse.json({ error: "Set DEVHUB_APP_URL to a trusted HTTPS origin before sending invitations" }, { status: 503 });
    }

    const token = randomBytes(32).toString("base64url");
    const updated = await db.invitation.update({
      where: { id: invitation.id },
      data: {
        status: "PENDING",
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
      select: { id: true, email: true, role: true, project: { select: { name: true } } },
    });

    try {
      const link = new URL("/workspace/invitations/accept", appBaseUrl);
      link.searchParams.set("token", token);
      await sendBrevoEmail({
        to: updated.email,
        subject: `Invitation to join ${updated.project.name} on DevHub`,
        htmlContent: `<p>You have been invited to join <strong>${escapeHtml(updated.project.name)}</strong> as a ${escapeHtml(updated.role.toLowerCase())}.</p><p><a href="${escapeHtml(link.toString())}">Accept or reject this invitation</a></p><p>This link expires in 7 days and can be used once.</p>`,
        textContent: `You have been invited to join ${updated.project.name} as a ${updated.role.toLowerCase()}. Accept or reject: ${link.toString()}. This link expires in 7 days.`,
      });
    } catch (error) {
      await db.invitation.update({
        where: { id: invitation.id },
        data: { status: "CANCELLED", tokenHash: null },
      });
      console.error("Project invitation resend failed", {
        code: error instanceof Error && "code" in error ? error.code : "unexpected",
      });
      return NextResponse.json({ error: "Unable to deliver the invitation email" }, { status: 502 });
    }

    return NextResponse.json({ invitation: { id: updated.id, status: "PENDING" }, delivery: "sent" });
  } catch (error) {
    console.error("Project invitation action failed:", error);
    return NextResponse.json({ error: "Unable to update invitation" }, { status: 500 });
  }
}
