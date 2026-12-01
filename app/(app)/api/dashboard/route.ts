import { NextResponse } from "next/server";
import {
  getAuthenticatedProfile,
  getAuthenticatedUser,
  isRetryableAuthError,
} from "@/lib/auth";
import { ensurePrismaUser } from "@/lib/ensure-prisma-user";
import { db } from "@/lib/db";

export async function GET() {
  let supabaseUser;
  try {
    supabaseUser = await getAuthenticatedUser();
  } catch (error) {
    if (isRetryableAuthError(error)) {
      return NextResponse.json(
        { success: false, error: "Authentication service temporarily unavailable. Please retry." },
        { status: 503 },
      );
    }
    throw error;
  }

  if (!supabaseUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  try {
    const currentUser = await ensurePrismaUser(supabaseUser);
    const projectAccessWhere = {
      OR: [
        { userId: currentUser.id },
        { members: { some: { userId: currentUser.id } } },
      ],
    };

    const [users, projects, tasks, activeProjects] = await Promise.all([
      db.user.findMany({
        where: {
          OR: [
            { id: currentUser.id },
            { projects: { some: projectAccessWhere } },
            { projectMemberships: { some: { project: projectAccessWhere } } },
          ],
        },
        select: { id: true, name: true, avatarUrl: true, jobTitle: true },
      }),
      db.project.findMany({
        where: projectAccessWhere,
        include: {
          user: { select: { id: true, name: true } },
          tasks: { select: { id: true, status: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      db.task.findMany({
        where: {
          OR: [
            { userId: currentUser.id },
            { assigneeId: currentUser.id },
            { project: projectAccessWhere },
          ],
        },
        include: {
          project: { select: { id: true, name: true } },
          user: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      db.project.count({
        where: {
          AND: [projectAccessWhere, { status: "ACTIVE" }],
        },
      }),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        profile: getAuthenticatedProfile(supabaseUser),
        users,
        projects,
        tasks,
        stats: {
          activeProjects,
        },
      },
    });
  } catch (error) {
    console.error("Dashboard API error:", error);

    return NextResponse.json(
      { success: false, error: "Failed to fetch dashboard data" },
      { status: 500 },
    );
  }
}
