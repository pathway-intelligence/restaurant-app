import { getDb, getAppNow } from "@/lib/db";
import { getRawIssuesCounts } from "@/lib/flags";
import { getCurrentPersona, type PersonaDefinition } from "@/lib/session";
import type { BusinessRow, LocationRow, RawIssuesCounts } from "@/lib/types";

export interface AppContext {
  persona: PersonaDefinition;
  business: BusinessRow;
  locations: LocationRow[];
  /** Non-null only for store-limited GMs; null means whole-business access. */
  scopedLocationIds: number[] | null;
  appNow: string;
  rawCounts: RawIssuesCounts;
}

export async function getAppContext(): Promise<AppContext> {
  const persona = await getCurrentPersona();
  const db = getDb();
  const appNow = getAppNow(db);

  const business = db
    .prepare(`SELECT * FROM businesses WHERE slug = ? LIMIT 1`)
    .get(persona.businessSlug) as BusinessRow | undefined;

  if (!business) {
    throw new Error(
      `Business "${persona.businessSlug}" not found. Run "npm run db:reset" to seed the database.`
    );
  }

  const locations = db
    .prepare(
      `SELECT * FROM locations WHERE business_id = ? ORDER BY is_commissary ASC, name ASC`
    )
    .all(business.id) as unknown as LocationRow[];

  let scopedLocationIds: number[] | null = null;
  if (persona.locationCode) {
    const match = locations.find((loc) => loc.code === persona.locationCode);
    scopedLocationIds = match ? [match.id] : [-1];
  }

  const rawCounts = getRawIssuesCounts(business.id, scopedLocationIds, db);

  return {
    persona,
    business,
    locations,
    scopedLocationIds,
    appNow,
    rawCounts,
  };
}
