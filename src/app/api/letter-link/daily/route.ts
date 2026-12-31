import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";
import { getDailyLetterLinkPuzzle, type DailyLetterLinkPayload } from "@/server/letter-link-puzzles";
import { getDailyDateKey } from "@/lib/letter-link/daily-clock";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAILY_CACHE_TTL_MS = 5 * 60 * 1000;
const DAILY_CACHE_MAX_ENTRIES = 8;
const CACHE_HEADERS = { "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300" };

const dailyCache = new Map<string, { data: DailyLetterLinkPayload; expiresAt: number }>();

function readCachedDaily(dateKey: string): DailyLetterLinkPayload | null {
  const entry = dailyCache.get(dateKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    dailyCache.delete(dateKey);
    return null;
  }
  dailyCache.delete(dateKey);
  dailyCache.set(dateKey, entry);
  return entry.data;
}

function writeCachedDaily(dateKey: string, data: DailyLetterLinkPayload): void {
  dailyCache.set(dateKey, { data, expiresAt: Date.now() + DAILY_CACHE_TTL_MS });
  while (dailyCache.size > DAILY_CACHE_MAX_ENTRIES) {
    const oldestKey = dailyCache.keys().next().value;
    if (oldestKey === undefined) break;
    dailyCache.delete(oldestKey);
  }
}

export async function GET(request: NextRequest) {
  const requestedDate = request.nextUrl.searchParams.get("date")?.trim() || undefined;
  if (requestedDate && !DATE_PATTERN.test(requestedDate)) {
    return NextResponse.json({ error: "Invalid date. Expected YYYY-MM-DD." }, { status: 400 });
  }

  const dateKey = requestedDate ?? getDailyDateKey();
  const cached = readCachedDaily(dateKey);
  if (cached) {
    return NextResponse.json({ data: cached }, { headers: CACHE_HEADERS });
  }

  const client = createTursoClient() as Client;
  try {
    const data = await getDailyLetterLinkPuzzle(client, dateKey);
    if (data) writeCachedDaily(dateKey, data);
    return NextResponse.json({ data }, { headers: CACHE_HEADERS });
  } catch (error) {
    console.error("load daily letter-link puzzle error:", error);
    return NextResponse.json({ error: "Couldn't load the daily Letter Links puzzle." }, { status: 500 });
  } finally {
    client.close();
  }
}
