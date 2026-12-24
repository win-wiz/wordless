import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { applyVisitorSessionCookie, getPlayerFromRequest } from "@/server/auth";
import { ensureAuthTablesReady } from "@/server/auth-bootstrap";
import {
  getPracticeWordSearchPuzzle,
  resolvePlayerIdentity,
} from "@/server/word-search-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const querySchema = z.object({
  difficulty: z.enum(["easy", "medium", "hard"]),
  exclude: z.string().max(4000).optional(),
});

const EXCLUDE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const EXCLUDE_ID_LIMIT = 100;

function parseExcludeIds(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }

  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => EXCLUDE_ID_PATTERN.test(id))
    .slice(0, EXCLUDE_ID_LIMIT);
}

export async function GET(request: NextRequest) {
  const client = createTursoClient() as Client;

  try {
    const parsed = querySchema.safeParse({
      difficulty: request.nextUrl.searchParams.get("difficulty") ?? undefined,
      exclude: request.nextUrl.searchParams.get("exclude") ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid difficulty. Expected easy, medium, or hard." },
        { status: 400 },
      );
    }

    await ensureAuthTablesReady();
    const player = await getPlayerFromRequest(client, request, {
      createVisitorIfMissing: true,
    });

    // userId 只取自服务端会话；匿名按 visitor 用户 id 去重
    const { userId, anonymousId } = resolvePlayerIdentity(player);
    const data = await getPracticeWordSearchPuzzle(
      client,
      parsed.data.difficulty,
      userId,
      anonymousId,
      parseExcludeIds(parsed.data.exclude),
    );

    return applyVisitorSessionCookie(
      NextResponse.json({ data }),
      player,
    );
  } catch (error) {
    console.error("load practice word search puzzle error:", error);

    return NextResponse.json(
      { error: "Couldn't load a practice Word Search puzzle. Please try again." },
      { status: 500 },
    );
  } finally {
    client.close();
  }
}
