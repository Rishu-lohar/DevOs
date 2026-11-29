"use client";

import * as React from "react";
import { AlertTriangle, RefreshCw, TrendingUp, Info, Sliders } from "lucide-react";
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
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
} from "recharts";

type Project = { id: string; name: string };

type ForecastData = {
  p50: string | null;
  p80: string | null;
  p90: string | null;
  onTimeProb: number | null;
  expectedRemainingHours: number;
  completionDistribution?: {
    date: string;
    label: string;
    count: number;
    cumulativePct: number;
  }[];
  taskCriticality: { taskId: string; criticalityIndex: number }[];
  milestoneRisks: {
    milestoneId: string;
    title: string;
    dueDate: string | null;
    missProb: number;
  }[];
  driftStatus: {
    status: "ok" | "warning" | "insufficient_data";
    signal: number;
    threshold: number;
    sampleCount: number;
    suggestedAction?: string;
  };
  memberCalibrations: {
    userId: string;
    mu: number;
    sigma: number;
    sampleCount: number;
    isColdStart: boolean;
  }[];
  dataQuality: {
    completedTasksWithTiming: number;
    memberCalibrationSamples: Record<string, number>;
    note: string;
  };
  conformalApplied: boolean;
  conformalNote: string;
  cycleError?: string | null;
  unassignedWarning?: string | null;
  isScenario?: boolean;
  warnings: string[];
};

type ForecastResponse = { forecast: ForecastData; isScenario: boolean };
type ProjectsResponse = {
  success: boolean;
  data: { projects: Project[] };
};

function serializeDemoForecast(
  raw: ReturnType<typeof runDemoIntelligence>["forecast"],
  isScenario = false,
): ForecastData {
  return {
    ...raw,
    p50: raw.p50 ? raw.p50.toISOString() : null,
    p80: raw.p80 ? raw.p80.toISOString() : null,
    p90: raw.p90 ? raw.p90.toISOString() : null,
    milestoneRisks: raw.milestoneRisks.map((m) => ({
      ...m,
      dueDate: m.dueDate ? m.dueDate.toISOString() : null,
    })),
    isScenario,
  };
}

function formatDate(isoOrNull: string | null): string {
  if (!isoOrNull) return "—";
  return new Date(isoOrNull).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function pct(n: number | null): string {
  if (n === null) return "—";
  return `${Math.round(n * 100)}%`;
}

function RiskBadge({ prob }: { prob: number }) {
  const pctStr = `${Math.round(prob * 100)}%`;
  if (prob < 0.2) return <Badge variant="success">{pctStr} risk</Badge>;
  if (prob < 0.5) return <Badge variant="warning">{pctStr} risk</Badge>;
  return <Badge variant="danger">{pctStr} risk</Badge>;
}

function ForecastContent() {
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [forecast, setForecast] = React.useState<ForecastData | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  // What-If Scenario controls
  const [scenarioDeadline, setScenarioDeadline] = React.useState("");
  const [scenarioHoursPerDay, setScenarioHoursPerDay] = React.useState("8");
  const [activeScenario, setActiveScenario] = React.useState(false);

  React.useEffect(() => {
    apiRequest<ProjectsResponse>("/api/dashboard")
      .then((r) => setProjects(r.data.projects.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => {
        // Keep empty list so Demo mode still works seamlessly
        setProjects([]);
      });
  }, []);

  const { selectedId, select, projects: allProjects, isDemo } = useProjectSelector(projects);

  const load = React.useCallback(
    async (projectId: string, opts?: { deadline?: string; hoursPerDay?: string; scenario?: boolean }) => {
      if (!projectId) return;
      setLoading(true);
      setError("");
      const isScen = Boolean(opts?.scenario);
      setActiveScenario(isScen);

      try {
        if (isDemoProjectId(projectId)) {
          const parsedDeadline = opts?.deadline
            ? new Date(`${opts.deadline}T00:00:00.000Z`)
            : undefined;
          const hrs = opts?.hoursPerDay ? Number(opts.hoursPerDay) : undefined;
          const demo = runDemoIntelligence(parsedDeadline, hrs);
          setForecast(serializeDemoForecast(demo.forecast, isScen));
          return;
        }

        const params = new URLSearchParams();
        if (opts?.hoursPerDay) params.set("hoursPerDay", opts.hoursPerDay);
        if (isScen) params.set("scenario", "1");
        if (opts?.deadline) params.set("deadline", opts.deadline);

        const qs = params.toString();
        const r = await apiRequest<ForecastResponse>(
          `/api/intelligence/${projectId}/forecast${qs ? `?${qs}` : ""}`,
        );
        setForecast(r.forecast);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load forecast");
        setForecast(null);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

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

  const topCritical =
    forecast?.taskCriticality
      .filter((t) => t.criticalityIndex > 0.1)
      .sort((a, b) => b.criticalityIndex - a.criticalityIndex)
      .slice(0, 8) ?? [];

  const criticalChartData = topCritical.map((t) => ({
    name: t.taskId.slice(-6),
    value: Math.round(t.criticalityIndex * 100),
  }));

  const distributionData = forecast?.completionDistribution ?? [];

  return (
    <>
      <PageHeader
        title="Delivery Forecast"
        description="Monte Carlo simulation with Empirical-Bayes calibration. All probabilities are estimates."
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
              onClick={() => {
                setScenarioDeadline("");
                setScenarioHoursPerDay("8");
                load(selectedId);
              }}
              disabled={loading || !selectedId}
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </>
        }
      />

      <PageBody className="space-y-4">
        {(isDemo || activeScenario) && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2 text-[12px]">
            {isDemo && (
              <>
                <Badge variant="warning">Demo</Badge>
                <span className="text-text-secondary">
                  Showing sample project data computed by the Intelligence Engine.
                </span>
              </>
            )}
            {activeScenario && (
              <>
                <Badge variant="accent">Scenario</Badge>
                <span className="text-text-secondary">
                  What-If simulation active (not saved to project).
                </span>
              </>
            )}
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-[12px] text-danger">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {error}
          </div>
        )}

        {forecast?.cycleError && (
          <div className="flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-[12px] text-danger">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>Cycle detected:</strong> {forecast.cycleError}
            </span>
          </div>
        )}

        {forecast?.warnings.map((w, i) => (
          <div
            key={i}
            className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-4 py-2.5 text-[12px] text-warning"
          >
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {w}
          </div>
        ))}

        {loading && !forecast && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-xl border border-border bg-card"
              />
            ))}
          </div>
        )}

        {!loading && !error && !forecast && (
          <div className="rounded-xl border border-border bg-card py-16 text-center">
            <TrendingUp className="mx-auto h-8 w-8 text-text-muted" />
            <p className="mt-3 text-[14px] font-medium text-text-primary">
              No forecast data
            </p>
            <p className="mt-1 text-[12px] text-text-muted">
              Select a project or Demo mode to view delivery forecasts.
            </p>
          </div>
        )}

        {forecast && !forecast.cycleError && (
          <>
            {/* Stat cards */}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Delivery confidence"
                value={pct(forecast.onTimeProb)}
                hint={
                  forecast.onTimeProb === null
                    ? "No deadline set"
                    : activeScenario
                      ? "Scenario P(on-time vs deadline)"
                      : "P(on-time vs deadline)"
                }
              />
              <StatCard
                label="P50 (median)"
                value={formatDate(forecast.p50)}
                hint="50% of simulations complete by this date"
              />
              <StatCard
                label="P80"
                value={formatDate(forecast.p80)}
                hint="80% confidence — recommended for planning"
              />
              <StatCard
                label="P90"
                value={formatDate(forecast.p90)}
                hint="90% confidence — conservative buffer"
              />
            </div>

            {/* Completion Distribution Chart + What-If Simulator */}
            <div className="grid gap-3 xl:grid-cols-3">
              <Card className="xl:col-span-2">
                <CardHeader>
                  <div>
                    <CardTitle>Completion Distribution</CardTitle>
                    <CardDescription>
                      Simulated finish-date distribution across Monte Carlo runs ({Math.round(forecast.expectedRemainingHours)}h expected remaining).
                    </CardDescription>
                  </div>
                  {activeScenario && <Badge variant="accent">Scenario</Badge>}
                </CardHeader>
                <CardContent>
                  {distributionData.length === 0 ? (
                    <p className="py-12 text-center text-[12px] text-text-muted">
                      No distribution data available.
                    </p>
                  ) : (
                    <ResponsiveContainer width="100%" height={200}>
                      <AreaChart
                        data={distributionData}
                        margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip
                          formatter={(value, name) => [
                            name === "cumulativePct" ? `${value}%` : `${value} runs`,
                            name === "cumulativePct" ? "Cumulative %" : "Simulations",
                          ]}
                        />
                        <Area
                          type="monotone"
                          dataKey="count"
                          stroke="var(--accent)"
                          fill="var(--accent)"
                          fillOpacity={0.2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              {/* What-If Simulator */}
              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <Sliders className="h-3.5 w-3.5 text-accent" />
                    <CardTitle>What-If Simulator</CardTitle>
                  </div>
                  <Badge variant="default">Non-destructive</Badge>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div>
                    <label
                      htmlFor="whatif-deadline"
                      className="mb-1 block text-[11px] font-medium text-text-muted"
                    >
                      Test Deadline Date
                    </label>
                    <input
                      id="whatif-deadline"
                      type="date"
                      value={scenarioDeadline}
                      onChange={(e) => setScenarioDeadline(e.target.value)}
                      className="w-full rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12px] text-text-primary focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="whatif-hours"
                      className="mb-1 block text-[11px] font-medium text-text-muted"
                    >
                      Working Hours / Day
                    </label>
                    <input
                      id="whatif-hours"
                      type="number"
                      min={1}
                      max={16}
                      value={scenarioHoursPerDay}
                      onChange={(e) => setScenarioHoursPerDay(e.target.value)}
                      className="w-full rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12px] text-text-primary focus:outline-none focus:ring-1 focus:ring-accent"
                    />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button
                      variant="primary"
                      size="sm"
                      className="flex-1"
                      disabled={loading}
                      onClick={() =>
                        load(selectedId, {
                          deadline: scenarioDeadline || undefined,
                          hoursPerDay: scenarioHoursPerDay || "8",
                          scenario: true,
                        })
                      }
                    >
                      Run Scenario
                    </Button>
                    {activeScenario && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={loading}
                        onClick={() => {
                          setScenarioDeadline("");
                          setScenarioHoursPerDay("8");
                          load(selectedId);
                        }}
                      >
                        Reset
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-3 xl:grid-cols-3">
              {/* Critical tasks */}
              <Card className="xl:col-span-2">
                <CardHeader>
                  <div>
                    <CardTitle>Critical Chain Tasks</CardTitle>
                    <CardDescription>
                      Criticality Index = fraction of Monte Carlo runs where task
                      is on the critical chain.
                    </CardDescription>
                  </div>
                  <Badge variant="default">
                    {topCritical.length} critical tasks
                  </Badge>
                </CardHeader>
                <CardContent>
                  {topCritical.length === 0 ? (
                    <p className="py-6 text-center text-[12px] text-text-muted">
                      No critical tasks identified.
                    </p>
                  ) : (
                    <ResponsiveContainer width="100%" height={200}>
                      <BarChart
                        data={criticalChartData}
                        layout="vertical"
                        margin={{ top: 0, right: 16, bottom: 0, left: 8 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis
                          type="number"
                          domain={[0, 100]}
                          tick={{ fontSize: 10 }}
                          tickFormatter={(v) => `${v}%`}
                        />
                        <YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={56} />
                        <Tooltip formatter={(v) => [`${v}%`, "Criticality"]} />
                        <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                          {criticalChartData.map((entry, idx) => (
                            <Cell
                              key={idx}
                              fill={
                                entry.value > 60
                                  ? "var(--danger)"
                                  : entry.value > 30
                                    ? "var(--warning)"
                                    : "var(--accent)"
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              {/* Milestone risks */}
              <Card>
                <CardHeader>
                  <CardTitle>Milestone Risk</CardTitle>
                </CardHeader>
                <div className="divide-y divide-border">
                  {forecast.milestoneRisks.length === 0 ? (
                    <p className="px-4 py-6 text-center text-[12px] text-text-muted">
                      No milestones set.
                    </p>
                  ) : (
                    forecast.milestoneRisks.map((ms) => (
                      <div
                        key={ms.milestoneId}
                        className="flex items-center justify-between gap-3 px-4 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-medium text-text-primary">
                            {ms.title}
                          </p>
                          <p className="text-[11px] text-text-muted">
                            Due: {formatDate(ms.dueDate)}
                          </p>
                        </div>
                        <RiskBadge prob={ms.missProb} />
                      </div>
                    ))
                  )}
                </div>
              </Card>
            </div>

            {/* Drift + Calibration */}
            <div className="grid gap-3 xl:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Drift Detection (CUSUM)</CardTitle>
                  <Badge
                    variant={
                      forecast.driftStatus.status === "warning"
                        ? "danger"
                        : forecast.driftStatus.status === "ok"
                          ? "success"
                          : "default"
                    }
                  >
                    {forecast.driftStatus.status === "warning"
                      ? "Drift detected"
                      : forecast.driftStatus.status === "ok"
                        ? "Stable"
                        : "Insufficient data"}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-text-muted">CUSUM signal</span>
                    <span className="font-mono text-text-primary">
                      {forecast.driftStatus.signal.toFixed(2)} /{" "}
                      {forecast.driftStatus.threshold}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-text-muted">Sample count</span>
                    <span className="font-mono text-text-primary">
                      {forecast.driftStatus.sampleCount}
                    </span>
                  </div>
                  {forecast.driftStatus.suggestedAction && (
                    <p className="text-[11px] text-warning">
                      {forecast.driftStatus.suggestedAction}
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Developer Calibration</CardTitle>
                  <span className="text-[11px] text-text-muted">
                    Empirical Bayes shrinkage
                  </span>
                </CardHeader>
                <CardContent>
                  {forecast.memberCalibrations.length === 0 ? (
                    <p className="text-[12px] text-text-muted">
                      No member calibrations available.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {forecast.memberCalibrations.map((c) => (
                        <div
                          key={c.userId}
                          className="flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-mono text-[11px] text-text-primary">
                              {c.userId.slice(-8)}
                            </p>
                            <p className="text-[10px] text-text-muted">
                              {c.sampleCount} sample{c.sampleCount !== 1 ? "s" : ""}{" "}
                              {c.isColdStart ? "(cold start)" : ""}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono text-[11px] text-text-primary">
                              bias×{Math.exp(c.mu).toFixed(2)}
                            </p>
                            <p className="font-mono text-[10px] text-text-muted">
                              σ={c.sigma.toFixed(2)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mt-3 text-[10px] text-text-muted">
                    {forecast.dataQuality.note}
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Conformal note */}
            <div className="rounded-lg border border-border bg-surface px-4 py-3 text-[11px] text-text-muted">
              <strong className="text-text-primary">Calibration note:</strong>{" "}
              {forecast.conformalNote}
            </div>
          </>
        )}
      </PageBody>
    </>
  );
}

export default function ForecastPage() {
  return (
    <React.Suspense
      fallback={
        <div className="p-6 text-[12px] text-text-muted">
          Loading Delivery Forecast…
        </div>
      }
    >
      <ForecastContent />
    </React.Suspense>
  );
}
