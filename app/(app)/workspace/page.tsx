"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Boxes,
  FileCode,
  Plus,
  Sparkles,
  CircleCheck,
  CircleDashed,
  CircleDot,
} from "lucide-react";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/feedback";
import { DonutChart } from "@/components/charts";
import { StatCard, StatusBadge } from "@/components/domain/primitives";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { apiRequest } from "@/lib/client-api";
import type { TaskStatus } from "@/lib/types";

type WorkspaceProject = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  githubRepositoryFullName: string | null;
  githubAccountLogin: string | null;
  role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
  createdAt: string;
  user: { id: string; name: string; email: string; avatarUrl: string | null };
};

type WorkspaceMember = {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  jobTitle: string | null;
  skills: string[];
  role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
  githubUsername: string | null;
  workload: { openTasks: number; estimateHours: number };
};

type WorkspaceTask = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string | null;
  estimate: number | null;
  dueDate: string | null;
  completed: boolean;
  githubIssueNumber: number | null;
  githubIssueUrl: string | null;
  githubIssueState: string | null;
  githubPullRequestNumber: number | null;
  githubPullRequestUrl: string | null;
  githubPullRequestState: string | null;
  user: { id: string; name: string };
  assignee: Pick<WorkspaceMember, "id" | "name" | "email" | "avatarUrl" | "jobTitle" | "skills"> | null;
  milestone: { id: string; title: string } | null;
  dependsOn: Array<{ dependsOnTask: { id: string; title: string } }>;
  dependents: Array<{ task: { id: string; title: string } }>;
};

type WorkspaceMilestone = {
  id: string;
  title: string;
  description: string | null;
  dueDate: string | null;
  status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "LATE";
  _count: { tasks: number };
};

type WorkspaceActivity = {
  id: string;
  type: string;
  message: string;
  createdAt: string;
  user: { id: string; name: string; avatarUrl: string | null } | null;
  task: { id: string; title: string } | null;
};

type WorkspaceDocument = {
  id: string;
  name: string;
  fileUrl: string;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
  uploadedBy: { id: string; name: string; email: string };
};

type WorkspaceData = {
  projects: Array<Pick<WorkspaceProject, "id" | "name" | "description" | "role">>;
  project: WorkspaceProject | null;
  projectContext: {
    description: string | null;
    projectType: "team" | "individual" | null;
    requirements: string | null;
    technologyStack: string[];
  } | null;
  members: WorkspaceMember[];
  tasks: WorkspaceTask[];
  milestones: WorkspaceMilestone[];
  activities: WorkspaceActivity[];
  documents: WorkspaceDocument[];
  insights: {
    completion: number;
    distribution: Array<{ name: string; value: number }>;
    upcomingDeadlines: Array<{ id: string; title: string; kind: string; dueDate: string }>;
    blockedTasks: Array<{ id: string; title: string; dueDate: string | null }>;
    workload: Array<{
      id: string;
      name: string;
      role: string;
      openTasks: number;
      estimateHours: number;
    }>;
    risks: string[];
    recommendations: string[];
    aiRisks: string[];
    recommendationSource: "ollama" | "fallback" | null;
    latestPlanAt: string | null;
  };
};

type PlanMilestone = {
  title: string;
  description: string;
  dueDate: string | null;
};

type PlanTask = {
  title: string;
  description: string;
  suggestedRole: string;
  priority: "urgent" | "high" | "medium" | "low";
  estimate: number;
  milestoneIndex: number | null;
  dependencies: number[];
  dueDate: string | null;
};

type Plan = {
  title: string;
  source: "ollama" | "fallback";
  fallbackReason: string | null;
  milestones: PlanMilestone[];
  tasks: PlanTask[];
  recommendations: string[];
  risks: string[];
};

type PlanAssignment = { assigneeId: string | null; explanation: string };
type PlanPreview = {
  projectId: string | null;
  mode: "individual" | "manager";
  plan: Plan;
  assignments: PlanAssignment[];
  members: Array<{ id: string; name: string; jobTitle: string | null; skills: string[] }>;
  allocationNote: string | null;
  warnings?: string[];
};

type WorkspaceInvitation = {
  id: string;
  email: string;
  role: "ADMIN" | "MEMBER" | "VIEWER";
  status: "PENDING" | "ACCEPTED" | "REJECTED" | "EXPIRED" | "CANCELLED";
  expiresAt: string | null;
  createdAt: string;
};

type ProjectGitHubState = {
  repositoryFullName: string | null;
  connectedByLogin: string | null;
  githubUsername: string | null;
  github:
    | { status: "connected"; data: { profile: { login: string }; repositories: Array<{ fullName: string }> } }
    | { status: "not_connected"; linked: false }
    | { status: "reauthorize"; linked: true; reason: string }
    | { status: "error"; linked: boolean; code: string }
    | null;
  repositoryDetail: {
    branches: Array<{ name: string; lastCommitSha: string }>;
    commits: Array<{
      sha: string;
      message: string;
      author: string;
      date: string | null;
      htmlUrl: string;
    }>;
  } | null;
};

const emptyInsights: WorkspaceData["insights"] = {
  completion: 0,
  distribution: [],
  upcomingDeadlines: [],
  blockedTasks: [],
  workload: [],
  risks: [],
  recommendations: [],
  aiRisks: [],
  recommendationSource: null,
  latestPlanAt: null,
};

function formatDate(value: string | null | undefined) {
  if (!value) return "No date set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function formatSize(bytes: number | null) {
  if (bytes === null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function taskStatus(status: string): TaskStatus {
  switch (status) {
    case "IN_PROGRESS":
      return "in-progress";
    case "DONE":
      return "done";
    case "BLOCKED":
      return "blocked";
    case "REVIEW":
      return "review";
    default:
      return "todo";
  }
}

function milestoneState(status: WorkspaceMilestone["status"]) {
  if (status === "COMPLETED") return "done";
  if (status === "IN_PROGRESS") return "active";
  return "upcoming";
}

export default function WorkspacePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchParamString = searchParams.toString();
  const [workspace, setWorkspace] = React.useState<WorkspaceData | null>(null);
  const [workspaceError, setWorkspaceError] = React.useState("");
  const [selectedProjectId, setSelectedProjectId] = React.useState("");
  const [isLoading, setIsLoading] = React.useState(true);
  const requestSequence = React.useRef(0);

  const [planOpen, setPlanOpen] = React.useState(false);
  const [planProjectId, setPlanProjectId] = React.useState("");
  const [projectName, setProjectName] = React.useState("");
  const [projectDescription, setProjectDescription] = React.useState("");
  const [technologyStack, setTechnologyStack] = React.useState("");
  const [invitationEmails, setInvitationEmails] = React.useState("");
  const [requirements, setRequirements] = React.useState("");
  const [mode, setMode] = React.useState<"individual" | "manager">("individual");
  const [planPreview, setPlanPreview] = React.useState<PlanPreview | null>(null);
  const [planError, setPlanError] = React.useState("");
  const [isGenerating, setIsGenerating] = React.useState(false);
  const [isSavingPlan, setIsSavingPlan] = React.useState(false);

  const [taskOpen, setTaskOpen] = React.useState(false);
  const [taskError, setTaskError] = React.useState("");
  const [isSavingTask, setIsSavingTask] = React.useState(false);
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [inviteError, setInviteError] = React.useState("");
  const [inviteResult, setInviteResult] = React.useState("");
  const [isSavingInvite, setIsSavingInvite] = React.useState(false);
  const [invitations, setInvitations] = React.useState<WorkspaceInvitation[]>([]);
  const [memberError, setMemberError] = React.useState("");
  const [memberSuccess, setMemberSuccess] = React.useState("");
  const [githubProject, setGithubProject] = React.useState<ProjectGitHubState | null>(null);
  const [repositoryChoice, setRepositoryChoice] = React.useState("");
  const [githubError, setGithubError] = React.useState("");
  const [githubSuccess, setGithubSuccess] = React.useState("");
  const [githubBusy, setGithubBusy] = React.useState(false);
  const [githubNames, setGithubNames] = React.useState<Record<string, string>>({});
  const [pullRequestLinks, setPullRequestLinks] = React.useState<Record<string, string>>({});

  const refreshWorkspace = React.useCallback(async (projectId?: string) => {
    const sequence = ++requestSequence.current;
    setIsLoading(true);
    setWorkspaceError("");
    try {
      const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
      const data = await apiRequest<WorkspaceData>(`/api/workspace${query}`, {
        cache: "no-store",
      });
      if (sequence !== requestSequence.current) return;
      setWorkspaceError("");
      setWorkspace(data);
    } catch (error) {
      if (sequence !== requestSequence.current) return;
      setWorkspaceError(error instanceof Error ? error.message : "Unable to load workspace");
    } finally {
      if (sequence === requestSequence.current) setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const sequence = ++requestSequence.current;
    let active = true;
    const query = selectedProjectId
      ? `?projectId=${encodeURIComponent(selectedProjectId)}`
      : "";
    void apiRequest<WorkspaceData>(`/api/workspace${query}`, { cache: "no-store" })
      .then((data) => {
        if (!active || sequence !== requestSequence.current) return;
        setWorkspaceError("");
        setWorkspace(data);
        if (!selectedProjectId && data.project) setSelectedProjectId(data.project.id);
      })
      .catch((error: unknown) => {
        if (!active || sequence !== requestSequence.current) return;
        setWorkspaceError(error instanceof Error ? error.message : "Unable to load workspace");
      })
      .finally(() => {
        if (active && sequence === requestSequence.current) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedProjectId]);

  const project = workspace?.project ?? null;
  const currentProjectId = project?.id;
  const projects = workspace?.projects ?? [];
  const members = workspace?.members ?? [];
  const projectTasks = workspace?.tasks ?? [];
  const milestones = workspace?.milestones ?? [];
  const activities = workspace?.activities ?? [];
  const documents = workspace?.documents ?? [];
  const insights = workspace?.insights ?? emptyInsights;
  const isManager = project?.role === "OWNER" || project?.role === "ADMIN";

  React.useEffect(() => {
    if (!selectedProjectId || !currentProjectId) return;

    let active = true;
    void Promise.all([
      apiRequest<ProjectGitHubState>(
        `/api/workspace/github?projectId=${encodeURIComponent(selectedProjectId)}`,
        { cache: "no-store" },
      ),
      isManager
        ? apiRequest<{ invitations: WorkspaceInvitation[] }>(
            `/api/workspace/invitations?projectId=${encodeURIComponent(selectedProjectId)}`,
            { cache: "no-store" },
          )
        : Promise.resolve({ invitations: [] }),
    ])
      .then(([github, invitationData]) => {
        if (!active) return;
        setGithubProject(github);
        setRepositoryChoice(github.repositoryFullName ?? "");
        setInvitations(invitationData.invitations);
      })
      .catch((error: unknown) => {
        if (active) {
          setGithubError(error instanceof Error ? error.message : "Unable to load collaboration settings");
        }
      });
    return () => {
      active = false;
    };
  }, [selectedProjectId, currentProjectId, isManager]);
  const completedTasks = projectTasks.filter((task) => task.completed || task.status === "DONE").length;
  const inFlightTasks = projectTasks.filter((task) => task.status === "IN_PROGRESS").length;
  const backlogTasks = projectTasks.filter((task) => task.status === "TODO").length;
  const openTasks = projectTasks.filter((task) => !task.completed && task.status !== "DONE").length;
  const maximumWorkload = Math.max(1, ...insights.workload.map((item) => item.estimateHours));

  function openPlanDialog(createProject = false) {
    setPlanError("");
    setPlanPreview(null);
    setRequirements("");
    setProjectName("");
    setProjectDescription("");
    setTechnologyStack("");
    setInvitationEmails("");
    setPlanProjectId(createProject ? "" : selectedProjectId);
    setMode("individual");
    setPlanOpen(true);
  }

  React.useEffect(() => {
    const next = new URLSearchParams(searchParamString);
    if (next.get("newProject") !== "1") return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setPlanError("");
      setPlanPreview(null);
      setRequirements("");
      setProjectName("");
      setProjectDescription("");
      setTechnologyStack("");
      setInvitationEmails("");
      setPlanProjectId("");
      setMode("individual");
      setPlanOpen(true);
    });
    next.delete("newProject");
    router.replace(next.size ? `/workspace?${next.toString()}` : "/workspace", { scroll: false });
    return () => { active = false; };
  }, [router, searchParamString]);

  function updatePlanTask(index: number, patch: Partial<PlanTask>) {
    setPlanPreview((current) =>
      current
        ? {
            ...current,
            plan: {
              ...current.plan,
              tasks: current.plan.tasks.map((task, taskIndex) =>
                taskIndex === index ? { ...task, ...patch } : task,
              ),
            },
          }
        : current,
    );
  }

  function updatePlanMilestone(index: number, patch: Partial<PlanMilestone>) {
    setPlanPreview((current) =>
      current
        ? {
            ...current,
            plan: {
              ...current.plan,
              milestones: current.plan.milestones.map((milestone, milestoneIndex) =>
                milestoneIndex === index ? { ...milestone, ...patch } : milestone,
              ),
            },
          }
        : current,
    );
  }

  async function generatePlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsGenerating(true);
    setPlanError("");
    setPlanPreview(null);
    try {
      const result = await apiRequest<PlanPreview>("/api/workspace/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: planProjectId || undefined,
          projectName: planProjectId ? undefined : projectName,
          projectDescription: planProjectId ? undefined : projectDescription,
          technologyStack: planProjectId
            ? undefined
            : technologyStack.split(",").map((item) => item.trim()).filter(Boolean),
          requirements,
          mode,
        }),
      });
      setPlanPreview(result);
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : "Unable to generate a plan");
    } finally {
      setIsGenerating(false);
    }
  }

  async function approvePlan() {
    if (!planPreview) return;
    setIsSavingPlan(true);
    setPlanError("");
    try {
      const result = await apiRequest<{
        projectId: string;
        githubIssues: Array<{ taskId: string; status: "created" | "failed"; url?: string; error?: string }>;
      }>("/api/workspace/plan/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: planPreview.projectId || undefined,
          newProject: planPreview.projectId
            ? undefined
            : {
                name: projectName,
                description: projectDescription,
                requirements,
                technologyStack: technologyStack.split(",").map((item) => item.trim()).filter(Boolean),
              },
          mode: planPreview.mode,
          requirements,
          plan: planPreview.plan,
          assigneeIds: planPreview.assignments.map((assignment) =>
            planPreview.mode === "manager" ? assignment.assigneeId : null,
          ),
        }),
      });
      setPlanOpen(false);
      setSelectedProjectId(result.projectId);
      if (!planPreview.projectId && planPreview.mode === "manager" && invitationEmails.trim()) {
        const emails = [...new Set(invitationEmails.split(/[\n,;]/).map((email) => email.trim().toLowerCase()).filter(Boolean))];
        const outcomes = await Promise.allSettled(emails.map((email) =>
          apiRequest("/api/workspace/invitations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: result.projectId, email, role: "MEMBER" }),
          }),
        ));
        const failed = outcomes.filter((outcome) => outcome.status === "rejected").length;
        setWorkspaceError(failed
          ? `Project and plan were saved, but ${failed} invitation${failed === 1 ? "" : "s"} could not be sent. You can retry from the Members tab.`
          : "Project and plan were saved; team invitations were sent.");
      }
      if (!planPreview.projectId && planPreview.mode === "manager" && !invitationEmails.trim()) {
        setWorkspaceError("Team project and generated tasks were saved. Invite members from the Members tab to assign tasks after they accept.");
      }
      if (planPreview.mode === "manager" && planPreview.projectId) {
        const failures = result.githubIssues.filter((issue) => issue.status === "failed").length;
        setGithubSuccess(
          failures
            ? `Plan saved; ${failures} GitHub issue${failures === 1 ? "" : "s"} could not be created.`
            : `${result.githubIssues.length} GitHub issue${result.githubIssues.length === 1 ? "" : "s"} created and assigned.`,
        );
        if (failures)         setGithubError(
          result.githubIssues
            .filter((issue) => issue.status === "failed")
            .map((issue) => `Task ${issue.taskId.slice(-8)}: ${issue.error ?? "unknown error"}`)
            .join("; "),
        );
      }
      await refreshWorkspace(result.projectId);
    } catch (error) {
      setPlanError(error instanceof Error ? error.message : "Unable to save the approved plan");
    } finally {
      setIsSavingPlan(false);
    }
  }

  async function createTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!project) return;
    setIsSavingTask(true);
    setTaskError("");
    const form = new FormData(event.currentTarget);
    try {
      await apiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: form.get("title"),
          description: form.get("description") || undefined,
          priority: form.get("priority"),
          estimate: Number(form.get("estimate")),
          dueDate: form.get("dueDate") || undefined,
        }),
      });
      setTaskOpen(false);
      await refreshWorkspace(project.id);
    } catch (error) {
      setTaskError(error instanceof Error ? error.message : "Unable to create task");
    } finally {
      setIsSavingTask(false);
    }
  }

  async function createInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!project) return;
    setIsSavingInvite(true);
    setInviteError("");
    setInviteResult("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await apiRequest<{ delivery: string; warning?: string | null }>("/api/workspace/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          email: form.get("email"),
          role: form.get("role"),
        }),
      });
      setInviteResult(
        result.warning ??
          (result.delivery === "sent" ? "Invitation email sent." : "Invitation delivery failed."),
      );
      event.currentTarget.reset();
      await refreshWorkspace(project.id);
      const invitationData = await apiRequest<{ invitations: WorkspaceInvitation[] }>(
        `/api/workspace/invitations?projectId=${encodeURIComponent(project.id)}`,
      );
      setInvitations(invitationData.invitations);
    } catch (error) {
      setInviteError(error instanceof Error ? error.message : "Unable to save invitation");
    } finally {
      setIsSavingInvite(false);
    }
  }

  async function updateMemberRole(memberId: string, role: WorkspaceMember["role"]) {
    if (!project || role === "OWNER") return;
    setMemberError("");
    setMemberSuccess("");
    try {
      await apiRequest("/api/workspace/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, userId: memberId, role }),
      });
      setMemberSuccess("Member role updated.");
      await refreshWorkspace(project.id);
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : "Unable to update member role");
    }
  }

  async function saveMemberGitHub(memberId: string) {
    if (!project) return;
    setMemberError("");
    setMemberSuccess("");
    const githubUsername = githubNames[memberId]?.trim() || null;
    try {
      await apiRequest("/api/workspace/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, userId: memberId, githubUsername }),
      });
      setMemberSuccess("GitHub username verified and saved.");
      await refreshWorkspace(project.id);
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : "Unable to save GitHub username");
    }
  }

  async function removeMember(memberId: string) {
    if (!project || !window.confirm("Remove this member from the project?")) return;
    setMemberError("");
    setMemberSuccess("");
    try {
      await apiRequest("/api/workspace/members", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, userId: memberId }),
      });
      setMemberSuccess("Member removed.");
      await refreshWorkspace(project.id);
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : "Unable to remove member");
    }
  }

  async function updateInvitation(invitationId: string, action: "resend" | "cancel") {
    setMemberError("");
    setMemberSuccess("");
    try {
      await apiRequest(`/api/workspace/invitations/${encodeURIComponent(invitationId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      setMemberSuccess(action === "resend" ? "Invitation email resent." : "Invitation cancelled.");
      const response = await apiRequest<{ invitations: WorkspaceInvitation[] }>(
        `/api/workspace/invitations?projectId=${encodeURIComponent(project!.id)}`,
      );
      setInvitations(response.invitations);
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : "Unable to update invitation");
    }
  }

  async function saveRepository() {
    if (!project) return;
    setGithubBusy(true);
    setGithubError("");
    setGithubSuccess("");
    try {
      const result = await apiRequest<Pick<ProjectGitHubState, "repositoryFullName" | "connectedByLogin">>(
        "/api/workspace/github",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: project.id,
            repositoryFullName: repositoryChoice || null,
          }),
        },
      );
      const refreshed = await apiRequest<ProjectGitHubState>(
        `/api/workspace/github?projectId=${encodeURIComponent(project.id)}`,
        { cache: "no-store" },
      );
      setGithubProject(refreshed);
      setGithubSuccess(result.repositoryFullName ? "Repository access verified and saved." : "Repository disconnected.");
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : "Unable to save GitHub repository");
    } finally {
      setGithubBusy(false);
    }
  }

  async function connectOwnGitHub() {
    if (!project) return;
    setGithubBusy(true);
    setGithubError("");
    setGithubSuccess("");
    try {
      const result = await apiRequest<{ githubUsername: string; verified: true }>("/api/workspace/github", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, connectOwnAccount: true }),
      });
      setGithubProject((current) =>
        current ? { ...current, githubUsername: result.githubUsername } : current,
      );
      setGithubSuccess(`Connected GitHub account @${result.githubUsername}.`);
      await refreshWorkspace(project.id);
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : "Unable to connect GitHub account");
    } finally {
      setGithubBusy(false);
    }
  }

  async function linkPullRequest(taskId: string) {
    const pullRequestUrl = pullRequestLinks[taskId]?.trim();
    if (!pullRequestUrl) return;
    setGithubBusy(true);
    setGithubError("");
    setGithubSuccess("");
    try {
      await apiRequest("/api/workspace/github/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId, pullRequestUrl }),
      });
      setGithubSuccess("Verified pull request linked to task.");
      await refreshWorkspace(project?.id);
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : "Unable to verify pull request");
    } finally {
      setGithubBusy(false);
    }
  }

  async function syncGitHubTasks() {
    if (!project) return;
    setGithubBusy(true);
    setGithubError("");
    setGithubSuccess("");
    try {
      const result = await apiRequest<{ synced: number; failed: number }>("/api/workspace/github/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id }),
      });
      setGithubSuccess(`Synced ${result.synced} GitHub record${result.synced === 1 ? "" : "s"}${result.failed ? `; ${result.failed} failed` : ""}.`);
      await refreshWorkspace(project.id);
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : "Unable to sync GitHub records");
    } finally {
      setGithubBusy(false);
    }
  }

  const selectedProjectRole = projects.find((item) => item.id === planProjectId)?.role;
  const canUseManagerMode = !planProjectId || selectedProjectRole === "OWNER" || selectedProjectRole === "ADMIN";

  return (
    <>
      <PageHeader
        title="AI Workspace"
        description={
          project
            ? `${project.name} · ${workspace?.projectContext?.projectType === "team" ? "Admin Team project" : workspace?.projectContext?.projectType === "individual" ? "Individual project" : "Project"} · ${project.role.toLowerCase()}`
            : "Create a personal project plan or choose a workspace"
        }
        actions={
          <>
            {projects.length > 1 && (
              <select
                aria-label="Select workspace project"
                className="h-7 max-w-[190px] rounded-md border border-border bg-surface px-2 text-[12px] text-text-primary"
                value={project?.id ?? ""}
                onChange={(event) => {
                  setIsLoading(true);
                  setSelectedProjectId(event.target.value);
                }}
              >
                {projects.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            )}
            <Button
              variant="primary"
              size="sm"
              data-testid="workspace-new-project"
              onClick={() => openPlanDialog(true)}
            >
              <Plus className="h-3 w-3" />
              New project
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="workspace-invite"
              disabled={!project || !isManager}
              onClick={() => {
                setInviteError("");
                setInviteResult("");
                setInviteOpen(true);
              }}
            >
              Invite member
            </Button>
          </>
        }
      />

      <PageBody className="space-y-4">
        {workspaceError && (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger-subtle px-3 py-2 text-[12px] text-danger">
            {workspaceError}
          </p>
        )}
        {isLoading && !workspace && (
          <p className="text-[12px] text-text-muted" role="status">Loading workspace data…</p>
        )}

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Project completion" value={`${insights.completion}%`} hint={`${completedTasks} of ${projectTasks.length} saved tasks complete`} />
          <StatCard label="Open tasks" value={String(openTasks)} hint="from saved project tasks" />
          <StatCard label="Members" value={String(members.length)} hint="project owner and members" />
          <StatCard label="Branches" value="—" hint="GitHub branch data is not connected" />
        </div>

        <Tabs defaultValue="overview">
          <TabsList data-testid="workspace-tabs">
            <TabsTrigger value="overview" data-testid="workspace-tab-overview">Overview</TabsTrigger>
            <TabsTrigger value="timeline" data-testid="workspace-tab-timeline">Timeline</TabsTrigger>
            <TabsTrigger value="members" data-testid="workspace-tab-members">Members</TabsTrigger>
            <TabsTrigger value="files" data-testid="workspace-tab-files">Files</TabsTrigger>
            <TabsTrigger value="branches" data-testid="workspace-tab-branches">Branches</TabsTrigger>
            <TabsTrigger value="activity" data-testid="workspace-tab-activity">Activity</TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <div className="grid gap-3 xl:grid-cols-3">
              <Card className="xl:col-span-2">
                <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <Boxes className="h-3.5 w-3.5 text-accent" />
                    <p className="text-[13px] font-medium text-text-primary">{project?.name ?? "No project selected"}</p>
                    {project && <Badge variant="outline">{project.status}</Badge>}
                  </div>
                  {project && <span className="text-[11px] text-text-muted">Created {formatDate(project.createdAt)}</span>}
                </div>
                <div className="space-y-4 p-4">
                  <p className="text-[12px] leading-relaxed text-text-secondary">
                    {project?.description || "Create a plan to start a personal project, or select a project you can access."}
                  </p>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[12px]">
                      <span className="text-text-muted">Overall progress</span>
                      <span className="font-medium text-text-primary">{insights.completion}%</span>
                    </div>
                    <Progress value={insights.completion} />
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {[
                      { label: "Completed", value: completedTasks, Icon: CircleCheck, color: "text-success" },
                      { label: "In flight", value: inFlightTasks, Icon: CircleDot, color: "text-accent" },
                      { label: "Backlog", value: backlogTasks, Icon: CircleDashed, color: "text-text-muted" },
                    ].map(({ label, value, Icon, color }) => (
                      <div key={label} className="rounded-lg border border-border bg-surface px-3 py-2">
                        <Icon className={`h-3.5 w-3.5 ${color}`} />
                        <p className="mt-1.5 text-[16px] font-semibold text-text-primary">{value}</p>
                        <p className="text-[11px] text-text-muted">{label}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>

              <div className="space-y-3">
                <Card>
                  <div className="border-b border-border px-4 py-2.5">
                    <p className="text-[13px] font-medium text-text-primary">Task distribution</p>
                  </div>
                  <div className="p-4">
                    <DonutChart data={insights.distribution} height={140} />
                  </div>
                </Card>

                <Card>
                  <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 text-accent" />
                      <p className="text-[13px] font-medium text-text-primary">AI suggestions</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {insights.recommendationSource && (
                        <Badge variant={insights.recommendationSource === "fallback" ? "warning" : "success"}>
                          {insights.recommendationSource === "fallback" ? "Fallback" : "Ollama"}
                        </Badge>
                      )}
                      <Button size="xs" variant="subtle" data-testid="workspace-generate-plan" onClick={() => openPlanDialog()}>
                        Generate plan
                      </Button>
                    </div>
                  </div>
                  <div className="divide-y divide-border">
                    {insights.recommendations.length === 0 && (
                      <p className="px-4 py-2 text-[12px] text-text-muted">
                        No approved AI plan recommendations yet. Generate and approve a project plan to see recommendations here.
                      </p>
                    )}
                    {insights.recommendations.map((recommendation, index) => (
                      <div key={`${recommendation}-${index}`} className="flex items-start gap-2 px-4 py-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                        <span className="text-[12px] leading-snug text-text-secondary">{recommendation}</span>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-border px-4 py-2">
                    <p className="text-[11px] font-medium text-text-muted">Project risks</p>
                    {insights.risks.length === 0 ? (
                      <p className="mt-1 text-[12px] text-text-secondary">No blocked or overdue records detected.</p>
                    ) : (
                      insights.risks.map((risk) => (
                        <p key={risk} className="mt-1 text-[12px] text-warning">{risk}</p>
                      ))
                    )}
                    {insights.aiRisks.map((risk, index) => (
                      <p key={`${risk}-${index}`} className="mt-1 text-[12px] text-text-secondary">{risk}</p>
                    ))}
                  </div>
                  <div className="border-t border-border px-4 py-2">
                    <p className="text-[11px] font-medium text-text-muted">Upcoming deadlines</p>
                    {insights.upcomingDeadlines.length === 0 ? (
                      <p className="mt-1 text-[12px] text-text-secondary">No upcoming task or milestone dates are recorded.</p>
                    ) : (
                      insights.upcomingDeadlines.slice(0, 3).map((deadline) => (
                        <p key={`${deadline.kind}-${deadline.id}`} className="mt-1 flex justify-between gap-2 text-[12px] text-text-secondary">
                          <span className="truncate">{deadline.title}</span>
                          <span className="shrink-0">{formatDate(deadline.dueDate)}</span>
                        </p>
                      ))
                    )}
                  </div>
                  <div className="border-t border-border px-4 py-2">
                    <p className="text-[11px] font-medium text-text-muted">Workload</p>
                    {insights.workload.length === 0 ? (
                      <p className="mt-1 text-[12px] text-text-secondary">No project members are available.</p>
                    ) : (
                      insights.workload.map((member) => (
                        <div key={member.id} className="mt-2">
                          <div className="mb-1 flex justify-between gap-2 text-[11px] text-text-secondary">
                            <span className="truncate">{member.name}</span>
                            <span className="shrink-0">{member.openTasks} tasks · {member.estimateHours}h</span>
                          </div>
                          <Progress value={Math.round((member.estimateHours / maximumWorkload) * 100)} />
                        </div>
                      ))
                    )}
                  </div>
                </Card>
              </div>
            </div>

            <Card className="mt-3">
              <div className="border-b border-border px-4 py-2.5">
                <p className="text-[13px] font-medium text-text-primary">Workspace tasks</p>
              </div>
              <div className="divide-y divide-border">
                {projectTasks.length === 0 && (
                  <p className="px-4 py-3 text-[12px] text-text-muted">No tasks have been saved to this project.</p>
                )}
                {projectTasks.map((task) => (
                  <div key={task.id} data-testid={`workspace-task-${task.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                    <span className="font-mono text-[11px] text-text-muted">{task.id.slice(-8)}</span>
                    <p className="min-w-0 flex-1 truncate text-[12px] text-text-primary">{task.title}</p>
                    <Avatar name={task.assignee?.name ?? task.user.name} size="sm" />
                    <StatusBadge status={taskStatus(task.status)} />
                    {task.githubIssueUrl && (
                      <a href={task.githubIssueUrl} target="_blank" rel="noreferrer" className="text-[11px] text-accent hover:underline">
                        Issue #{task.githubIssueNumber} · {task.githubIssueState}
                      </a>
                    )}
                    {task.githubPullRequestUrl && (
                      <a href={task.githubPullRequestUrl} target="_blank" rel="noreferrer" className="text-[11px] text-accent hover:underline">
                        PR #{task.githubPullRequestNumber} · {task.githubPullRequestState}
                      </a>
                    )}
                    {!task.githubPullRequestUrl && project?.role !== "VIEWER" && (
                      <form
                        className="flex items-center gap-1"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void linkPullRequest(task.id);
                        }}
                      >
                        <Input
                          aria-label={`Pull request URL for ${task.title}`}
                          className="h-7 w-[180px] px-2 text-[10px]"
                          placeholder="https://github.com/.../pull/123"
                          value={pullRequestLinks[task.id] ?? ""}
                          onChange={(event) =>
                            setPullRequestLinks((current) => ({ ...current, [task.id]: event.target.value }))
                          }
                        />
                        <Button size="xs" variant="subtle" disabled={githubBusy}>Link PR</Button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </TabsContent>

          <TabsContent value="timeline">
            <Card>
              <div className="border-b border-border px-4 py-2.5">
                <p className="text-[13px] font-medium text-text-primary">Project timeline</p>
              </div>
              {milestones.length === 0 ? (
                <p className="px-4 py-3 text-[12px] text-text-muted">No milestones have been saved to this project.</p>
              ) : (
                <ol className="p-4">
                  {milestones.map((milestone, index) => {
                    const state = milestoneState(milestone.status);
                    return (
                      <li key={milestone.id} className="relative flex gap-3 pb-5 last:pb-0">
                        {index < milestones.length - 1 && (
                          <span className="absolute left-[5px] top-4 h-full w-px bg-border" />
                        )}
                        <span
                          className={`relative mt-1 h-2.5 w-2.5 shrink-0 rounded-full border ${
                            state === "done"
                              ? "border-success bg-success"
                              : state === "active"
                                ? "border-accent bg-accent"
                                : "border-border-strong bg-surface"
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-[13px] font-medium text-text-primary">{milestone.title}</p>
                            {state === "active" && <Badge variant="accent">In progress</Badge>}
                            {state === "done" && <Badge variant="success">Complete</Badge>}
                          </div>
                          <p className="mt-0.5 text-[12px] text-text-muted">{milestone.description || "No description"}</p>
                          <p className="mt-0.5 text-[11px] text-text-muted">
                            {formatDate(milestone.dueDate)} · {milestone._count.tasks} linked tasks
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </Card>
          </TabsContent>

          <TabsContent value="members">
            <div className="space-y-3">
              {memberError && <p role="alert" className="text-[12px] text-danger">{memberError}</p>}
              {memberSuccess && <p role="status" className="text-[12px] text-success">{memberSuccess}</p>}
              <Card>
                <Table>
                  <THead>
                    <TR>
                      <TH>Member</TH>
                      <TH>Role</TH>
                      <TH>Email</TH>
                      <TH>GitHub</TH>
                      <TH className="text-right">Open tasks · hours</TH>
                      {isManager && <TH className="text-right">Actions</TH>}
                    </TR>
                  </THead>
                  <TBody>
                    {members.map((member) => {
                      const isOwner = member.id === project?.user.id;
                      const roleProtected = project?.role === "ADMIN" && member.role === "ADMIN";
                      return (
                        <TR key={member.id} data-testid={`member-row-${member.id}`}>
                          <TD>
                            <span className="flex items-center gap-2">
                              <Avatar name={member.name} size="sm" />
                              <span className="text-text-primary">{member.name}</span>
                            </span>
                          </TD>
                          <TD>
                            {isManager ? (
                              <select
                                aria-label={`Role for ${member.name}`}
                                className="h-7 rounded border border-border bg-surface px-1.5 text-[11px] text-text-primary"
                                value={member.role}
                                disabled={isOwner || roleProtected}
                                onChange={(event) =>
                                  void updateMemberRole(member.id, event.target.value as WorkspaceMember["role"])
                                }
                              >
                                {isOwner && <option value="OWNER">Owner</option>}
                                {project?.role === "OWNER" && <option value="ADMIN">Admin</option>}
                                <option value="MEMBER">Member</option>
                                <option value="VIEWER">Viewer</option>
                              </select>
                            ) : `${member.role[0]}${member.role.slice(1).toLowerCase()}`}
                          </TD>
                          <TD className="font-mono text-[11px]">{member.email}</TD>
                          <TD>
                            {isManager && !isOwner ? (
                              <div className="flex min-w-[180px] items-center gap-1">
                                <Input
                                  aria-label={`GitHub username for ${member.name}`}
                                  className="h-7 min-w-0 px-2 text-[11px]"
                                  placeholder="GitHub username"
                                  value={githubNames[member.id] ?? member.githubUsername ?? ""}
                                  onChange={(event) =>
                                    setGithubNames((current) => ({ ...current, [member.id]: event.target.value }))
                                  }
                                />
                                <Button size="xs" variant="subtle" onClick={() => void saveMemberGitHub(member.id)}>
                                  Verify
                                </Button>
                              </div>
                            ) : member.githubUsername ? `@${member.githubUsername}` : "Not connected"}
                          </TD>
                          <TD className="text-right text-text-primary">
                            {member.workload.openTasks} · {member.workload.estimateHours}h
                          </TD>
                          {isManager && (
                            <TD className="text-right">
                              {!isOwner && (
                                <Button
                                  size="xs"
                                  variant="subtle"
                                  disabled={roleProtected}
                                  onClick={() => void removeMember(member.id)}
                                >
                                  Remove
                                </Button>
                              )}
                            </TD>
                          )}
                        </TR>
                      );
                    })}
                  </TBody>
                </Table>
              </Card>

              {isManager && (
                <Card>
                  <div className="border-b border-border px-4 py-2.5">
                    <p className="text-[13px] font-medium text-text-primary">Invitations</p>
                    <p className="text-[11px] text-text-muted">Single-use email links expire after seven days.</p>
                  </div>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Email</TH>
                        <TH>Role</TH>
                        <TH>Status</TH>
                        <TH>Expires</TH>
                        <TH className="text-right">Actions</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {invitations.map((invitation) => (
                        <TR key={invitation.id}>
                          <TD className="font-mono text-[11px]">{invitation.email}</TD>
                          <TD>{`${invitation.role[0]}${invitation.role.slice(1).toLowerCase()}`}</TD>
                          <TD><Badge variant={invitation.status === "PENDING" ? "warning" : "outline"}>{invitation.status}</Badge></TD>
                          <TD>{formatDate(invitation.expiresAt)}</TD>
                          <TD className="text-right">
                            {invitation.status !== "ACCEPTED" && invitation.status !== "REJECTED" && (
                              <>
                                <Button size="xs" variant="subtle" onClick={() => void updateInvitation(invitation.id, "resend")}>Resend</Button>
                                {invitation.status === "PENDING" && (
                                  <Button size="xs" variant="subtle" onClick={() => void updateInvitation(invitation.id, "cancel")}>Cancel</Button>
                                )}
                              </>
                            )}
                          </TD>
                        </TR>
                      ))}
                      {invitations.length === 0 && (
                        <TR><TD colSpan={5} className="text-center text-text-muted">No invitations yet.</TD></TR>
                      )}
                    </TBody>
                  </Table>
                </Card>
              )}
            </div>
          </TabsContent>

          <TabsContent value="files">
            <Card>
              <Table>
                <THead>
                  <TR>
                    <TH>File</TH>
                    <TH>Path</TH>
                    <TH>Author</TH>
                    <TH className="text-right">Size</TH>
                    <TH className="text-right">Updated</TH>
                  </TR>
                </THead>
                <TBody>
                  {documents.map((document) => (
                    <TR key={document.id} data-testid={`file-row-${document.id}`}>
                      <TD>
                        <span className="flex items-center gap-2">
                          <FileCode className="h-3.5 w-3.5 text-text-muted" />
                          <span className="text-text-primary">{document.name}</span>
                        </span>
                      </TD>
                      <TD className="max-w-[240px] truncate font-mono text-[11px]">{document.fileUrl}</TD>
                      <TD>{document.uploadedBy.name}</TD>
                      <TD className="text-right">{formatSize(document.sizeBytes)}</TD>
                      <TD className="text-right">{formatDate(document.createdAt)}</TD>
                    </TR>
                  ))}
                  {documents.length === 0 && (
                    <TR>
                      <TD colSpan={5} className="text-center text-text-muted">No project documents are recorded.</TD>
                    </TR>
                  )}
                </TBody>
              </Table>
            </Card>
          </TabsContent>

          <TabsContent value="branches">
            <div className="space-y-3">
              <Card className="space-y-3 p-4">
                <div>
                  <p className="text-[13px] font-medium text-text-primary">GitHub repository</p>
                  <p className="mt-1 text-[11px] text-text-muted">
                    Issues are created only after an approved team plan and only in this verified repository.
                  </p>
                </div>
                {githubError && <p role="alert" className="text-[12px] text-danger">{githubError}</p>}
                {githubSuccess && <p role="status" className="text-[12px] text-success">{githubSuccess}</p>}
                <div className="flex flex-wrap items-end gap-2">
                  {isManager && (
                    <>
                      <div className="min-w-[220px] flex-1">
                        <Label htmlFor="workspace-github-repo">Repository</Label>
                        {githubProject?.github?.status === "connected" ? (
                          <select
                            id="workspace-github-repo"
                            className="mt-1 h-8 w-full rounded-md border border-border bg-surface px-2 text-[12px] text-text-primary"
                            value={repositoryChoice}
                            onChange={(event) => setRepositoryChoice(event.target.value)}
                          >
                            <option value="">No repository selected</option>
                            {githubProject.github.data.repositories.map((repository) => (
                              <option key={repository.fullName} value={repository.fullName}>{repository.fullName}</option>
                            ))}
                          </select>
                        ) : (
                          <p className="mt-1 text-[12px] text-text-secondary">
                            {githubProject?.github?.status === "reauthorize"
                              ? "Reconnect GitHub with repository access."
                              : "Connect GitHub before selecting a repository."}
                          </p>
                        )}
                      </div>
                      {githubProject?.github?.status === "connected" ? (
                        <Button size="sm" variant="primary" disabled={githubBusy} onClick={() => void saveRepository()}>
                          {githubBusy ? "Verifying…" : "Save repository"}
                        </Button>
                      ) : (
                        <Button size="sm" variant="secondary" asChild>
                          <Link href="/settings">Connect GitHub</Link>
                        </Button>
                      )}
                    </>
                  )}
                  {project?.role !== "VIEWER" && (
                    <Button size="sm" variant="secondary" disabled={githubBusy} onClick={() => void connectOwnGitHub()}>
                      {githubBusy ? "Verifying…" : "Verify my GitHub account"}
                    </Button>
                  )}
                </div>
                {githubProject?.repositoryFullName && (
                  <p className="text-[11px] text-text-muted">
                    Selected: <span className="font-mono text-text-secondary">{githubProject.repositoryFullName}</span>
                    {githubProject.connectedByLogin && ` · managed by @${githubProject.connectedByLogin}`}
                  </p>
                )}
                {isManager && githubProject?.repositoryFullName && (
                  <Button size="sm" variant="secondary" disabled={githubBusy} onClick={() => void syncGitHubTasks()}>
                    {githubBusy ? "Syncing…" : "Sync issues and pull requests"}
                  </Button>
                )}
                <p className="text-[11px] text-text-muted">
                  Your GitHub account: {githubProject?.githubUsername ? `@${githubProject.githubUsername}` : "not mapped"}.
                  Connect your account from Settings first if verification fails.
                </p>
              </Card>
              <Card>
                <div className="border-b border-border px-4 py-2.5">
                  <p className="text-[12px] text-text-muted">
                    Live branches and recent commits from the selected repository. Ahead/behind comparisons are not provided.
                  </p>
                </div>
              <Table>
                <THead>
                  <TR>
                    <TH>Branch</TH>
                    <TH>Latest commit</TH>
                    <TH>Author</TH>
                    <TH>Updated</TH>
                  </TR>
                </THead>
                <TBody>
                  {githubProject?.repositoryDetail?.branches.map((branch) => {
                    const commit = githubProject.repositoryDetail?.commits.find(
                      (item) => item.sha === branch.lastCommitSha,
                    );
                    return (
                      <TR key={branch.name} data-testid={`github-branch-${branch.name}`}>
                        <TD>
                          <a
                            href={`https://github.com/${githubProject.repositoryFullName}/tree/${branch.name.split("/").map(encodeURIComponent).join("/")}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-text-primary hover:text-accent"
                          >
                            {branch.name}
                          </a>
                        </TD>
                        <TD>
                          {commit ? (
                            <a href={commit.htmlUrl} target="_blank" rel="noreferrer" className="text-text-secondary hover:text-accent">
                              {commit.message}
                            </a>
                          ) : branch.lastCommitSha.slice(0, 7)}
                        </TD>
                        <TD>{commit?.author ?? "Not in recent commits"}</TD>
                        <TD>{formatDate(commit?.date)}</TD>
                      </TR>
                    );
                  })}
                  {!githubProject?.repositoryDetail?.branches.length && (
                    <TR>
                      <TD colSpan={4} className="text-center text-text-muted">
                        {githubProject?.repositoryFullName
                          ? "Branch data is unavailable for this GitHub connection."
                          : "Select and verify a repository to load branch data."}
                      </TD>
                    </TR>
                  )}
                </TBody>
              </Table>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="activity">
            <Card>
              <div className="divide-y divide-border">
                {activities.map((activity) => (
                  <div key={activity.id} className="flex items-center gap-3 px-4 py-2.5">
                    <Avatar name={activity.user?.name ?? "System"} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] text-text-primary">{activity.message}</p>
                      <p className="truncate text-[11px] text-text-muted">
                        {activity.type.replaceAll("_", " ").toLowerCase()}
                        {activity.task ? ` · ${activity.task.title}` : ""}
                      </p>
                    </div>
                    <span className="text-[11px] text-text-muted">{formatDate(activity.createdAt)}</span>
                  </div>
                ))}
                {activities.length === 0 && (
                  <p className="px-4 py-3 text-[12px] text-text-muted">No activity has been recorded.</p>
                )}
              </div>
            </Card>
          </TabsContent>
        </Tabs>
      </PageBody>

      <Dialog open={planOpen} onOpenChange={setPlanOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Generate a project plan</DialogTitle>
            <DialogDescription>
              Review and edit the locally generated plan before any tasks or milestones are saved.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={generatePlan}>
            <div className="space-y-3 px-4 py-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="plan-mode">Planning mode</Label>
                  <select
                    id="plan-mode"
                    data-testid="workspace-plan-mode"
                    className="mt-1 h-8 w-full rounded-md border border-border bg-surface px-2.5 text-[12px] text-text-primary"
                    value={mode}
                    onChange={(event) => {
                      setPlanPreview(null);
                      setMode(event.target.value as "individual" | "manager");
                      if (event.target.value === "individual") setInvitationEmails("");
                    }}
                  >
                    <option value="individual">Individual</option>
                    <option value="manager" disabled={!canUseManagerMode}>Admin Team</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="plan-project">Project</Label>
                  <select
                    id="plan-project"
                    data-testid="workspace-plan-project"
                    className="mt-1 h-8 w-full rounded-md border border-border bg-surface px-2.5 text-[12px] text-text-primary"
                    value={planProjectId}
                    onChange={(event) => {
                      const nextProjectId = event.target.value;
                      const nextRole = projects.find((item) => item.id === nextProjectId)?.role;
                      setPlanPreview(null);
                      setPlanProjectId(nextProjectId);
                      if (nextProjectId && mode === "manager" && nextRole !== "OWNER" && nextRole !== "ADMIN") {
                        setMode("individual");
                      }
                    }}
                  >
                    <option value="">{mode === "manager" ? "Create an Admin Team project" : "Create a personal project"}</option>
                    {projects.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              {!planProjectId && (
                <div className="space-y-3 rounded-lg border border-border p-3">
                  <p className="text-[12px] font-medium text-text-primary">Project details</p>
                  <div>
                    <Label htmlFor="plan-project-name">Project name</Label>
                    <Input
                      id="plan-project-name"
                      data-testid="workspace-plan-project-name"
                      value={projectName}
                      onChange={(event) => {
                        setPlanPreview(null);
                        setProjectName(event.target.value);
                      }}
                      required
                      maxLength={160}
                    />
                  </div>
                  <div>
                    <Label htmlFor="plan-project-description">Description</Label>
                    <Textarea
                      id="plan-project-description"
                      value={projectDescription}
                      onChange={(event) => setProjectDescription(event.target.value)}
                      maxLength={2000}
                      placeholder="What is this project for?"
                    />
                  </div>
                  <div>
                    <Label htmlFor="plan-project-stack">Technology stack</Label>
                    <Input
                      id="plan-project-stack"
                      value={technologyStack}
                      onChange={(event) => setTechnologyStack(event.target.value)}
                      maxLength={500}
                      placeholder="TypeScript, Next.js, PostgreSQL"
                    />
                  </div>
                </div>
              )}
              {!planProjectId && mode === "manager" && (
                <div className="rounded-lg border border-border p-3">
                  <Label htmlFor="plan-invite-emails">Invite team members (optional)</Label>
                  <Textarea
                    id="plan-invite-emails"
                    value={invitationEmails}
                    onChange={(event) => setInvitationEmails(event.target.value)}
                    maxLength={2000}
                    placeholder="Add email addresses separated by commas or new lines"
                  />
                  <p className="mt-1 text-[11px] text-text-muted">
                    Invitations are sent after the project is saved. Assignments can be made after members accept.
                  </p>
                </div>
              )}
              <div>
                <Label htmlFor="plan-requirements">Project requirements</Label>
                <Textarea
                  id="plan-requirements"
                  data-testid="workspace-plan-requirements"
                  value={requirements}
                  onChange={(event) => {
                    setPlanPreview(null);
                    setRequirements(event.target.value);
                  }}
                  required
                  maxLength={20000}
                  placeholder="Describe the outcome, constraints, and acceptance criteria."
                />
              </div>
              {mode === "manager" && planPreview?.allocationNote && (
                <p className="text-[11px] text-warning">{planPreview.allocationNote}</p>
              )}
              {planError && <p role="alert" className="text-[12px] text-danger">{planError}</p>}
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  data-testid="workspace-plan-generate"
                  disabled={isGenerating || (mode === "manager" && !canUseManagerMode)}
                >
                  <Sparkles className="h-3 w-3" />
                  {isGenerating ? "Generating…" : planPreview ? "Regenerate plan" : "Generate plan"}
                </Button>
              </div>

              {planPreview && (
                <section data-testid="workspace-plan-preview" className="space-y-3 border-t border-border pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13px] font-medium text-text-primary">{planPreview.plan.title}</h3>
                    {planPreview.plan.source === "fallback" ? (
                      <Badge variant="warning">Fallback plan</Badge>
                    ) : (
                      <Badge variant="success">Ollama · Qwen3</Badge>
                    )}
                  </div>
                  {planPreview.plan.fallbackReason && (
                    <p className="text-[11px] text-warning">{planPreview.plan.fallbackReason}</p>
                  )}
                  {planPreview.warnings?.map((warning) => (
                    <p key={warning} className="text-[11px] text-warning">{warning}</p>
                  ))}
                  {planPreview.plan.risks.map((risk, index) => (
                    <p key={`plan-risk-${index}`} className="text-[11px] text-text-secondary">{risk}</p>
                  ))}

                  <div className="space-y-2">
                    {planPreview.plan.milestones.map((milestone, index) => (
                      <div key={`milestone-${index}`} className="rounded-md border border-border p-3">
                        <p className="mb-2 text-[11px] font-medium text-text-muted">Milestone {index + 1}</p>
                        <Input
                          aria-label={`Milestone ${index + 1} title`}
                          value={milestone.title}
                          onChange={(event) => updatePlanMilestone(index, { title: event.target.value })}
                          maxLength={160}
                        />
                        <Textarea
                          aria-label={`Milestone ${index + 1} description`}
                          className="mt-2"
                          value={milestone.description}
                          onChange={(event) => updatePlanMilestone(index, { description: event.target.value })}
                          maxLength={2000}
                        />
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    {planPreview.plan.tasks.map((task, index) => (
                      <div key={`plan-task-${index}`} className="rounded-md border border-border p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <p className="text-[11px] font-medium text-text-muted">Task {index + 1} · Estimated effort</p>
                          <span className="text-[10px] text-text-muted">
                            {task.dependencies.length
                              ? `Depends on ${task.dependencies.map((dependency) => dependency + 1).join(", ")}`
                              : "No dependencies"}
                          </span>
                        </div>
                        <Input
                          aria-label={`Task ${index + 1} title`}
                          value={task.title}
                          onChange={(event) => updatePlanTask(index, { title: event.target.value })}
                          maxLength={200}
                        />
                        <Textarea
                          aria-label={`Task ${index + 1} description`}
                          className="mt-2"
                          value={task.description}
                          onChange={(event) => updatePlanTask(index, { description: event.target.value })}
                          maxLength={4000}
                        />
                        <div className="mt-2 grid gap-2 sm:grid-cols-3">
                          <Input
                            aria-label={`Task ${index + 1} suggested role`}
                            value={task.suggestedRole}
                            onChange={(event) =>
                              updatePlanTask(index, { suggestedRole: event.target.value })
                            }
                            maxLength={80}
                          />
                          <select
                            aria-label={`Task ${index + 1} priority`}
                            className="h-8 rounded-md border border-border bg-surface px-2 text-[12px] text-text-primary"
                            value={task.priority}
                            onChange={(event) =>
                              updatePlanTask(index, { priority: event.target.value as PlanTask["priority"] })
                            }
                          >
                            {["urgent", "high", "medium", "low"].map((priority) => (
                              <option key={priority} value={priority}>{priority}</option>
                            ))}
                          </select>
                          <Input
                            aria-label={`Task ${index + 1} estimate`}
                            type="number"
                            min={1}
                            max={160}
                            value={task.estimate}
                            onChange={(event) =>
                              updatePlanTask(index, { estimate: Number(event.target.value) })
                            }
                          />
                          <p className="self-center text-[11px] text-text-muted">Estimated effort: {task.estimate} hours</p>
                          {mode === "manager" && (
                            <select
                              aria-label={`Task ${index + 1} assignee`}
                              className="h-8 rounded-md border border-border bg-surface px-2 text-[12px] text-text-primary"
                              value={planPreview.assignments[index]?.assigneeId ?? ""}
                              onChange={(event) =>
                                setPlanPreview((current) =>
                                  current
                                    ? {
                                        ...current,
                                        assignments: current.assignments.map((assignment, assignmentIndex) =>
                                          assignmentIndex === index
                                            ? {
                                                assigneeId: event.target.value || null,
                                                explanation:
                                                  event.target.value === assignment.assigneeId
                                                    ? assignment.explanation
                                                    : "Assignment was changed by the manager.",
                                              }
                                            : assignment,
                                        ),
                                      }
                                    : current,
                                )
                              }
                            >
                              <option value="">Leave unassigned</option>
                              {planPreview.members.map((member) => (
                                <option key={member.id} value={member.id}>{member.name}</option>
                              ))}
                            </select>
                          )}
                        </div>
                        {mode === "manager" && planPreview.assignments[index] && (
                          <p className="mt-1.5 text-[11px] text-text-muted">
                            {planPreview.assignments[index].explanation}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-text-muted">
                    No database tasks or milestones are created until you approve this plan.
                  </p>
                </section>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" size="sm" onClick={() => setPlanOpen(false)}>
                Close
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                data-testid="workspace-plan-approve"
                disabled={!planPreview || isSavingPlan || isGenerating}
                onClick={approvePlan}
              >
                {isSavingPlan ? "Saving…" : "Create Project & Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={taskOpen} onOpenChange={setTaskOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New task</DialogTitle>
            <DialogDescription>Save a task to {project?.name ?? "this project"}.</DialogDescription>
          </DialogHeader>
          <form onSubmit={createTask}>
            <div className="space-y-3 px-4 py-3">
              <div>
                <Label htmlFor="workspace-task-title">Title</Label>
                <Input id="workspace-task-title" name="title" required maxLength={200} />
              </div>
              <div>
                <Label htmlFor="workspace-task-description">Description</Label>
                <Textarea id="workspace-task-description" name="description" maxLength={4000} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="workspace-task-priority">Priority</Label>
                  <select id="workspace-task-priority" name="priority" className="mt-1 h-8 w-full rounded-md border border-border bg-surface px-2 text-[12px] text-text-primary">
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="workspace-task-estimate">Estimate (hours)</Label>
                  <Input id="workspace-task-estimate" name="estimate" type="number" min={1} max={160} defaultValue={1} required />
                </div>
              </div>
              <div>
                <Label htmlFor="workspace-task-due-date">Due date</Label>
                <Input id="workspace-task-due-date" name="dueDate" type="date" />
              </div>
              {taskError && <p role="alert" className="text-[12px] text-danger">{taskError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" size="sm" onClick={() => setTaskOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" disabled={isSavingTask}>
                {isSavingTask ? "Saving…" : "Create task"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite member</DialogTitle>
            <DialogDescription>Save a project invitation for {project?.name ?? "this project"}.</DialogDescription>
          </DialogHeader>
          <form onSubmit={createInvitation}>
            <div className="space-y-3 px-4 py-3">
              <div>
                <Label htmlFor="workspace-invite-email">Email</Label>
                <Input id="workspace-invite-email" name="email" type="email" required maxLength={320} />
              </div>
              <div>
                <Label htmlFor="workspace-invite-role">Project role</Label>
                <select id="workspace-invite-role" name="role" className="mt-1 h-8 w-full rounded-md border border-border bg-surface px-2 text-[12px] text-text-primary">
                  <option value="MEMBER">Member</option>
                  <option value="VIEWER">Viewer</option>
                  {project?.role === "OWNER" && <option value="ADMIN">Admin</option>}
                </select>
              </div>
              <p className="text-[11px] text-text-muted">An expiring, single-use invitation link will be delivered by email.</p>
              {inviteError && <p role="alert" className="text-[12px] text-danger">{inviteError}</p>}
              {inviteResult && <p role="status" className="text-[12px] text-success">{inviteResult}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" size="sm" onClick={() => setInviteOpen(false)}>Close</Button>
              <Button type="submit" variant="primary" size="sm" disabled={isSavingInvite}>
                {isSavingInvite ? "Sending…" : "Send invitation"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
