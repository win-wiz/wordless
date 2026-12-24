import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";

import { applyVisitorSessionCookie, getPlayerFromRequest } from "@/server/auth";
import { ensureAuthTablesReady } from "@/server/auth-bootstrap";
import {
  getWordSearchArchive,
  resolvePlayerIdentity,
} from "@/server/word-search-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const MONTH_PATTERN = /^\d{4}-\d{2}$/;

export async function GET(request: NextRequest) {
  const client = createTursoClient() as Client;

  try {
    const month = request.nextUrl.searchParams.get("month")?.trim();

    if (month && !MONTH_PATTERN.test(month)) {
      return NextResponse.json(
        { error: "Invalid month format. Expected YYYY-MM." },
        { status: 400 },
      );
    }

    await ensureAuthTablesReady();
    const player = await getPlayerFromRequest(client, request, {
      createVisitorIfMissing: true,
    });

    const { userId, anonymousId } = resolvePlayerIdentity(player);
    const data = await getWordSearchArchive(
      client,
      userId,
      anonymousId,
      month || undefined,
    );

    return applyVisitorSessionCookie(
      NextResponse.json({ data }),
      player,
    );
  } catch (error) {
    console.error("load word search archive error:", error);

    return NextResponse.json(
      { error: "Couldn't load the Word Search archive. Please try again." },
      { status: 500 },
    );
  } finally {
    client.close();
  }
}
