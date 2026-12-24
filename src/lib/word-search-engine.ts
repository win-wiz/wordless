/**
 * Word Search 游戏纯逻辑引擎。
 *
 * 本模块不依赖 React / DOM / 环境变量，可同时被前端与 node 脚本使用。
 * 规则：拖拽从起点吸附到 8 方向之一的直线路径；拼出的字符串与剩余词表
 * 做正向/反转匹配；命中后由服务端 /check 权威确认并回传 placement。
 */

import type {
  SavedWordSearchState,
  WordSearchDifficulty,
  WordSearchPlacement,
  WordSearchPoint,
} from "@/types/word-search";

/** 每局提示次数上限。 */
export const WORD_SEARCH_HINT_LIMIT = 3;

/** 找到的词染色色板（SVG 描边色），按 colorIndex 循环取色。 */
export const FOUND_WORD_COLORS = [
  "#93c5fd", // blue-300
  "#fcd34d", // amber-300
  "#86efac", // green-300
  "#f9a8d4", // pink-300
  "#c4b5fd", // violet-300
  "#fdba74", // orange-300
  "#67e8f9", // cyan-300
  "#fda4af", // rose-300
] as const;

export function pointKey(point: WordSearchPoint): string {
  return `${point.r},${point.c}`;
}

/** 把按行拼接的字母串解析为 gridSize × gridSize 的二维数组。 */
export function parseGrid(grid: string, gridSize: number): string[][] {
  const rows: string[][] = [];
  for (let r = 0; r < gridSize; r += 1) {
    rows.push(grid.slice(r * gridSize, (r + 1) * gridSize).split(""));
  }
  return rows;
}

/**
 * 方向吸附：把 (deltaR, deltaC) 量化到最近的 8 方向单位向量。
 * 返回 null 表示原地（无方向）。
 */
export function snapDirection(
  deltaR: number,
  deltaC: number,
): [number, number] | null {
  if (deltaR === 0 && deltaC === 0) {
    return null;
  }
  const angle = Math.atan2(deltaR, deltaC);
  const octant = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  const table: [number, number][] = [
    [0, 1],
    [1, 1],
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, -1],
    [-1, 0],
    [-1, 1],
  ];
  return table[octant] ?? [0, 1];
}

/**
 * 从 start 出发、朝吸附方向延伸到 pointer 所在格的直线路径。
 * 长度取指针位移在方向上的投影步数，并夹在网格界内；至少含起点一格。
 */
export function buildSelectionPath(
  start: WordSearchPoint,
  pointer: WordSearchPoint,
  gridSize: number,
): WordSearchPoint[] {
  const deltaR = pointer.r - start.r;
  const deltaC = pointer.c - start.c;
  const dir = snapDirection(deltaR, deltaC);
  if (!dir) {
    return [{ ...start }];
  }

  const [dr, dc] = dir;
  const extent = dr * dr + dc * dc; // 1 或 2
  let steps = Math.max(1, Math.round((dr * deltaR + dc * deltaC) / extent));

  // 沿该方向在界内能走的最大步数
  let maxSteps = Number.POSITIVE_INFINITY;
  if (dr > 0) maxSteps = Math.min(maxSteps, gridSize - 1 - start.r);
  if (dr < 0) maxSteps = Math.min(maxSteps, start.r);
  if (dc > 0) maxSteps = Math.min(maxSteps, gridSize - 1 - start.c);
  if (dc < 0) maxSteps = Math.min(maxSteps, start.c);
  steps = Math.max(0, Math.min(steps, maxSteps));

  const path: WordSearchPoint[] = [];
  for (let k = 0; k <= steps; k += 1) {
    path.push({ r: start.r + k * dr, c: start.c + k * dc });
  }
  return path;
}

/** 沿路径拼出字母串（调用方保证坐标在界内）。 */
export function wordFromPath(
  rows: string[][],
  path: WordSearchPoint[],
): string {
  return path.map((p) => rows[p.r]?.[p.c] ?? "").join("");
}

/**
 * 与剩余未找到词表比对（含完全反转串）。命中返回 canonical（词表原样），
 * 否则返回 null。
 */
export function matchCandidate(
  candidate: string,
  remainingWords: string[],
): string | null {
  const word = candidate.toUpperCase();
  if (remainingWords.includes(word)) {
    return word;
  }
  const reversed = [...word].reverse().join("");
  if (remainingWords.includes(reversed)) {
    return reversed;
  }
  return null;
}

/** 由服务端 placement 还原某词的完整路径。 */
export function placementToPath(
  placement: WordSearchPlacement,
  wordLength: number,
): WordSearchPoint[] {
  const path: WordSearchPoint[] = [];
  for (let k = 0; k < wordLength; k += 1) {
    path.push({
      r: placement.row + k * placement.dr,
      c: placement.col + k * placement.dc,
    });
  }
  return path;
}

/** 直线路径的 SVG polyline（viewBox 每格 100，格中心 = 坐标 * 100 + 50）。 */
export function getLinePath(points: WordSearchPoint[]): string {
  if (points.length === 0) {
    return "";
  }
  const coords = points.map((p) => `${p.c * 100 + 50} ${p.r * 100 + 50}`);
  return `M ${coords.join(" L ")}`;
}

/** 毫秒 → 'M:SS'（超过 1 小时为 'H:MM:SS'）。 */
export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

// ---- 存档 ----

export function dailyStorageKey(
  date: string,
  difficulty: WordSearchDifficulty,
) {
  return `word_search_daily_${date}_${difficulty}`;
}

export function practiceStorageKey(puzzleId: string) {
  return `word_search_practice_${puzzleId}`;
}

export function storageKeyForScope(
  mode: "daily" | "practice",
  date: string,
  difficulty: WordSearchDifficulty,
  puzzleId: string,
) {
  return mode === "practice"
    ? practiceStorageKey(puzzleId)
    : dailyStorageKey(date, difficulty);
}

export function serializeState(state: SavedWordSearchState): string {
  return JSON.stringify(state);
}

export function parseSavedState(
  raw: string | null,
  scope: string,
  puzzleId: string,
): SavedWordSearchState | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SavedWordSearchState>;
    const hintsUsed = parsed.hintsUsed ?? 0;
    const hintCell = parsed.hintCell ?? null;
    const hintWord = parsed.hintWord ?? null;
    const elapsedMs = parsed.elapsedMs ?? 0;
    const completed = parsed.completed ?? false;
    const scoreSubmitted = parsed.scoreSubmitted ?? false;
    if (
      parsed &&
      parsed.scope === scope &&
      parsed.puzzleId === puzzleId &&
      Array.isArray(parsed.foundWords) &&
      parsed.foundWords.every(
        (foundWord) =>
          foundWord &&
          typeof foundWord.word === "string" &&
          foundWord.word.length > 0 &&
          Array.isArray(foundWord.path) &&
          foundWord.path.length > 1 &&
          foundWord.path.every(
            (point) =>
              point &&
              Number.isInteger(point.r) &&
              point.r >= 0 &&
              Number.isInteger(point.c) &&
              point.c >= 0,
          ) &&
          Number.isInteger(foundWord.colorIndex) &&
          foundWord.colorIndex >= 0,
      ) &&
      Number.isInteger(hintsUsed) &&
      hintsUsed >= 0 &&
      hintsUsed <= WORD_SEARCH_HINT_LIMIT &&
      Number.isInteger(elapsedMs) &&
      elapsedMs >= 0 &&
      (hintCell === null ||
        (Number.isInteger(hintCell.r) &&
          hintCell.r >= 0 &&
          Number.isInteger(hintCell.c) &&
          hintCell.c >= 0)) &&
      (hintWord === null || typeof hintWord === "string") &&
      typeof completed === "boolean" &&
      typeof scoreSubmitted === "boolean"
    ) {
      return {
        scope,
        puzzleId,
        foundWords: parsed.foundWords,
        hintsUsed,
        hintCell,
        hintWord,
        elapsedMs,
        completed,
        scoreSubmitted,
      };
    }
  } catch {
    // 存档损坏时静默丢弃
  }
  return null;
}

// ---- 分享文案（不含词表与网格，防剧透） ----

export const DIFFICULTY_LABELS: Record<WordSearchDifficulty, string> = {
  easy: "Easy 10×10",
  medium: "Medium 12×12",
  hard: "Hard 14×14",
};

export function buildWordSearchShareText(input: {
  date: string;
  difficulty: WordSearchDifficulty;
  elapsedMs: number;
  hintsUsed: number;
  streak: number;
  isPractice: boolean;
  url: string;
}): string {
  const lines = [
    `Word Search ${input.isPractice ? "(Practice)" : `📅 ${input.date}`}`,
    `⭐ ${DIFFICULTY_LABELS[input.difficulty]}  ⏱ ${formatDurationMs(input.elapsedMs)}`,
    input.hintsUsed === 0
      ? "⚡ No hints used"
      : `💡 ${input.hintsUsed} hints used`,
  ];
  if (!input.isPractice && input.streak > 0) {
    lines.push(`🔥 ${input.streak}-day streak`);
  }
  lines.push(`Play at: ${input.url}`);
  return lines.join("\n");
}

/** 从 localStorage 读某 scope 的完成标记（daily 难度 Tab 徽标用）。 */
export function isScopeCompleted(scopeKey: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const raw = window.localStorage.getItem(scopeKey);
    if (!raw) {
      return false;
    }
    return Boolean((JSON.parse(raw) as SavedWordSearchState).completed);
  } catch {
    return false;
  }
}

// ---- 练习模式"已见过"排除（含中途放弃，与服务端 RECENT_EXCLUSION_LIMIT 对齐） ----

const PRACTICE_RECENT_KEY = "word_search_practice_recent";
export const PRACTICE_RECENT_LIMIT = 50;

export function readPracticeRecentIds(): string[] {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(PRACTICE_RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

export function recordPracticeRecentId(puzzleId: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const next = [
      puzzleId,
      ...readPracticeRecentIds().filter((id) => id !== puzzleId),
    ].slice(0, PRACTICE_RECENT_LIMIT);
    window.localStorage.setItem(PRACTICE_RECENT_KEY, JSON.stringify(next));
  } catch {
    // 写入失败静默
  }
}
