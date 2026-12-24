import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";

import { getDailyWordSearchPuzzles } from "@/server/word-search-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  const client = createTursoClient() as Client;

  try {
    const requestedDate = request.nextUrl.searchParams.get("date")?.trim();

    if (requestedDate && !DATE_PATTERN.test(requestedDate)) {
      return NextResponse.json(
        { error: "Invalid date format. Expected YYYY-MM-DD." },
        { status: 400 },
      );
    }

    const data = await getDailyWordSearchPuzzles(client, requestedDate || undefined);

    return NextResponse.json({ data });
  } catch (error) {
    console.error("load daily word search puzzles error:", error);

    return NextResponse.json(
      { error: "Couldn't load the daily Word Search puzzles. Please try again." },
      { status: 500 },
    );
  } finally {
    client.close();
  }
}
