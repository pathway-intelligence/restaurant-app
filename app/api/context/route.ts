import { NextResponse } from "next/server";
import { getAppContext } from "@/lib/current-context";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const ctx = await getAppContext();
  return NextResponse.json({
    persona: ctx.persona,
    business: ctx.business,
    locations: ctx.locations,
    scopedLocationIds: ctx.scopedLocationIds,
    appNow: ctx.appNow,
    rawCounts: ctx.rawCounts,
  });
}
