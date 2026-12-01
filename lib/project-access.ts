import { db } from "@/lib/db";

export type ProjectRole = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";

export async function getProjectAccess(projectId: string, userId: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      description: true,
      userId: true,
      githubRepositoryFullName: true,
      githubAccountLogin: true,
      members: {
        where: { userId },
        select: { role: true },
      },
    },
  });

  if (!project) return null;

  const role: ProjectRole | null =
    project.userId === userId
      ? "OWNER"
      : (project.members[0]?.role ?? null);

  return { project, role };
}

export function canManageProject(role: ProjectRole | null) {
  return role === "OWNER" || role === "ADMIN";
}

export function canEditProject(role: ProjectRole | null) {
  return role === "OWNER" || role === "ADMIN" || role === "MEMBER";
}

export async function isProjectMember(projectId: string, userId: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      userId: true,
      members: { where: { userId }, select: { id: true }, take: 1 },
    },
  });
  return Boolean(project && (project.userId === userId || project.members.length > 0));
}
