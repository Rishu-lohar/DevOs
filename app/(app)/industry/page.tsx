"use client";

import * as React from "react";
import { ArrowUpRight, Clock, ExternalLink, Newspaper } from "lucide-react";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { StatCard } from "@/components/domain/primitives";
import { SearchField } from "@/components/domain/filters";
import { formatNumber } from "@/lib/utils";

type Story = {
  id: string;
  title: string;
  url: string;
  source: string;
  author: string;
  points: number;
  publishedAt: string;
};

type CompanyStory = Story & { company: string };

type EmergingRepository = {
  id: number;
  name: string;
  url: string;
  description: string | null;
  language: string | null;
  stars: number;
  topics: string[];
  createdAt: string;
};

type LearningResource = {
  tag: string;
  questions: number;
  url: string;
};

type IndustryData = {
  updatedAt: string;
  news: Story[];
  companies: CompanyStory[];
  trends: EmergingRepository[];
  resources: LearningResource[];
  sourceErrors: {
    news: string | null;
    companies: string | null;
    trends: string | null;
    resources: string | null;
  };
};

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString();
}

function sourceErrorMessage(error: string | null | undefined) {
  return error
    ? "This live source is currently unavailable. Try refreshing in a moment."
    : null;
}

export default function IndustryPage() {
  const [query, setQuery] = React.useState("");
  const [data, setData] = React.useState<IndustryData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/industry", { cache: "no-store" });
      const payload = (await response.json()) as IndustryData | { error?: string };
      if (!response.ok || !("news" in payload)) {
        setError(
          "sources" in payload
            ? "Industry data sources could not be reached."
            : "Industry data could not be loaded. Please retry.",
        );
        return;
      }
      setData(payload);
    } catch {
      setError("Industry data could not be loaded. Please retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  const filteredNews = (data?.news ?? []).filter((story) => {
    const term = query.trim().toLowerCase();
    return !term || `${story.title} ${story.source}`.toLowerCase().includes(term);
  });
  const filteredCompanyStories = (data?.companies ?? []).filter((story) => {
    const term = query.trim().toLowerCase();
    return !term || `${story.company} ${story.title} ${story.source}`.toLowerCase().includes(term);
  });
  const sourceErrors = data?.sourceErrors;

  return (
    <>
      <PageHeader
        title="Industry Intelligence"
        description="Live technology news, emerging projects and learning resources from public sources."
        actions={
          <Button
            variant="secondary"
            size="sm"
            data-testid="industry-refresh"
            onClick={() => void refresh()}
            disabled={loading}
          >
            {loading ? <Spinner /> : <Newspaper className="h-3 w-3" />}
            Refresh feed
          </Button>
        }
      />

      <PageBody className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Technology stories" value={String(data?.news.length ?? "—")} hint="Hacker News · last 7 days" />
          <StatCard label="Company stories" value={String(data?.companies.length ?? "—")} hint="recent Hacker News matches" />
          <StatCard label="Emerging projects" value={String(data?.trends.length ?? "—")} hint="GitHub · last 30 days" />
          <StatCard label="Learning resources" value={String(data?.resources.length ?? "—")} hint="Stack Overflow Q&A" />
        </div>

        {error && <Card role="alert" className="p-3 text-[12px] text-danger">{error}</Card>}
        {loading && !data && (
          <Card className="flex items-center gap-2 p-4 text-[12px] text-text-muted">
            <Spinner /> Loading current industry sources…
          </Card>
        )}

        <Tabs defaultValue="news">
          <TabsList data-testid="industry-tabs">
            <TabsTrigger value="news" data-testid="industry-tab-news">Technology News</TabsTrigger>
            <TabsTrigger value="companies" data-testid="industry-tab-companies">Company Insights</TabsTrigger>
            <TabsTrigger value="trends" data-testid="industry-tab-trends">Technology Trends</TabsTrigger>
            <TabsTrigger value="practices" data-testid="industry-tab-practices">Learning Resources</TabsTrigger>
          </TabsList>

          <TabsContent value="news">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="Search live stories…"
              className="mb-3 w-full sm:w-72"
              testId="industry-search"
            />
            {sourceErrorMessage(sourceErrors?.news) && (
              <Card role="alert" className="mb-3 p-3 text-[12px] text-danger">
                {sourceErrorMessage(sourceErrors?.news)}
              </Card>
            )}
            {loading && !data ? (
              <Card className="flex items-center gap-2 p-4 text-[12px] text-text-muted">
                <Spinner /> Loading current stories…
              </Card>
            ) : filteredNews.length === 0 ? (
              <Card>
                <EmptyState
                  title="No current stories found"
                  description="The live news source returned no stories matching this search."
                />
              </Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filteredNews.map((story) => (
                  <Card
                    key={story.id}
                    data-testid={`news-card-${story.id}`}
                    className="flex flex-col p-4 hover:border-border-strong"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="accent">Hacker News</Badge>
                      <span className="flex items-center gap-1 text-[11px] text-text-muted">
                        <Clock className="h-3 w-3" />
                        {formatNumber(story.points)} points
                      </span>
                    </div>
                    <a
                      href={story.url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2.5 text-[13px] font-medium leading-snug text-text-primary hover:text-accent"
                    >
                      {story.title}
                    </a>
                    <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
                      <span className="truncate text-[11px] text-text-muted">
                        {story.source} · {formatTime(story.publishedAt)}
                      </span>
                      <a href={story.url} target="_blank" rel="noreferrer" aria-label="Open story">
                        <ArrowUpRight className="h-3 w-3 text-text-muted" />
                      </a>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="companies">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="Search company mentions…"
              className="mb-3 w-full sm:w-72"
              testId="industry-company-search"
            />
            <p className="mb-3 text-[11px] text-text-muted">
              Hacker News mentions are not verified hiring data or statements from these companies.
            </p>
            {sourceErrorMessage(sourceErrors?.companies) && (
              <Card role="alert" className="mb-3 p-3 text-[12px] text-danger">
                {sourceErrorMessage(sourceErrors?.companies)}
              </Card>
            )}
            {!filteredCompanyStories.length ? (
              <Card>
                <EmptyState
                  title={query ? "No matching company mentions" : "No recent company stories"}
                  description="Hacker News returned no company stories matching this search."
                />
              </Card>
            ) : (
              <Card>
                <Table>
                  <THead>
                    <TR>
                      <TH>Company</TH>
                      <TH>Recent story</TH>
                      <TH>Source</TH>
                      <TH className="text-right">Points</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {filteredCompanyStories.map((story) => (
                      <TR key={`${story.company}-${story.id}`} data-testid={`company-row-${story.id}`}>
                        <TD className="font-medium text-text-primary">{story.company}</TD>
                        <TD>
                          <a
                            href={story.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-text-primary hover:text-accent"
                          >
                            {story.title}
                          </a>
                        </TD>
                        <TD>{story.source} · {formatTime(story.publishedAt)}</TD>
                        <TD className="text-right text-text-primary">{formatNumber(story.points)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="trends">
            {sourceErrorMessage(sourceErrors?.trends) && (
              <Card role="alert" className="mb-3 p-3 text-[12px] text-danger">
                {sourceErrorMessage(sourceErrors?.trends)}
              </Card>
            )}
            <Card>
              <div className="border-b border-border px-4 py-2.5">
                <p className="text-[13px] font-medium text-text-primary">Recently created GitHub repositories</p>
                <p className="text-[11px] text-text-muted">
                  Public repositories created in the last 30 days with more than 50 stars, ranked by stars.
                </p>
              </div>
              {!data?.trends.length ? (
                <EmptyState
                  title="No emerging repositories found"
                  description="The live GitHub search returned no repositories for this time window."
                />
              ) : (
                <div className="space-y-4 p-4">
                  {data.trends.map((repository) => (
                    <div key={repository.id} data-testid={`trend-${repository.id}`}>
                      <div className="flex items-center justify-between gap-3">
                        <a
                          href={repository.url}
                          target="_blank"
                          rel="noreferrer"
                          className="min-w-0 truncate text-[12px] text-text-secondary hover:text-accent"
                        >
                          {repository.name}
                        </a>
                        <span className="shrink-0 text-[11px] text-text-muted">
                          {formatNumber(repository.stars)} stars
                        </span>
                      </div>
                      <p className="ml-[144px] mt-1 text-[11px] text-text-muted">
                        {repository.language ?? "Language not specified"} · created {formatTime(repository.createdAt)}
                      </p>
                      <div className="ml-[144px] mt-1 flex flex-wrap gap-1.5">
                        {repository.topics.slice(0, 5).map((topic) => (
                          <Badge key={topic} variant="outline">{topic}</Badge>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </TabsContent>

          <TabsContent value="practices">
            {sourceErrorMessage(sourceErrors?.resources) && (
              <Card role="alert" className="mb-3 p-3 text-[12px] text-danger">
                {sourceErrorMessage(sourceErrors?.resources)}
              </Card>
            )}
            {!data?.resources.length ? (
              <Card>
                <EmptyState
                  title="Learning resources are unavailable"
                  description="Stack Overflow returned no technology tags for this request."
                />
              </Card>
            ) : (
              <>
                <p className="mb-3 text-[11px] text-text-muted">
                  Live technology topics linked to searchable Stack Overflow questions and answers.
                </p>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {data.resources.map((resource) => (
                    <Card key={resource.tag} data-testid={`practice-${resource.tag}`} className="p-4">
                      <Badge variant="outline">Stack Overflow Q&amp;A</Badge>
                      <h3 className="mt-2.5 text-[13px] font-medium text-text-primary">
                        Learn {resource.tag}
                      </h3>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-text-muted">
                        Browse {formatNumber(resource.questions)} questions tagged with {resource.tag}.
                      </p>
                      <a
                        href={resource.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 inline-flex items-center gap-1 text-[12px] text-accent hover:underline"
                      >
                        Browse questions <ExternalLink className="h-3 w-3" />
                      </a>
                    </Card>
                  ))}
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>
        {data && (
          <p className="text-right text-[11px] text-text-muted">
            Data refreshed {formatTime(data.updatedAt)} · Hacker News, GitHub and Stack Overflow
          </p>
        )}
      </PageBody>
    </>
  );
}
