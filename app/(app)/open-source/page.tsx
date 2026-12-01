"use client";

import * as React from "react";
import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Lightbulb,
  Star,
  TrendingUp,
} from "lucide-react";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FilterMenu, SearchField } from "@/components/domain/filters";
import { LanguageDot, StatCard } from "@/components/domain/primitives";
import { formatNumber } from "@/lib/utils";

type Repository = {
  id: number;
  name: string;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  createdAt: string;
  updatedAt: string;
  pushedAt: string | null;
  defaultBranch: string;
  topics: string[];
  homepage: string | null;
  license: string | null;
};

type Issue = {
  id: number;
  title: string;
  url: string;
  repo: string;
  comments: number;
  createdAt: string;
  updatedAt: string;
  labels: string[];
};

type Recommendation = {
  repository: Repository;
  reason: string;
};

type ApiFailure = {
  error?: string;
};

const languageOptions = [
  { value: "all", label: "All languages" },
  { value: "TypeScript", label: "TypeScript" },
  { value: "JavaScript", label: "JavaScript" },
  { value: "Python", label: "Python" },
  { value: "Go", label: "Go" },
  { value: "Rust", label: "Rust" },
  { value: "Java", label: "Java" },
  { value: "C++", label: "C++" },
  { value: "C#", label: "C#" },
  { value: "CSS", label: "CSS" },
];

const starOptions = [
  { value: "0", label: "Any stars" },
  { value: "1000", label: "1k+ stars" },
  { value: "10000", label: "10k+ stars" },
  { value: "50000", label: "50k+ stars" },
  { value: "100000", label: "100k+ stars" },
];

const BOOKMARK_STORAGE_KEY = "devos-open-source-bookmarks";
const LEGACY_BOOKMARK_STORAGE_KEY = "devhub-open-source-bookmarks";

function errorText(code: string | undefined) {
  switch (code) {
    case "github_rate_limit":
      return "GitHub's public API rate limit was reached. Wait a little and retry.";
    case "local_ai_unavailable":
      return "Local Ollama/Qwen3 is unavailable. Start the configured AI agent and retry.";
    case "local_ai_timeout":
      return "Local Ollama/Qwen3 did not respond before the request timed out. Retry when the model is ready.";
    case "invalid_ai_recommendations":
      return "The local model returned recommendations that could not be verified against GitHub.";
    case "invalid_ai_response":
      return "Local Ollama/Qwen3 returned a response that was not valid JSON.";
    case "no_matching_repositories":
      return "GitHub returned no repositories for the current search and filters.";
    case "github_unavailable":
      return "GitHub's public API is temporarily unavailable. Please retry.";
    default:
      return "Live GitHub data is temporarily unavailable. Please retry.";
  }
}

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleDateString();
}

function safeExternalUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function isRepositoryName(value: string) {
  const [owner, repository, extra] = value.split("/");
  const validPart = (part: string | undefined) =>
    Boolean(part && part !== "." && part !== ".." && /^[A-Za-z0-9_.-]+$/.test(part));
  return !extra && validPart(owner) && validPart(repository);
}

export default function OpenSourcePage() {
  const [query, setQuery] = React.useState("");
  const [language, setLanguage] = React.useState("all");
  const [minimumStars, setMinimumStars] = React.useState("0");
  const [topicsInput, setTopicsInput] = React.useState("");
  const [tab, setTab] = React.useState("trending");
  const [repositories, setRepositories] = React.useState<Repository[]>([]);
  const [repositoryCount, setRepositoryCount] = React.useState(0);
  const [issues, setIssues] = React.useState<Issue[]>([]);
  const [issueCount, setIssueCount] = React.useState<number | null>(null);
  const [repositoryCache, setRepositoryCache] = React.useState<Record<string, Repository>>({});
  const [bookmarks, setBookmarks] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [issueLoading, setIssueLoading] = React.useState(true);
  const [sourceError, setSourceError] = React.useState<string | null>(null);
  const [issueError, setIssueError] = React.useState<string | null>(null);
  const [bookmarkError, setBookmarkError] = React.useState<string | null>(null);
  const [recommendations, setRecommendations] = React.useState<Recommendation[]>([]);
  const [recommendationError, setRecommendationError] = React.useState<string | null>(null);
  const [recommendationLoading, setRecommendationLoading] = React.useState(false);
  const [selectedRepository, setSelectedRepository] = React.useState<Repository | null>(null);
  const [detail, setDetail] = React.useState<Repository | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const savedValue =
          localStorage.getItem(BOOKMARK_STORAGE_KEY) ??
          localStorage.getItem(LEGACY_BOOKMARK_STORAGE_KEY) ??
          "[]";
        const saved = JSON.parse(savedValue);
        if (Array.isArray(saved)) {
          setBookmarks(
            [...new Set(saved.filter((name): name is string =>
              typeof name === "string" && isRepositoryName(name),
            ))].slice(0, 10),
          );
          if (!localStorage.getItem(BOOKMARK_STORAGE_KEY)) {
            localStorage.setItem(BOOKMARK_STORAGE_KEY, JSON.stringify(saved));
          }
        }
      } catch {
        setBookmarkError("Saved bookmarks could not be read from this browser.");
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const loadRepositories = React.useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setSourceError(null);
    const params = new URLSearchParams({
      query,
      minStars: minimumStars,
    });
    if (language !== "all") params.set("language", language);
    const topics = topicsInput
      .split(",")
      .map((topic) => topic.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 5);
    if (topics.length) params.set("topics", topics.join(","));
    try {
      const response = await fetch(`/api/open-source?${params}`, {
        cache: "no-store",
        signal,
      });
      const payload = (await response.json()) as
        | { repositories: Repository[]; totalCount: number }
        | ApiFailure;
      if (!response.ok || !("repositories" in payload)) {
        setSourceError(errorText("error" in payload ? payload.error : undefined));
        return;
      }
      setRepositories(payload.repositories);
      setRepositoryCount(payload.totalCount);
      setRepositoryCache((current) => ({
        ...current,
        ...Object.fromEntries(payload.repositories.map((repo) => [repo.fullName, repo])),
      }));
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setSourceError(errorText(undefined));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [language, minimumStars, query, topicsInput]);

  React.useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => void loadRepositories(controller.signal), 350);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [loadRepositories]);

  React.useEffect(() => {
    const loadIssues = async () => {
      setIssueLoading(true);
      setIssueError(null);
      try {
        const params = new URLSearchParams({ view: "issues" });
        if (language !== "all") params.set("language", language);
        const response = await fetch(`/api/open-source?${params}`, { cache: "no-store" });
        const payload = (await response.json()) as
          | { issues: Issue[]; totalCount: number }
          | ApiFailure;
        if (!response.ok || !("issues" in payload)) {
          setIssueError(errorText("error" in payload ? payload.error : undefined));
          return;
        }
        setIssues(payload.issues);
        setIssueCount(payload.totalCount);
      } catch {
        setIssueError(errorText(undefined));
      } finally {
        setIssueLoading(false);
      }
    };
    void loadIssues();
  }, [language]);

  React.useEffect(() => {
    const missing = bookmarks.filter((name) => !repositoryCache[name]);
    if (tab !== "bookmarks" || missing.length === 0) return;
    const loadSaved = async () => {
      try {
        const response = await fetch(
          `/api/open-source?repos=${encodeURIComponent(missing.join(","))}`,
          { cache: "no-store" },
        );
        const payload = (await response.json()) as { repositories?: Repository[] } & ApiFailure;
        const saved = payload.repositories;
        if (!response.ok || !saved) {
          setBookmarkError(errorText(payload.error));
          return;
        }
        setRepositoryCache((current) => ({
          ...current,
          ...Object.fromEntries(saved.map((repo) => [repo.fullName, repo])),
        }));
      } catch {
        setBookmarkError("Saved repositories could not be refreshed from GitHub.");
      }
    };
    void loadSaved();
  }, [bookmarks, repositoryCache, tab]);

  const toggleBookmark = (fullName: string) => {
    setBookmarkError(null);
    let updated = bookmarks;
    if (bookmarks.includes(fullName)) {
      updated = bookmarks.filter((name) => name !== fullName);
    } else if (bookmarks.length >= 10) {
      setBookmarkError("A maximum of 10 repositories can be bookmarked in this browser.");
      return;
    } else {
      updated = [...bookmarks, fullName];
    }
    try {
      localStorage.setItem(BOOKMARK_STORAGE_KEY, JSON.stringify(updated));
      setBookmarks(updated);
    } catch {
      setBookmarkError("Bookmarks could not be saved in this browser.");
    }
  };

  const openRepository = async (repository: Repository) => {
    setSelectedRepository(repository);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const response = await fetch(
        `/api/open-source?repo=${encodeURIComponent(repository.fullName)}`,
        { cache: "no-store" },
      );
      const payload = (await response.json()) as Repository | ApiFailure;
      if (!response.ok || !("fullName" in payload)) {
        setDetailError(errorText("error" in payload ? payload.error : undefined));
        return;
      }
      setDetail(payload);
      setRepositoryCache((current) => ({ ...current, [payload.fullName]: payload }));
    } catch {
      setDetailError(errorText(undefined));
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshRecommendations = async () => {
    setTab("suggestions");
    setRecommendationLoading(true);
    setRecommendationError(null);
    setRecommendations([]);
    try {
      const topics = topicsInput
        .split(",")
        .map((topic) => topic.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 5);
      const response = await fetch("/api/open-source", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: query || "Find popular open-source projects suitable for a new contributor.",
          query,
          language: language === "all" ? undefined : language,
          minStars: Number(minimumStars),
          topics,
        }),
      });
      const payload = (await response.json()) as
        | { recommendations: Recommendation[]; source: string }
        | ApiFailure;
      if (!response.ok || !("recommendations" in payload)) {
        setRecommendationError(errorText("error" in payload ? payload.error : undefined));
        return;
      }
      setRecommendations(payload.recommendations);
      setRepositoryCache((current) => ({
        ...current,
        ...Object.fromEntries(
          payload.recommendations.map(({ repository }) => [repository.fullName, repository]),
        ),
      }));
    } catch {
      setRecommendationError(errorText(undefined));
    } finally {
      setRecommendationLoading(false);
    }
  };

  const savedRepositories = bookmarks.flatMap((name) =>
    repositoryCache[name] ? [repositoryCache[name]] : [],
  );
  const homepage = safeExternalUrl(detail?.homepage ?? null);

  const RepositoryCard = ({ repository }: { repository: Repository }) => {
    const saved = bookmarks.includes(repository.fullName);
    return (
      <Card data-testid={`oss-card-${repository.id}`} className="p-4 hover:border-border-strong">
        <div className="flex items-start justify-between gap-2">
          <a
            href={repository.htmlUrl}
            target="_blank"
            rel="noreferrer"
            className="min-w-0 truncate font-mono text-[12px] text-text-primary hover:text-accent"
          >
            {repository.fullName}
          </a>
          <button
            onClick={() => toggleBookmark(repository.fullName)}
            aria-label={saved ? "Remove bookmark" : "Add bookmark"}
            data-testid={`oss-bookmark-${repository.id}`}
            className="shrink-0 rounded-md p-1 text-text-muted transition-colors duration-[140ms] hover:bg-surface-hover hover:text-accent"
          >
            {saved ? (
              <BookmarkCheck className="h-3.5 w-3.5 text-accent" />
            ) : (
              <Bookmark className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        <p className="mt-1.5 line-clamp-2 min-h-8 text-[12px] leading-relaxed text-text-muted">
          {repository.description || "No description provided by the repository owner."}
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {repository.topics.slice(0, 6).map((topic) => (
            <Badge key={topic} variant="outline">{topic}</Badge>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-3 text-[11px] text-text-muted">
          <LanguageDot language={repository.language ?? "Unknown"} />
          <span className="flex items-center gap-1">
            <Star className="h-3 w-3" />
            {formatNumber(repository.stars)}
          </span>
          <span className="flex items-center gap-1">
            <Lightbulb className="h-3 w-3" />
            {formatNumber(repository.openIssues)} open issues
          </span>
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
          <span className="text-[11px] text-text-muted">
            Updated {dateLabel(repository.updatedAt)}
          </span>
          <Button variant="ghost" size="sm" onClick={() => void openRepository(repository)}>
            Details
          </Button>
        </div>
      </Card>
    );
  };

  return (
    <>
      <PageHeader
        title="Open Source"
        description="Discover public repositories and contribution opportunities from GitHub."
        actions={
          <Button
            variant="primary"
            size="sm"
            data-testid="oss-refresh"
            onClick={() => void refreshRecommendations()}
            disabled={recommendationLoading}
          >
            {recommendationLoading ? <Spinner /> : <TrendingUp className="h-3 w-3" />}
            Refresh matches
          </Button>
        }
      />

      <PageBody className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Repositories shown" value={String(repositories.length)} hint={`${formatNumber(repositoryCount)} GitHub matches`} />
          <StatCard label="Bookmarked" value={String(bookmarks.length)} hint="saved in this browser" />
          <StatCard label="Good first issues" value={issueCount === null ? "—" : formatNumber(issueCount)} hint="open GitHub issues" />
          <StatCard label="Source" value="GitHub" hint="live public API" />
        </div>

        {sourceError && (
          <Card role="alert" className="p-3 text-[12px] text-danger">{sourceError}</Card>
        )}
        {bookmarkError && (
          <Card role="status" className="p-3 text-[12px] text-text-muted">{bookmarkError}</Card>
        )}

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList data-testid="oss-tabs">
            <TabsTrigger value="trending" data-testid="oss-tab-trending">Trending</TabsTrigger>
            <TabsTrigger value="bookmarks" data-testid="oss-tab-bookmarks">Bookmarks</TabsTrigger>
            <TabsTrigger value="issues" data-testid="oss-tab-issues">Good First Issues</TabsTrigger>
            <TabsTrigger value="suggestions" data-testid="oss-tab-suggestions">Suggestions</TabsTrigger>
          </TabsList>

          <TabsContent value="trending">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SearchField
                value={query}
                onChange={setQuery}
                placeholder="Search GitHub repositories…"
                className="w-full sm:w-72"
                testId="oss-search"
              />
              <FilterMenu
                label="Language"
                options={languageOptions}
                value={language}
                onChange={setLanguage}
                testId="oss-language-filter"
              />
              <FilterMenu
                label="Stars"
                options={starOptions}
                value={minimumStars}
                onChange={setMinimumStars}
                testId="oss-stars-filter"
              />
              <SearchField
                value={topicsInput}
                onChange={setTopicsInput}
                placeholder="Topics, comma separated"
                className="w-full sm:w-52"
                testId="oss-topics-filter"
              />
            </div>
            {loading ? (
              <Card className="flex items-center gap-2 p-4 text-[12px] text-text-muted">
                <Spinner /> Searching public GitHub repositories…
              </Card>
            ) : repositories.length === 0 ? (
              <Card>
                <EmptyState
                  title="No repositories found"
                  description="Try a broader search or remove one of the filters."
                />
              </Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {repositories.map((repository) => (
                  <RepositoryCard key={repository.id} repository={repository} />
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="bookmarks">
            {savedRepositories.length === 0 ? (
              <Card>
                <EmptyState
                  icon={<Bookmark className="h-4 w-4" />}
                  title={bookmarks.length ? "Refreshing saved repositories" : "No bookmarks yet"}
                  description={
                    bookmarks.length
                      ? "Saved repositories are being reloaded from GitHub."
                      : "Bookmark repositories from the trending tab to track them here."
                  }
                />
              </Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {savedRepositories.map((repository) => (
                  <RepositoryCard key={repository.id} repository={repository} />
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="issues">
            {issueError && (
              <Card role="alert" className="mb-3 p-3 text-[12px] text-danger">{issueError}</Card>
            )}
            {issueLoading ? (
              <Card className="flex items-center gap-2 p-4 text-[12px] text-text-muted">
                <Spinner /> Loading open contribution issues from GitHub…
              </Card>
            ) : issues.length === 0 ? (
              <Card>
                <EmptyState
                  icon={<Lightbulb className="h-4 w-4" />}
                  title="No matching good-first issues"
                  description="GitHub returned no open issues with the good first issue label."
                />
              </Card>
            ) : (
              <Card>
                <div className="divide-y divide-border">
                  {issues.map((issue) => (
                    <div
                      key={issue.id}
                      data-testid={`gfi-row-${issue.id}`}
                      className="flex items-center gap-3 px-4 py-2.5 transition-colors duration-[140ms] hover:bg-surface-hover"
                    >
                      <Lightbulb className="h-3.5 w-3.5 shrink-0 text-warning" />
                      <div className="min-w-0 flex-1">
                        <a
                          href={issue.url}
                          target="_blank"
                          rel="noreferrer"
                          className="block truncate text-[12px] text-text-primary hover:text-accent"
                        >
                          {issue.title}
                        </a>
                        <p className="truncate font-mono text-[11px] text-text-muted">
                          {issue.repo} · {issue.comments} comments · updated {dateLabel(issue.updatedAt)}
                        </p>
                      </div>
                      <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                        {issue.labels.slice(0, 2).map((label) => (
                          <Badge key={label} variant="outline">{label}</Badge>
                        ))}
                      </div>
                      <a href={issue.url} target="_blank" rel="noreferrer" aria-label="Open issue">
                        <ExternalLink className="h-3 w-3 text-text-muted" />
                      </a>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="suggestions">
            {recommendationError && (
              <Card role="alert" className="mb-3 p-3 text-[12px] text-danger">
                {recommendationError}
              </Card>
            )}
            {recommendationLoading ? (
              <Card className="flex items-center gap-2 p-4 text-[12px] text-text-muted">
                <Spinner /> Asking local Ollama/Qwen3 to rank live GitHub results…
              </Card>
            ) : recommendations.length === 0 ? (
              <Card>
                <EmptyState
                  title="No recommendations yet"
                  description="Refresh matches to ask local Ollama/Qwen3 to rank repositories returned by GitHub."
                />
              </Card>
            ) : (
              <>
                <p className="mb-3 text-[11px] text-text-muted">
                  Recommendations from local Ollama/Qwen3, grounded in live GitHub repository data.
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  {recommendations.map(({ repository, reason }) => (
                    <Card key={repository.id} data-testid={`oss-suggestion-${repository.id}`} className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <a
                          href={repository.htmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[13px] font-medium text-text-primary hover:text-accent"
                        >
                          {repository.fullName}
                        </a>
                        <Badge variant="accent">Qwen3</Badge>
                      </div>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-text-muted">{reason}</p>
                      <div className="mt-3 flex items-center justify-between">
                        <span className="flex items-center gap-1 text-[11px] text-text-muted">
                          <Star className="h-3 w-3" /> {formatNumber(repository.stars)}
                        </span>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void openRepository(repository)}
                        >
                          View repository <ArrowUpRight className="h-3 w-3" />
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>
      </PageBody>

      <Dialog
        open={Boolean(selectedRepository)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedRepository(null);
            setDetail(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-mono">
              {detail?.fullName ?? selectedRepository?.fullName}
            </DialogTitle>
            <DialogDescription>Repository details from the GitHub API.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 p-4 text-[12px] text-text-muted">
            {detailLoading && <div className="flex items-center gap-2"><Spinner /> Loading details…</div>}
            {detailError && <p role="alert" className="text-danger">{detailError}</p>}
            {detail && (
              <>
                <p>{detail.description || "No description provided by the repository owner."}</p>
                <div className="flex flex-wrap gap-1.5">
                  {detail.topics.map((topic) => <Badge key={topic} variant="outline">{topic}</Badge>)}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <p>Language: <span className="text-text-primary">{detail.language ?? "Not specified"}</span></p>
                  <p>Stars: <span className="text-text-primary">{formatNumber(detail.stars)}</span></p>
                  <p>Forks: <span className="text-text-primary">{formatNumber(detail.forks)}</span></p>
                  <p>Open issues: <span className="text-text-primary">{formatNumber(detail.openIssues)}</span></p>
                  <p>Default branch: <span className="text-text-primary">{detail.defaultBranch}</span></p>
                  <p>License: <span className="text-text-primary">{detail.license ?? "Not specified"}</span></p>
                  <p>Created: <span className="text-text-primary">{dateLabel(detail.createdAt)}</span></p>
                  <p>Updated: <span className="text-text-primary">{dateLabel(detail.updatedAt)}</span></p>
                </div>
                <div className="flex flex-wrap gap-3 border-t border-border pt-3">
                  <a href={detail.htmlUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    Open on GitHub <ExternalLink className="inline h-3 w-3" />
                  </a>
                  {homepage && (
                    <a href={homepage} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                      Project homepage <ExternalLink className="inline h-3 w-3" />
                    </a>
                  )}
                </div>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
