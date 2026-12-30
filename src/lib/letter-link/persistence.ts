import { buildBoard, cellKey, createInitialState, getWordCells } from "./engine.ts";
import type { Difficulty, GameMode, GameState, LetterLinkLevel, SaveData } from "../../types/letter-link";

const STORAGE_KEY = "wordless:letter-links:save:v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === "string"))]
    : [];
}

function safeInteger(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

export function sanitizeGameState(level: LetterLinkLevel, value: unknown): GameState {
  const initial = createInitialState(level);
  if (!isRecord(value)) return initial;

  const validWordIds = new Set(level.words.map((word) => word.id));
  const validBonusWords = new Set(level.bonusWords);
  const validCellKeys = new Set(buildBoard(level).map((cell) => cell.key));
  const solvedWordIds = stringArray(value.solvedWordIds).filter((id) => validWordIds.has(id));
  const completed = level.words.every((word) => solvedWordIds.includes(word.id));
  const revealedCellKeys = new Set([...initial.revealedCellKeys, ...stringArray(value.revealedCellKeys).filter((key) => validCellKeys.has(key))]);
  for (const word of level.words.filter((candidate) => solvedWordIds.includes(candidate.id))) {
    for (const position of getWordCells(word)) {
      revealedCellKeys.add(cellKey(position.row, position.column));
    }
  }

  return {
    solvedWordIds,
    claimedBonusWords: stringArray(value.claimedBonusWords).filter((word) => validBonusWords.has(word)),
    revealedCellKeys: [...revealedCellKeys],
    score: safeInteger(value.score, 0),
    attempts: safeInteger(value.attempts),
    hintsUsed: safeInteger(value.hintsUsed),
    completed,
    completionClaimed: completed || value.completionClaimed === true,
    ...(value.startTracked === true ? { startTracked: true } : {}),
  };
}

export function createEmptySave(): SaveData {
  return { version: 2, daily: {}, practice: {}, recentPractice: [] };
}

function stripLegacyCoins(entries: unknown): Record<string, GameState> {
  if (!isRecord(entries)) return {};
  const result: Record<string, GameState> = {};
  for (const [key, entry] of Object.entries(entries)) {
    if (!isRecord(entry)) continue;
    const clean = { ...entry };
    delete clean.coins;
    result[key] = clean as GameState;
  }
  return result;
}

export function isLetterLinkLevelShape(value: unknown): value is LetterLinkLevel {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.contentVersion === "number" &&
    (value.mode === "daily" || value.mode === "practice") &&
    typeof value.rows === "number" &&
    typeof value.columns === "number" &&
    Array.isArray(value.letters) && value.letters.every((letter) => typeof letter === "string") &&
    Array.isArray(value.words) &&
    Array.isArray(value.bonusWords) &&
    isRecord(value.review)
  );
}

function sanitizeLastPractice(value: unknown): Partial<Record<Difficulty, LetterLinkLevel>> {
  if (!isRecord(value)) return {};
  const result: Partial<Record<Difficulty, LetterLinkLevel>> = {};
  for (const difficulty of ["easy", "medium", "hard"] as const) {
    const candidate = value[difficulty];
    if (isLetterLinkLevelShape(candidate) && candidate.mode === "practice" && candidate.difficulty === difficulty) {
      try {
        buildBoard(candidate);
        result[difficulty] = candidate;
      } catch {
        continue;
      }
    }
  }
  return result;
}

export function sanitizeSave(value: unknown): SaveData | null {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2)) return null;
  const lastPracticeByDifficulty = sanitizeLastPractice(value.lastPracticeByDifficulty);
  return {
    version: 2,
    daily: stripLegacyCoins(value.daily),
    practice: stripLegacyCoins(value.practice),
    recentPractice: stringArray(value.recentPractice).slice(0, 12),
    ...(Object.keys(lastPracticeByDifficulty).length > 0 ? { lastPracticeByDifficulty } : {}),
  };
}

export function getCompletedPracticeIdsFromSave(save: SaveData): string[] {
  return Object.entries(save.practice)
    .filter(([, state]) => isRecord(state) && state.completed === true)
    .map(([levelId]) => levelId);
}

export function loadSave(): SaveData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptySave();
    return sanitizeSave(JSON.parse(raw)) ?? createEmptySave();
  } catch {
    return createEmptySave();
  }
}

export function persistSave(save: SaveData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch {
    return;
  }
}

function findMigratableDailyState(save: SaveData, level: LetterLinkLevel, dailyContentKey: string): unknown {
  const [date, locale] = dailyContentKey.split(":");
  const prefix = `${date}:${locale ?? level.locale}:`;
  const suffix = `:${level.id}`;
  return Object.entries(save.daily)
    .filter(([key]) => key.startsWith(prefix) && key.endsWith(suffix))
    .sort(([a], [b]) => Number(b.split(":")[2]) - Number(a.split(":")[2]))[0]?.[1];
}

export function getSavedState(
  save: SaveData,
  mode: GameMode,
  level: LetterLinkLevel,
  dailyContentKey?: string,
): GameState {
  const raw = mode === "daily"
    ? dailyContentKey
      ? save.daily[dailyContentKey] ?? findMigratableDailyState(save, level, dailyContentKey)
      : undefined
    : save.practice[level.id];
  return sanitizeGameState(level, raw);
}

export function getCompletedPracticeIds(save: SaveData, levels: LetterLinkLevel[]): string[] {
  const latestPractice = new Map<string, LetterLinkLevel>();
  for (const level of levels) {
    if (level.mode !== "practice") continue;
    const current = latestPractice.get(level.id);
    if (!current || level.contentVersion > current.contentVersion) latestPractice.set(level.id, level);
  }
  return Object.entries(save.practice)
    .filter(([levelId, state]) => {
      const level = latestPractice.get(levelId);
      return level ? sanitizeGameState(level, state).completed : false;
    })
    .map(([levelId]) => levelId);
}

export function storeState(
  save: SaveData,
  mode: GameMode,
  level: LetterLinkLevel,
  state: GameState,
  dailyContentKey?: string,
): SaveData {
  if (mode === "daily") {
    if (!dailyContentKey) return save;
    const daily = { ...save.daily, [dailyContentKey]: state };
    const keys = Object.keys(daily).sort().slice(-120);
    return {
      ...save,
      version: 2,
      daily: Object.fromEntries(keys.map((key) => [key, daily[key]])) as Record<string, GameState>,
    };
  }
  return { ...save, version: 2, practice: { ...save.practice, [level.id]: state } };
}
