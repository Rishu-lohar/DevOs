export const REPOSITORY_AUDIT_WEIGHTS = {
  codeQuality: 15,
  runtimeRisks: 15,
  security: 20,
  dependencies: 10,
  configuration: 10,
  buildAndTests: 15,
  performance: 5,
  deployment: 5,
  documentation: 5,
} as const;

export type AuditFindingSeverity = "critical" | "high" | "medium" | "low" | "info";
export type AuditCheckStatus = "passed" | "warning" | "failed" | "not_checked";

export type AuditFinding = {
  id: string;
  title: string;
  severity: AuditFindingSeverity;
  status: Exclude<AuditCheckStatus, "passed" | "not_checked">;
  evidence: string;
  filePath?: string;
  line?: number;
  recommendation: string;
};

export type AuditCheck = {
  id: string;
  label: string;
  status: AuditCheckStatus;
  points: number;
  maxPoints: number;
  findingIds: string[];
};

export type AuditCategory = {
  id: keyof typeof REPOSITORY_AUDIT_WEIGHTS;
  label: string;
  score: number;
  maxScore: number;
  status: AuditCheckStatus;
  checks: AuditCheck[];
};

export type RepositoryAuditReport = {
  repository: {
    fullName: string;
    description: string | null;
    visibility: "public" | "private";
    language: string | null;
    defaultBranch: string;
    url: string;
  };
  score: number;
  maxScore: 100;
  verdict: "Ready for Deployment" | "Ready After Improvements" | "Not Ready for Deployment" | "Audit Incomplete";
  categories: AuditCategory[];
  findings: AuditFinding[];
  checkedAt: string;
  scope: {
    filesInspected: number;
    repositoryFiles: number;
    truncated: boolean;
    secretFilesSkipped: number;
    executionPerformed: false;
    limitation: string;
  };
};

export type AuditSourceFile = { path: string; content: string; size: number };
export type AuditRepositorySnapshot = {
  fullName: string;
  description: string | null;
  visibility: "public" | "private";
  language: string | null;
  defaultBranch: string;
  url: string;
  files: AuditSourceFile[];
  repositoryFileCount: number;
  truncated: boolean;
  sensitiveFilesSkipped: string[];
};

export type DependencyVulnerability = {
  id: string;
  packageName: string;
  version: string;
  summary: string;
  severity: string;
  filePath?: string;
};
export type DependencyScanStatus = "passed" | "warning" | "not_checked";

const categoryLabels: Record<keyof typeof REPOSITORY_AUDIT_WEIGHTS, string> = {
  codeQuality: "Code Quality",
  runtimeRisks: "Bugs & Runtime Risks",
  security: "Security",
  dependencies: "Dependencies",
  configuration: "Configuration",
  buildAndTests: "Build & Tests",
  performance: "Performance",
  deployment: "Deployment Configuration",
  documentation: "Documentation",
};

const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock",
  "poetry.lock", "pdm.lock", "uv.lock", "pipfile.lock", "go.sum", "cargo.lock",
]);
const MANIFESTS = new Set([
  "package.json", "requirements.txt", "pyproject.toml", "pipfile", "go.mod",
  "cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "gemfile", "composer.json",
]);
const SOURCE_EXTENSION = /\.(c|cc|cpp|cs|css|go|h|html|java|js|jsx|mjs|cjs|kt|php|py|rb|rs|sh|sql|svelte|swift|tf|toml|ts|tsx|vue|xml|yaml|yml)$/i;
const SECRET_PATTERNS: Array<{ id: string; pattern: RegExp; label: string }> = [
  { id: "private-key", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, label: "private key material pattern" },
  { id: "github-token", pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, label: "GitHub token pattern" },
  { id: "aws-access-key", pattern: /\bAKIA[0-9A-Z]{16}\b/g, label: "AWS access key pattern" },
  { id: "generic-secret", pattern: /\b(?:api[_-]?key|client[_-]?secret|password|secret[_-]?key)\b\s*[:=]\s*["'][^"'\s]{12,}["']/gi, label: "hard-coded credential pattern" },
];

function lineOf(content: string, index: number) {
  return content.slice(0, index).split("\n").length;
}

function finding(
  id: string,
  title: string,
  severity: AuditFindingSeverity,
  evidence: string,
  recommendation: string,
  filePath?: string,
  line?: number,
): AuditFinding {
  return {
    id,
    title,
    severity,
    status: severity === "critical" || severity === "high" ? "failed" : "warning",
    evidence,
    ...(filePath ? { filePath } : {}),
    ...(line ? { line } : {}),
    recommendation,
  };
}

function parsePackageJson(files: AuditSourceFile[]) {
  const file = files.find((item) => item.path.toLowerCase() === "package.json");
  if (!file) return null;
  try {
    const value: unknown = JSON.parse(file.content);
    if (!value || typeof value !== "object") return null;
    return value as {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      name?: string;
    };
  } catch {
    return null;
  }
}

function addCheck(
  checks: AuditCheck[],
  id: string,
  label: string,
  status: AuditCheckStatus,
  maxPoints: number,
  findingIds: string[] = [],
) {
  const points = status === "passed" ? maxPoints : 0;
  checks.push({ id, label, status, points, maxPoints, findingIds });
}

function category(
  id: keyof typeof REPOSITORY_AUDIT_WEIGHTS,
  checks: AuditCheck[],
): AuditCategory {
  const maxScore = REPOSITORY_AUDIT_WEIGHTS[id];
  const maxCheckPoints = checks.reduce((sum, check) => sum + check.maxPoints, 0);
  const score = maxCheckPoints === 0
    ? 0
    : Math.round(maxScore * checks.reduce((sum, check) => sum + check.points, 0) / maxCheckPoints);
  const status: AuditCheckStatus = checks.length === 0 || checks.every((check) => check.status === "not_checked")
    ? "not_checked"
    : checks.some((check) => check.status === "failed")
      ? "failed"
      : checks.some((check) => check.status === "warning" || check.status === "not_checked")
        ? "warning"
        : "passed";
  return { id, label: categoryLabels[id], score, maxScore, status, checks };
}

function countOccurrences(content: string, pattern: RegExp) {
  return [...content.matchAll(pattern)].length;
}

function collectSourceFindings(files: AuditSourceFile[]) {
  const findings: AuditFinding[] = [];
  for (const file of files) {
    const isSourceFile = SOURCE_EXTENSION.test(file.path);
    if (!isSourceFile && !/\.json$/i.test(file.path)) continue;
    for (const rule of SECRET_PATTERNS) {
      rule.pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = rule.pattern.exec(file.content)) !== null) {
        findings.push(finding(
          `security-${rule.id}-${findings.length}`,
          "Possible exposed credential",
          rule.id === "private-key" ? "critical" : "high",
          `A ${rule.label} was detected; the matched value is masked and was not sent to the explanation model.`,
          "Revoke and rotate the credential, then load it from a protected secret store.",
          file.path,
          lineOf(file.content, match.index),
        ));
      }
    }
    if (!isSourceFile) continue;
    for (const [id, pattern, title, recommendation] of [
      ["eval", /\beval\s*\(/g, "Dynamic code evaluation", "Avoid evaluating dynamic strings; use a constrained parser or explicit dispatch."],
      ["tls", /NODE_TLS_REJECT_UNAUTHORIZED\s*[:=]\s*["']?0/g, "TLS certificate verification disabled", "Restore certificate verification for production network requests."],
      ["empty-catch", /catch\s*(?:\([^)]*\))?\s*\{\s*\}/g, "Empty error handler", "Handle, log safely, or rethrow the error so failures are observable."],
      ["debug-log", /\bconsole\.log\s*\(/g, "Debug logging in source", "Remove development-only logging or replace it with a redacting production logger."],
    ] as const) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(file.content)) !== null) {
        findings.push(finding(
          `runtime-${id}-${findings.length}`,
          title,
          id === "tls" ? "high" : id === "eval" ? "medium" : "low",
          `Static pattern matched; manual review is needed to confirm impact.`,
          recommendation,
          file.path,
          lineOf(file.content, match.index),
        ));
      }
    }
  }
  return findings.slice(0, 100);
}

function readmeChecks(files: AuditSourceFile[], findings: AuditFinding[]) {
  const readme = files.find((file) => /(^|\/)readme(?:\.md)?$/i.test(file.path));
  const docChecks: AuditCheck[] = [];
  if (!readme || !readme.content.trim()) {
    const item = finding("docs-readme", "README is missing or empty", "medium", "No readable README file was found in the inspected repository files.", "Add setup, usage, configuration, and deployment instructions.");
    findings.push(item);
    addCheck(docChecks, "readme", "README is present", "failed", 2, [item.id]);
    addCheck(docChecks, "setup-docs", "Setup instructions", "not_checked", 1);
    addCheck(docChecks, "deploy-docs", "Deployment instructions", "not_checked", 2);
    return docChecks;
  }
  const text = readme.content.toLowerCase();
  addCheck(docChecks, "readme", "README is present", "passed", 2);
  const setup = /\b(install|installation|getting started|setup|quick start)\b/.test(text);
  if (!setup) findings.push(finding("docs-setup", "Setup instructions are not obvious", "low", "The README does not contain common setup headings or terms.", "Document prerequisites and the steps to install and run the project.", readme.path));
  addCheck(docChecks, "setup-docs", "Setup instructions", setup ? "passed" : "warning", 1, setup ? [] : ["docs-setup"]);
  const deploy = /\b(deploy|deployment|production|hosting)\b/.test(text);
  if (!deploy) findings.push(finding("docs-deploy", "Deployment instructions are not obvious", "low", "The README does not describe a deployment or production process.", "Document how to configure and deploy the application.", readme.path));
  addCheck(docChecks, "deploy-docs", "Deployment instructions", deploy ? "passed" : "warning", 2, deploy ? [] : ["docs-deploy"]);
  return docChecks;
}

export function scoreRepositoryAudit(
  snapshot: AuditRepositorySnapshot,
  vulnerabilities: DependencyVulnerability[] = [],
  checkedAt = new Date().toISOString(),
  dependencyScanStatus: DependencyScanStatus = "passed",
): RepositoryAuditReport {
  const findings = collectSourceFindings(snapshot.files);
  const packageJson = parsePackageJson(snapshot.files);
  const files = snapshot.files;
  const sourceFiles = files.filter((file) => SOURCE_EXTENSION.test(file.path));
  const manifestFiles = files.filter((file) => MANIFESTS.has(file.path.split("/").at(-1)!.toLowerCase()));
  const lockfiles = files.filter((file) => LOCKFILES.has(file.path.split("/").at(-1)!.toLowerCase()));
  const packageDependencies = {
    ...packageJson?.dependencies,
    ...packageJson?.devDependencies,
  };

  const sensitiveFileFindings = snapshot.sensitiveFilesSkipped.length
    ? [finding(
        "security-sensitive-file",
        "Credential-like files are tracked",
        "high",
        `${snapshot.sensitiveFilesSkipped.length} credential-like path(s) are present in the repository tree. Their contents were deliberately not read.`,
        "Remove secrets from repository history, rotate any exposed credentials, and use a secret manager.",
      )]
    : [];
  findings.push(...sensitiveFileFindings);

  const secretFindings = findings.filter((item) => item.id.startsWith("security-") && item.id !== "security-sensitive-file");
  const unsafeFindings = findings.filter((item) => item.id.startsWith("runtime-"));
  const sourceLimitFinding = snapshot.truncated
    ? finding("audit-truncated", "Repository scan was bounded", "medium", `Inspected ${files.length} files out of ${snapshot.repositoryFileCount}; the source scan reached its configured limit.`, "Review the uninspected files or run a deeper audit in a safe isolated environment.")
    : null;
  if (sourceLimitFinding) findings.push(sourceLimitFinding);

  const qualityFindings: AuditFinding[] = [];
  const largeFiles = sourceFiles.filter((file) => file.size > 100_000);
  if (largeFiles.length) {
    qualityFindings.push(finding("quality-large-files", "Large source files need review", "low", `${largeFiles.length} inspected source file(s) exceed 100 KB.`, "Consider splitting oversized modules into focused components.", largeFiles[0]!.path));
    findings.push(...qualityFindings);
  }
  const todoCount = sourceFiles.reduce((sum, file) => sum + countOccurrences(file.content, /\b(?:TODO|FIXME|HACK)\b/g), 0);
  if (todoCount > 0) {
    const item = finding("quality-todos", "Unresolved TODO markers found", "low", `${todoCount} TODO/FIXME/HACK marker(s) were found in inspected source.`, "Review each marker and track unfinished work before release.");
    qualityFindings.push(item);
    findings.push(item);
  }
  const repeatedLines = new Map<string, { count: number; filePath: string }>();
  for (const file of sourceFiles) {
    for (const rawLine of file.content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.length < 60 || line.startsWith("//") || line.startsWith("*") || line.startsWith("#")) continue;
      const current = repeatedLines.get(line) ?? { count: 0, filePath: file.path };
      current.count += 1;
      repeatedLines.set(line, current);
    }
  }
  const duplicateCount = [...repeatedLines.values()].filter((entry) => entry.count > 1).length;
  if (duplicateCount > 0) {
    const item = finding("quality-duplicate-lines", "Repeated source lines may indicate duplication", "low", `${duplicateCount} long source line(s) repeat across inspected files; this heuristic can include legitimate repeated patterns.`, "Review repeated logic and share common behavior where it improves maintainability.", [...repeatedLines.entries()].find(([, entry]) => entry.count > 1)?.[1].filePath);
    qualityFindings.push(item);
    findings.push(item);
  }

  const qualityChecks: AuditCheck[] = [];
  addCheck(qualityChecks, "source-layout", "Source files inspected", sourceFiles.length ? "passed" : "warning", 3);
  addCheck(qualityChecks, "large-files", "Large source files reviewed", largeFiles.length ? "warning" : "passed", 4, qualityFindings.filter((item) => item.id === "quality-large-files").map((item) => item.id));
  addCheck(qualityChecks, "unfinished-markers", "Unresolved work markers", todoCount ? "warning" : "passed", 4, todoCount ? ["quality-todos"] : []);
  addCheck(qualityChecks, "duplicate-lines", "Repeated-line heuristic", duplicateCount ? "warning" : "passed", 4, duplicateCount ? ["quality-duplicate-lines"] : []);

  const runtimeChecks: AuditCheck[] = [];
  addCheck(runtimeChecks, "static-patterns", "Common risky patterns", unsafeFindings.length ? "warning" : "passed", 8, unsafeFindings.map((item) => item.id));
  addCheck(runtimeChecks, "source-bounded", "Source inspection completeness", snapshot.truncated ? "warning" : "passed", 7, sourceLimitFinding ? [sourceLimitFinding.id] : []);

  const securityChecks: AuditCheck[] = [];
  const criticalSecret = secretFindings.some((item) => item.severity === "critical" || item.severity === "high") || sensitiveFileFindings.length > 0;
  addCheck(securityChecks, "credential-patterns", "Credential pattern scan", criticalSecret ? "failed" : "passed", 10, [...secretFindings, ...sensitiveFileFindings].map((item) => item.id));
  addCheck(securityChecks, "unsafe-source", "Insecure source/configuration patterns", unsafeFindings.some((item) => item.severity === "high") ? "failed" : unsafeFindings.length ? "warning" : "passed", 5, unsafeFindings.map((item) => item.id));
  if (vulnerabilities.length) {
    for (const vulnerability of vulnerabilities.slice(0, 30)) {
      findings.push(finding(
        `dependency-${vulnerability.id}-${vulnerability.packageName}`,
        `Known dependency vulnerability: ${vulnerability.packageName}`,
        vulnerability.severity.toLowerCase() === "critical" ? "critical" : vulnerability.severity.toLowerCase() === "high" ? "high" : "medium",
        `${vulnerability.id}: ${vulnerability.summary.slice(0, 240)} (reported version ${vulnerability.version}).`,
        "Upgrade to a version outside the affected range and run the project’s supported dependency checks.",
        vulnerability.filePath ?? "package.json",
      ));
    }
  }
  const vulnerabilityFindings = findings.filter((item) => item.id.startsWith("dependency-"));
  const vulnerabilityStatus = dependencyScanStatus === "not_checked"
    ? "not_checked"
    : vulnerabilityFindings.length
      ? vulnerabilityFindings.some((item) => item.severity === "high" || item.severity === "critical") ? "failed" : "warning"
      : dependencyScanStatus;
  addCheck(securityChecks, "known-vulnerabilities", "Known dependency advisories", vulnerabilityStatus, 5, vulnerabilityFindings.map((item) => item.id));

  const dependencyChecks: AuditCheck[] = [];
  const manifestsPresent = manifestFiles.length > 0;
  addCheck(dependencyChecks, "manifests", "Dependency manifests inspected", manifestsPresent ? "passed" : "not_checked", 3);
  const matchingLock = lockfiles.length > 0;
  if (manifestsPresent && !matchingLock) findings.push(finding("dependency-lockfile", "No recognized lockfile was inspected", "medium", "A dependency manifest exists, but no supported lockfile was found in the inspected files.", "Commit the package manager’s lockfile and use locked installs."));
  addCheck(dependencyChecks, "lockfile", "Lockfile presence", !manifestsPresent ? "not_checked" : matchingLock ? "passed" : "warning", 3, matchingLock || !manifestsPresent ? [] : ["dependency-lockfile"]);
  const packageVersionWarnings = Object.entries(packageDependencies ?? {}).filter(([, version]) => /^(\*|latest|>=|>|x)$/i.test(version));
  if (packageVersionWarnings.length) findings.push(finding("dependency-floating", "Floating dependency versions found", "medium", `${packageVersionWarnings.length} dependency version(s) do not use a bounded version declaration.`, "Use explicit version ranges and review updates through a lockfile."));
  addCheck(dependencyChecks, "version-ranges", "Dependency declarations reviewed", packageJson ? packageVersionWarnings.length ? "warning" : "passed" : "not_checked", 2, packageVersionWarnings.length ? ["dependency-floating"] : []);
  addCheck(dependencyChecks, "advisories", "GitHub Dependabot advisory coverage", dependencyScanStatus === "passed" && vulnerabilities.length === 0 ? "passed" : dependencyScanStatus === "not_checked" ? "not_checked" : "warning", 2, vulnerabilityFindings.map((item) => item.id));

  const configurationChecks: AuditCheck[] = [];
  const envExamples = files.filter((file) => /(^|\/)\.env\.(example|sample|template)$/i.test(file.path));
  const envReferences = new Set<string>();
  for (const file of sourceFiles) {
    for (const match of file.content.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)|os\.getenv\(["']([A-Z][A-Z0-9_]*)["']\)|getenv\(["']([A-Z][A-Z0-9_]*)["']\)/g)) {
      const key = match[1] ?? match[2] ?? match[3];
      if (key) envReferences.add(key);
    }
  }
  const exampleText = envExamples.map((file) => file.content).join("\n");
  const missingExampleVars = [...envReferences].filter((key) => !exampleText.includes(key));
  if (missingExampleVars.length) findings.push(finding("config-env-example", "Environment variables are not documented in an example file", "medium", `${missingExampleVars.length} referenced variable name(s) are absent from readable example files. Variable values were not read.`, "Document required variable names in an example file without adding real values."));
  addCheck(configurationChecks, "env-example", "Required environment variables documented", envReferences.size === 0 ? "not_checked" : missingExampleVars.length ? "warning" : "passed", 5, missingExampleVars.length ? ["config-env-example"] : []);
  const hasConfig = files.some((file) => /(^|\/)(next\.config\.|vercel\.json|dockerfile|compose\.ya?ml|\.github\/workflows\/)/i.test(file.path));
  addCheck(configurationChecks, "runtime-config", "Runtime/build configuration found", hasConfig ? "passed" : "warning", 5);

  const buildChecks: AuditCheck[] = [];
  const buildDefined = Boolean(packageJson?.scripts?.build);
  const testDefined = Boolean(packageJson?.scripts?.test || packageJson?.scripts?.["test:unit"] || packageJson?.scripts?.["test:ci"]);
  addCheck(buildChecks, "build-command", "Build command is defined", buildDefined ? "passed" : "warning", 4);
  addCheck(buildChecks, "test-command", "Test command is defined", testDefined ? "passed" : "warning", 3);
  addCheck(buildChecks, "execution", "Build and test execution", "not_checked", 8);
  findings.push(finding("checks-not-executed", "Repository code was not executed", "medium", "Build and test commands are intentionally not run on the application server because repository code is untrusted and no isolated runner is configured.", "Run these checks in a disposable, resource-limited environment without application credentials."));

  const performanceChecks: AuditCheck[] = [];
  const heavyDeps = Object.keys(packageDependencies ?? {}).filter((name) => ["puppeteer", "playwright", "aws-sdk", "@aws-sdk/client-s3", "electron"].includes(name));
  if (heavyDeps.length) findings.push(finding("performance-heavy-deps", "Large runtime dependency candidates", "low", `Potentially large dependencies were found: ${heavyDeps.slice(0, 5).join(", ")}.`, "Confirm these packages are needed in the production bundle or load them only where required."));
  addCheck(performanceChecks, "large-files", "Large files and dependencies reviewed", heavyDeps.length || largeFiles.length ? "warning" : "passed", 5, [...(heavyDeps.length ? ["performance-heavy-deps"] : []), ...(largeFiles.length ? ["quality-large-files"] : [])]);

  const deploymentChecks: AuditCheck[] = [];
  const hasStart = Boolean(packageJson?.scripts?.start);
  const deploymentConfig = files.some((file) => /(^|\/)(vercel\.json|dockerfile|compose\.ya?ml|procfile|fly\.toml|render\.ya?ml)$/i.test(file.path));
  addCheck(deploymentChecks, "start-command", "Production start command", hasStart ? "passed" : "warning", 2);
  addCheck(deploymentChecks, "hosting-config", "Hosting/container configuration", deploymentConfig ? "passed" : "warning", 2);
  addCheck(deploymentChecks, "secret-values", "Production secret values excluded", !snapshot.sensitiveFilesSkipped.length ? "passed" : "failed", 1, sensitiveFileFindings.map((item) => item.id));

  const docChecks = readmeChecks(files, findings);
  const categories = [
    category("codeQuality", qualityChecks),
    category("runtimeRisks", runtimeChecks),
    category("security", securityChecks),
    category("dependencies", dependencyChecks),
    category("configuration", configurationChecks),
    category("buildAndTests", buildChecks),
    category("performance", performanceChecks),
    category("deployment", deploymentChecks),
    category("documentation", docChecks),
  ];
  const score = categories.reduce((sum, item) => sum + item.score, 0);
  const hasCriticalSecurityFinding = findings.some((item) =>
    (item.id.startsWith("security-") || item.id.startsWith("dependency-")) && (item.severity === "critical" || item.severity === "high"),
  );
  const hasUnchecked = categories.some((item) => item.status === "not_checked" || item.checks.some((check) => check.status === "not_checked"));
  const verdict: RepositoryAuditReport["verdict"] = hasCriticalSecurityFinding
    ? "Not Ready for Deployment"
    : hasUnchecked
      ? "Audit Incomplete"
      : score >= 85
        ? "Ready for Deployment"
        : score >= 65
          ? "Ready After Improvements"
          : "Not Ready for Deployment";

  return {
    repository: {
      fullName: snapshot.fullName,
      description: snapshot.description,
      visibility: snapshot.visibility,
      language: snapshot.language,
      defaultBranch: snapshot.defaultBranch,
      url: snapshot.url,
    },
    score,
    maxScore: 100,
    verdict,
    categories,
    findings: findings.slice(0, 100),
    checkedAt,
    scope: {
      filesInspected: files.length,
      repositoryFiles: snapshot.repositoryFileCount,
      truncated: snapshot.truncated,
      secretFilesSkipped: snapshot.sensitiveFilesSkipped.length,
      executionPerformed: false,
      limitation: "Static read-only inspection only. Repository build/test code was not executed on the application server.",
    },
  };
}

