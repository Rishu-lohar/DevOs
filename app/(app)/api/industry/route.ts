import { NextResponse } from "next/server";
import { getAuthenticatedPrismaUser } from "@/lib/auth";

export const runtime = "nodejs";

const RECENT_WINDOW_SECONDS = 30 * 24 * 60 * 60;
const COMPANY_SEARCHES = ["Google", "Microsoft", "Meta", "Netflix", "Stripe"];

type HackerNewsStory = {
  objectID: string;
  title: string;
  url: string | null;
  author: string;
  points: number;
  created_at: string;
};

async function fetchJson<T>(
  url: string,
  headers: HeadersInit = {},
): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "DevHub-Industry-Intelligence",
      ...Object.fromEntries(new Headers(headers).entries()),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Industry source returned ${response.status}`);
  return (await response.json()) as T;
}

function mapStory(story: HackerNewsStory) {
  let source = "Hacker News";
  let url = `https://news.ycombinator.com/item?id=${story.objectID}`;
  if (story.url) {
    try {
      const parsedUrl = new URL(story.url);
      if (parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:") {
        source = parsedUrl.hostname.replace(/^www\./, "") || source;
        url = parsedUrl.href;
      }
    } catch {
      // Keep the Hacker News item as the safe fallback link.
    }
  }
  return {
    id: story.objectID,
    title: story.title,
    url,
    source,
    author: story.author,
    points: story.points,
    publishedAt: story.created_at,
  };
}

async function getFrontPageStories() {
  const since = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;
  const params = new URLSearchParams({
    tags: "front_page",
    hitsPerPage: "12",
    numericFilters: `created_at_i>${since}`,
  });
  const result = await fetchJson<{ hits: HackerNewsStory[] }>(
    `https://hn.algolia.com/api/v1/search?${params}`,
  );
  return result.hits.map(mapStory);
}

async function getCompanyStories(company: string) {
  const since = Math.floor(Date.now() / 1000) - RECENT_WINDOW_SECONDS;
  const params = new URLSearchParams({
    query: company,
    tags: "story",
    hitsPerPage: "3",
    numericFilters: `created_at_i>${since}`,
  });
  const result = await fetchJson<{ hits: HackerNewsStory[] }>(
    `https://hn.algolia.com/api/v1/search?${params}`,
  );
  return result.hits.map((story) => ({ company, ...mapStory(story) }));
}

async function getEmergingRepositories() {
  const createdAfter = new Date(Date.now() - RECENT_WINDOW_SECONDS * 1000)
    .toISOString()
    .slice(0, 10);
  const params = new URLSearchParams({
    q: `created:>=${createdAfter} stars:>50`,
    sort: "stars",
    order: "desc",
    per_page: "12",
  });
  const response = await fetchJson<{
    items: {
      id: number;
      full_name: string;
      html_url: string;
      description: string | null;
      language: string | null;
      stargazers_count: number;
      topics: string[];
      created_at: string;
    }[];
  }>(`https://api.github.com/search/repositories?${params}`, {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  });
  return response.items.map((repository) => ({
    id: repository.id,
    name: repository.full_name,
    url: repository.html_url,
    description: repository.description,
    language: repository.language,
    stars: repository.stargazers_count,
    topics: repository.topics ?? [],
    createdAt: repository.created_at,
  }));
}

async function getLearningResources() {
  const params = new URLSearchParams({
    site: "stackoverflow",
    pagesize: "10",
    order: "desc",
    sort: "popular",
  });
  const result = await fetchJson<{
    items: { name: string; count: number }[];
  }>(`https://api.stackexchange.com/2.3/tags?${params}`);
  return result.items.map((tag) => ({
    tag: tag.name,
    questions: tag.count,
    url: `https://stackoverflow.com/questions/tagged/${encodeURIComponent(tag.name)}`,
  }));
}

function sourceError(error: unknown) {
  return error instanceof Error ? error.message : "Source unavailable";
}

export async function GET() {
  let user;
  try {
    user = await getAuthenticatedPrismaUser();
  } catch (error) {
    console.error("Industry authentication failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Authentication could not be verified" }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const [news, trends, resources, companies] = await Promise.all([
    getFrontPageStories().then(
      (value) => ({ value, error: null as string | null }),
      (error: unknown) => ({ value: [], error: sourceError(error) }),
    ),
    getEmergingRepositories().then(
      (value) => ({ value, error: null as string | null }),
      (error: unknown) => ({ value: [], error: sourceError(error) }),
    ),
    getLearningResources().then(
      (value) => ({ value, error: null as string | null }),
      (error: unknown) => ({ value: [], error: sourceError(error) }),
    ),
    Promise.all(
      COMPANY_SEARCHES.map((company) =>
        getCompanyStories(company).then(
          (value) => ({ value, error: null as string | null }),
          (error: unknown) => ({ value: [], error: sourceError(error) }),
        ),
      ),
    ),
  ]);
  const companyStories = companies.flatMap((result) => result.value);
  const errors = {
    news: news.error,
    trends: trends.error,
    resources: resources.error,
    companies: companies.some((result) => result.error)
      ? "Some Hacker News company searches are unavailable."
      : null,
  };

  if (Object.values(errors).every(Boolean)) {
    return NextResponse.json({ error: "industry_sources_unavailable", sources: errors }, { status: 502 });
  }

  return NextResponse.json(
    {
      updatedAt: new Date().toISOString(),
      news: news.value,
      companies: companyStories,
      trends: trends.value,
      resources: resources.value,
      sourceErrors: errors,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
