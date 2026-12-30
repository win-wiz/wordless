import type {
  Difficulty,
  Direction,
  GameMode,
  LevelReview,
  LevelTheme,
  LetterLinkLevel,
  PlacedWord,
} from "../../types/letter-link.ts";
import {
  FREE_HINTS_PER_PUZZLE,
  applyHint,
  applyLetterHint,
  applySubmission,
  createInitialState,
  findPathForWord,
  getLetterHintLetters,
  getRemainingHints,
} from "./engine.ts";
import { DAILY_LEVEL_COOLDOWN_DAYS } from "./selection.ts";
import { sha256Hex } from "./sha256.ts";

export type DifficultyLimit = {
  minWords: number;
  maxWords: number;
  maxRows: number;
  maxColumns: number;
  minLetters: number;
  maxLetters: number;
  minBonus: number;
  maxDimension: number;
  targetReward: number;
  bonusReward: number;
  completionReward: number;
  hintCost: number;
  openedCount: number;
};

export const DIFFICULTY_CONFIG: Record<Difficulty, DifficultyLimit> = {
  easy: { minWords: 5, maxWords: 6, maxRows: 11, maxColumns: 11, minLetters: 6, maxLetters: 11, minBonus: 8, maxDimension: 11, targetReward: 10, bonusReward: 5, completionReward: 30, hintCost: 30, openedCount: 2 },
  medium: { minWords: 6, maxWords: 8, maxRows: 13, maxColumns: 13, minLetters: 8, maxLetters: 14, minBonus: 15, maxDimension: 13, targetReward: 12, bonusReward: 5, completionReward: 40, hintCost: 40, openedCount: 1 },
  hard: { minWords: 7, maxWords: 9, maxRows: 14, maxColumns: 14, minLetters: 10, maxLetters: 15, minBonus: 20, maxDimension: 14, targetReward: 15, bonusReward: 5, completionReward: 50, hintCost: 50, openedCount: 0 },
};

export type ReviewDecisionRecord = {
  reviewerId: string;
  modelFamily: string;
  modelVersion: string;
  rubricVersion: string;
  spelling: "accept" | "reject";
  commonness: "accept" | "reject";
  relevance: "accept" | "reject" | "not_applicable";
  appropriateness: "accept" | "reject";
  confidence: "high" | "medium" | "low";
  reasons: string[];
};

export function normalizeWord(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

export function normalizeReview(
  raw: unknown,
  text: string,
  mode: GameMode,
  reviewerId: string,
  modelFamily: string,
  modelVersion: string,
): ReviewDecisionRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (item.text !== text) return null;
  const acceptValues = new Set(["accept", "reject"]);
  if (!acceptValues.has(item.spelling as string) || !acceptValues.has(item.commonness as string) || !acceptValues.has(item.appropriateness as string)) return null;
  if (!["high", "medium", "low"].includes(item.confidence as string)) return null;
  if (!Array.isArray(item.reasons) || !item.reasons.every((reason) => typeof reason === "string")) return null;
  const expectedRelevance = mode === "daily" ? new Set(["accept", "reject"]) : new Set(["not_applicable"]);
  if (!expectedRelevance.has(item.relevance as string)) return null;

  return {
    reviewerId,
    modelFamily,
    modelVersion,
    rubricVersion: "common-word-v1",
    spelling: item.spelling as "accept" | "reject",
    commonness: item.commonness as "accept" | "reject",
    relevance: item.relevance as ReviewDecisionRecord["relevance"],
    appropriateness: item.appropriateness as "accept" | "reject",
    confidence: item.confidence as ReviewDecisionRecord["confidence"],
    reasons: item.reasons as string[],
  };
}

export function reviewAccepts(review: ReviewDecisionRecord | null, mode: GameMode): boolean {
  return Boolean(
    review &&
    review.spelling === "accept" &&
    review.commonness === "accept" &&
    review.appropriateness === "accept" &&
    review.relevance === (mode === "daily" ? "accept" : "not_applicable") &&
    ["high", "medium"].includes(review.confidence),
  );
}

export function canConstruct(word: string, letters: string[]): boolean {
  const available = new Map<string, number>();
  for (const letter of letters) available.set(letter, (available.get(letter) ?? 0) + 1);
  for (const letter of word) {
    const count = available.get(letter) ?? 0;
    if (count === 0) return false;
    available.set(letter, count - 1);
  }
  return true;
}

function key(row: number, column: number): string {
  return `${row}:${column}`;
}

function positionsFor(word: string, row: number, column: number, direction: Direction): Array<{ letter: string; row: number; column: number }> {
  return [...word].map((letter, index) => ({
    letter,
    row: row + (direction === "down" ? index : 0),
    column: column + (direction === "across" ? index : 0),
  }));
}

type LayoutResult = { rows: number; columns: number; words: PlacedWord[] };

type InternalCell = { letter: string; directions: Set<Direction> };
type InternalPlacement = { id: string; text: string; row: number; column: number; direction: Direction };
type PlacementOption = { row: number; column: number; direction: Direction; positions: Array<{ letter: string; row: number; column: number }> };

export function layoutWords(targetWords: string[], options: { maxDimension?: number } = {}): LayoutResult {
  const maxDimension = options.maxDimension ?? Infinity;
  const words = [...new Set(targetWords.map(normalizeWord))]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  if (words.length === 0) throw new Error("No target words supplied");

  const cells = new Map<string, InternalCell>();
  const placed: InternalPlacement[] = [];
  let visits = 0;

  function canPlace(word: string, row: number, column: number, direction: Direction): PlacementOption["positions"] | null {
    const positions = positionsFor(word, row, column, direction);
    const positionKeys = new Set(positions.map((position) => key(position.row, position.column)));
    const first = positions[0]!;
    const last = positions.at(-1)!;
    const rowDelta = direction === "down" ? 1 : 0;
    const columnDelta = direction === "across" ? 1 : 0;
    if (cells.has(key(first.row - rowDelta, first.column - columnDelta))) return null;
    if (cells.has(key(last.row + rowDelta, last.column + columnDelta))) return null;

    let crossings = 0;
    for (const position of positions) {
      const positionKey = key(position.row, position.column);
      const existing = cells.get(positionKey);
      if (existing) {
        if (existing.letter !== position.letter || existing.directions.has(direction)) return null;
        crossings += 1;
        continue;
      }

      const neighbors = direction === "across"
        ? [[position.row - 1, position.column], [position.row + 1, position.column]]
        : [[position.row, position.column - 1], [position.row, position.column + 1]];
      for (const [neighborRow, neighborColumn] of neighbors) {
        const neighborKey = key(neighborRow!, neighborColumn!);
        if (!positionKeys.has(neighborKey) && cells.has(neighborKey)) return null;
      }
    }

    if (placed.length > 0 && crossings === 0) return null;
    return positions;
  }

  function place(word: string, row: number, column: number, direction: Direction, positions: PlacementOption["positions"]) {
    for (const position of positions) {
      const positionKey = key(position.row, position.column);
      const existing = cells.get(positionKey);
      if (existing) existing.directions.add(direction);
      else cells.set(positionKey, { letter: position.letter, directions: new Set([direction]) });
    }
    placed.push({ id: word.toLowerCase(), text: word, row, column, direction });
  }

  function unplace(positions: PlacementOption["positions"], direction: Direction) {
    for (const position of positions) {
      const positionKey = key(position.row, position.column);
      const existing = cells.get(positionKey);
      existing?.directions.delete(direction);
      if (existing?.directions.size === 0) cells.delete(positionKey);
    }
    placed.pop();
  }

  function placementsForWord(word: string): PlacementOption[] {
    const options: PlacementOption[] = [];
    if (placed.length === 0) {
      const positions = canPlace(word, 0, 0, "across");
      if (positions) options.push({ row: 0, column: 0, direction: "across", positions });
      return options;
    }
    for (const [positionKey, cell] of cells) {
      const [row, column] = positionKey.split(":").map(Number);
      for (let letterIndex = 0; letterIndex < word.length; letterIndex += 1) {
        if (word[letterIndex] !== cell.letter) continue;
        for (const direction of ["across", "down"] as const) {
          const startRow = row! - (direction === "down" ? letterIndex : 0);
          const startColumn = column! - (direction === "across" ? letterIndex : 0);
          const positions = canPlace(word, startRow, startColumn, direction);
          if (!positions) continue;
          if (!options.some((option) => option.row === startRow && option.column === startColumn && option.direction === direction)) {
            options.push({ row: startRow, column: startColumn, direction, positions });
          }
        }
      }
    }
    return options;
  }

  function search(remaining: string[]): boolean {
    visits += 1;
    if (visits > 100000) return false;
    if (maxDimension !== Infinity && cells.size > 0) {
      let minRow = Infinity;
      let maxRow = -Infinity;
      let minColumn = Infinity;
      let maxColumn = -Infinity;
      for (const cellKey of cells.keys()) {
        const [row, column] = cellKey.split(":").map(Number);
        if (row! < minRow) minRow = row!;
        if (row! > maxRow) maxRow = row!;
        if (column! < minColumn) minColumn = column!;
        if (column! > maxColumn) maxColumn = column!;
      }
      if (maxRow - minRow + 1 > maxDimension || maxColumn - minColumn + 1 > maxDimension) return false;
    }
    if (remaining.length === 0) return true;

    let chosenWord: string | null = null;
    let chosenOptions: PlacementOption[] | null = null;
    let chosenIndex = -1;
    for (let index = 0; index < remaining.length; index += 1) {
      const word = remaining[index]!;
      const options = placementsForWord(word);
      if (options.length === 0) continue;
      if (!chosenOptions || options.length < chosenOptions.length || (options.length === chosenOptions.length && word.length > (chosenWord?.length ?? 0))) {
        chosenWord = word;
        chosenOptions = options;
        chosenIndex = index;
      }
    }
    if (!chosenOptions || chosenWord === null) return false;

    const nextRemaining = remaining.filter((_, index) => index !== chosenIndex);
    for (const option of chosenOptions) {
      place(chosenWord, option.row, option.column, option.direction, option.positions);
      if (search(nextRemaining)) return true;
      unplace(option.positions, option.direction);
    }
    return false;
  }

  if (!search(words)) throw new Error(`Could not create a connected layout for: ${words.join(", ")}`);

  const allPositions = placed.flatMap((word) => positionsFor(word.text, word.row, word.column, word.direction));
  const minRow = Math.min(...allPositions.map((position) => position.row));
  const minColumn = Math.min(...allPositions.map((position) => position.column));
  const normalized = placed.map((word) => ({
    ...word,
    row: word.row - minRow,
    column: word.column - minColumn,
  }));
  const normalizedPositions = normalized.flatMap((word) => positionsFor(word.text, word.row, word.column, word.direction));

  return {
    rows: Math.max(...normalizedPositions.map((position) => position.row)) + 1,
    columns: Math.max(...normalizedPositions.map((position) => position.column)) + 1,
    words: normalized,
  };
}

export function lettersForTargets(words: string[]): string[] {
  const required = new Map<string, number>();
  for (const word of words) {
    const counts = new Map<string, number>();
    for (const letter of word) counts.set(letter, (counts.get(letter) ?? 0) + 1);
    for (const [letter, count] of counts) {
      required.set(letter, Math.max(required.get(letter) ?? 0, count));
    }
  }
  return [...required.entries()]
    .flatMap(([letter, count]) => Array<string>(count).fill(letter))
    .sort();
}

export function enumerateBonusWords(targetWords: string[], letters: string[], dictionaryWords: string[], limit = 120): string[] {
  const targets = new Set(targetWords);
  const lengthOrder = new Map<number, number>([4, 5, 3, 6, 7, 8].map((length, index) => [length, index]));
  return [...new Set(dictionaryWords.map(normalizeWord))]
    .filter((word) => /^[A-Z]{3,8}$/.test(word) && !targets.has(word) && canConstruct(word, letters))
    .sort((a, b) => lengthOrder.get(a.length)! - lengthOrder.get(b.length)! || a.localeCompare(b))
    .slice(0, limit);
}

export function collectPriorVersions(previousLevels: LetterLinkLevel[], batchLevels: LetterLinkLevel[], candidate: LetterLinkLevel): LetterLinkLevel[] {
  if (batchLevels.some((level) => level.id === candidate.id && level.contentVersion === candidate.contentVersion)) {
    throw new Error(`${candidate.id}: duplicate content version ${candidate.contentVersion} in batch`);
  }
  const batchHasPrior = batchLevels.some((level) => level.id === candidate.id && level.contentVersion < candidate.contentVersion);
  const priorsToAdd = previousLevels
    .filter((level) =>
      level.id === candidate.id &&
      level.contentVersion < candidate.contentVersion &&
      !batchLevels.some((batch) => batch.id === level.id && batch.contentVersion === level.contentVersion)
    )
    .sort((a, b) => a.contentVersion - b.contentVersion);
  if (candidate.contentVersion > 1 && !batchHasPrior && priorsToAdd.length === 0) {
    throw new Error(`${candidate.id}: a replacement must refer to an existing published version`);
  }
  return priorsToAdd;
}

export type BuildPackInput = {
  id: string;
  mode: GameMode;
  difficulty: Difficulty;
  theme?: LevelTheme;
  targetWords: string[];
  contentVersion?: number;
  replacementReason?: string;
  openedCount?: number;
  maxBonusWords?: number;
};

export function buildLevel(pack: BuildPackInput, dictionary: { words: string[] }, review: LevelReview): LetterLinkLevel {
  const targetWords = [...new Set(pack.targetWords.map(normalizeWord))];
  const dictionaryWords = new Set(dictionary.words.map(normalizeWord));
  if (targetWords.length < 3) throw new Error(`${pack.id}: at least three unique target words are required`);
  for (const word of targetWords) {
    if (!/^[A-Z]{3,8}$/.test(word)) throw new Error(`${pack.id}: invalid target word ${word}`);
    if (!dictionaryWords.has(word)) throw new Error(`${pack.id}: ${word} is outside the approved whitelist`);
  }

  const difficultyConfig = DIFFICULTY_CONFIG[pack.difficulty];
  if (!difficultyConfig) throw new Error(`${pack.id}: unsupported difficulty ${pack.difficulty}`);
  const layout = layoutWords(targetWords, { maxDimension: difficultyConfig.maxDimension });
  const letters = lettersForTargets(targetWords);
  const rewards = {
    target: difficultyConfig.targetReward,
    bonus: difficultyConfig.bonusReward,
    completion: difficultyConfig.completionReward,
  };
  const hintCost = difficultyConfig.hintCost;
  const openedCount = pack.openedCount ?? difficultyConfig.openedCount;

  const cellWordCounts = new Map<string, number>();
  for (const word of layout.words) {
    for (const position of positionsFor(word.text, word.row, word.column, word.direction)) {
      const positionKey = key(position.row, position.column);
      cellWordCounts.set(positionKey, (cellWordCounts.get(positionKey) ?? 0) + 1);
    }
  }
  const opened = [...cellWordCounts.entries()]
    .sort(([aKey, aCount], [bKey, bCount]) => bCount - aCount || aKey.localeCompare(bKey, undefined, { numeric: true }))
    .slice(0, openedCount)
    .map(([positionKey]) => positionKey);

  return {
    id: pack.id,
    mode: pack.mode,
    locale: "en-US",
    contentVersion: pack.contentVersion ?? 1,
    ...(pack.replacementReason ? { replacementReason: pack.replacementReason } : {}),
    status: "published",
    difficulty: pack.difficulty,
    ...(pack.mode === "daily" ? { theme: pack.theme } : {}),
    ...layout,
    letters,
    words: layout.words,
    bonusWords: enumerateBonusWords(targetWords, letters, dictionary.words, pack.maxBonusWords ?? 120),
    rewards,
    hintCost,
    letterHintCost: hintCost * 3,
    startingCoins: 0,
    scorePerCell: 10,
    opened,
    review,
  };
}

type CheckCell = { letter: string; wordIds: string[] };

export function validateLevel(level: LetterLinkLevel): true {
  const errors: string[] = [];
  const cells = new Map<string, CheckCell>();
  const available = level.letters;
  const wordIds = new Set<string>();

  for (const word of level.words) {
    if (wordIds.has(word.id)) errors.push(`duplicate word id ${word.id}`);
    wordIds.add(word.id);
    if (!canConstruct(word.text, available)) errors.push(`${word.text} cannot be constructed`);
    for (const position of positionsFor(word.text, word.row, word.column, word.direction)) {
      if (position.row < 0 || position.column < 0 || position.row >= level.rows || position.column >= level.columns) {
        errors.push(`${word.text} is outside the board`);
        continue;
      }
      const positionKey = key(position.row, position.column);
      const existing = cells.get(positionKey);
      if (existing && existing.letter !== position.letter) errors.push(`letter conflict at ${positionKey}`);
      cells.set(positionKey, {
        letter: position.letter,
        wordIds: [...(existing?.wordIds ?? []), word.id],
      });
    }
  }

  for (const word of level.bonusWords) {
    if (!canConstruct(word, available)) errors.push(`bonus ${word} cannot be constructed`);
    if (level.words.some((target) => target.text === word)) errors.push(`bonus ${word} is also a target`);
  }

  if (level.opened !== undefined) {
    if (!Array.isArray(level.opened)) {
      errors.push("opened must be an array of cell keys");
    } else {
      const seenOpened = new Set<string>();
      for (const openedKey of level.opened) {
        if (typeof openedKey !== "string" || !/^\d+:\d+$/.test(openedKey) || !cells.has(openedKey)) {
          errors.push(`opened cell ${String(openedKey)} is not on the board`);
        } else if (seenOpened.has(openedKey)) {
          errors.push(`duplicate opened cell ${openedKey}`);
        }
        seenOpened.add(openedKey);
      }
    }
  }

  for (const direction of ["across", "down"] as const) {
    const rowDelta = direction === "down" ? 1 : 0;
    const columnDelta = direction === "across" ? 1 : 0;
    for (const [startKey] of cells) {
      const [row, column] = startKey.split(":").map(Number);
      if (cells.has(key(row! - rowDelta, column! - columnDelta))) continue;
      const run: string[] = [];
      let currentRow = row!;
      let currentColumn = column!;
      while (cells.has(key(currentRow, currentColumn))) {
        run.push(cells.get(key(currentRow, currentColumn))!.letter);
        currentRow += rowDelta;
        currentColumn += columnDelta;
      }
      if (run.length <= 1) continue;
      const declared = level.words.some((word) =>
        word.direction === direction && word.row === row && word.column === column && word.text === run.join("")
      );
      if (!declared) errors.push(`undeclared ${direction} run at ${startKey}: ${run.join("")}`);
    }
  }

  const reached = new Set<string>(level.words[0] ? [level.words[0].id] : []);
  let changed = true;
  while (changed) {
    changed = false;
    for (const cell of cells.values()) {
      if (!cell.wordIds.some((id) => reached.has(id))) continue;
      for (const id of cell.wordIds) {
        if (!reached.has(id)) {
          reached.add(id);
          changed = true;
        }
      }
    }
  }
  if (reached.size !== level.words.length) errors.push("target words are disconnected");
  if (errors.length) throw new Error(`${level.id}: ${errors.join("; ")}`);
  return true;
}

export function packHash(level: unknown): string {
  return sha256Hex(JSON.stringify(level)).slice(0, 16);
}

export function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(earlier: string, later: string): number {
  return Math.round((new Date(`${later}T00:00:00Z`).getTime() - new Date(`${earlier}T00:00:00Z`).getTime()) / 86400000);
}

export type ManifestEntry = {
  date: string;
  locale: string;
  contentVersion: number;
  levelId: string;
  packHash: string;
};

export function buildManifest(
  levels: LetterLinkLevel[],
  startDate: string,
  days = 90,
  existingEntries: ManifestEntry[] = [],
  options: { rescheduleFrom?: string } = {},
) {
  const latestVersions = new Map<string, LetterLinkLevel>();
  for (const level of levels) {
    const current = latestVersions.get(level.id);
    if (!current || level.contentVersion > current.contentVersion) latestVersions.set(level.id, level);
  }
  const daily = [...latestVersions.values()].filter((level) =>
    level.mode === "daily" && level.status === "published" && level.review.approved
  );
  const cooldowns = { parent: 1, subtheme: 14, word: 7, level: DAILY_LEVEL_COOLDOWN_DAYS };
  const lastParent = new Map<string, string>();
  const lastSubtheme = new Map<string, string>();
  const lastWord = new Map<string, string>();
  const lastLevel = new Map<string, string>();
  const entries: ManifestEntry[] = [];
  const existingByDate = new Map<string, ManifestEntry>();
  for (const entry of existingEntries) {
    if (existingByDate.has(entry.date)) throw new Error(`Duplicate daily manifest date ${entry.date}`);
    existingByDate.set(entry.date, entry);
  }
  const scheduledDates = new Set(Array.from({ length: days }, (_, index) => addDays(startDate, index)));

  function recordUse(level: LetterLinkLevel, date: string) {
    lastParent.set(level.theme!.parentId, date);
    lastSubtheme.set(level.theme!.id, date);
    lastLevel.set(level.id, date);
    for (const word of level.words) lastWord.set(word.text, date);
  }

  const preserveBefore = options.rescheduleFrom ?? startDate;
  for (const entry of [...existingEntries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (entry.date >= preserveBefore) continue;
    const level = levels.find((candidate) => candidate.id === entry.levelId && candidate.contentVersion === entry.contentVersion);
    if (!level) throw new Error(`${entry.date}: historical manifest entry references an unavailable level`);
    recordUse(level, entry.date);
  }

  for (const date of scheduledDates) {
    const existing = existingByDate.get(date);
    if (existing && (options.rescheduleFrom === undefined || date < preserveBefore)) {
      const exact = levels.find((level) => level.id === existing.levelId && level.contentVersion === existing.contentVersion);
      const replacement = levels
        .filter((level) => level.id === existing.levelId && level.contentVersion > existing.contentVersion && level.replacementReason)
        .sort((a, b) => b.contentVersion - a.contentVersion)[0];
      const level = options.rescheduleFrom !== undefined ? exact : (replacement ?? exact);
      if (!level || level.status !== "published" || !level.review.approved) {
        throw new Error(`${date}: existing manifest entry references an unavailable level`);
      }
      entries.push({ date, locale: level.locale, contentVersion: level.contentVersion, levelId: level.id, packHash: packHash(level) });
      recordUse(level, date);
      continue;
    }

    const outsideCooldown = (map: Map<string, string>, id: string, cooldown: number) => !map.has(id) || daysBetween(map.get(id)!, date) > cooldown;
    const levelCandidates = daily.filter((level) => outsideCooldown(lastLevel, level.id, cooldowns.level));
    let baseCandidates = levelCandidates.filter((level) =>
      level.words.every((word) => outsideCooldown(lastWord, word.text, cooldowns.word))
    );
    if (baseCandidates.length === 0) baseCandidates = levelCandidates;
    if (baseCandidates.length === 0) baseCandidates = daily;
    let candidates = baseCandidates.filter((level) =>
      outsideCooldown(lastParent, level.theme!.parentId, cooldowns.parent) &&
      outsideCooldown(lastSubtheme, level.theme!.id, cooldowns.subtheme)
    );
    if (candidates.length === 0) candidates = baseCandidates;
    if (candidates.length === 0) throw new Error(`No validated daily inventory for ${date}`);

    candidates.sort((a, b) => {
      const aLast = lastLevel.get(a.id) ?? "0000-00-00";
      const bLast = lastLevel.get(b.id) ?? "0000-00-00";
      return aLast.localeCompare(bLast) || a.id.localeCompare(b.id);
    });
    const level = candidates[0]!;
    entries.push({ date, locale: level.locale, contentVersion: level.contentVersion, levelId: level.id, packHash: packHash(level) });
    recordUse(level, date);
  }

  const retainedEntries = existingEntries.filter((entry) => !scheduledDates.has(entry.date));
  const mergedEntries = [...retainedEntries, ...entries].sort((a, b) => a.date.localeCompare(b.date));
  const lastScheduledLevelDate = new Map<string, string>();
  for (const entry of mergedEntries) {
    const previousDate = lastScheduledLevelDate.get(entry.levelId);
    if (previousDate) {
      const gap = daysBetween(previousDate, entry.date);
      if (gap <= cooldowns.level) {
        throw new Error(`${entry.date}: level ${entry.levelId} repeats after ${gap} days, violating the ${cooldowns.level}-day level cooldown (widen --days to reschedule through the end of the existing manifest)`);
      }
    }
    lastScheduledLevelDate.set(entry.levelId, entry.date);
  }
  return {
    version: 1,
    timezone: "UTC",
    cooldowns,
    entries: mergedEntries,
  };
}

export function autoSolve(level: LetterLinkLevel): true {
  const initial = createInitialState(level);
  const openedCount = initial.revealedCellKeys.length;
  let hintedState = initial;

  const letterOptions = getLetterHintLetters(level, initial);
  if (letterOptions[0]) {
    const letter = letterOptions[0];
    const letterHinted = applyLetterHint(level, hintedState, letter);
    if (
      letterHinted.kind !== "revealed" ||
      letterHinted.state.hintsUsed !== 1 ||
      letterHinted.state.revealedCellKeys.length <= openedCount ||
      letterHinted.state.revealedCellKeys.length !== (letterHinted.cellKeys?.length ?? 0) + openedCount
    ) {
      throw new Error(`${level.id}: letter hint failed to reveal all matching unrevealed spaces`);
    }
    const replayLetter = applyLetterHint(level, letterHinted.state, letter);
    if (replayLetter.kind !== "unavailable" || replayLetter.state.hintsUsed !== 1) {
      throw new Error(`${level.id}: exhausted letter hint must not consume a free hint`);
    }
    hintedState = letterHinted.state;
  }

  while (getRemainingHints(hintedState) > 0) {
    const hinted = applyHint(level, hintedState, () => 0);
    if (
      hinted.kind !== "revealed" ||
      hinted.state.hintsUsed !== hintedState.hintsUsed + 1 ||
      hinted.state.revealedCellKeys.length !== hintedState.revealedCellKeys.length + 1
    ) {
      throw new Error(`${level.id}: free hint within allowance did not reveal exactly one cell`);
    }
    hintedState = hinted.state;
  }

  const overLimitHint = applyHint(level, hintedState, () => 0);
  if (
    overLimitHint.kind !== "limit-reached" ||
    overLimitHint.state.hintsUsed !== FREE_HINTS_PER_PUZZLE ||
    overLimitHint.state.revealedCellKeys.length !== hintedState.revealedCellKeys.length
  ) {
    throw new Error(`${level.id}: over-limit single-cell hint was not blocked atomically`);
  }
  const remainingLetter = getLetterHintLetters(level, hintedState)[0];
  if (remainingLetter) {
    const overLimitLetter = applyLetterHint(level, hintedState, remainingLetter);
    if (overLimitLetter.kind !== "limit-reached" || overLimitLetter.state.revealedCellKeys.length !== hintedState.revealedCellKeys.length) {
      throw new Error(`${level.id}: shared hint limit did not block letter hint`);
    }
  }

  if (level.bonusWords[0]) {
    const bonus = applySubmission(level, initial, findPathForWord(level, level.bonusWords[0]));
    if (bonus.kind !== "bonus" || bonus.state.claimedBonusWords.length !== 1) {
      throw new Error(`${level.id}: bonus word path failed`);
    }
    const replay = applySubmission(level, bonus.state, findPathForWord(level, level.bonusWords[0]));
    if (replay.kind !== "duplicate" || replay.state.claimedBonusWords.length !== 1) {
      throw new Error(`${level.id}: bonus replay counted twice`);
    }
  }

  let state = initial;
  for (const word of level.words) {
    const path = findPathForWord(level, word.text);
    if (path.length !== word.text.length) throw new Error(`${level.id}: solver cannot spell ${word.text}`);
    const result = applySubmission(level, state, path);
    if (result.kind !== "target") throw new Error(`${level.id}: solver rejected ${word.text}`);
    state = result.state;
  }
  if (!state.completed || !state.completionClaimed) throw new Error(`${level.id}: completion was not claimed`);
  const finalWord = level.words.at(-1)!;
  const replay = applySubmission(level, state, findPathForWord(level, finalWord.text));
  if (replay.kind !== "duplicate" || replay.state.solvedWordIds.length !== state.solvedWordIds.length) {
    throw new Error(`${level.id}: completion replay changed solved words`);
  }
  return true;
}

export function validatePublication(level: LetterLinkLevel, dictionary: { words: string[] }): true {
  validateLevel(level);
  const limits = DIFFICULTY_CONFIG[level.difficulty];
  if (!limits) throw new Error(`${level.id}: unsupported difficulty`);
  if (level.words.length < limits.minWords || level.words.length > limits.maxWords) {
    throw new Error(`${level.id}: target count is outside the ${level.difficulty} difficulty limits`);
  }
  if (level.rows > limits.maxRows || level.columns > limits.maxColumns) {
    throw new Error(`${level.id}: board is too large for ${level.difficulty}`);
  }
  if (level.letters.length < limits.minLetters || level.letters.length > limits.maxLetters) {
    throw new Error(`${level.id}: wheel size is outside the ${level.difficulty} difficulty limits`);
  }
  if (level.bonusWords.length < limits.minBonus) {
    throw new Error(`${level.id}: bonus word count is below the ${level.difficulty} minimum`);
  }
  if (level.mode === "daily" && !level.theme) throw new Error(`${level.id}: daily theme is missing`);
  if (level.mode === "practice" && level.theme) throw new Error(`${level.id}: practice theme must be absent`);
  if (!Number.isInteger(level.contentVersion) || level.contentVersion < 1) {
    throw new Error(`${level.id}: contentVersion must be a positive integer`);
  }
  if (level.contentVersion > 1 && !level.replacementReason?.trim()) {
    throw new Error(`${level.id}: a content replacement requires a reason`);
  }
  if (![level.rewards.target, level.rewards.bonus, level.rewards.completion, level.hintCost, level.startingCoins, level.letterHintCost ?? level.hintCost * 3, level.scorePerCell ?? 10]
    .every((value) => Number.isInteger(value) && value >= 0)) {
    throw new Error(`${level.id}: rewards and prices must be non-negative integers`);
  }
  const whitelist = new Set(dictionary.words);
  for (const word of level.words) {
    if (!whitelist.has(word.text)) throw new Error(`${level.id}: ${word.text} is outside the approved whitelist`);
  }
  autoSolve(level);
  return true;
}

export type GeneratedPack = LetterLinkLevel & {
  status: LetterLinkLevel["status"];
  packHash: string;
  autoSolved: boolean;
  generator: { family: string; model: string };
  candidates: Array<{
    text: string;
    normalizedText: string;
    definition: string;
    themeRationale: string;
    source: string;
    reviews: Array<ReviewDecisionRecord | null>;
  }>;
};

export function promoteGeneratedLevel(pack: GeneratedPack, dictionary: { words: string[]; version: string }): LetterLinkLevel {
  const { packHash: expectedHash, autoSolved, candidates, generator, ...validatedLevel } = pack;
  void generator;
  if (validatedLevel.status !== "validated" || autoSolved !== true) {
    throw new Error(`${validatedLevel.id}: generated packs must be validated, auto-solved candidates`);
  }
  if (expectedHash !== packHash(validatedLevel)) {
    throw new Error(`${validatedLevel.id}: generated content hash does not match`);
  }
  if (validatedLevel.review?.approved !== true || validatedLevel.review.method !== "independent-models") {
    throw new Error(`${validatedLevel.id}: independent model approval is required`);
  }
  if (validatedLevel.review.dictionaryVersion !== dictionary.version || !Array.isArray(candidates)) {
    throw new Error(`${validatedLevel.id}: dictionary version or candidate audit is invalid`);
  }

  for (const target of validatedLevel.words) {
    const candidate = candidates.find((item) => item.text === target.text);
    if (!candidate || !Array.isArray(candidate.reviews) || candidate.reviews.length !== 2) {
      throw new Error(`${validatedLevel.id}: ${target.text} is missing two independent reviews`);
    }
    const reviewerIds = new Set(candidate.reviews.map((review) => review?.reviewerId));
    const modelFamilies = new Set(candidate.reviews.map((review) => review?.modelFamily));
    if (reviewerIds.size !== 2 || modelFamilies.size !== 2 || !candidate.reviews.every((review) => reviewAccepts(review, validatedLevel.mode))) {
      throw new Error(`${validatedLevel.id}: ${target.text} did not pass two independent model families`);
    }
  }

  const level: LetterLinkLevel = { ...validatedLevel, status: "published" };
  validatePublication(level, dictionary);
  return level;
}

export function createSeededRandom(seedText: string): () => number {
  let state = 2166136261;
  for (const char of seedText) state = Math.imul(state ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function seededShuffle<T>(values: T[], random: () => number): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target]!, result[index]!];
  }
  return result;
}

export function sampleSubsets<T>(values: T[], size: number, count = 400, random: () => number = Math.random): T[][] {
  const samples: T[][] = [];
  const seen = new Set<string>();
  const maxAttempts = Math.max(count * 25, 100);
  let attempts = 0;
  let staleAttempts = 0;
  while (samples.length < count && attempts < maxAttempts && staleAttempts < 200) {
    attempts += 1;
    const shuffledIndices = seededShuffle(values.map((_, index) => index), random);
    const pickedIndices = shuffledIndices.slice(0, size).sort((a, b) => a - b);
    const keyString = pickedIndices.join(",");
    if (seen.has(keyString)) {
      staleAttempts += 1;
      continue;
    }
    staleAttempts = 0;
    seen.add(keyString);
    samples.push(pickedIndices.map((index) => values[index]!));
  }
  return samples;
}

export function targetSignature(mode: GameMode, words: string[]): string {
  return `${mode}:${[...words].map(normalizeWord).sort().join(",")}`;
}

export function sampleCrossingSubsets<T extends { text: string }>(
  items: T[],
  size: number,
  count: number,
  random: () => number,
): T[][] {
  const samples: T[][] = [];
  if (items.length < size || size < 1) return samples;
  for (let n = 0; n < count; n += 1) {
    const anchorIndex = Math.floor(random() * items.length);
    const chosen = [items[anchorIndex]!];
    const usedIndices = new Set<number>([anchorIndex]);
    while (chosen.length < size) {
      const chosenLetters = new Set(chosen.map((item) => item.text).join(""));
      const weights: Array<{ item: T; index: number; weight: number }> = [];
      let totalWeight = 0;
      items.forEach((item, index) => {
        if (usedIndices.has(index)) return;
        const seenChar = new Set<string>();
        let shared = 0;
        for (const ch of item.text) {
          if (chosenLetters.has(ch) && !seenChar.has(ch)) {
            shared += 1;
            seenChar.add(ch);
          }
        }
        const weight = 1 + shared * shared * 6;
        weights.push({ item, index, weight });
        totalWeight += weight;
      });
      let pick = random() * totalWeight;
      let selected = weights[weights.length - 1]!;
      for (const entry of weights) {
        pick -= entry.weight;
        if (pick <= 0) {
          selected = entry;
          break;
        }
      }
      usedIndices.add(selected.index);
      chosen.push(selected.item);
    }
    samples.push(chosen);
  }
  return samples;
}
