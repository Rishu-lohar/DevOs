"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  Copy,
  Clock,
  Globe2,
  Pencil,
  Plus,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState, Progress } from "@/components/ui/feedback";
import { FilterMenu, SearchField } from "@/components/domain/filters";
import { PriorityIndicator, StatCard } from "@/components/domain/primitives";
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
import type { Priority, TaskStatus } from "@/lib/types";

type ApiTaskStatus = "TODO" | "IN_PROGRESS" | "DONE" | "BLOCKED";

type ProjectTaskRecord = {
  id: string;
  title: string;
  description: string | null;
  status: ApiTaskStatus;
  priority: Priority | null;
  estimate: number | null;
  dueDate: string | null;
  completed: boolean;
  createdAt: string;
  projectId: string;
  userId: string;
  assigneeId: string | null;
  milestoneId: string | null;
  user: { id: string; name: string };
  assignee: { id: string; name: string } | null;
  milestone: { id: string; title: string } | null;
  dependsOn: { dependsOnTask: { id: string; title: string } }[];
};

type ProjectDetailResponse = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  isPublic: boolean;
  publicSlug: string | null;
  publicTechnologies: string[];
  showPublicOwner: boolean;
  shareGithubRepository: boolean;
  createdAt: string;
  userId: string;
  projectContext: { projectType: "team" | "individual" | null; requirements: string | null; technologyStack: string[] };
  currentUserRole: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
  currentUserId: string;
  user: { id: string; name: string };
  members: {
    role: string;
    user: { id: string; name: string; jobTitle: string | null };
  }[];
  milestones: {
    id: string;
    title: string;
    dueDate: string | null;
    status: string;
  }[];
  tasks: ProjectTaskRecord[];
};

const groupOrder: ApiTaskStatus[] = ["BLOCKED", "IN_PROGRESS", "TODO", "DONE"];
const EMPTY_TASKS: ProjectTaskRecord[] = [];
const groupMeta: Record<ApiTaskStatus, { label: string; dot: string; uiStatus: TaskStatus }> = {
  BLOCKED: { label: "Blocked", dot: "bg-danger", uiStatus: "blocked" },
  IN_PROGRESS: { label: "In Progress", dot: "bg-accent", uiStatus: "in-progress" },
  TODO: { label: "To Do", dot: "bg-text-muted", uiStatus: "todo" },
  DONE: { label: "Done", dot: "bg-success", uiStatus: "done" },
};

function formatDateInput(iso: string | null) {
  if (!iso) return "";
  return iso.slice(0, 10);
}

export default function ProjectDetailPage() {
  const params = useParams<{ projectId: string }>();
  const projectId = params.projectId;

  const [project, setProject] = React.useState<ProjectDetailResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [priorityFilter, setPriorityFilter] = React.useState("all");
  const [publicSettings, setPublicSettings] = React.useState({
    isPublic: false,
    technologies: "",
    showPublicOwner: false,
    shareGithubRepository: false,
  });
  const [publicSettingsSaving, setPublicSettingsSaving] = React.useState(false);
  const [publicSettingsError, setPublicSettingsError] = React.useState("");
  const [publicSettingsMessage, setPublicSettingsMessage] = React.useState("");

  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editingTask, setEditingTask] = React.useState<ProjectTaskRecord | null>(null);
  const [editorError, setEditorError] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const loadProject = React.useCallback(async () => {
    if (!projectId) return;
    try {
      const data = await apiRequest<ProjectDetailResponse>(`/api/projects/${projectId}`);
      setProject(data);
      setPublicSettings({
        isPublic: data.isPublic,
        technologies: data.publicTechnologies.join(", "),
        showPublicOwner: data.showPublicOwner,
        shareGithubRepository: data.shareGithubRepository,
      });
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load project");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  async function savePublicSettings() {
    if (!project) return;
    setPublicSettingsSaving(true);
    setPublicSettingsError("");
    setPublicSettingsMessage("");
    const publicTechnologies = Array.from(
      new Set(
        publicSettings.technologies
          .split(",")
          .map((technology) => technology.trim())
          .filter(Boolean),
      ),
    );
    if (publicTechnologies.length > 20) {
      setPublicSettingsError("Enter no more than 20 technologies.");
      setPublicSettingsSaving(false);
      return;
    }

    try {
      await apiRequest(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isPublic: publicSettings.isPublic,
          publicTechnologies,
          showPublicOwner: publicSettings.showPublicOwner,
          shareGithubRepository: publicSettings.shareGithubRepository,
        }),
      });
      await loadProject();
      setPublicSettingsMessage("Portfolio settings saved.");
    } catch (cause) {
      setPublicSettingsError(
        cause instanceof Error ? cause.message : "Failed to save portfolio settings",
      );
    } finally {
      setPublicSettingsSaving(false);
    }
  }

  async function copyPublicLink() {
    if (!project?.publicSlug) return;
    setPublicSettingsError("");
    setPublicSettingsMessage("");
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/p/${encodeURIComponent(project.publicSlug)}`,
      );
      setPublicSettingsMessage("Public link copied.");
    } catch (cause) {
      setPublicSettingsError(
        cause instanceof Error ? cause.message : "Could not copy the public link",
      );
    }
  }

  React.useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void loadProject();
    });
    return () => {
      cancelled = true;
    };
  }, [loadProject]);

  const canManage =
    project?.currentUserRole === "OWNER" || project?.currentUserRole === "ADMIN";
  const canEdit =
    canManage || project?.currentUserRole === "MEMBER";

  const memberOptions = React.useMemo(() => {
    if (!project) return [];
    const seen = new Map<string, { id: string; name: string }>();
    seen.set(project.user.id, { id: project.user.id, name: project.user.name });
    for (const m of project.members) {
      if (!seen.has(m.user.id)) {
        seen.set(m.user.id, { id: m.user.id, name: m.user.name });
      }
    }
    return Array.from(seen.values());
  }, [project]);

  const tasks = project?.tasks ?? EMPTY_TASKS;
  const filtered = React.useMemo(
    () =>
      tasks.filter((t) => {
        const q = query.trim().toLowerCase();
        const matchQ =
          !q ||
          t.title.toLowerCase().includes(q) ||
          (t.description ?? "").toLowerCase().includes(q) ||
          t.id.slice(0, 8).toLowerCase().includes(q);
        const matchP = priorityFilter === "all" || (t.priority ?? "medium") === priorityFilter;
        return matchQ && matchP;
      }),
    [tasks, query, priorityFilter],
  );

  const grouped = groupOrder
    .map((status) => ({
      status,
      items: filtered.filter((t) => t.status === status),
    }))
    .filter((g) => g.items.length > 0);

  const doneCount = tasks.filter((t) => t.status === "DONE").length;
  const blockedCount = tasks.filter((t) => t.status === "BLOCKED").length;
  const inProgressCount = tasks.filter((t) => t.status === "IN_PROGRESS").length;
  const progressPct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;

  function openEditor(task?: ProjectTaskRecord) {
    setEditingTask(task ?? null);
    setEditorError("");
    setEditorOpen(true);
  }

  function canUpdateTask(task: ProjectTaskRecord) {
    if (canManage) return true;
    if (!canEdit || !project) return false;
    return task.userId === project.currentUserId || task.assigneeId === project.currentUserId;
  }

  async function handleStatusChange(task: ProjectTaskRecord, nextStatus: ApiTaskStatus) {
    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadProject();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to update task status");
    }
  }

  async function saveTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!project) return;
    setSaving(true);
    setEditorError("");

    const form = new FormData(event.currentTarget);
    const title = String(form.get("title") ?? "").trim();
    const description = String(form.get("description") ?? "").trim();
    const status = String(form.get("status") ?? "TODO") as ApiTaskStatus;
    const priority = String(form.get("priority") ?? "medium") as Priority;
    const estimateRaw = String(form.get("estimate") ?? "").trim();
    const dueDateRaw = String(form.get("dueDate") ?? "").trim();
    const assigneeRaw = String(form.get("assigneeId") ?? "").trim();
    const milestoneRaw = String(form.get("milestoneId") ?? "").trim();

    const payload: Record<string, unknown> =
      editingTask && !canManage
        ? { status }
        : {
            title,
            projectId: project.id,
            status,
            description: description || null,
            priority,
            estimate: estimateRaw ? Number(estimateRaw) : null,
            dueDate: dueDateRaw || null,
            assigneeId: assigneeRaw || null,
            milestoneId: milestoneRaw || null,
          };

    try {
      await apiRequest(
        editingTask ? `/api/tasks/${editingTask.id}` : "/api/tasks",
        {
          method: editingTask ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      setEditorOpen(false);
      await loadProject();
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : "Failed to save task");
    } finally {
      setSaving(false);
    }
  }

  async function deleteTask(task: ProjectTaskRecord) {
    if (!window.confirm(`Delete "${task.title}"?`)) return;
    try {
      await apiRequest(`/api/tasks/${task.id}`, { method: "DELETE" });
      await loadProject();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to delete task");
    }
  }

  return (
    <>
      <PageHeader
        title={project ? project.name : "Project Tasks"}
        description={
          project?.description ??
          "Manage tasks, assignees, due dates, and milestones for this project."
        }
        actions={
          <div className="flex items-center gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href="/projects">
                <ArrowLeft className="h-3 w-3" />
                All projects
              </Link>
            </Button>
            {canEdit && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => openEditor()}
                data-testid="project-new-task"
              >
                <Plus className="h-3 w-3" />
                New task
              </Button>
            )}
          </div>
        }
      />

      <PageBody className="space-y-4">
        {error && (
          <p role="alert" className="text-[12px] text-danger">
            {error}
          </p>
        )}

        {loading && !project ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-xl border border-border bg-card"
              />
            ))}
          </div>
        ) : !project ? (
          <Card>
            <EmptyState
              title="Project unavailable"
              description={error || "The requested project could not be loaded."}
              action={
                <Button asChild variant="secondary" size="sm">
                  <Link href="/projects">Back to Projects</Link>
                </Button>
              }
            />
          </Card>
        ) : (
          <>
            {project.currentUserRole === "OWNER" && (
              <Card className="space-y-4 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-medium text-text-primary">
                      <Globe2 className="h-4 w-4" />
                      Public portfolio
                    </h2>
                    <p className="mt-1 max-w-2xl text-[11px] leading-5 text-text-muted">
                      Public pages show the project name, description, selected technologies,
                      and milestone titles and statuses. Tasks, team details, invitations, and
                      due dates stay private.
                    </p>
                  </div>
                  <Badge variant={project.isPublic ? "success" : "outline"}>
                    {project.isPublic ? "Public" : "Private"}
                  </Badge>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="public-technologies">Public technologies</Label>
                    <Input
                      id="public-technologies"
                      value={publicSettings.technologies}
                      placeholder="React, PostgreSQL, ..."
                      onChange={(event) => {
                        setPublicSettings((current) => ({
                          ...current,
                          technologies: event.target.value,
                        }));
                        setPublicSettingsMessage("");
                      }}
                    />
                    <p className="text-[10px] text-text-muted">
                      Separate entries with commas (up to 20).
                    </p>
                  </div>
                  <div className="space-y-2 pt-1">
                    <label className="flex items-start gap-2 text-[11px] text-text-secondary">
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-accent"
                        checked={publicSettings.showPublicOwner}
                        onChange={(event) => {
                          setPublicSettings((current) => ({
                            ...current,
                            showPublicOwner: event.target.checked,
                          }));
                          setPublicSettingsMessage("");
                        }}
                      />
                      Show my display name on the public page
                    </label>
                    <label className="flex items-start gap-2 text-[11px] text-text-secondary">
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-accent"
                        checked={publicSettings.shareGithubRepository}
                        onChange={(event) => {
                          setPublicSettings((current) => ({
                            ...current,
                            shareGithubRepository: event.target.checked,
                          }));
                          setPublicSettingsMessage("");
                        }}
                      />
                      Share the linked GitHub repository
                    </label>
                    <label className="flex items-start gap-2 text-[11px] text-text-secondary">
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-accent"
                        checked={publicSettings.isPublic}
                        onChange={(event) => {
                          setPublicSettings((current) => ({
                            ...current,
                            isPublic: event.target.checked,
                          }));
                          setPublicSettingsMessage("");
                        }}
                      />
                      Publish this project publicly
                    </label>
                  </div>
                </div>

                {publicSettingsError && (
                  <p role="alert" className="text-[11px] text-danger">
                    {publicSettingsError}
                  </p>
                )}
                {publicSettingsMessage && (
                  <p role="status" className="text-[11px] text-success">
                    {publicSettingsMessage}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={publicSettingsSaving}
                    onClick={() => void savePublicSettings()}
                  >
                    {publicSettingsSaving ? "Saving…" : "Save portfolio settings"}
                  </Button>
                  {project.isPublic && project.publicSlug && (
                    <>
                      <Button asChild variant="secondary" size="sm">
                        <Link href={`/p/${encodeURIComponent(project.publicSlug)}`}>
                          View public page
                        </Link>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void copyPublicLink()}
                      >
                        <Copy className="h-3 w-3" />
                        Copy link
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            )}
            {(project.projectContext.projectType || project.description || project.projectContext.requirements || project.projectContext.technologyStack.length > 0) && (
              <Card className="space-y-3 p-4">
                {project.projectContext.projectType && <Badge variant="outline">{project.projectContext.projectType === "team" ? "Admin Team project" : "Individual project"}</Badge>}
                {project.description && <p className="text-[13px] text-text-secondary">{project.description}</p>}
                {project.projectContext.requirements && (
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">Requirements</p>
                    <p className="mt-1 whitespace-pre-wrap text-[12px] text-text-secondary">{project.projectContext.requirements}</p>
                  </div>
                )}
                {project.projectContext.technologyStack.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {project.projectContext.technologyStack.map((technology) => <Badge key={technology} variant="outline">{technology}</Badge>)}
                  </div>
                )}
              </Card>
            )}
            <div className="grid gap-3 lg:grid-cols-2">
              <Card className="p-4">
                <p className="mb-3 text-[12px] font-medium text-text-primary">Project team</p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">{project.user.name} · Owner</Badge>
                  {project.members.filter((member) => member.user.id !== project.user.id).map((member) => (
                    <Badge key={member.user.id} variant="outline">{member.user.name} · {member.role.toLowerCase()}</Badge>
                  ))}
                  {project.members.length === 0 && <span className="text-[11px] text-text-muted">No additional members yet.</span>}
                </div>
              </Card>
              <Card className="p-4">
                <p className="mb-3 text-[12px] font-medium text-text-primary">Milestones</p>
                {project.milestones.length === 0 ? (
                  <p className="text-[11px] text-text-muted">No milestones recorded for this project.</p>
                ) : (
                  <ol className="space-y-2">
                    {project.milestones.map((milestone) => (
                      <li key={milestone.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-text-primary">{milestone.title}</span>
                        <span className="text-text-muted">{milestone.dueDate ? new Date(milestone.dueDate).toLocaleDateString() : "No date"} · {milestone.status.toLowerCase().replace("_", " ")}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </Card>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Total tasks" value={String(tasks.length)} hint={`${progressPct}% complete`} />
              <StatCard label="In progress" value={String(inProgressCount)} hint="active work" />
              <StatCard label="Blocked" value={String(blockedCount)} hint="needs unblocking" />
              <StatCard label="Done" value={String(doneCount)} hint={`${tasks.length - doneCount} remaining`} />
            </div>

            <Card className="p-4">
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="font-medium text-text-primary">Project progress</span>
                <span className="text-text-muted">
                  {doneCount} / {tasks.length} tasks completed ({progressPct}%)
                </span>
              </div>
              <Progress value={progressPct} />
            </Card>

            <div className="flex flex-wrap items-center gap-2">
              <SearchField
                value={query}
                onChange={setQuery}
                placeholder="Search project tasks…"
                className="w-full sm:w-64"
                testId="project-tasks-search"
              />
              <FilterMenu
                label="Priority"
                value={priorityFilter}
                onChange={setPriorityFilter}
                testId="project-tasks-filter-priority"
                options={[
                  { value: "all", label: "All priorities" },
                  { value: "urgent", label: "Urgent" },
                  { value: "high", label: "High" },
                  { value: "medium", label: "Medium" },
                  { value: "low", label: "Low" },
                ]}
              />
            </div>

            {grouped.length === 0 ? (
              <Card>
                <EmptyState
                  title={tasks.length === 0 ? "No tasks in this project yet" : "No tasks match your filters"}
                  description={
                    tasks.length === 0
                      ? "Create a task to start tracking work for this project."
                      : "Try a different search term or reset the priority filter."
                  }
                  action={
                    tasks.length === 0 && canEdit ? (
                      <Button variant="primary" size="sm" onClick={() => openEditor()}>
                        <Plus className="h-3 w-3" />
                        New task
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setQuery("");
                          setPriorityFilter("all");
                        }}
                      >
                        Reset filters
                      </Button>
                    )
                  }
                />
              </Card>
            ) : (
              <div className="space-y-3">
                {grouped.map((group) => {
                  const meta = groupMeta[group.status];
                  return (
                    <Card key={group.status}>
                      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                          <p className="text-[13px] font-medium text-text-primary">
                            {meta.label}
                          </p>
                          <Badge variant="default">{group.items.length}</Badge>
                        </div>
                      </div>
                      <div className="divide-y divide-border">
                        {group.items.map((task) => {
                          const editable = canUpdateTask(task);
                          const assigneeName = task.assignee?.name ?? task.user.name;
                          return (
                            <div
                              key={task.id}
                              id={`task-${task.id}`}
                              data-testid={`project-task-${task.id}`}
                              className="flex flex-wrap items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-hover"
                            >
                              <PriorityIndicator priority={task.priority ?? "medium"} />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-[11px] text-text-muted">
                                    {task.id.slice(0, 8).toUpperCase()}
                                  </span>
                                  <p className="truncate text-[13px] font-medium text-text-primary">
                                    {task.title}
                                  </p>
                                  {task.milestone && (
                                    <Badge variant="outline">{task.milestone.title}</Badge>
                                  )}
                                  {task.dependsOn.length > 0 && (
                                    <Badge variant="warning">
                                      Depends on {task.dependsOn.length}
                                    </Badge>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-text-muted">
                                  <span className="inline-flex items-center gap-1">
                                    <UserIcon className="h-3 w-3" />
                                    {task.assignee ? task.assignee.name : "Unassigned"}
                                  </span>
                                  {task.estimate != null && (
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="h-3 w-3" />
                                      {task.estimate}h
                                    </span>
                                  )}
                                  {task.dueDate && (
                                    <span className="inline-flex items-center gap-1">
                                      <Calendar className="h-3 w-3" />
                                      {new Date(task.dueDate).toLocaleDateString()}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                <Avatar name={assigneeName} size="sm" />
                                <select
                                  aria-label={`Status for ${task.title}`}
                                  value={task.status}
                                  disabled={!editable}
                                  onChange={(e) =>
                                    void handleStatusChange(
                                      task,
                                      e.target.value as ApiTaskStatus,
                                    )
                                  }
                                  className="h-7 rounded-md border border-border bg-surface px-2 text-[11px] text-text-primary disabled:opacity-50"
                                >
                                  <option value="TODO">To Do</option>
                                  <option value="IN_PROGRESS">In Progress</option>
                                  <option value="BLOCKED">Blocked</option>
                                  <option value="DONE">Done</option>
                                </select>
                                {editable && (
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => openEditor(task)}
                                    aria-label={`Edit ${task.title}`}
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </Button>
                                )}
                                {canManage && (
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => void deleteTask(task)}
                                    aria-label={`Delete ${task.title}`}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </>
        )}
      </PageBody>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingTask ? "Edit task" : "New task"}</DialogTitle>
            <DialogDescription>
              {project ? `Save task in ${project.name}.` : "Save task details."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveTask}>
            <div className="space-y-3 p-4">
              {editorError && (
                <p role="alert" className="text-[12px] text-danger">
                  {editorError}
                </p>
              )}
              <div>
                <Label htmlFor="task-title">Title</Label>
                <Input
                  id="task-title"
                  name="title"
                  required
                  disabled={Boolean(editingTask && !canManage)}
                  defaultValue={editingTask?.title ?? ""}
                />
              </div>
              <div>
                <Label htmlFor="task-description">Description</Label>
                <Textarea
                  id="task-description"
                  name="description"
                  disabled={Boolean(editingTask && !canManage)}
                  defaultValue={editingTask?.description ?? ""}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="task-status">Status</Label>
                  <select
                    id="task-status"
                    name="status"
                    defaultValue={editingTask?.status ?? "TODO"}
                    className="h-8 w-full rounded-md border border-border bg-surface px-2.5 text-[13px] text-text-primary"
                  >
                    <option value="TODO">To Do</option>
                    <option value="IN_PROGRESS">In Progress</option>
                    <option value="BLOCKED">Blocked</option>
                    <option value="DONE">Done</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="task-priority">Priority</Label>
                  <select
                    id="task-priority"
                    name="priority"
                    disabled={Boolean(editingTask && !canManage)}
                    defaultValue={editingTask?.priority ?? "medium"}
                    className="h-8 w-full rounded-md border border-border bg-surface px-2.5 text-[13px] text-text-primary"
                  >
                    <option value="urgent">Urgent</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="task-estimate">Estimate (hours)</Label>
                  <Input
                    id="task-estimate"
                    name="estimate"
                    type="number"
                    min={1}
                    max={160}
                    disabled={Boolean(editingTask && !canManage)}
                    defaultValue={editingTask?.estimate ?? ""}
                  />
                </div>
                <div>
                  <Label htmlFor="task-dueDate">Due Date</Label>
                  <Input
                    id="task-dueDate"
                    name="dueDate"
                    type="date"
                    disabled={Boolean(editingTask && !canManage)}
                    defaultValue={formatDateInput(editingTask?.dueDate ?? null)}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="task-assignee">Assignee</Label>
                  <select
                    id="task-assignee"
                    name="assigneeId"
                    disabled={Boolean(editingTask && !canManage)}
                    defaultValue={editingTask?.assigneeId ?? ""}
                    className="h-8 w-full rounded-md border border-border bg-surface px-2.5 text-[13px] text-text-primary"
                  >
                    <option value="">Unassigned</option>
                    {memberOptions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="task-milestone">Milestone</Label>
                  <select
                    id="task-milestone"
                    name="milestoneId"
                    disabled={Boolean(editingTask && !canManage)}
                    defaultValue={editingTask?.milestoneId ?? ""}
                    className="h-8 w-full rounded-md border border-border bg-surface px-2.5 text-[13px] text-text-primary"
                  >
                    <option value="">No milestone</option>
                    {(project?.milestones ?? []).map((ms) => (
                      <option key={ms.id} value={ms.id}>
                        {ms.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving ? "Saving…" : "Save task"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

