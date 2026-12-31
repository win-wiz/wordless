export type Direction = "across" | "down";
export type GameMode = "daily" | "practice";
export type Difficulty = "easy" | "medium" | "hard";

export type PlacedWord = {
  id: string;
  text: string;
  row: number;
  column: number;
  direction: Direction;
};

export type LevelTheme = {
  id: string;
  parentId: string;
  label: string;
  description: string;
  kind: "evergreen" | "seasonal";
};

export type LevelReview = {
  approved: boolean;
  method: "curated-seed" | "independent-models";
  reviewers: string[];
  rubricVersion: string;
  dictionaryVersion: string;
};

export type LetterLinkLevel = {
  id: string;
  mode: GameMode;
  locale: "en-US";
  contentVersion: number;
  replacementReason?: string;
  status: "validated" | "published" | "retired";
  difficulty: Difficulty;
  theme?: LevelTheme;
  rows: number;
  columns: number;
  letters: string[];
  words: PlacedWord[];
  bonusWords: string[];
  rewards: {
    target: number;
    bonus: number;
    completion: number;
  };
  hintCost: number;
  letterHintCost?: number;
  startingCoins: number;
  scorePerCell?: number;
  opened?: string[];
  review: LevelReview;
};

export type GameState = {
  solvedWordIds: string[];
  claimedBonusWords: string[];
  revealedCellKeys: string[];
  score: number;
  attempts: number;
  hintsUsed: number;
  completed: boolean;
  completionClaimed: boolean;
  startTracked?: boolean;
};

export type SubmissionKind =
  | "empty"
  | "short"
  | "target"
  | "bonus"
  | "duplicate"
  | "invalid";

export type SubmissionResult = {
  kind: SubmissionKind;
  word: string;
  state: GameState;
  justCompleted: boolean;
};

export type HintResult = {
  kind: "revealed" | "limit-reached" | "unavailable";
  state: GameState;
  cellKey?: string;
  cellKeys?: string[];
};

export type DailyManifestEntry = {
  date: string;
  locale: "en-US";
  contentVersion: number;
  levelId: string;
  packHash: string;
};

export type SaveData = {
  version: 2;
  daily: Record<string, GameState>;
  practice: Record<string, GameState>;
  recentPractice: string[];
  completedPracticeIds?: string[];
  lastPracticeByDifficulty?: Partial<Record<Difficulty, LetterLinkLevel>>;
};
