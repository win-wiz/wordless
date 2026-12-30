import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";
import { getDailyLetterLinkPuzzle } from "@/server/letter-link-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  const requestedDate = request.nextUrl.searchParams.get("date")?.trim() || undefined;
  if (requestedDate && !DATE_PATTERN.test(requestedDate)) {
    return NextResponse.json({ error: "Invalid date. Expected YYYY-MM-DD." }, { status: 400 });
  }

  const client = createTursoClient() as Client;
  try {
    const data = await getDailyLetterLinkPuzzle(client, requestedDate);
    return NextResponse.json(
      { data },
      { headers: { "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300" } },
    );
  } catch (error) {
    console.error("load daily letter-link puzzle error:", error);
    return NextResponse.json({ error: "Couldn't load the daily Letter Links puzzle." }, { status: 500 });
  } finally {
    client.close();
  }
}
