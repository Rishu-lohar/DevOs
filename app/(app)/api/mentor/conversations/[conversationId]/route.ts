import { NextResponse } from "next/server";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { z } from "zod";

type RouteContext = { params: Promise<{ conversationId: string }> };

const updateSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  pinned: z.boolean().optional(),
}).strict().refine((value) => value.title !== undefined || value.pinned !== undefined);

export async function GET(_request: Request, context: RouteContext) {
  const user = await getAuthenticatedPrismaUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { conversationId } = await context.params;
  try {
    const conversation = await db.conversation.findFirst({
      where: { id: conversationId, userId: user.id },
      select: {
        id: true,
        title: true,
        pinned: true,
        updatedAt: true,
        messages: {
          select: { id: true, role: true, content: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 200,
        },
      },
    });
    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    return NextResponse.json({
      ...conversation,
      messages: conversation.messages.reverse(),
    }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("AI Mentor conversation could not be loaded:", error);
    return NextResponse.json({ error: "Unable to load conversation" }, { status: 500 });
  }
}


export async function PATCH(request: Request, context: RouteContext) {
  const user = await getAuthenticatedPrismaUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { conversationId } = await context.params;
  const body: unknown = await request.json().catch(() => undefined);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid conversation update" }, { status: 400 });
  try {
    const updated = await db.conversation.updateMany({
      where: { id: conversationId, userId: user.id },
      data: { ...parsed.data, updatedAt: new Date() },
    });
    if (!updated.count) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    const conversation = await db.conversation.findFirst({
      where: { id: conversationId, userId: user.id },
      select: { id: true, title: true, pinned: true, updatedAt: true },
    });
    return NextResponse.json(conversation, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("AI Mentor conversation could not be updated:", error);
    return NextResponse.json({ error: "Unable to update conversation" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const user = await getAuthenticatedPrismaUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { conversationId } = await context.params;
  try {
    const deleted = await db.conversation.deleteMany({ where: { id: conversationId, userId: user.id } });
    if (!deleted.count) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    return NextResponse.json({ deleted: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("AI Mentor conversation could not be deleted:", error);
    return NextResponse.json({ error: "Unable to delete conversation" }, { status: 500 });
  }
}
