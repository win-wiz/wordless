import type { Client } from "@libsql/client";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getPracticeLetterLinkPuzzle } from "@/server/letter-link-puzzles";
import { createTursoClient } from "@/server/turso";

export const runtime = "edge";

const bodySchema = z.object({
  difficulty: z.enum(["easy", "medium", "hard"]),
  recentIds: z.array(z.string().max(100)).max(30).optional(),
  completedIds: z.array(z.string().max(100)).max(10_000).optional(),
  excludeId: z.string().max(100).optional(),
  seed: z.string().max(100).optional(),
});

export async function POST(request: NextRequest) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid practice selection parameters." }, { status: 400 });
  }

  const client = createTursoClient() as Client;
  try {
    const data = await getPracticeLetterLinkPuzzle(client, parsed.data);
    return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("load practice letter-link puzzle error:", error);
    return NextResponse.json({ error: "Couldn't load a practice Letter Links puzzle." }, { status: 500 });
  } finally {
    client.close();
  }
}
