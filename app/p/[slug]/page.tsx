import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

type PageProps = { params: Promise<{ slug: string }> };

const getPublicProject = cache((slug: string) =>
  prisma.project.findFirst({
    where: { publicSlug: slug, isPublic: true },
    select: {
      id: true,
      name: true,
      description: true,
      status: true,
      publicTechnologies: true,
      showPublicOwner: true,
      shareGithubRepository: true,
      githubRepositoryFullName: true,
      userId: true,
      milestones: {
        select: { id: true, title: true, status: true },
        orderBy: { createdAt: "asc" },
        take: 20,
      },
    },
  }),
);

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const project = await getPublicProject(slug);
  if (!project) {
    return {
      title: "Project not found | DevOS",
      robots: { index: false, follow: false },
    };
  }

  return {
    title: `${project.name} | DevOS`,
    description: project.description ?? "A public project portfolio on DevOS.",
    openGraph: {
      title: `${project.name} | DevOS`,
      description: project.description ?? "A public project portfolio on DevOS.",
      type: "website",
    },
  };
}

export default async function PublicProjectPage({ params }: PageProps) {
  const { slug } = await params;
  const project = await getPublicProject(slug);
  if (!project) notFound();

  const owner = project.showPublicOwner
    ? await prisma.user.findUnique({
        where: { id: project.userId },
        select: { name: true },
      })
    : null;
  const repositoryName =
    project.shareGithubRepository &&
    project.githubRepositoryFullName &&
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(project.githubRepositoryFullName)
      ? project.githubRepositoryFullName
      : null;
  const repositoryUrl = repositoryName
    ? `https://github.com/${repositoryName}`
    : null;
  const completedMilestones = project.milestones.filter(
    (milestone) => milestone.status === "COMPLETED",
  ).length;

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-text-primary sm:px-6 sm:py-12">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex items-center justify-between gap-4">
          <Link href="/" className="text-sm font-semibold tracking-tight">
            DevOS
          </Link>
          <span className="text-xs text-text-muted">Public project portfolio</span>
        </header>

        <Card className="space-y-5 p-5 sm:p-8">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent">Public</Badge>
            <Badge variant="outline">
              {project.status.toLowerCase().replace(/_/g, " ")}
            </Badge>
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              {project.name}
            </h1>
            {owner && (
              <p className="mt-2 text-sm text-text-secondary">
                By {owner.name}
              </p>
            )}
          </div>
          {project.description && (
            <p className="whitespace-pre-wrap text-sm leading-6 text-text-secondary">
              {project.description}
            </p>
          )}

          {project.publicTechnologies.length > 0 && (
            <section aria-labelledby="public-technologies-heading">
              <h2
                id="public-technologies-heading"
                className="mb-2 text-xs font-medium uppercase tracking-wide text-text-muted"
              >
                Technologies
              </h2>
              <div className="flex flex-wrap gap-2">
                {project.publicTechnologies.map((technology) => (
                  <Badge key={technology} variant="outline">
                    {technology}
                  </Badge>
                ))}
              </div>
            </section>
          )}

          {project.milestones.length > 0 && (
            <section aria-labelledby="public-milestones-heading">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2
                  id="public-milestones-heading"
                  className="text-sm font-medium"
                >
                  Milestones
                </h2>
                <span className="text-xs text-text-muted">
                  {completedMilestones} of {project.milestones.length} complete
                </span>
              </div>
              <ol className="space-y-2">
                {project.milestones.map((milestone) => (
                  <li
                    key={milestone.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
                  >
                    <span className="text-sm">{milestone.title}</span>
                    <Badge
                      variant={
                        milestone.status === "COMPLETED" ? "success" : "outline"
                      }
                    >
                      {milestone.status.toLowerCase().replace(/_/g, " ")}
                    </Badge>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {repositoryUrl && (
            <a
              href={repositoryUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex text-sm font-medium text-accent hover:underline"
            >
              View {repositoryName} on GitHub
            </a>
          )}
        </Card>

        <p className="text-center text-xs text-text-muted">
          Tasks, team details, invitations, and due dates are not shown on this
          page.
        </p>
      </div>
    </main>
  );
}
