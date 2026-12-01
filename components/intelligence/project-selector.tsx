"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { DEMO_PROJECT_ID, DEMO_PROJECT_NAME } from "@/lib/intelligence/demo";

export interface ProjectOption {
  id: string;
  name: string;
}

export function isDemoProjectId(id: string) {
  return id === DEMO_PROJECT_ID;
}

export function useProjectSelector(projects: ProjectOption[], options: { includeDemo?: boolean } = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlProject = searchParams.get("project");

  const selectedId = urlProject ?? projects[0]?.id ?? (options.includeDemo === false ? "" : DEMO_PROJECT_ID);

  const select = React.useCallback(
    (id: string) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("project", id);
      router.push(`?${params.toString()}`);
    },
    [router, searchParams],
  );

  const allOptions: ProjectOption[] = React.useMemo(() => {
    return options.includeDemo === false ? projects : [...projects, { id: DEMO_PROJECT_ID, name: DEMO_PROJECT_NAME }];
  }, [projects, options.includeDemo]);

  return { selectedId, select, projects: allOptions, isDemo: selectedId === DEMO_PROJECT_ID };
}

export function ProjectSelector({
  projects,
  selectedId,
  onSelect,
}: {
  projects: ProjectOption[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <label
        htmlFor="project-selector"
        className="text-[11px] font-medium text-text-muted"
      >
        Project
      </label>
      <select
        id="project-selector"
        value={selectedId}
        onChange={(e) => onSelect(e.target.value)}
        className="rounded-md border border-border bg-surface px-2 py-1 text-[12px] text-text-primary focus:outline-none focus:ring-1 focus:ring-accent"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {selectedId === DEMO_PROJECT_ID && <Badge variant="warning">Demo</Badge>}
    </div>
  );
}
