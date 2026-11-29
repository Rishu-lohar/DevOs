"use client";

import * as React from "react";
import { AlertTriangle, RefreshCw, ListOrdered, CheckCircle2, ArrowRight } from "lucide-react";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ProjectSelector,
  useProjectSelector,
  isDemoProjectId,
} from "@/components/intelligence/project-selector";
import { runDemoIntelligence } from "@/lib/intelligence/demo";
import { apiRequest } from "@/lib/client-api";

type Project = { id: string; name: string };

type PrioritizedTask = {
  taskId: string;
  title: string;
  status: "TODO" | "IN_PROGRESS" | "DONE" | "BLOCKED";
  score: number;
  factors: {
    criticality: number;
    unblockValue: number;
    deadlinePressure: number;
    uncertainty: number;
    failureSignal: number;
    skillFit: number;
  };
  blockers: string[];
  reason: string;
  expectedImpact: string;
  isEligible: boolean;
  ineligibleReason?: string;
};

type PrioritizationData = {
  nextBestTask: PrioritizedTask | null;
  rankedTasks: PrioritizedTask[];
  weights: Record<string, number>;
};

type PrioritizationResponse = { prioritization: PrioritizationData };
type ProjectsResponse = { success: boolean; data: { projects: Project[] } };

const FACTOR_LABELS: Record<string, string> = {
  criticality: "Critical Path",
  unblockValue: "Unblock Value",
  deadlinePressure: "Deadline Pressure",
  uncertainty: "Uncertainty",
  failureSignal: "Failure Signal",
  skillFit: "Skill Fit",
};

function FactorBar({
  label,
  value,
  weight,
}: {
  label: string;
  value: number;
  weight: number;
}) {
  const contribution = Math.round(value * weight * 100);
  const pct = Math.round(value * 100);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="text-text-muted">{label}</span>
        <span className="font-mono text-text-primary">
          {pct}% × {Math.round(weight * 100)}w = {contribution}pts
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
        <div
          className="h-full rounded-full bg-accent transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: PrioritizedTask["status"] }) {
  const map = {
    TODO: { label: "To Do", variant: "default" as const },
    IN_PROGRESS: { label: "In Progress", variant: "accent" as const },
    DONE: { label: "Done", variant: "success" as const },
    BLOCKED: { label: "Blocked", variant: "danger" as const },
  };
  const s = map[status] ?? { label: status, variant: "default" as const };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

function PrioritizationContent() {
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [data, setData] = React.useState<PrioritizationData | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [expanded, setExpanded] = React.useState<string | null>(null);

  React.useEffect(() => {
    apiRequest<ProjectsResponse>("/api/dashboard")
      .then((r) => setProjects(r.data.projects.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => setProjects([]));
  }, []);

  const { selectedId, select, projects: allProjects, isDemo } = useProjectSelector(projects);

  const load = React.useCallback(async (projectId: string) => {
    if (!projectId) return;
    setLoading(true);
    setError("");
    try {
      if (isDemoProjectId(projectId)) {
        const demo = runDemoIntelligence();
        setData(demo.prioritization);
        return;
      }
      const r = await apiRequest<PrioritizationResponse>(
        `/api/intelligence/${projectId}/prioritization`,
      );
      setData(r.prioritization);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load prioritization");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void load(selectedId);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, load]);

  const next = data?.nextBestTask;
  const ranked = data?.rankedTasks ?? [];

  return (
    <>
      <PageHeader
        title="Task Prioritization"
        description="Algorithm-ranked tasks. Weights are fixed and documented. The LLM only explains, never scores."
        actions={
          <>
            <ProjectSelector
              projects={allProjects}
              selectedId={selectedId}
              onSelect={select}
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => load(selectedId)}
              disabled={loading || !selectedId}
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </>
        }
      />

      <PageBody className="space-y-4">
        {isDemo && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2 text-[12px]">
            <Badge variant="warning">Demo</Badge>
            <span className="text-text-secondary">
              Showing sample project prioritization computed by the Intelligence Engine.
            </span>
          </div>
        )}
        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-[12px] text-danger">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {error}
          </div>
        )}

        {loading && !data && (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-xl border border-border bg-card"
              />
            ))}
          </div>
        )}

        {!loading && !error && !data && projects.length === 0 && (
          <div className="rounded-xl border border-border bg-card py-16 text-center">
            <ListOrdered className="mx-auto h-8 w-8 text-text-muted" />
            <p className="mt-3 text-[14px] font-medium text-text-primary">No projects yet</p>
            <p className="mt-1 text-[12px] text-text-muted">
              Create a project and add tasks to see prioritization.
            </p>
          </div>
        )}

        {data && (
          <>
            {/* Weights legend */}
            <div className="rounded-lg border border-border bg-surface px-4 py-3">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
                Score weights (fixed, documented)
              </p>
              <div className="flex flex-wrap gap-3">
                {Object.entries(data.weights).map(([k, w]) => (
                  <span key={k} className="text-[11px] text-text-secondary">
                    <span className="font-medium text-text-primary">
                      {FACTOR_LABELS[k] ?? k}
                    </span>{" "}
                    {Math.round(w * 100)}%
                  </span>
                ))}
              </div>
            </div>

            {/* Next best task card */}
            {next ? (
              <Card className="border-accent/30 bg-accent/5">
                <CardHeader>
                  <div>
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-accent" />
                      <CardTitle>Next Best Task</CardTitle>
                    </div>
                    <CardDescription className="mt-1">{next.title}</CardDescription>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <StatusBadge status={next.status} />
                    <span className="font-mono text-[12px] font-semibold text-text-primary">
                      Score: {(next.score * 100).toFixed(0)}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-[12px] text-text-secondary">{next.reason}</p>
                  <p className="text-[11px] text-text-muted">
                    <span className="font-medium text-text-primary">Expected impact:</span>{" "}
                    {next.expectedImpact}
                  </p>
                  <div className="space-y-2">
                    {Object.entries(next.factors).map(([k, v]) => (
                      <FactorBar
                        key={k}
                        label={FACTOR_LABELS[k] ?? k}
                        value={v}
                        weight={data.weights[k] ?? 0}
                      />
                    ))}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-6 text-center text-[12px] text-text-muted">
                  No eligible tasks found. All tasks may be completed or blocked.
                </CardContent>
              </Card>
            )}

            {/* Ranked list */}
            <Card>
              <CardHeader>
                <CardTitle>Ranked Task List</CardTitle>
                <span className="text-[11px] text-text-muted">
                  {ranked.length} task{ranked.length !== 1 ? "s" : ""}
                </span>
              </CardHeader>
              <div className="divide-y divide-border">
                {ranked.length === 0 && (
                  <p className="px-4 py-6 text-center text-[12px] text-text-muted">
                    No tasks to rank.
                  </p>
                )}
                {ranked.map((task, idx) => (
                  <div key={task.taskId}>
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((prev) =>
                          prev === task.taskId ? null : task.taskId,
                        )
                      }
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-hover"
                    >
                      <span className="w-6 shrink-0 text-center font-mono text-[11px] text-text-muted">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p
                            className={`truncate text-[12px] font-medium ${
                              task.isEligible
                                ? "text-text-primary"
                                : "text-text-muted"
                            }`}
                          >
                            {task.title}
                          </p>
                          {!task.isEligible && (
                            <Badge variant="default">Blocked</Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-text-muted">
                          {task.ineligibleReason ?? task.reason}
                        </p>
                      </div>
                      <StatusBadge status={task.status} />
                      <span className="shrink-0 font-mono text-[12px] font-semibold text-text-primary">
                        {(task.score * 100).toFixed(0)}
                      </span>
                      <ArrowRight
                        className={`h-3 w-3 shrink-0 text-text-muted transition-transform ${
                          expanded === task.taskId ? "rotate-90" : ""
                        }`}
                      />
                    </button>

                    {expanded === task.taskId && (
                      <div className="border-t border-border bg-surface px-4 py-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-2">
                            {Object.entries(task.factors).map(([k, v]) => (
                              <FactorBar
                                key={k}
                                label={FACTOR_LABELS[k] ?? k}
                                value={v}
                                weight={data.weights[k] ?? 0}
                              />
                            ))}
                          </div>
                          <div className="space-y-1 text-[12px]">
                            <p className="text-text-secondary">{task.reason}</p>
                            <p className="text-text-muted">
                              <span className="font-medium text-text-primary">Impact:</span>{" "}
                              {task.expectedImpact}
                            </p>
                            {task.blockers.length > 0 && (
                              <p className="text-warning">
                                Waiting on: {task.blockers.join(", ")}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}
      </PageBody>
    </>
  );
}

export default function PrioritizationPage() {
  return (
    <React.Suspense
      fallback={
        <div className="p-6 text-[12px] text-text-muted">
          Loading Task Prioritization…
        </div>
      }
    >
      <PrioritizationContent />
    </React.Suspense>
  );
}

