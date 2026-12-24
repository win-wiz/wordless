import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { applyVisitorSessionCookie, getPlayerFromRequest } from "@/server/auth";
import { ensureAuthTablesReady } from "@/server/auth-bootstrap";
import {
  checkWordSearchAnswer,
  recordWordSearchProgressWord,
} from "@/server/word-search-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const payloadSchema = z.object({
  puzzleId: z.string().trim().min(1),
  word: z.string().trim().min(1).max(64),
  path: z
    .array(
      z.object({
        r: z.number().int().min(0),
        c: z.number().int().min(0),
      }),
    )
    .min(2)
    .max(64),
});

export async function POST(request: NextRequest) {
  const client = createTursoClient() as Client;

  try {
    const payload = payloadSchema.parse(await request.json());
    await ensureAuthTablesReady();
    const player = await getPlayerFromRequest(client, request, {
      createVisitorIfMissing: true,
    });
    const result = await checkWordSearchAnswer(
      client,
      payload.puzzleId,
      payload.word,
      payload.path,
    );

    if (result.valid) {
      const userId = player.authenticated ? (player.user?.id ?? null) : null;
      const anonymousId = player.authenticated
        ? null
        : (player.user?.id ?? null);
      await recordWordSearchProgressWord(
        client,
        payload.puzzleId,
        payload.word,
        userId,
        anonymousId,
      );
    }

    return applyVisitorSessionCookie(
      NextResponse.json({ valid: result.valid }),
      player,
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "The Word Search check payload is invalid." },
        { status: 400 },
      );
    }

    console.error("check word search answer error:", error);

    return NextResponse.json(
      { error: "Couldn't check the word. Please try again." },
      { status: 500 },
    );
  } finally {
    client.close();
  }
}
