import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { applyVisitorSessionCookie, getPlayerFromRequest } from "@/server/auth";
import { ensureAuthTablesReady } from "@/server/auth-bootstrap";
import {
  resolvePlayerIdentity,
  saveWordSearchScore,
  getWordSearchCompletionStats,
  validateWordSearchScoreSubmission,
} from "@/server/word-search-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const payloadSchema = z
  .object({
    puzzleId: z.string().trim().min(1),
    mode: z.enum(["daily", "practice"]),
    difficulty: z.enum(["easy", "medium", "hard"]),
    date: z.string().regex(DATE_PATTERN).optional(),
  })
  .superRefine((payload, context) => {
    if (payload.mode === "daily" && !payload.date) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["date"],
        message: "Daily scores require a date.",
      });
    }
    if (payload.mode === "practice" && payload.date) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["date"],
        message: "Practice scores cannot include a date.",
      });
    }
  });

export async function POST(request: NextRequest) {
  const client = createTursoClient() as Client;

  try {
    const payload = payloadSchema.parse(await request.json());

    await ensureAuthTablesReady();
    const player = await getPlayerFromRequest(client, request, {
      createVisitorIfMissing: true,
    });

    const validSubmission = await validateWordSearchScoreSubmission(client, {
      puzzleId: payload.puzzleId,
      mode: payload.mode,
      difficulty: payload.difficulty,
      date: payload.date ?? null,
    });
    if (!validSubmission) {
      return NextResponse.json(
        { error: "The Word Search score does not match this puzzle." },
        { status: 400 },
      );
    }

    // userId 只取自服务端会话，客户端 body 无法伪造身份
    const { userId, anonymousId } = resolvePlayerIdentity(player);
    const completionStats = await getWordSearchCompletionStats(
      client,
      payload.puzzleId,
      userId,
      anonymousId,
    );
    if (!completionStats) {
      return applyVisitorSessionCookie(
        NextResponse.json(
          { error: "Finish every word before saving your score." },
          { status: 400 },
        ),
        player,
      );
    }
    await saveWordSearchScore(client, {
      puzzleId: payload.puzzleId,
      mode: payload.mode,
      difficulty: payload.difficulty,
      date: payload.mode === "daily" ? (payload.date ?? null) : null,
      userId,
      anonymousId,
      completionTimeMs: completionStats.completionTimeMs,
      hintsUsed: completionStats.hintsUsed,
      completed: true,
    });

    return applyVisitorSessionCookie(
      NextResponse.json({ success: true }),
      player,
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "The Word Search score payload is invalid." },
        { status: 400 },
      );
    }

    console.error("save word search score error:", error);

    return NextResponse.json(
      { error: "Couldn't save your Word Search score. Please try again." },
      { status: 500 },
    );
  } finally {
    client.close();
  }
}
