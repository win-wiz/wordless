export type WordSearchDifficulty = "easy" | "medium" | "hard";

export type WordSearchMode = "daily" | "practice";

export interface WordSearchPlacement {
  row: number;
  col: number;
  dr: number;
  dc: number;
}

/**
 * 下发给客户端的谜题数据——不含词的位置答案。
 * grid 为按行拼接的字母串（长度 = gridSize * gridSize）。
 */
export interface WordSearchPuzzle {
  puzzleId: string;
  difficulty: WordSearchDifficulty;
  gridSize: number;
  grid: string;
  words: string[];
}

export interface WordSearchDailyPuzzle extends WordSearchPuzzle {
  date: string; // 'YYYY-MM-DD'（UTC）
}

export interface WordSearchDailyPayload {
  date: string;
  puzzles: WordSearchDailyPuzzle[];
}

export interface WordSearchArchiveEntry {
  date: string;
  puzzles: {
    difficulty: WordSearchDifficulty;
    puzzleId: string;
    completed: boolean;
  }[];
}

// ---- 客户端运行时类型 ----

export interface WordSearchPoint {
  r: number;
  c: number;
}

export interface FoundWordSearchWord {
  word: string; // canonical 形式（正序，大写）
  path: WordSearchPoint[];
  colorIndex: number;
}

export interface SavedWordSearchState {
  scope: string; // daily: '<date>_<difficulty>'；practice: 'practice_<puzzleId>'
  puzzleId: string;
  foundWords: FoundWordSearchWord[];
  hintsUsed: number;
  hintCell: WordSearchPoint | null;
  hintWord: string | null;
  elapsedMs: number;
  completed: boolean;
  scoreSubmitted: boolean;
}

export interface WordSearchStats {
  played: number;
  won: number;
  currentStreak: number;
  maxStreak: number;
  perfectGames: number;
  lastWonDate?: string;
}

export type WordSearchInteractionMode = "idle" | "selecting";
