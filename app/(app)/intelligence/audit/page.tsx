"use client";

import * as React from "react";
import { AlertTriangle, Check, ChevronDown, Clock3, Copy, Play, ShieldCheck } from "lucide-react";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { apiRequest } from "@/lib/client-api";
import type { AuditCheckStatus, AuditFinding, RepositoryAuditReport } from "@/lib/repository-audit";

type Repository = {
  fullName: string;
  description: string | null;
  visibility: "public" | "private";
  language: string | null;
  defaultBranch: string;
  htmlUrl: string;
};
type GitHubResponse = {
  status: "connected" | "not_connected" | "reauthorize" | "error";
  data?: { repositories: Repository[] };
};
type AuditResult = {
  id: string;
  createdAt: string;
  report: RepositoryAuditReport;
  aiExplanation: string | null;
  aiStatus: "available" | "unavailable";
};

function statusVariant(status: AuditCheckStatus) {
  if (status === "passed") return "success" as const;
  if (status === "failed") return "danger" as const;
  if (status === "not_checked") return "default" as const;
  return "warning" as const;
}

function Severity({ value }: { value: AuditFinding["severity"] }) {
  const variant = value === "critical" || value === "high" ? "danger" : value === "medium" ? "warning" : "default";
  return <Badge variant={variant}>{value}</Badge>;
}

export default function RepositoryAuditPage() {
  const [repositories, setRepositories] = React.useState<Repository[]>([]);
  const [selectedRepository, setSelectedRepository] = React.useState("");
  const [githubState, setGithubState] = React.useState("loading");
  const [audit, setAudit] = React.useState<AuditResult | null>(null);
  const [history, setHistory] = React.useState<AuditResult[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [copyStatus, setCopyStatus] = React.useState("");

  React.useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<GitHubResponse>("/api/github", { cache: "no-store" }),
      apiRequest<{ reports: AuditResult[] }>("/api/repository-audit", { cache: "no-store" }),
    ]).then(([github, reportHistory]) => {
      if (!active) return;
      setGithubState(github.status);
      const available = github.status === "connected" ? github.data?.repositories ?? [] : [];
      setRepositories(available);
      setSelectedRepository((current) => current || available[0]?.fullName || "");
      setHistory(reportHistory.reports);
    }).catch((cause: unknown) => {
      if (!active) return;
      setGithubState("error");
      setError(cause instanceof Error ? cause.message : "Unable to load GitHub repositories");
    });
    return () => { active = false; };
  }, []);

  async function runAudit() {
    if (!selectedRepository) return;
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<Omit<AuditResult, "createdAt"> & { createdAt: string }>("/api/repository-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repository: selectedRepository }),
      });
      setAudit(result);
      setHistory((current) => [result, ...current.filter((item) => item.id !== result.id)].slice(0, 10));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Repository audit failed");
    } finally {
      setLoading(false);
    }
  }

  const selected = repositories.find((repository) => repository.fullName === selectedRepository);
  const result = audit;
  const summaryChecks = result?.report.categories.flatMap((category) => category.checks.map((check) => ({ category: category.label, ...check }))) ?? [];
  const summaryGroups = [
    { label: "Passed", items: summaryChecks.filter((check) => check.status === "passed").slice(0, 5), tone: "text-success" },
    { label: "Warnings and failed", items: summaryChecks.filter((check) => check.status === "warning" || check.status === "failed").slice(0, 5), tone: "text-warning" },
    { label: "Not checked", items: summaryChecks.filter((check) => check.status === "not_checked").slice(0, 5), tone: "text-text-muted" },
  ];
  const auditSummary = React.useMemo(() => {
    if (!result) return "";
    const report = result.report;
    const checks = report.categories.flatMap((category) => category.checks.map((check) => ({ category: category.label, ...check })));
    const passed = checks.filter((check) => check.status === "passed");
    const concerns = checks.filter((check) => check.status === "warning" || check.status === "failed");
    const unchecked = checks.filter((check) => check.status === "not_checked");
    const importantFindings = report.findings.filter((finding) => finding.severity === "critical" || finding.severity === "high" || finding.severity === "medium");
    const recommendation = report.verdict === "Ready for Deployment"
      ? "Ready for deployment"
      : report.verdict === "Ready After Improvements"
        ? "Ready after improvements"
        : "Not recommended for deployment until the unchecked items and blocking findings are reviewed";
    const lines = [
      `AUDIT SUMMARY — ${report.repository.fullName}`,
      `Score: ${report.score}/100`,
      `Deployment status: ${report.verdict}`,
      `Final recommendation: ${recommendation}`,
      `Checked: ${new Date(report.checkedAt).toLocaleString()}`,
      `Scope: ${report.scope.filesInspected} of ${report.scope.repositoryFiles} files inspected; ${report.scope.secretFilesSkipped} credential-like file paths skipped without reading contents.`,
      "",
      `Passed checks (${passed.length}):`,
      ...(passed.length ? passed.map((check) => `- ${check.category}: ${check.label}`) : ["- None recorded"]),
      "",
      `Warnings and failed checks (${concerns.length}):`,
      ...(concerns.length ? concerns.map((check) => `- ${check.status.toUpperCase()} — ${check.category}: ${check.label}`) : ["- None recorded"]),
      "",
      `Unchecked (${unchecked.length}):`,
      ...(unchecked.length ? unchecked.map((check) => `- ${check.category}: ${check.label}`) : ["- None"]),
      "",
      "Important findings:",
      ...(importantFindings.length ? importantFindings.map((finding) => `- ${finding.severity.toUpperCase()} — ${finding.title}${finding.filePath ? ` (${finding.filePath}${finding.line ? `:${finding.line}` : ""})` : ""}: ${finding.evidence} Fix: ${finding.recommendation}`) : ["- No medium-or-higher findings recorded"]),
      "",
      "Build and test execution: Not run; repository code was not executed. Do not interpret command/configuration presence as a successful build or test.",
      `AI explanation: ${result.aiStatus === "available" && result.aiExplanation ? result.aiExplanation : "Unavailable. This summary is derived from the static checks and their recorded evidence."}`,
      "",
      "Automated static checks do not guarantee the absence of bugs or vulnerabilities.",
    ];
    return lines.join("\n");
  }, [result]);

  async function copyAuditSummary() {
    try {
      await navigator.clipboard.writeText(auditSummary);
      setCopyStatus("Audit summary copied.");
    } catch {
      setCopyStatus("Clipboard access was denied. Select and copy the summary text manually.");
    }
    window.setTimeout(() => setCopyStatus(""), 3500);
  }

  return (
    <>
      <PageHeader
        title="Repo Deployment Audit"
        description="Read-only repository checks with evidence, weighted scoring, and deployment guidance."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="GitHub repository"
              value={selectedRepository}
              onChange={(event) => setSelectedRepository(event.target.value)}
              disabled={!repositories.length || loading}
              className="h-8 max-w-[280px] rounded-md border border-border bg-surface px-2 text-[12px] text-text-primary"
            >
              {!repositories.length && <option value="">No authorized repositories</option>}
              {repositories.map((repository) => (
                <option key={repository.fullName} value={repository.fullName}>{repository.fullName}</option>
              ))}
            </select>
            <Button variant="primary" size="sm" onClick={() => void runAudit()} disabled={!selectedRepository || loading}>
              {loading ? <Spinner className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {loading ? "Auditing…" : "Run audit"}
            </Button>
          </div>
        }
      />

      <PageBody className="flex flex-col gap-4">
        {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger-subtle px-3 py-2 text-[12px] text-danger">{error}</p>}
        {githubState === "not_connected" || githubState === "reauthorize" ? (
          <Card><EmptyState title="Connect GitHub to continue" description="Repository audits use the repositories available to your authenticated GitHub account." /></Card>
        ) : githubState === "loading" ? (
          <Card className="p-6 text-center text-[12px] text-text-muted"><Spinner className="mx-auto h-5 w-5" />Loading authorized repositories…</Card>
        ) : !repositories.length ? (
          <Card><EmptyState title="No authorized repositories" description="Connect a GitHub account with access to at least one repository." /></Card>
        ) : !result ? (
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 text-accent" />
              <div>
                <p className="text-[14px] font-medium text-text-primary">Choose a repository to inspect</p>
                <p className="mt-1 text-[12px] text-text-secondary">The audit reads repository metadata and a bounded set of source/configuration files. It never runs repository code or reads real environment files.</p>
                {selected && <p className="mt-3 text-[12px] text-text-muted">{selected.description || "No description"} · {selected.language || "Language not specified"} · {selected.defaultBranch}</p>}
              </div>
            </div>
          </Card>
        ) : (
          <>
            <div className="order-1 grid gap-3 lg:grid-cols-[minmax(0,1fr)_2fr]">
              <Card className="flex items-center gap-5 p-5">
                <div className="flex h-24 w-24 shrink-0 flex-col items-center justify-center rounded-full border-4 border-accent">
                  <span className="text-[26px] font-semibold text-text-primary">{result.report.score}</span>
                  <span className="text-[10px] text-text-muted">/ 100</span>
                </div>
                <div className="min-w-0">
                  <Badge variant={result.report.verdict === "Ready for Deployment" ? "success" : result.report.verdict === "Not Ready for Deployment" ? "danger" : "warning"}>{result.report.verdict}</Badge>
                  <a href={result.report.repository.url} target="_blank" rel="noreferrer" className="mt-2 block truncate text-[13px] font-medium text-accent hover:underline">{result.report.repository.fullName}</a>
                  <p className="mt-1 text-[11px] text-text-muted">{result.report.repository.visibility} · {result.report.repository.language || "Language not specified"} · {result.report.repository.defaultBranch}</p>
                  <p className="mt-2 inline-flex items-center gap-1 text-[10px] text-text-muted"><Clock3 className="h-3 w-3" />{new Date(result.report.checkedAt).toLocaleString()}</p>
                </div>
              </Card>
              <Card className="p-4">
                <p className="mb-2 text-[12px] font-medium text-text-primary">Audit scope</p>
                <p className="text-[11px] text-text-secondary">Inspected {result.report.scope.filesInspected} of {result.report.scope.repositoryFiles} repository files. {result.report.scope.secretFilesSkipped} credential-like file paths were skipped without reading their contents.</p>
                <p className="mt-2 text-[11px] text-warning">{result.report.scope.limitation}</p>
                {result.aiStatus === "unavailable" && <p className="mt-2 text-[11px] text-warning">AI explanation service is unavailable; the score and static findings are still shown.</p>}
              </Card>
            </div>

            <Card className="order-5 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-[14px] font-semibold text-text-primary">Audit Summary</p>
                  <p className="mt-1 text-[11px] text-text-secondary">Evidence-based overview for this scan. Unchecked items are shown separately.</p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => void copyAuditSummary()}><Copy className="h-3 w-3" />Copy Audit Summary</Button>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="rounded-md border border-border p-3">
                  <p className="text-[10px] uppercase tracking-wide text-text-muted">Final recommendation</p>
                  <p className="mt-1 text-[13px] font-medium text-text-primary">{result.report.verdict === "Ready for Deployment" ? "Ready for deployment" : result.report.verdict === "Ready After Improvements" ? "Ready after improvements" : "Not recommended for deployment until review is complete"}</p>
                  <p className="mt-1 text-[11px] text-text-secondary">{result.report.score}/100 · {result.report.verdict}</p>
                </div>
                <div className="rounded-md border border-border p-3">
                  <p className="text-[10px] uppercase tracking-wide text-text-muted">Build, tests & configuration</p>
                  <p className="mt-1 text-[11px] text-text-secondary">Static checks identify configured commands and files only. Build and test commands were not executed; unchecked checks do not count as passing.</p>
                </div>
              </div>
              {result.aiExplanation ? <p className="mt-3 whitespace-pre-wrap text-[12px] leading-relaxed text-text-secondary">{result.aiExplanation}</p> : <p className="mt-3 text-[12px] leading-relaxed text-text-secondary">The local AI explanation service is unavailable. Summary details below are generated from the recorded scanner checks and findings.</p>}
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                {summaryGroups.map((group) => (
                  <div key={group.label} className="rounded-md border border-border p-3">
                    <p className={`text-[10px] font-medium uppercase tracking-wide ${group.tone}`}>{group.label} ({summaryChecks.filter((check) => group.label === "Passed" ? check.status === "passed" : group.label === "Not checked" ? check.status === "not_checked" : check.status === "warning" || check.status === "failed").length})</p>
                    {group.items.length ? <ul className="mt-2 space-y-1">{group.items.map((item) => <li key={item.id} className="text-[10px] text-text-secondary">{item.category}: {item.label}</li>)}</ul> : <p className="mt-2 text-[10px] text-text-muted">None</p>}
                  </div>
                ))}
              </div>
              {result.report.findings.some((finding) => finding.id.startsWith("security-") || finding.id.startsWith("dependency-")) && (
                <div className="mt-3 rounded-md border border-warning/30 bg-warning/5 p-3">
                  <p className="text-[11px] font-medium text-text-primary">Security and dependency findings</p>
                  <ul className="mt-1 space-y-1">{result.report.findings.filter((finding) => finding.id.startsWith("security-") || finding.id.startsWith("dependency-")).slice(0, 6).map((finding) => <li key={finding.id} className="text-[10px] text-text-secondary">{finding.severity.toUpperCase()} — {finding.title}: {finding.evidence}</li>)}</ul>
                </div>
              )}
              <details className="mt-3 rounded-md border border-border p-3">
                <summary className="cursor-pointer text-[11px] font-medium text-text-primary">View complete copyable summary</summary>
                <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed text-text-secondary">{auditSummary}</pre>
              </details>
              {copyStatus && <p role="status" className="mt-2 text-[11px] text-text-muted">{copyStatus}</p>}
            </Card>

            <Card className="order-3 p-4">
              <p className="mb-3 text-[13px] font-medium text-text-primary">Category scores</p>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {result.report.categories.map((category) => (
                  <details key={category.id} className="rounded-md border border-border p-3">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[12px]">
                      <span className="font-medium text-text-primary">{category.label}</span>
                      <span className="flex items-center gap-2"><span className="font-mono text-text-secondary">{category.score}/{category.maxScore}</span><Badge variant={statusVariant(category.status)}>{category.status.replace("_", " ")}</Badge><ChevronDown className="h-3 w-3 text-text-muted" /></span>
                    </summary>
                    <div className="mt-3 space-y-2 border-t border-border pt-2">
                      {category.checks.map((check) => (
                        <div key={check.id} className="flex items-start justify-between gap-2 text-[10px] text-text-secondary">
                          <span>{check.label}</span><Badge variant={statusVariant(check.status)}>{check.status.replace("_", " ")}</Badge>
                        </div>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            </Card>

            <Card className="order-4 p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-text-primary">Findings ({result.report.findings.length})</p>
                <p className="text-[10px] text-text-muted">Static evidence can indicate risk; manual review is still required.</p>
              </div>
              {result.report.findings.length === 0 ? (
                <div className="flex items-center gap-2 rounded-md border border-success/20 bg-success/5 p-3 text-[12px] text-text-secondary"><Check className="h-4 w-4 text-success" />No findings were detected in the checks that ran.</div>
              ) : (
                <div className="space-y-2">
                  {result.report.findings.map((finding) => (
                    <details key={finding.id} className="rounded-md border border-border p-3">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2 text-[12px] font-medium text-text-primary"><AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" /><span className="truncate">{finding.title}</span></span>
                        <Severity value={finding.severity} />
                      </summary>
                      <p className="mt-2 text-[11px] text-text-secondary">{finding.evidence}</p>
                      {(finding.filePath || finding.line) && <p className="mt-1 font-mono text-[10px] text-text-muted">{finding.filePath}{finding.line ? `:${finding.line}` : ""}</p>}
                      <p className="mt-2 text-[11px] text-accent">Suggested fix: {finding.recommendation}</p>
                    </details>
                  ))}
                </div>
              )}
            </Card>
          </>
        )}

        {history.length > 0 && (
          <Card className="order-6 p-4">
            <p className="mb-2 text-[12px] font-medium text-text-primary">Recent audits</p>
            <div className="flex flex-wrap gap-2">
              {history.map((item) => (
                <Button key={item.id} size="xs" variant={audit?.id === item.id ? "secondary" : "ghost"} onClick={() => setAudit(item)}>
                  {item.report.repository.fullName} · {item.report.score}/100
                </Button>
              ))}
            </div>
          </Card>
        )}
      </PageBody>
    </>
  );
}
