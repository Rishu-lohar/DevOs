/**
 * GET /api/intelligence/[projectId]/readiness
 */
import "server-only";
import { NextResponse } from "next/server";
import { getAuthenticatedPrismaUserSafe } from "@/lib/auth";
import { getProjectAccess } from "@/lib/project-access";
import { fetchIntelligenceInput } from "@/lib/intelligence/data";
import { computeForecast } from "@/lib/intelligence/forecast";
import { computeReadiness } from "@/lib/intelligence/readiness";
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
    const forecast = computeForecast(input);
    const readiness = computeReadiness(input, forecast);

    return NextResponse.json({ readiness });
  } catch (error) {
    console.error("Intelligence readiness error:", error);
    return NextResponse.json(
      { error: "Failed to compute readiness" },
      { status: 500 },
    );
  }
}

