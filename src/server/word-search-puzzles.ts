import type { Client } from "@libsql/client";

import type {
  WordSearchArchiveEntry,
  WordSearchDailyPayload,
  WordSearchDailyPuzzle,
  WordSearchDifficulty,
  WordSearchMode,
  WordSearchPlacement,
  WordSearchPoint,
  WordSearchPuzzle,
} from "@/types/word-search";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^\d{4}-\d{2}$/;
const RECENT_EXCLUSION_LIMIT = 50;
const WORD_SEARCH_HINT_LIMIT = 3;

export interface SaveWordSearchScoreInput {
  puzzleId: string;
  mode: WordSearchMode;
  difficulty: WordSearchDifficulty;
  date?: string | null;
  userId?: string | null;
  anonymousId?: string | null;
  completionTimeMs?: number | null;
  hintsUsed: number;
  completed?: boolean;
}

export interface WordSearchScoreValidationInput {
  puzzleId: string;
  mode: WordSearchMode;
  difficulty: WordSearchDifficulty;
  date?: string | null;
}

/** 从请求身份解析双轨 id：登录用户走 userId，匿名访客走 anonymousId。 */
export function resolvePlayerIdentity(player: {
  authenticated: boolean;
  user: { id: string } | null;
}): { userId: string | null; anonymousId: string | null } {
  return {
    userId: player.authenticated ? (player.user?.id ?? null) : null,
    anonymousId: player.authenticated ? null : (player.user?.id ?? null),
  };
}

interface WordSearchWordEntry extends WordSearchPlacement {
  word: string;
}

function getWordSearchDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function parseWordEntries(value: unknown): WordSearchWordEntry[] {
  const parsed = JSON.parse(String(value ?? "[]"));

  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        typeof entry.word === "string" &&
        Number.isInteger(entry.row) &&
        Number.isInteger(entry.col) &&
        Number.isInteger(entry.dr) &&
        Number.isInteger(entry.dc),
    )
  ) {
    throw new Error("Invalid word search words payload stored in database.");
  }

  return parsed as WordSearchWordEntry[];
}

function toClientPuzzle(row: Record<string, unknown>): WordSearchPuzzle {
  const entries = parseWordEntries(row.words);

  // 不下发答案位置，只给词表
  return {
    puzzleId: String(row.id),
    difficulty: String(row.difficulty) as WordSearchDifficulty,
    gridSize: Number(row.grid_size),
    grid: String(row.grid),
    words: entries.map((entry) => entry.word),
  };
}

function placementPath(
  placement: WordSearchPlacement,
  wordLength: number,
): WordSearchPoint[] {
  return Array.from({ length: wordLength }, (_, index) => ({
    r: placement.row + index * placement.dr,
    c: placement.col + index * placement.dc,
  }));
}

export async function getDailyWordSearchPuzzles(
  client: Client,
  date?: string,
): Promise<WordSearchDailyPayload | null> {
  const dateKey = date ?? getWordSearchDateKey();

  if (!DATE_PATTERN.test(dateKey)) {
    return null;
  }

  const result = await client.execute({
    sql: `
      SELECT
        dws.date,
        ws.id,
        ws.difficulty,
        ws.grid_size,
        ws.grid,
        ws.words
      FROM daily_word_search dws
      JOIN word_search_puzzles ws ON ws.id = dws.puzzle_id
      WHERE dws.date = ?
      ORDER BY CASE dws.difficulty
        WHEN 'easy' THEN 0
        WHEN 'medium' THEN 1
        ELSE 2
      END
    `,
    args: [dateKey],
  });

  if (result.rows.length === 0) {
    return null;
  }

  const puzzles: WordSearchDailyPuzzle[] = result.rows.map((row) => {
    const record = row as Record<string, unknown>;

    return {
      ...toClientPuzzle(record),
      date: String(record.date),
    };
  });

  return { date: dateKey, puzzles };
}

export async function getPracticeWordSearchPuzzle(
  client: Client,
  difficulty: WordSearchDifficulty,
  userId?: string | null,
  anonymousId?: string | null,
  extraExcludeIds?: readonly string[],
): Promise<WordSearchPuzzle | null> {
  // 客户端上报的"已见过"题（含中途放弃）一并排除
  const excludedIds = new Set<string>(extraExcludeIds ?? []);

  // 排除该用户最近完成的题（登录按 user_id，匿名按 anonymous_id）
  if (userId || anonymousId) {
    const identityClause = userId ? "user_id = ?" : "anonymous_id = ?";
    const recent = await client.execute({
      sql: `
        SELECT puzzle_id
        FROM word_search_scores
        WHERE ${identityClause}
        GROUP BY puzzle_id
        ORDER BY MAX(created_at) DESC
        LIMIT ?
      `,
      args: [userId ?? anonymousId ?? "", RECENT_EXCLUSION_LIMIT],
    });

    for (const row of recent.rows) {
      excludedIds.add(String((row as Record<string, unknown>).puzzle_id));
    }
  }

  const baseSql = `
    SELECT id, difficulty, grid_size, grid, words
    FROM word_search_puzzles
    WHERE pool = 'practice'
      AND difficulty = ?
  `;

  let rows: Record<string, unknown>[] = [];

  if (excludedIds.size > 0) {
    const placeholders = [...excludedIds].map(() => "?").join(", ");
    const result = await client.execute({
      sql: `
        ${baseSql}
          AND id NOT IN (${placeholders})
        ORDER BY RANDOM()
        LIMIT 1
      `,
      args: [difficulty, ...excludedIds],
    });
    rows = result.rows as Record<string, unknown>[];
  } else {
    const result = await client.execute({
      sql: `
        ${baseSql}
        ORDER BY RANDOM()
        LIMIT 1
      `,
      args: [difficulty],
    });
    rows = result.rows as Record<string, unknown>[];
  }

  // 池子被最近记录排除空了则回退到全池随机
  if (rows.length === 0 && excludedIds.size > 0) {
    const result = await client.execute({
      sql: `
        ${baseSql}
        ORDER BY RANDOM()
        LIMIT 1
      `,
      args: [difficulty],
    });
    rows = result.rows as Record<string, unknown>[];
  }

  const row = rows[0];
  return row ? toClientPuzzle(row) : null;
}

export async function checkWordSearchAnswer(
  client: Client,
  puzzleId: string,
  word: string,
  path?: WordSearchPoint[],
): Promise<{ valid: true; placement: WordSearchPlacement } | { valid: false }> {
  const normalizedWord = word.trim().toUpperCase();

  if (!normalizedWord) {
    return { valid: false };
  }

  const result = await client.execute({
    sql: `
      SELECT words
      FROM word_search_puzzles
      WHERE id = ?
      LIMIT 1
    `,
    args: [puzzleId],
  });

  const row = result.rows[0] as Record<string, unknown> | undefined;

  if (!row) {
    return { valid: false };
  }

  const entries = parseWordEntries(row.words);
  const match = entries.find(
    (entry) => entry.word.toUpperCase() === normalizedWord,
  );

  if (!match) {
    return { valid: false };
  }

  if (path) {
    const expectedPath = placementPath(match, normalizedWord.length);
    const matchesPath = (
      candidate: WordSearchPoint[],
      expected: WordSearchPoint[],
    ) =>
      candidate.length === expected.length &&
      candidate.every(
        (point, index) =>
          point.r === expected[index]?.r && point.c === expected[index]?.c,
      );

    if (
      !matchesPath(path, expectedPath) &&
      !matchesPath(path, [...expectedPath].reverse())
    ) {
      return { valid: false };
    }
  }

  return {
    valid: true,
    placement: { row: match.row, col: match.col, dr: match.dr, dc: match.dc },
  };
}

export async function validateWordSearchScoreSubmission(
  client: Client,
  { puzzleId, mode, difficulty, date }: WordSearchScoreValidationInput,
): Promise<boolean> {
  if (mode === "daily") {
    if (!date) {
      return false;
    }

    const result = await client.execute({
      sql: `
        SELECT ws.id
        FROM word_search_puzzles ws
        INNER JOIN daily_word_search dws
          ON dws.puzzle_id = ws.id
        WHERE ws.id = ?
          AND ws.pool = 'daily'
          AND ws.difficulty = ?
          AND dws.date = ?
        LIMIT 1
      `,
      args: [puzzleId, difficulty, date],
    });

    return result.rows.length > 0;
  }

  const result = await client.execute({
    sql: `
      SELECT id
      FROM word_search_puzzles
      WHERE id = ?
        AND pool = 'practice'
        AND difficulty = ?
      LIMIT 1
    `,
    args: [puzzleId, difficulty],
  });

  return result.rows.length > 0 && !date;
}

function playerKey(userId?: string | null, anonymousId?: string | null) {
  if (userId) {
    return `user:${userId}`;
  }
  if (anonymousId) {
    return `anonymous:${anonymousId}`;
  }
  return null;
}

export async function consumeWordSearchHint(
  client: Client,
  puzzleId: string,
  userId?: string | null,
  anonymousId?: string | null,
): Promise<boolean> {
  const key = playerKey(userId, anonymousId);
  if (!key) {
    return false;
  }

  await client.execute(`
    CREATE TABLE IF NOT EXISTS word_search_hint_usage (
      player_key TEXT NOT NULL,
      puzzle_id TEXT NOT NULL,
      hints_used INTEGER NOT NULL DEFAULT 0 CHECK (hints_used BETWEEN 0 AND 3),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (player_key, puzzle_id)
    )
  `);

  const now = new Date().toISOString();
  const result = await client.execute({
    sql: `
      INSERT INTO word_search_hint_usage (
        player_key,
        puzzle_id,
        hints_used,
        created_at,
        updated_at
      ) VALUES (?, ?, 1, ?, ?)
      ON CONFLICT (player_key, puzzle_id) DO UPDATE SET
        hints_used = word_search_hint_usage.hints_used + 1,
        updated_at = excluded.updated_at
      WHERE word_search_hint_usage.hints_used < ?
    `,
    args: [key, puzzleId, now, now, WORD_SEARCH_HINT_LIMIT],
  });

  return result.rowsAffected > 0;
}

export async function recordWordSearchProgressWord(
  client: Client,
  puzzleId: string,
  word: string,
  userId?: string | null,
  anonymousId?: string | null,
): Promise<void> {
  const key = playerKey(userId, anonymousId);
  if (!key) {
    return;
  }

  await client.execute(`
    CREATE TABLE IF NOT EXISTS word_search_progress_words (
      player_key TEXT NOT NULL,
      puzzle_id TEXT NOT NULL,
      word TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (player_key, puzzle_id, word)
    )
  `);

  await client.execute({
    sql: `
      INSERT OR IGNORE INTO word_search_progress_words (
        player_key,
        puzzle_id,
        word,
        created_at
      ) VALUES (?, ?, ?, ?)
    `,
    args: [key, puzzleId, word.toUpperCase(), new Date().toISOString()],
  });
}

export async function getWordSearchCompletionStats(
  client: Client,
  puzzleId: string,
  userId?: string | null,
  anonymousId?: string | null,
): Promise<{ completionTimeMs: number; hintsUsed: number } | null> {
  const key = playerKey(userId, anonymousId);
  if (!key) {
    return null;
  }

  await client.execute(`
    CREATE TABLE IF NOT EXISTS word_search_progress_words (
      player_key TEXT NOT NULL,
      puzzle_id TEXT NOT NULL,
      word TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (player_key, puzzle_id, word)
    )
  `);
  await client.execute(`
    CREATE TABLE IF NOT EXISTS word_search_hint_usage (
      player_key TEXT NOT NULL,
      puzzle_id TEXT NOT NULL,
      hints_used INTEGER NOT NULL DEFAULT 0 CHECK (hints_used BETWEEN 0 AND 3),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (player_key, puzzle_id)
    )
  `);

  const progress = await client.execute({
    sql: `
      SELECT
        ws.word_count,
        COUNT(DISTINCT progress.word) AS found_count,
        MIN(progress.created_at) AS started_at
      FROM word_search_puzzles ws
      LEFT JOIN word_search_progress_words progress
        ON progress.puzzle_id = ws.id
        AND progress.player_key = ?
      WHERE ws.id = ?
      GROUP BY ws.id, ws.word_count
      LIMIT 1
    `,
    args: [key, puzzleId],
  });
  const progressRow = progress.rows[0] as Record<string, unknown> | undefined;

  if (
    !progressRow ||
    Number(progressRow.found_count) < Number(progressRow.word_count)
  ) {
    return null;
  }

  const hints = await client.execute({
    sql: `
      SELECT hints_used
      FROM word_search_hint_usage
      WHERE player_key = ?
        AND puzzle_id = ?
      LIMIT 1
    `,
    args: [key, puzzleId],
  });
  const hintsRow = hints.rows[0] as Record<string, unknown> | undefined;
  const startedAt = Date.parse(String(progressRow.started_at ?? ""));

  return {
    completionTimeMs: Number.isFinite(startedAt)
      ? Math.max(0, Date.now() - startedAt)
      : 0,
    hintsUsed: Math.min(
      WORD_SEARCH_HINT_LIMIT,
      Math.max(0, Number(hintsRow?.hints_used ?? 0)),
    ),
  };
}

export async function saveWordSearchScore(
  client: Client,
  {
    puzzleId,
    mode,
    difficulty,
    date,
    userId,
    anonymousId,
    completionTimeMs,
    hintsUsed,
    completed = true,
  }: SaveWordSearchScoreInput,
): Promise<void> {
  await client.execute({
    sql: `
      INSERT INTO word_search_scores (
        puzzle_id,
        mode,
        difficulty,
        date,
        user_id,
        anonymous_id,
        completion_time_ms,
        hints_used,
        completed,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      puzzleId,
      mode,
      difficulty,
      date ?? null,
      userId ?? null,
      anonymousId ?? null,
      completionTimeMs ?? null,
      hintsUsed,
      completed ? 1 : 0,
      new Date().toISOString(),
    ],
  });
}

export async function getWordSearchArchive(
  client: Client,
  userId?: string | null,
  anonymousId?: string | null,
  month?: string,
): Promise<WordSearchArchiveEntry[]> {
  const today = getWordSearchDateKey();
  const monthFilter = month && MONTH_PATTERN.test(month) ? month : null;

  const result = await client.execute({
    sql: `
      SELECT
        dws.date,
        dws.difficulty,
        dws.puzzle_id
      FROM daily_word_search dws
      WHERE dws.date <= ?
        ${monthFilter ? "AND dws.date LIKE ?" : ""}
      ORDER BY dws.date DESC,
        CASE dws.difficulty
          WHEN 'easy' THEN 0
          WHEN 'medium' THEN 1
          ELSE 2
        END
    `,
    args: monthFilter ? [today, `${monthFilter}-%`] : [today],
  });

  const puzzleIds = new Set<string>();
  for (const row of result.rows) {
    puzzleIds.add(String((row as Record<string, unknown>).puzzle_id));
  }

  const completedIds = new Set<string>();

  if ((userId || anonymousId) && puzzleIds.size > 0) {
    const identityClause = userId ? "user_id = ?" : "anonymous_id = ?";
    const placeholders = [...puzzleIds].map(() => "?").join(", ");
    const completed = await client.execute({
      sql: `
        SELECT DISTINCT puzzle_id
        FROM word_search_scores
        WHERE ${identityClause}
          AND completed = 1
          AND puzzle_id IN (${placeholders})
      `,
      args: [userId ?? anonymousId ?? "", ...puzzleIds],
    });

    for (const row of completed.rows) {
      completedIds.add(String((row as Record<string, unknown>).puzzle_id));
    }
  }

  const byDate = new Map<string, WordSearchArchiveEntry>();

  for (const row of result.rows) {
    const record = row as Record<string, unknown>;
    const date = String(record.date);
    const puzzleId = String(record.puzzle_id);
    let entry = byDate.get(date);

    if (!entry) {
      entry = { date, puzzles: [] };
      byDate.set(date, entry);
    }

    entry.puzzles.push({
      difficulty: String(record.difficulty) as WordSearchDifficulty,
      puzzleId,
      completed: completedIds.has(puzzleId),
    });
  }

  return [...byDate.values()];
}
