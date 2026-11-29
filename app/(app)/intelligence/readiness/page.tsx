"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatCard } from "@/components/domain/primitives";
import {
  ProjectSelector,
  useProjectSelector,
  isDemoProjectId,
} from "@/components/intelligence/project-selector";
import { runDemoIntelligence } from "@/lib/intelligence/demo";
import { apiRequest } from "@/lib/client-api";

type Project = { id: string; name: string };

type ReadinessSignal = {
  key: string;
  label: string;
  value: number | null;
  normalized: number | null;
  weight: number;
  contribution: number;
  status: "pass" | "warn" | "fail" | "unavailable";
  note: string;
};

type ReadinessStatus =
  | "Not Ready"
  | "Needs Attention"
  | "Almost Ready"
  | "Ready for Review";

type ReadinessData = {
  score: number;
  status: ReadinessStatus;
  signals: ReadinessSignal[];
  criticalBlockers: string[];
  recommendedFixes: string[];
  disclaimer: string;
};

type ReadinessResponse = { readiness: ReadinessData };
type ProjectsResponse = { success: boolean; data: { projects: Project[] } };

function statusBadgeVariant(status: ReadinessStatus) {
  switch (status) {
    case "Ready for Review":
      return "success" as const;
    case "Almost Ready":
      return "accent" as const;
    case "Needs Attention":
      return "warning" as const;
    case "Not Ready":
      return "danger" as const;
  }
}

function SignalStatusBadge({ status }: { status: ReadinessSignal["status"] }) {
  switch (status) {
    case "pass":
      return (
        <Badge variant="success">
          <CheckCircle2 className="h-3 w-3" />
          Pass
        </Badge>
      );
    case "warn":
      return (
        <Badge variant="warning">
          <AlertTriangle className="h-3 w-3" />
          Attention
        </Badge>
      );
    case "fail":
      return (
        <Badge variant="danger">
          <XCircle className="h-3 w-3" />
          Fail
        </Badge>
      );
    case "unavailable":
      return (
        <Badge variant="default">
          <HelpCircle className="h-3 w-3" />
          Unavailable
        </Badge>
      );
  }
}

function ReadinessContent() {
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [data, setData] = React.useState<ReadinessData | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [checkedItems, setCheckedItems] = React.useState<Record<string, boolean>>({});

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
        setData(demo.readiness);
        return;
      }
      const r = await apiRequest<ReadinessResponse>(
        `/api/intelligence/${projectId}/readiness`,
      );
      setData(r.readiness);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load readiness");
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

  const availableSignals = data?.signals.filter((s) => s.status !== "unavailable") ?? [];
  const unavailableSignals = data?.signals.filter((s) => s.status === "unavailable") ?? [];
  const passCount = availableSignals.filter((s) => s.status === "pass").length;

  return (
    <>
      <PageHeader
        title="Project Readiness"
        description="Transparent heuristic readiness check before publishing or releasing. Advisory only."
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
              Showing sample project readiness computed by the Intelligence Engine.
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
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-xl border border-border bg-card"
              />
            ))}
          </div>
        )}

        {!loading && !error && !data && (
          <div className="rounded-xl border border-border bg-card py-16 text-center">
            <ShieldCheck className="mx-auto h-8 w-8 text-text-muted" />
            <p className="mt-3 text-[14px] font-medium text-text-primary">
              No readiness data
            </p>
            <p className="mt-1 text-[12px] text-text-muted">
              Select a project or Demo mode to inspect release readiness.
            </p>
          </div>
        )}

        {data && (
          <>
            {/* Top summary cards */}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Readiness score"
                value={`${Math.round(data.score * 100)} / 100`}
                hint="Normalized over available signals"
              />
              <div className="rounded-xl border border-border bg-card px-4 py-3">
                <p className="text-[12px] text-text-muted">Status</p>
                <div className="mt-2">
                  <Badge variant={statusBadgeVariant(data.status)}>{data.status}</Badge>
                </div>
                <p className="mt-1.5 text-[11px] text-text-muted">Heuristic advisory status</p>
              </div>
              <StatCard
                label="Signals passing"
                value={`${passCount} / ${availableSignals.length}`}
                hint={
                  unavailableSignals.length > 0
                    ? `${unavailableSignals.length} signal(s) unavailable`
                    : "All signals observed"
                }
              />
              <StatCard
                label="Critical blockers"
                value={String(data.criticalBlockers.length)}
                hint={
                  data.criticalBlockers.length === 0
                    ? "No critical blockers detected"
                    : "Resolve before publishing"
                }
              />
            </div>

            {/* Critical blockers + Recommended fixes */}
            <div className="grid gap-3 xl:grid-cols-2">
              <Card className={data.criticalBlockers.length > 0 ? "border-danger/30" : ""}>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-danger" />
                    <CardTitle>Critical Blockers</CardTitle>
                  </div>
                  <Badge variant={data.criticalBlockers.length > 0 ? "danger" : "success"}>
                    {data.criticalBlockers.length}
                  </Badge>
                </CardHeader>
                <CardContent>
                  {data.criticalBlockers.length === 0 ? (
                    <p className="text-[12px] text-text-muted">
                      No critical blockers identified from available signals.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {data.criticalBlockers.map((blocker, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[12px] text-danger"
                        >
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{blocker}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Recommended Fixes</CardTitle>
                  <span className="text-[11px] text-text-muted">
                    {data.recommendedFixes.length} item{data.recommendedFixes.length !== 1 ? "s" : ""}
                  </span>
                </CardHeader>
                <CardContent>
                  {data.recommendedFixes.length === 0 ? (
                    <p className="text-[12px] text-text-muted">
                      All available signals are passing.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {data.recommendedFixes.map((fix, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2 rounded-md border border-border bg-surface px-3 py-2 text-[12px] text-text-secondary"
                        >
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                          <span>{fix}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Signal breakdown table */}
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Signal Breakdown & Point Deductions</CardTitle>
                  <CardDescription>
                    Missing signals are marked Unavailable and excluded from the denominator — never counted as passed.
                  </CardDescription>
                </div>
              </CardHeader>
              <div className="divide-y divide-border">
                {data.signals.map((sig) => {
                  const maxPts = Math.round(sig.weight * 100);
                  const earnedPts =
                    sig.status === "unavailable"
                      ? null
                      : Math.round(sig.contribution * 100);
                  const deductedPts =
                    earnedPts !== null ? maxPts - earnedPts : null;

                  return (
                    <div
                      key={sig.key}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="text-[12px] font-medium text-text-primary">
                            {sig.label}
                          </p>
                          <SignalStatusBadge status={sig.status} />
                        </div>
                        <p className="mt-0.5 text-[11px] text-text-muted">{sig.note}</p>
                      </div>
                      <div className="text-right font-mono text-[11px]">
                        {earnedPts === null ? (
                          <span className="text-text-muted">N/A (weight {maxPts}%)</span>
                        ) : (
                          <>
                            <span className="text-text-primary">
                              {earnedPts} / {maxPts} pts
                            </span>
                            {deductedPts !== null && deductedPts > 0 && (
                              <p className="text-[10px] text-danger">-{deductedPts} pts</p>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            {/* Publish checklist */}
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Pre-Publish Checklist</CardTitle>
                  <CardDescription>
                    Human sign-off items before releasing or publishing.
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                {[
                  { id: "chk-ci", label: "Verify all CI/CD pipelines and automated tests pass on the release branch" },
                  { id: "chk-sec", label: "Confirm no secrets, API keys, or security alerts remain unresolved" },
                  { id: "chk-docs", label: "Review README, changelog, and environment setup documentation" },
                  { id: "chk-pr", label: "Merge or close all release-blocking pull requests" },
                ].map((item) => {
                  const checked = Boolean(checkedItems[item.id]);
                  return (
                    <label
                      key={item.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-md border border-border bg-surface px-3 py-2 text-[12px] text-text-primary hover:bg-surface-hover"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setCheckedItems((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }))
                        }
                        className="h-3.5 w-3.5 rounded border-border accent-accent"
                      />
                      <span className={checked ? "line-through text-text-muted" : ""}>
                        {item.label}
                      </span>
                    </label>
                  );
                })}
              </CardContent>
            </Card>

            {/* Advisory disclaimer */}
            <div className="flex items-start gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-[11px] text-text-muted">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-secondary" />
              <span>{data.disclaimer}</span>
            </div>
          </>
        )}
      </PageBody>
    </>
  );
}

export default function ReadinessPage() {
  return (
    <React.Suspense
      fallback={
        <div className="p-6 text-[12px] text-text-muted">
          Loading Project Readiness…
        </div>
      }
    >
      <ReadinessContent />
    </React.Suspense>
  );
}

