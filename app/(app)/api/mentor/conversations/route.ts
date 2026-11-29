import { NextResponse } from "next/server";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { z } from "zod";

const createSchema = z.object({ title: z.string().trim().min(1).max(80).optional() }).strict();

export async function POST(request: Request) {
  const user = await getAuthenticatedPrismaUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const body: unknown = await request.json().catch(() => undefined);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid conversation title" }, { status: 400 });
  try {
    const conversation = await db.conversation.create({
      data: { userId: user.id, title: parsed.data.title ?? "New chat" },
      select: { id: true, title: true, pinned: true, updatedAt: true },
    });
    return NextResponse.json(conversation, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("AI Mentor conversation could not be created:", error);
    return NextResponse.json({ error: "Unable to create conversation" }, { status: 500 });
  }
}

export async function GET() {
  const user = await getAuthenticatedPrismaUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  try {
    const conversations = await db.conversation.findMany({
      where: { userId: user.id },
      select: {
        id: true,
        title: true,
        pinned: true,
        updatedAt: true,
        messages: {
          select: { content: true },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
      take: 50,
    });

    return NextResponse.json(
      { conversations },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("AI Mentor conversations could not be loaded:", error);
    return NextResponse.json({ error: "Unable to load conversations" }, { status: 500 });
  }
}
