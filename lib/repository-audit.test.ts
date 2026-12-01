import test from "node:test";
import assert from "node:assert/strict";
import {
  REPOSITORY_AUDIT_WEIGHTS,
  scoreRepositoryAudit,
  type AuditRepositorySnapshot,
} from "./repository-audit";

function makeSnapshot(overrides: Partial<AuditRepositorySnapshot> = {}): AuditRepositorySnapshot {
  return {
    fullName: "example/project",
    description: "A test repository",
    visibility: "public",
    language: "TypeScript",
    defaultBranch: "main",
    url: "https://github.com/example/project",
    files: [
      {
        path: "README.md",
        content: "# Project\n\n## Installation\nRun npm install.\n\n## Deployment\nDeploy to production.",
        size: 78,
      },
      {
        path: "package.json",
        content: JSON.stringify({ name: "project", scripts: { build: "next build", test: "vitest" }, dependencies: { next: "^16.0.0" } }),
        size: 120,
      },
      { path: "package-lock.json", content: "{}", size: 2 },
      { path: "src/app.ts", content: "export const start = () => true;\n", size: 34 },
    ],
    repositoryFileCount: 4,
    truncated: false,
    sensitiveFilesSkipped: [],
    ...overrides,
  };
}

test("weighted category maxima sum to 100", () => {
  assert.equal(Object.values(REPOSITORY_AUDIT_WEIGHTS).reduce((sum, weight) => sum + weight, 0), 100);
});

test("secret findings mask matched values and force a not-ready verdict", () => {
  const token = "ghp_" + "abcdefghijklmnopqrstuvwxyz123456";
  const report = scoreRepositoryAudit(makeSnapshot({
    files: [{ path: "src/config.ts", content: `const accessToken = \"${token}\";`, size: 60 }],
  }), [], "2026-01-01T00:00:00.000Z", "passed");
  const secretFinding = report.findings.find((item) => item.title === "Possible exposed credential");
  assert.ok(secretFinding);
  assert.equal(secretFinding.severity, "high");
  assert.equal(secretFinding.evidence.includes(token), false);
  assert.equal(report.verdict, "Not Ready for Deployment");
});

test("secret findings also scan JSON configuration files", () => {
  const token = "ghp_" + "abcdefghijklmnopqrstuvwxyz123456";
  const report = scoreRepositoryAudit(makeSnapshot({
    files: [{ path: "package.json", content: JSON.stringify({ api_key: token }), size: 70 }],
  }));
  const secretFinding = report.findings.find((item) => item.title === "Possible exposed credential");
  assert.ok(secretFinding);
  assert.equal(secretFinding.filePath, "package.json");
  assert.equal(secretFinding.evidence.includes(token), false);
  assert.equal(report.verdict, "Not Ready for Deployment");
});

test("unavailable Dependabot coverage is explicit and prevents a ready verdict", () => {
  const report = scoreRepositoryAudit(makeSnapshot(), [], "2026-01-01T00:00:00.000Z", "not_checked");
  const coverage = report.categories.find((item) => item.id === "security")?.checks.find((item) => item.id === "known-vulnerabilities");
  assert.equal(coverage?.status, "not_checked");
  assert.equal(report.verdict, "Audit Incomplete");
});

test("repository truncation remains visible in findings and scoring", () => {
  const report = scoreRepositoryAudit(makeSnapshot({ truncated: true, repositoryFileCount: 500 }), [], "2026-01-01T00:00:00.000Z", "passed");
  assert.ok(report.findings.some((item) => item.id === "audit-truncated"));
  assert.equal(report.scope.truncated, true);
});
