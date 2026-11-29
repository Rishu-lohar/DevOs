import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { escapeHtml, sendBrevoEmail } from "@/lib/brevo";

const responseSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  decision: z.enum(["accept", "reject"]),
});

export async function POST(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid invitation response" }, { status: 400 });
  }

  try {
    const tokenHash = createHash("sha256").update(parsed.data.token).digest("hex");
    const invitation = await db.invitation.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        projectId: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        invitedById: true,
        project: { select: { name: true } },
        invitedBy: { select: { email: true, name: true } },
      },
    });
    if (!invitation || invitation.status !== "PENDING") {
      return NextResponse.json({ error: "Invitation is invalid or no longer pending" }, { status: 404 });
    }
    if (invitation.email.toLowerCase() !== currentUser.email.toLowerCase()) {
      return NextResponse.json({ error: "Sign in with the invited email address" }, { status: 403 });
    }
    if (!invitation.expiresAt || invitation.expiresAt <= new Date()) {
      await db.invitation.update({
        where: { id: invitation.id },
        data: { status: "EXPIRED", tokenHash: null },
      });
      return NextResponse.json({ error: "This invitation has expired" }, { status: 410 });
    }

    await db.$transaction(async (transaction) => {
      const updated = await transaction.invitation.updateMany({
        where: {
          id: invitation.id,
          status: "PENDING",
          tokenHash,
          expiresAt: { gt: new Date() },
        },
        data: {
          status: parsed.data.decision === "accept" ? "ACCEPTED" : "REJECTED",
          tokenHash: null,
          invitedUserId: currentUser.id,
        },
      });
      if (updated.count !== 1) throw new Error("Invitation was already processed");

      if (parsed.data.decision === "accept") {
        await transaction.projectMember.create({
          data: {
            projectId: invitation.projectId,
            userId: currentUser.id,
            role: invitation.role,
          },
        });
        await transaction.notification.create({
          data: {
            userId: invitation.invitedById,
            projectId: invitation.projectId,
            type: "INVITATION",
            title: "Invitation accepted",
            message: `${currentUser.name} joined ${invitation.project.name} as ${invitation.role.toLowerCase()}.`,
          },
        });
        await transaction.activityLog.create({
          data: {
            projectId: invitation.projectId,
            userId: currentUser.id,
            type: "MEMBER_ADDED",
            message: `${currentUser.name} joined as ${invitation.role.toLowerCase()}`,
          },
        });
      } else {
        await transaction.notification.create({
          data: {
            userId: invitation.invitedById,
            projectId: invitation.projectId,
            type: "INVITATION",
            title: "Invitation declined",
            message: `${currentUser.name} declined the invitation to ${invitation.project.name}.`,
          },
        });
      }
    });

    try {
      const decision = parsed.data.decision === "accept" ? "accepted" : "declined";
      await sendBrevoEmail({
        to: invitation.invitedBy.email,
        subject: `Invitation ${decision} for ${invitation.project.name}`,
        htmlContent: `<p>${escapeHtml(currentUser.name)} ${decision} your invitation to ${escapeHtml(invitation.project.name)}.</p>`,
        textContent: `${currentUser.name} ${decision} your invitation to ${invitation.project.name}.`,
      });
    } catch (error) {
      console.error("Invitation response email alert failed", {
        code: error instanceof Error && "code" in error ? error.code : "unexpected",
      });
    }

    return NextResponse.json({ decision: parsed.data.decision, projectId: invitation.projectId });
  } catch (error) {
    if (error instanceof Error && error.message === "Invitation was already processed") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json({ error: "You already have project access" }, { status: 409 });
    }
    console.error("Invitation response error:", error);
    return NextResponse.json({ error: "Unable to process invitation" }, { status: 500 });
  }
}
