import type { Client } from "@libsql/client";
import type { Difficulty, LetterLinkLevel } from "../types/letter-link.ts";
import { DAILY_LEVEL_COOLDOWN_DAYS, hashContentKey, selectPracticeLevel as selectPractice } from "../lib/letter-link/selection.ts";
import { addDays } from "../lib/letter-link/level-factory.ts";
import { getDailyDateKey } from "../lib/letter-link/daily-clock.ts";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const LOCALE = "en-US";

export type DailyLetterLinkPayload = {
  level: LetterLinkLevel;
  dateKey: string;
  contentKey: string;
  isFallback: boolean;
};

function parseLevel(value: unknown): LetterLinkLevel | null {
  try {
    const parsed = JSON.parse(String(value)) as LetterLinkLevel;
    if (!parsed || typeof parsed.id !== "string" || !Array.isArray(parsed.words) || !Array.isArray(parsed.letters)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function buildDailyPayload(level: LetterLinkLevel, dateKey: string, isFallback: boolean): DailyLetterLinkPayload {
  return {
    level,
    dateKey,
    contentKey: `${dateKey}:${LOCALE}:${level.contentVersion}:${level.id}`,
    isFallback,
  };
}

function isApprovedDailyLevel(level: LetterLinkLevel | null): level is LetterLinkLevel {
  return Boolean(level && level.mode === "daily" && level.theme && level.review?.approved === true);
}

async function getPublishedDailyVersions(client: Client): Promise<Map<string, number>> {
  const result = await client.execute({
    sql: `SELECT id, content_version FROM letter_link_levels WHERE mode = 'daily' AND status = 'published'`,
    args: [],
  });
  const latest = new Map<string, number>();
  for (const row of result.rows) {
    const id = String(row.id);
    const version = Number(row.content_version);
    if (!latest.has(id) || version > latest.get(id)!) latest.set(id, version);
  }
  return latest;
}

export async function getDailyLetterLinkPuzzle(client: Client, requestedDate?: string): Promise<DailyLetterLinkPayload | null> {
  const dateKey = requestedDate && DATE_PATTERN.test(requestedDate)
    ? requestedDate
    : getDailyDateKey(new Date());

  const scheduleResult = await client.execute({
    sql: `SELECT l.level_json FROM letter_link_daily d JOIN letter_link_levels l ON l.id = d.level_id AND l.content_version = d.content_version WHERE d.date = ? AND d.locale = ? AND l.status = 'published' LIMIT 1`,
    args: [dateKey, LOCALE],
  });
  const scheduledLevel = scheduleResult.rows[0] ? parseLevel(scheduleResult.rows[0].level_json) : null;
  if (isApprovedDailyLevel(scheduledLevel)) {
    return buildDailyPayload(scheduledLevel, dateKey, false);
  }

  const recentStart = addDays(dateKey, -DAILY_LEVEL_COOLDOWN_DAYS);
  const [latest, recentResult] = await Promise.all([
    getPublishedDailyVersions(client),
    client.execute({
      sql: `SELECT DISTINCT level_id FROM letter_link_daily WHERE locale = ? AND date >= ? AND date < ?`,
      args: [LOCALE, recentStart, dateKey],
    }),
  ]);
  if (latest.size === 0) return null;

  const recentIds = new Set(recentResult.rows.map((row) => String(row.level_id)));
  const sortedIds = [...latest.keys()].sort((a, b) => a.localeCompare(b));
  const fallbackPool = sortedIds.filter((id) => !recentIds.has(id));
  const candidates = fallbackPool.length > 0 ? fallbackPool : sortedIds;
  const index = hashContentKey(`en-US:${dateKey}:fallback`) % candidates.length;

  for (let offset = 0; offset < candidates.length; offset += 1) {
    const id = candidates[(index + offset) % candidates.length]!;
    const contentVersion = latest.get(id)!;
    const levelResult = await client.execute({
      sql: `SELECT level_json FROM letter_link_levels WHERE id = ? AND content_version = ? AND status = 'published'`,
      args: [id, contentVersion],
    });
    const level = levelResult.rows[0] ? parseLevel(levelResult.rows[0].level_json) : null;
    if (isApprovedDailyLevel(level)) return buildDailyPayload(level, dateKey, true);
  }
  return null;
}

export type PracticeLetterLinkRequest = {
  difficulty: Difficulty;
  recentIds?: string[];
  completedIds?: string[];
  excludeId?: string;
  seed?: string;
};

export async function getPracticeLetterLinkPuzzle(
  client: Client,
  input: PracticeLetterLinkRequest,
): Promise<{ level: LetterLinkLevel } | null> {
  const idsResult = await client.execute({
    sql: `SELECT id, content_version FROM letter_link_levels WHERE mode = 'practice' AND difficulty = ? AND status = 'published'`,
    args: [input.difficulty],
  });

  const latestVersion = new Map<string, number>();
  for (const row of idsResult.rows) {
    const id = String(row.id);
    const version = Number(row.content_version);
    if (!latestVersion.has(id) || version > latestVersion.get(id)!) latestVersion.set(id, version);
  }
  if (latestVersion.size === 0) return null;

  const stubs = [...latestVersion.entries()].map(([id, contentVersion]) => ({
    id,
    contentVersion,
    mode: "practice" as const,
    difficulty: input.difficulty,
    locale: "en-US" as const,
    status: "published" as const,
    review: { approved: true } as LetterLinkLevel["review"],
    rows: 0,
    columns: 0,
    words: [],
    letters: [],
    bonusWords: [],
    rewards: { target: 0, bonus: 0, completion: 0 },
    hintCost: 0,
    startingCoins: 0,
  }));

  let chosen: LetterLinkLevel;
  try {
    chosen = selectPractice(
      stubs,
      input.difficulty,
      input.recentIds ?? [],
      input.seed || String(Date.now()),
      input.excludeId,
      input.completedIds ?? [],
    );
  } catch {
    return null;
  }

  const chosenId = chosen.id;
  const contentVersion = latestVersion.get(chosenId)!;
  const levelResult = await client.execute({
    sql: `SELECT level_json FROM letter_link_levels WHERE id = ? AND content_version = ? AND status = 'published'`,
    args: [chosenId, contentVersion],
  });
  const level = levelResult.rows[0] ? parseLevel(levelResult.rows[0].level_json) : null;
  return level ? { level } : null;
}
