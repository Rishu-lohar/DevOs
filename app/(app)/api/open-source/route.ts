import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUser } from "@/lib/auth";
import { getOptionalGitHubAccessToken } from "@/lib/github";

export const runtime = "nodejs";

const GITHUB_API = "https://api.github.com";
const GITHUB_CACHE_TTL_MS = 60_000;
const GITHUB_CACHE_MAX_ENTRIES = 200;
const INVALID_TOKEN_TTL_MS = 60_000;
const AI_BACKEND_URL = process.env.DevHub_AI_BACKEND_URL || "http://127.0.0.1:8001";
const REPOSITORY_NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const searchSchema = z.object({
  query: z.string().trim().max(100).default(""),
  language: z.string().trim().regex(/^[A-Za-z0-9+#.-]{1,30}$/).optional(),
  minStars: z.number().int().min(0).max(10_000_000).default(0),
  topics: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,34}$/)).max(5).default([]),
});
const recommendationResponseSchema = z.object({
  recommendations: z.array(
    z.object({
      fullName: z.string().min(1),
      reason: z.string().trim().min(1).max(500),
    }),
  ).min(1).max(3),
});

type GitHubRepositoryResponse = {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  created_at: string;
  updated_at: string;
  pushed_at: string | null;
  default_branch: string;
  topics: string[];
  homepage: string | null;
  private: boolean;
  license: { name: string; spdx_id: string | null } | null;
};

class GitHubRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAt?: number,
  ) {
    super(code);
  }
}

type GitHubRequestContext = {
  userId: string;
  accessToken: string | null;
};

const githubResponseCache = new Map<
  string,
  { expiresAt: number; response: Promise<unknown> }
>();
const githubRateLimits = new Map<string, number>();
const githubRequestQueues = new Map<string, Promise<void>>();
const invalidGitHubTokens = new Map<string, number>();

function isRepositoryName(value: string) {
  if (!REPOSITORY_NAME_PATTERN.test(value)) return false;
  const [owner, repository] = value.split("/");
  return owner !== "." && owner !== ".." && repository !== "." && repository !== "..";
}

function getRateLimitReset(response: Response) {
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return reset * 1000;

  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Date.now() + seconds * 1000;
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return date;
  }
  return Date.now() + 60_000;
}

function getRateLimitKey(context: GitHubRequestContext) {
  return context.accessToken ? `user:${context.userId}` : "public";
}

function getUsableContext(context: GitHubRequestContext): GitHubRequestContext {
  if (!context.accessToken) return context;
  const tokenHash = createHash("sha256")
    .update(`${context.userId}:${context.accessToken}`)
    .digest("hex");
  const invalidUntil = invalidGitHubTokens.get(tokenHash);
  if (invalidUntil && invalidUntil > Date.now()) {
    return { ...context, accessToken: null };
  }
  if (invalidUntil) invalidGitHubTokens.delete(tokenHash);
  return context;
}

async function withGitHubRequestSlot<T>(
  rateLimitKey: string,
  operation: () => Promise<T>,
) {
  const previous = githubRequestQueues.get(rateLimitKey) ?? Promise.resolve();
  let release!: () => void;
  const slot = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => slot);
  githubRequestQueues.set(rateLimitKey, queued);
  await previous;

  try {
    const resetAt = githubRateLimits.get(rateLimitKey);
    if (resetAt && resetAt > Date.now()) {
      throw new GitHubRequestError(
        429,
        "github_rate_limit",
        resetAt,
      );
    }
    if (resetAt) githubRateLimits.delete(rateLimitKey);
    return await operation();
  } finally {
    release();
    if (githubRequestQueues.get(rateLimitKey) === queued) {
      githubRequestQueues.delete(rateLimitKey);
    }
  }
}

async function githubJson<T>(
  path: string,
  contextInput: GitHubRequestContext,
): Promise<T> {
  const context = getUsableContext(contextInput);
  const rateLimitKey = getRateLimitKey(context);
  const cacheKey = `${rateLimitKey}:${path}`;
  const now = Date.now();
  const cached = githubResponseCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.response as Promise<T>;
  if (cached) githubResponseCache.delete(cacheKey);

  const response = withGitHubRequestSlot(rateLimitKey, async () => {
    const githubResponse = await fetch(`${GITHUB_API}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "DevHub-Open-Source",
        ...(context.accessToken
          ? { Authorization: `Bearer ${context.accessToken}` }
          : {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (githubResponse.status === 401 && context.accessToken) {
      const tokenHash = createHash("sha256")
        .update(`${context.userId}:${context.accessToken}`)
        .digest("hex");
      invalidGitHubTokens.set(tokenHash, Date.now() + INVALID_TOKEN_TTL_MS);
      return githubJson<T>(path, { ...context, accessToken: null });
    }
    if (!githubResponse.ok) {
      const body = await githubResponse.clone().text().catch(() => "");
      let message = body;
      try {
        const payload: unknown = JSON.parse(body);
        if (
          payload &&
          typeof payload === "object" &&
          "message" in payload &&
          typeof payload.message === "string"
        ) {
          message = payload.message;
        }
      } catch {
        // Keep the response body for rate-limit detection when it is not JSON.
      }

      const rateLimited =
        githubResponse.status === 429 ||
        githubResponse.headers.get("x-ratelimit-remaining") === "0" ||
        githubResponse.headers.has("retry-after") ||
        /rate.?limit|abuse detection/i.test(message);
      if (rateLimited) {
        const retryAt = getRateLimitReset(githubResponse);
        githubRateLimits.set(rateLimitKey, retryAt);
        throw new GitHubRequestError(429, "github_rate_limit", retryAt);
      }
      throw new GitHubRequestError(
        githubResponse.status === 404 ? 404 : 502,
        githubResponse.status === 404 ? "not_found" : "github_unavailable",
      );
    }
    return (await githubResponse.json()) as T;
  });
  const entry = {
    expiresAt: now + GITHUB_CACHE_TTL_MS,
    response,
  };
  if (githubResponseCache.size >= GITHUB_CACHE_MAX_ENTRIES) {
    for (const [key, value] of githubResponseCache) {
      if (value.expiresAt <= now || githubResponseCache.size >= GITHUB_CACHE_MAX_ENTRIES - 20) {
        githubResponseCache.delete(key);
      }
    }
  }
  githubResponseCache.set(cacheKey, entry);
  try {
    return await response;
  } catch (error) {
    if (githubResponseCache.get(cacheKey) === entry) {
      githubResponseCache.delete(cacheKey);
    }
    throw error;
  }
}

function mapRepository(repository: GitHubRepositoryResponse) {
  return {
    id: repository.id,
    name: repository.name,
    fullName: repository.full_name,
    htmlUrl: repository.html_url,
    description: repository.description,
    language: repository.language,
    stars: repository.stargazers_count,
    forks: repository.forks_count,
    openIssues: repository.open_issues_count,
    createdAt: repository.created_at,
    updatedAt: repository.updated_at,
    pushedAt: repository.pushed_at,
    defaultBranch: repository.default_branch,
    topics: repository.topics ?? [],
    homepage: repository.homepage,
    license: repository.license?.spdx_id ?? repository.license?.name ?? null,
  };
}

async function searchRepositories(
  filters: z.infer<typeof searchSchema>,
  context: GitHubRequestContext,
) {
  const terms = [
    filters.query || (!filters.language && !filters.topics.length && !filters.minStars ? "stars:>1000" : ""),
    filters.language ? `language:${filters.language}` : "",
    filters.minStars ? `stars:>=${filters.minStars}` : "",
    ...filters.topics.map((topic) => `topic:${topic}`),
  ].filter(Boolean);
  const query = new URLSearchParams({
    q: terms.join(" "),
    sort: "stars",
    order: "desc",
    per_page: "20",
  });
  const result = await githubJson<{
    total_count: number;
    items: GitHubRepositoryResponse[];
  }>(`/search/repositories?${query}`, context);
  return {
    totalCount: result.total_count,
    repositories: result.items
      .filter((repository) => !repository.private)
      .map(mapRepository),
  };
}

async function getRepository(
  fullName: string,
  context: GitHubRequestContext,
) {
  if (!isRepositoryName(fullName)) {
    throw new GitHubRequestError(400, "invalid_repository");
  }
  const [owner, name] = fullName.split("/");
  const repository = await githubJson<GitHubRepositoryResponse>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
    context,
  );
  if (repository.private) throw new GitHubRequestError(404, "not_found");
  return mapRepository(repository);
}

async function getGoodFirstIssues(
  language: string | undefined,
  context: GitHubRequestContext,
) {
  const query = new URLSearchParams({
    q: `is:issue is:open label:"good first issue"${language ? ` language:${language}` : ""}`,
    sort: "updated",
    order: "desc",
    per_page: "30",
  });
  const result = await githubJson<{
    total_count: number;
    items: {
      id: number;
      title: string;
      html_url: string;
      comments: number;
      created_at: string;
      updated_at: string;
      repository_url: string;
      labels: Array<string | { name: string }>;
    }[];
  }>(`/search/issues?${query}`, context);
  return {
    totalCount: result.total_count,
    issues: result.items.map((issue) => ({
      id: issue.id,
      title: issue.title,
      url: issue.html_url,
      repo: issue.repository_url.replace(`${GITHUB_API}/repos/`, ""),
      comments: issue.comments,
      createdAt: issue.created_at,
      updatedAt: issue.updated_at,
      labels: issue.labels.map((label) => (typeof label === "string" ? label : label.name)),
    })),
  };
}

function parseFilters(params: URLSearchParams) {
  const minStars = Number(params.get("minStars") ?? 0);
  const topics = (params.get("topics") ?? "")
    .split(",")
    .map((topic) => topic.trim().toLowerCase())
    .filter(Boolean);
  return searchSchema.safeParse({
    query: params.get("query") ?? "",
    language: params.get("language") || undefined,
    minStars,
    topics,
  });
}

function sourceError(error: unknown) {
  if (error instanceof GitHubRequestError) {
    return NextResponse.json(
      {
        error: error.code,
        ...(error.retryAt ? { retryAt: new Date(error.retryAt).toISOString() } : {}),
      },
      { status: error.status },
    );
  }
  console.error("Open Source request failed:", error);
  return NextResponse.json(
    { error: "github_unavailable" },
    { status: error instanceof Error && error.name === "TimeoutError" ? 504 : 502 },
  );
}

async function authenticate() {
  try {
    const user = await getAuthenticatedPrismaUser();
    return user
      ? { user }
      : {
          response: NextResponse.json(
            { error: "Authentication required" },
            { status: 401 },
          ),
        };
  } catch (error) {
    console.error("Open Source authentication failed:", error instanceof Error ? error.name : "UnknownError");
    return {
      response: NextResponse.json(
        { error: "Authentication could not be verified" },
        { status: 503 },
      ),
    };
  }
}

export async function GET(request: Request) {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  if (!auth.user.supabaseId) {
    return NextResponse.json({ error: "Authentication could not be verified" }, { status: 503 });
  }

  const params = new URL(request.url).searchParams;
  const repository = params.get("repo");
  const repositories = params.get("repos");
  const view = params.get("view");

  try {
    const context: GitHubRequestContext = {
      userId: auth.user.id,
      accessToken: await getOptionalGitHubAccessToken(auth.user.supabaseId),
    };
    if (repository) {
      return NextResponse.json(await getRepository(repository, context), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    if (repositories) {
      const names = [...new Set(repositories.split(",").filter(Boolean))];
      if (names.length > 10 || names.some((name) => !isRepositoryName(name))) {
        return NextResponse.json({ error: "invalid_repositories" }, { status: 400 });
      }
      const results = await Promise.allSettled(
        names.map((name) => getRepository(name, context)),
      );
      const failure = results.find(
        (result) =>
          result.status === "rejected" &&
          (!(result.reason instanceof GitHubRequestError) || result.reason.status !== 404),
      );
      if (failure?.status === "rejected") throw failure.reason;
      const items = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      return NextResponse.json({ repositories: items }, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    if (view === "issues") {
      const language = params.get("language") || undefined;
      if (language && !/^[A-Za-z0-9+#.-]{1,30}$/.test(language)) {
        return NextResponse.json({ error: "invalid_language" }, { status: 400 });
      }
      return NextResponse.json(await getGoodFirstIssues(language, context), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    const filters = parseFilters(params);
    if (!filters.success) {
      return NextResponse.json({ error: "invalid_filters" }, { status: 400 });
    }
    return NextResponse.json(await searchRepositories(filters.data, context), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return sourceError(error);
  }
}

export async function POST(request: Request) {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  if (!auth.user.supabaseId) {
    return NextResponse.json({ error: "Authentication could not be verified" }, { status: 503 });
  }

  const body: unknown = await request.json().catch(() => undefined);
  const requestSchema = z.object({
    goal: z.string().trim().min(1).max(500),
    query: z.string().trim().max(100).default(""),
    language: z.string().trim().regex(/^[A-Za-z0-9+#.-]{1,30}$/).optional(),
    minStars: z.number().int().min(0).max(10_000_000).default(0),
    topics: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,34}$/)).max(5).default([]),
  });
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  let search: Awaited<ReturnType<typeof searchRepositories>>;
  try {
    search = await searchRepositories(parsed.data, {
      userId: auth.user.id,
      accessToken: await getOptionalGitHubAccessToken(auth.user.supabaseId),
    });
  } catch (error) {
    return sourceError(error);
  }
  if (!search.repositories.length) {
    return NextResponse.json({ error: "no_matching_repositories" }, { status: 404 });
  }

  let response: Response;
  try {
    response = await fetch(`${AI_BACKEND_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message:
          `Recommend up to three repositories for this goal: ${parsed.data.goal}. ` +
          "Return only this JSON shape: {\"recommendations\":[{\"fullName\":\"exact candidate fullName\",\"reason\":\"short reason\"}]}. " +
          "The recommendations array must contain objects, never strings. Each fullName must exactly match a candidate. " +
          "Ground reasons only in candidate data. Do not invent repositories, user skills, activity, or metadata.",
        context: JSON.stringify({ repositories: search.repositories.slice(0, 12) }),
        response_format: "json",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    console.error("Open Source recommendation failed:", error instanceof Error ? error.name : "UnknownError");
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return NextResponse.json(
      { error: timedOut ? "local_ai_timeout" : "local_ai_unavailable" },
      { status: timedOut ? 504 : 502 },
    );
  }
  if (!response.ok) {
    console.error("Local repository recommender returned:", response.status);
    return NextResponse.json({ error: "local_ai_unavailable" }, { status: 502 });
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return NextResponse.json({ error: "invalid_ai_response" }, { status: 502 });
  }
  const reply = z.object({ reply: z.string() }).safeParse(payload);
  if (!reply.success) {
    return NextResponse.json({ error: "invalid_ai_response" }, { status: 502 });
  }
  let output: unknown;
  try {
    const fenced = reply.data.reply.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    output = JSON.parse(fenced?.[1] ?? reply.data.reply);
  } catch {
    return NextResponse.json({ error: "invalid_ai_recommendations" }, { status: 502 });
  }
  const recommendations = recommendationResponseSchema.safeParse(output);
  if (!recommendations.success) {
    return NextResponse.json({ error: "invalid_ai_recommendations" }, { status: 502 });
  }
  const candidates = new Map(
    search.repositories.map((repository) => [repository.fullName, repository]),
  );
  const seen = new Set<string>();
  const selected = recommendations.data.recommendations.flatMap((recommendation) => {
    const repository = candidates.get(recommendation.fullName);
    if (!repository || seen.has(repository.fullName)) return [];
    seen.add(repository.fullName);
    const metadata = [
      repository.language ? `language ${repository.language}` : null,
      repository.topics.length ? `topics ${repository.topics.slice(0, 4).join(", ")}` : null,
      `${repository.stars.toLocaleString()} GitHub stars`,
      repository.description ? `description: ${repository.description}` : null,
    ].filter(Boolean);
    return [{
      repository,
      reason: `Selected by local Ollama/Qwen3 for your goal. GitHub metadata: ${metadata.join("; ")}.`,
    }];
  });
  if (!selected.length) {
    return NextResponse.json({ error: "invalid_ai_recommendations" }, { status: 502 });
  }
  return NextResponse.json(
    { source: "ollama", recommendations: selected },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
