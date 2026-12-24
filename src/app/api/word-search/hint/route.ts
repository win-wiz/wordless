import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { applyVisitorSessionCookie, getPlayerFromRequest } from "@/server/auth";
import { ensureAuthTablesReady } from "@/server/auth-bootstrap";
import {
  checkWordSearchAnswer,
  consumeWordSearchHint,
} from "@/server/word-search-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const payloadSchema = z.object({
  puzzleId: z.string().trim().min(1),
  word: z.string().trim().min(1).max(64),
});

export async function POST(request: NextRequest) {
  const client = createTursoClient() as Client;

  try {
    const payload = payloadSchema.parse(await request.json());
    const answer = await checkWordSearchAnswer(
      client,
      payload.puzzleId,
      payload.word,
    );

    if (!answer.valid) {
      return NextResponse.json(
        { error: "This hint is not available." },
        { status: 400 },
      );
    }

    await ensureAuthTablesReady();
    const player = await getPlayerFromRequest(client, request, {
      createVisitorIfMissing: true,
    });
    const userId = player.authenticated ? (player.user?.id ?? null) : null;
    const anonymousId = player.authenticated ? null : (player.user?.id ?? null);
    const consumed = await consumeWordSearchHint(
      client,
      payload.puzzleId,
      userId,
      anonymousId,
    );

    if (!consumed) {
      return applyVisitorSessionCookie(
        NextResponse.json({ error: "No hints remaining." }, { status: 429 }),
        player,
      );
    }

    return applyVisitorSessionCookie(
      NextResponse.json({ valid: true, placement: answer.placement }),
      player,
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "The Word Search hint payload is invalid." },
        { status: 400 },
      );
    }

    console.error("load word search hint error:", error);
    return NextResponse.json(
      { error: "Couldn't load a Word Search hint. Please try again." },
      { status: 500 },
    );
  } finally {
    client.close();
  }
}
