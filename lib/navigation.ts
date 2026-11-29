export const navGroups = [
  {
    label: null,
    items: [
      { label: "Dashboard", href: "/dashboard", icon: "LayoutGrid" },
      { label: "AI Workspace", href: "/workspace", icon: "Boxes" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { label: "Projects", href: "/projects", icon: "FolderKanban" },
      { label: "Tasks", href: "/tasks", icon: "CircleCheck" },
      { label: "GitHub", href: "/github", icon: "GitBranch" },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { label: "Delivery Forecast", href: "/intelligence/forecast", icon: "LineChart" },
      { label: "Task Prioritization", href: "/intelligence/prioritization", icon: "ListOrdered" },
      { label: "Project Readiness", href: "/intelligence/readiness", icon: "ShieldCheck" },
    ],
  },
  {
    label: "Discover",
    items: [
      { label: "Open Source", href: "/open-source", icon: "Lightbulb" },
      { label: "Industry", href: "/industry", icon: "Newspaper" },
    ],
  },
  {
    label: "Grow",
    items: [
      { label: "Growth Tracker", href: "/growth", icon: "TrendingUp" },
      { label: "AI Mentor", href: "/ai-mentor", icon: "Sparkles" },
      { label: "Settings", href: "/settings", icon: "Settings" },
    ],
  },
] as const;

export type NavIcon = (typeof navGroups)[number]["items"][number]["icon"];

export function getPostAuthDestination(requestedDestination?: string | null) {
  if (!requestedDestination) return "/dashboard";

  try {
    const destination = new URL(requestedDestination, "https://devhub.invalid");
    if (
      destination.origin === "https://devhub.invalid" &&
      ["/dashboard", "/github", "/reset-password"].includes(destination.pathname) &&
      destination.search.length === 0 &&
      destination.hash.length === 0
    ) {
      return destination.pathname;
    }
    const tokens = destination.searchParams.getAll("token");
    if (
      destination.origin === "https://devhub.invalid" &&
      destination.pathname === "/workspace/invitations/accept" &&
      tokens.length === 1 &&
      /^[A-Za-z0-9_-]{43}$/.test(tokens[0]!) &&
      [...destination.searchParams.keys()].length === 1
    ) {
      return `${destination.pathname}?token=${encodeURIComponent(tokens[0]!)}`;
    }
  } catch {
    return "/dashboard";
  }

  return "/dashboard";
}
