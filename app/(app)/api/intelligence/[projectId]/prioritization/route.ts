/**
 * GET /api/intelligence/[projectId]/prioritization
 */
import "server-only";
import { NextResponse } from "next/server";
import { getAuthenticatedPrismaUserSafe } from "@/lib/auth";
import { getProjectAccess } from "@/lib/project-access";
import { fetchIntelligenceInput } from "@/lib/intelligence/data";
import { computeForecast } from "@/lib/intelligence/forecast";
import { computePrioritization } from "@/lib/intelligence/prioritization";
import { createClient } from "@/lib/supabase/server";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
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

  try {
    const supabase = await createClient();
    const { data: { user: supabaseUser } } = await supabase.auth.getUser();
    const supabaseUserId = supabaseUser?.id ?? "";

    const input = await fetchIntelligenceInput(projectId, supabaseUserId, currentUser.id);
    // Run forecast to get criticality indices
    const forecast = computeForecast(input);
    const prioritization = computePrioritization(input, forecast.taskCriticality);

    return NextResponse.json({ prioritization });
  } catch (error) {
    console.error("Intelligence prioritization error:", error);
    return NextResponse.json(
      { error: "Failed to compute prioritization" },
      { status: 500 },
    );
  }
}

