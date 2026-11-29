import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";

const updateSchema = z.object({
  id: z.string().trim().min(1).optional(),
  markAll: z.boolean().optional(),
}).refine((value) => Boolean(value.id) !== Boolean(value.markAll), {
  message: "Choose one notification or mark all as read",
});

export async function GET() {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  try {
    const [notifications, unreadCount] = await Promise.all([
      db.notification.findMany({
        where: { userId: currentUser.id },
        select: {
          id: true,
          type: true,
          title: true,
          message: true,
          readAt: true,
          createdAt: true,
          project: { select: { id: true, name: true } },
          task: { select: { id: true, title: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      db.notification.count({ where: { userId: currentUser.id, readAt: null } }),
    ]);
    return NextResponse.json({ notifications, unreadCount });
  } catch (error) {
    console.error("Notification fetch error:", error);
    return NextResponse.json({ error: "Unable to load notifications" }, { status: 500 });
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
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid notification update" }, { status: 400 });
  }

  try {
    const result = await db.notification.updateMany({
      where: {
        userId: currentUser.id,
        readAt: null,
        ...(parsed.data.id ? { id: parsed.data.id } : {}),
      },
      data: { readAt: new Date() },
    });
    if (parsed.data.id && result.count === 0) {
      return NextResponse.json({ error: "Notification not found or already read" }, { status: 404 });
    }
    return NextResponse.json({ updated: result.count });
  } catch (error) {
    console.error("Notification update error:", error);
    return NextResponse.json({ error: "Unable to update notifications" }, { status: 500 });
  }
}
