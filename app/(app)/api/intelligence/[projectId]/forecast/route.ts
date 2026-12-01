/**
 * GET /api/intelligence/[projectId]/forecast
 * Optional query params:
 *   ?hoursPerDay=8&runs=2000
 *   ?scenario=1&assignee_[taskId]=[userId]&deadline=YYYY-MM-DD
 *   ?save=1  → persist snapshot to ForecastSnapshot table
 */
import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedPrismaUserSafe } from "@/lib/auth";
import { getProjectAccess } from "@/lib/project-access";
import { fetchIntelligenceInput } from "@/lib/intelligence/data";
import { computeForecast } from "@/lib/intelligence/forecast";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { createClient } from "@/lib/supabase/server";

type RouteContext = { params: Promise<{ projectId: string }> };

const querySchema = z.object({
  hoursPerDay: z.coerce.number().int().min(1).max(24).optional(),
  runs: z.coerce.number().int().min(100).max(10000).optional(),
  scenario: z.coerce.boolean().optional(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  save: z.coerce.boolean().optional(),
});

export async function GET(request: Request, { params }: RouteContext) {
  const auth = await getAuthenticatedPrismaUserSafe();
  if (auth.unavailable) {
    return NextResponse.json({ error: "Authentication service temporarily unavailable. Please retry." }, { status: 503 });
  }
  const currentUser = auth.user;
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const { projectId } = await params;
  const access = await getProjectAccess(projectId, currentUser.id);
  if (!access?.role) {
    return NextResponse.json({ error: "Project not found or access denied" }, { status: 403 });
  }

  const url = new URL(request.url);
  const qResult = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!qResult.success) {
    return NextResponse.json({ error: qResult.error.issues[0]?.message }, { status: 400 });
  }
  const q = qResult.data;

  // Parse scenario task assignments from query params: assignee_[taskId]=userId
  const scenarioAssignments: Record<string, string | null> = {};
  let isScenario = q.scenario ?? false;
  for (const [key, val] of url.searchParams) {
    if (key.startsWith("assignee_")) {
      const taskId = key.slice("assignee_".length);
      scenarioAssignments[taskId] = val || null;
      isScenario = true;
    }
  }

  try {
    // Get supabase user for GitHub token
    const supabase = await createClient();
    const { data: { user: supabaseUser } } = await supabase.auth.getUser();
    const supabaseUserId = supabaseUser?.id ?? "";

    const input = await fetchIntelligenceInput(projectId, supabaseUserId, currentUser.id, {
      hoursPerDay: q.hoursPerDay,
      simulationRuns: q.runs,
    });

    const scenarioOverrides = isScenario
      ? {
          taskAssignments: scenarioAssignments,
          ...(q.deadline ? { deadline: new Date(q.deadline + "T00:00:00.000Z") } : {}),
        }
      : undefined;

    const forecast = computeForecast(input, scenarioOverrides);

    // Optionally save snapshot
    if (q.save && !isScenario) {
      await db.forecastSnapshot.create({
        data: {
          projectId,
          p50: forecast.p50,
          p80: forecast.p80,
          p90: forecast.p90,
          onTimeProb: forecast.onTimeProb ?? 0,
          readiness: 0, // updated separately
          details: JSON.parse(
            JSON.stringify({
              expectedRemainingHours: forecast.expectedRemainingHours,
              warnings: forecast.warnings,
              dataQuality: forecast.dataQuality,
              driftStatus: forecast.driftStatus,
            }),
          ) as Prisma.InputJsonValue,
        },
      });
    }

    return NextResponse.json({ forecast, isScenario });
  } catch (error) {
    console.error("Intelligence forecast error:", error);
    return NextResponse.json(
      { error: "Failed to compute forecast" },
      { status: 500 },
    );
  }
}

