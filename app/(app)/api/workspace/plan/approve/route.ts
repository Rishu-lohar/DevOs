import { NextResponse } from "next/server";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  createGitHubIssue,
  findGitHubIssueByMarker,
  getGitHubIdentity,
  GitHubIntegrationError,
  verifyGitHubCollaborator,
} from "@/lib/github";
import { escapeHtml, sendBrevoEmail } from "@/lib/brevo";
import { canEditProject, canManageProject, getProjectAccess } from "@/lib/project-access";
import {
  approveWorkspacePlanRequestSchema,
  validatePlanReferences,
} from "@/lib/workspace-validation";

function toDueDate(value: string | null) {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

export async function POST(request: Request) {
  const currentUser = await getAuthenticatedPrismaUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const parsed = approveWorkspacePlanRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid plan approval" },
      { status: 400 },
    );
  }

  const { projectId, newProject, mode, requirements, plan, assigneeIds } = parsed.data;
  if (Boolean(projectId) === Boolean(newProject)) {
    return NextResponse.json(
      { error: "Choose an existing project or provide a new project, not both" },
      { status: 400 },
    );
  }
  if (assigneeIds.length !== plan.tasks.length) {
    return NextResponse.json({ error: "Assignment list does not match the plan tasks" }, { status: 400 });
  }
  const referenceError = validatePlanReferences(plan);
  if (referenceError) {
    return NextResponse.json({ error: referenceError }, { status: 400 });
  }
  if (mode === "manager" && newProject && assigneeIds.some(Boolean)) {
    return NextResponse.json({ error: "New team projects cannot assign tasks until invited members accept" }, { status: 400 });
  }
  if (mode === "individual" && assigneeIds.some(Boolean)) {
    return NextResponse.json(
      { error: "Individual plans cannot create team assignments" },
      { status: 400 },
    );
  }

  try {
    if (projectId) {
      const access = await getProjectAccess(projectId, currentUser.id);
      if (!access) return NextResponse.json({ error: "Project not found" }, { status: 404 });
      if (!canEditProject(access.role)) {
        return NextResponse.json({ error: "Viewer role cannot approve or create project tasks" }, { status: 403 });
      }
      if (mode === "manager" && !canManageProject(access.role)) {
        return NextResponse.json({ error: "Owner or Admin role is required for team plan approval" }, { status: 403 });
      }
    }

    let githubRepository: string | null = null;
    let githubAssignees = new Map<string, string>();
    if (mode === "manager" && projectId) {
      if (!projectId || assigneeIds.some((id) => !id)) {
        return NextResponse.json(
          { error: "Team plans require every task to be assigned to a project Member" },
          { status: 400 },
        );
      }

      const projectSettings = await db.project.findUnique({
        where: { id: projectId },
        select: {
          githubRepositoryFullName: true,
          githubAccountLogin: true,
        },
      });
      if (!projectSettings?.githubRepositoryFullName) {
        return NextResponse.json(
          { error: "Select a GitHub repository before approving a team plan" },
          { status: 409 },
        );
      }

      const identity = await getGitHubIdentity();
      if (
        !projectSettings.githubAccountLogin ||
        identity.login.toLowerCase() !== projectSettings.githubAccountLogin.toLowerCase()
      ) {
        return NextResponse.json(
          { error: "Connect the GitHub account configured for this project before approving tasks" },
          { status: 403 },
        );
      }

      const uniqueAssigneeIds = [...new Set(assigneeIds.filter((id): id is string => id !== null))];
      const eligibleMembers = await db.projectMember.findMany({
        where: {
          projectId,
          userId: { in: uniqueAssigneeIds },
          role: "MEMBER",
        },
        select: { userId: true, user: { select: { githubUsername: true } } },
      });
      if (eligibleMembers.length !== uniqueAssigneeIds.length) {
        return NextResponse.json({ error: "Every assignee must be a Member in this project" }, { status: 400 });
      }
      if (eligibleMembers.some((member) => !member.user.githubUsername)) {
        return NextResponse.json(
          { error: "Connect and map every assigned Member's GitHub account first" },
          { status: 422 },
        );
      }

      githubAssignees = new Map(
        eligibleMembers.map((member) => [member.userId, member.user.githubUsername!]),
      );
      for (const username of new Set(githubAssignees.values())) {
        const permission = await verifyGitHubCollaborator(
          projectSettings.githubRepositoryFullName,
          username,
        );
        if (permission !== "write" && permission !== "admin" && permission !== "maintain") {
          return NextResponse.json(
            { error: `GitHub user ${username} does not have write access to the selected repository` },
            { status: 422 },
          );
        }
      }
      githubRepository = projectSettings.githubRepositoryFullName;
    }

    const result = await db.$transaction(async (transaction) => {
      let targetProjectId = projectId;

      if (projectId) {
        const project = await transaction.project.findUnique({
          where: { id: projectId },
          select: {
            id: true,
            userId: true,
            members: {
              where: { userId: currentUser.id },
              select: { role: true },
            },
          },
        });
        if (!project) {
          return { error: "Project not found", status: 404 } as const;
        }

        const role =
          project.userId === currentUser.id
            ? "OWNER"
            : project.members[0]?.role ?? null;
        if (!role) {
          return { error: "Forbidden", status: 403 } as const;
        }
        if (!canEditProject(role)) {
          return { error: "Viewer role cannot approve or create project tasks", status: 403 } as const;
        }
        if (mode === "manager" && !canManageProject(role)) {
          return { error: "Owner or Admin role is required to approve team assignments", status: 403 } as const;
        }
      } else if (newProject) {
        const createdProject = await transaction.project.create({
          data: {
            name: newProject.name,
            description: newProject.description,
            userId: currentUser.id,
            members: {
              create: { userId: currentUser.id, role: "OWNER" },
            },
          },
          select: { id: true },
        });
        targetProjectId = createdProject.id;
        await transaction.activityLog.create({
          data: {
            projectId: targetProjectId,
            userId: currentUser.id,
            type: "PROJECT_CREATED",
            message: `Created project ${newProject.name}`,
          },
        });
      }

      if (!targetProjectId) {
        return { error: "Project could not be resolved", status: 400 } as const;
      }

      const uniqueAssigneeIds = [...new Set(assigneeIds.filter((id): id is string => id !== null))];
      if (mode === "manager" && uniqueAssigneeIds.length) {
        const eligibleMembers = await transaction.projectMember.findMany({
          where: {
            projectId: targetProjectId,
            userId: { in: uniqueAssigneeIds },
            role: "MEMBER",
          },
          select: { userId: true },
        });
        if (eligibleMembers.length !== uniqueAssigneeIds.length) {
          return { error: "Every assignee must be a Member in this project", status: 400 } as const;
        }
      }

      const milestoneIds: string[] = [];
      for (const milestone of plan.milestones) {
        const created = await transaction.milestone.create({
          data: {
            projectId: targetProjectId,
            createdById: currentUser.id,
            title: milestone.title,
            description: milestone.description || null,
            dueDate: toDueDate(milestone.dueDate),
          },
          select: { id: true },
        });
        milestoneIds.push(created.id);
      }

      const taskIds: string[] = [];
      for (const [index, task] of plan.tasks.entries()) {
        const created = await transaction.task.create({
          data: {
            title: task.title,
            description: task.description || null,
            status: "TODO",
            priority: task.priority.toUpperCase(),
            estimate: task.estimate,
            dueDate: toDueDate(task.dueDate),
            completed: false,
            githubIssueRequired: mode === "manager" && Boolean(githubRepository),
            githubRepositoryFullName: mode === "manager" ? githubRepository : null,
            projectId: targetProjectId,
            userId: currentUser.id,
            assigneeId: mode === "manager" ? assigneeIds[index] : null,
            milestoneId:
              task.milestoneIndex === null ? null : milestoneIds[task.milestoneIndex],
          },
          select: { id: true },
        });
        taskIds.push(created.id);
      }

      for (const [index, task] of plan.tasks.entries()) {
        for (const dependencyIndex of task.dependencies) {
          await transaction.taskDependency.create({
            data: {
              taskId: taskIds[index],
              dependsOnTaskId: taskIds[dependencyIndex],
              type: "DEPENDS_ON",
            },
          });
        }

        const assigneeId = mode === "manager" ? assigneeIds[index] : null;
        if (assigneeId) {
          await transaction.notification.create({
            data: {
              userId: assigneeId,
              projectId: targetProjectId,
              taskId: taskIds[index],
              type: "TASK",
              title: "Task assigned",
              message: `You were assigned "${task.title}" in ${plan.title}.`,
            },
          });
        }
      }

      const approvedPlan = {
        ...plan,
        tasks: plan.tasks.map((task, index) => ({
          ...task,
          assigneeId: mode === "manager" ? assigneeIds[index] : null,
        })),
      };
      const previousPlan = await transaction.aIExecution.findFirst({
        where: {
          projectId: targetProjectId,
          type: "workspace-plan",
          status: "COMPLETED",
        },
        orderBy: { createdAt: "desc" },
        select: { metadata: true },
      });
      const previousMetadata = previousPlan?.metadata && typeof previousPlan.metadata === "object"
        ? previousPlan.metadata as Record<string, unknown>
        : {};
      await transaction.aIExecution.create({
        data: {
          userId: currentUser.id,
          projectId: targetProjectId,
          type: "workspace-plan",
          prompt: requirements,
          response: JSON.stringify(approvedPlan),
          status: "COMPLETED",
          metadata: {
            source: plan.source,
            fallbackReason: plan.fallbackReason,
            mode,
            projectType: newProject
              ? mode === "manager" ? "team" : "individual"
              : previousMetadata.projectType ?? (
                  previousMetadata.mode === "manager" ? "team"
                    : previousMetadata.mode === "individual" ? "individual"
                      : mode === "manager" ? "team" : "individual"
                ),
            projectDescription: newProject?.description ?? previousMetadata.projectDescription ?? null,
            projectRequirements: newProject?.requirements ?? requirements,
            technologyStack: newProject?.technologyStack ?? previousMetadata.technologyStack ?? [],
            taskCount: taskIds.length,
            milestoneCount: milestoneIds.length,
          },
          finishedAt: new Date(),
        },
      });
      await transaction.activityLog.create({
        data: {
          projectId: targetProjectId,
          userId: currentUser.id,
          type: "AI_GENERATED",
          message: `Approved ${mode} AI plan with ${taskIds.length} tasks and ${milestoneIds.length} milestones`,
          metadata: { source: plan.source, taskCount: taskIds.length, milestoneCount: milestoneIds.length },
        },
      });

      return {
        projectId: targetProjectId,
        taskIds,
        milestoneIds,
        source: plan.source,
      };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const githubIssues: Array<{
      taskId: string;
      status: "created" | "failed";
      number?: number;
      url?: string;
      error?: string;
    }> = [];
    if (mode === "manager" && githubRepository) {
      for (const [index, taskId] of result.taskIds.entries()) {
        try {
          const marker = `DevHub task: ${taskId}`;
          const issue = await findGitHubIssueByMarker(githubRepository, marker) ??
            await createGitHubIssue(githubRepository, {
              title: plan.tasks[index]!.title,
              body: `${plan.tasks[index]!.description}\n\n---\n${marker}`,
              assignee: githubAssignees.get(assigneeIds[index]!) ?? null,
            });
          await db.task.update({
            where: { id: taskId },
            data: {
              githubIssueNumber: issue.number,
              githubIssueUrl: issue.htmlUrl,
              githubIssueState: issue.state,
            },
          });
          githubIssues.push({
            taskId,
            status: "created",
            number: issue.number,
            url: issue.htmlUrl,
          });
        } catch (error) {
          const code = error instanceof GitHubIntegrationError ? error.code : "unavailable";
          console.error("Approved task GitHub issue creation failed", { taskId, code });
          githubIssues.push({ taskId, status: "failed", error: code });
        }
      }

      try {
        const assigned = await db.task.findMany({
          where: { id: { in: result.taskIds }, assigneeId: { not: null } },
          select: {
            title: true,
            assignee: { select: { email: true, name: true } },
          },
        });
        const assignedByEmail = new Map<string, { name: string; titles: string[] }>();
        for (const task of assigned) {
          if (!task.assignee) continue;
          const current = assignedByEmail.get(task.assignee.email) ?? {
            name: task.assignee.name,
            titles: [],
          };
          current.titles.push(task.title);
          assignedByEmail.set(task.assignee.email, current);
        }
        for (const [email, assignment] of assignedByEmail) {
          try {
            await sendBrevoEmail({
              to: email,
              subject: `New DevOS tasks for ${plan.title}`,
              htmlContent: `<p>Hi ${escapeHtml(assignment.name)}, you have been assigned ${assignment.titles.length} task${assignment.titles.length === 1 ? "" : "s"} in ${escapeHtml(plan.title)}.</p><ul>${assignment.titles.map((title) => `<li>${escapeHtml(title)}</li>`).join("")}</ul>`,
              textContent: `You have been assigned ${assignment.titles.length} task(s) in ${plan.title}: ${assignment.titles.join(", ")}`,
            });
          } catch (error) {
            console.error("Task assignment email alert failed", {
              code: error instanceof Error && "code" in error ? error.code : "unexpected",
            });
          }
        }
      } catch (error) {
        console.error("Unable to load recipients for task assignment emails:", error);
      }
    }

    return NextResponse.json({ ...result, githubIssues }, { status: 201 });
  } catch (error) {
    if (error instanceof GitHubIntegrationError) {
      const status = error.code === "unauthenticated" ? 401
        : error.code === "not_connected" ? 409
          : error.code === "missing_token" || error.code === "scope" || error.code === "permission" ? 403
            : error.code === "rate_limit" ? 429
              : error.code === "not_found" ? 404 : 502;
      return NextResponse.json({ error: error.code }, { status });
    }
    console.error("Plan approval transaction failed:", error);
    return NextResponse.json({ error: "Unable to save the approved plan" }, { status: 500 });
  }
}
