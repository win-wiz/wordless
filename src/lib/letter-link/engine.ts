import type {
  GameState,
  HintResult,
  LetterLinkLevel,
  PlacedWord,
  SubmissionResult,
} from "../../types/letter-link.ts";

export type BoardCell = {
  key: string;
  row: number;
  column: number;
  letter: string;
  wordIds: string[];
};

export function cellKey(row: number, column: number): string {
  return `${row}:${column}`;
}

export function letterNodeId(index: number): string {
  return `letter-${index}`;
}

export const FREE_HINTS_PER_PUZZLE = 3;

export function getScorePerCell(level: LetterLinkLevel): number {
  return level.scorePerCell ?? 10;
}

export function getRemainingHints(state: GameState): number {
  return Math.max(0, FREE_HINTS_PER_PUZZLE - state.hintsUsed);
}

export function getWordCells(word: PlacedWord): Array<{ row: number; column: number; letter: string }> {
  return [...word.text].map((letter, index) => ({
    row: word.row + (word.direction === "down" ? index : 0),
    column: word.column + (word.direction === "across" ? index : 0),
    letter,
  }));
}

const boardCache = new WeakMap<LetterLinkLevel, BoardCell[]>();

export function buildBoard(level: LetterLinkLevel): BoardCell[] {
  const cached = boardCache.get(level);
  if (cached) return cached;

  const cells = new Map<string, BoardCell>();

  for (const word of level.words) {
    for (const position of getWordCells(word)) {
      const key = cellKey(position.row, position.column);
      const existing = cells.get(key);
      if (existing) {
        if (existing.letter !== position.letter) {
          throw new Error(`Conflicting letters in level ${level.id} at ${key}`);
        }
        if (!existing.wordIds.includes(word.id)) {
          existing.wordIds.push(word.id);
        }
      } else {
        cells.set(key, {
          key,
          row: position.row,
          column: position.column,
          letter: position.letter,
          wordIds: [word.id],
        });
      }
    }
  }

  const board = [...cells.values()].sort((a, b) => a.row - b.row || a.column - b.column);
  for (const cell of board) {
    Object.freeze(cell.wordIds);
    Object.freeze(cell);
  }
  Object.freeze(board);
  boardCache.set(level, board);
  return board;
}

export function getPreopenedCellKeys(level: LetterLinkLevel): string[] {
  const validKeys = new Set(buildBoard(level).map((cell) => cell.key));
  return [...new Set(level.opened ?? [])].filter((key) => validKeys.has(key));
}

export function createInitialState(level: LetterLinkLevel): GameState {
  return {
    solvedWordIds: [],
    claimedBonusWords: [],
    revealedCellKeys: getPreopenedCellKeys(level),
    score: 0,
    attempts: 0,
    hintsUsed: 0,
    completed: false,
    completionClaimed: false,
  };
}

export function enterNode(path: string[], nodeId: string): string[] {
  if (path.at(-1) === nodeId) return path;
  if (path.length > 1 && path.at(-2) === nodeId) return path.slice(0, -1);
  if (path.includes(nodeId)) return path;
  return [...path, nodeId];
}

export function pathToWord(level: LetterLinkLevel, path: string[]): string {
  if (new Set(path).size !== path.length) return "";

  let word = "";
  for (const nodeId of path) {
    const index = Number(nodeId.replace("letter-", ""));
    if (!Number.isInteger(index) || index < 0 || index >= level.letters.length || letterNodeId(index) !== nodeId) {
      return "";
    }
    word += level.letters[index];
  }
  return word;
}

export function findPathForWord(level: LetterLinkLevel, word: string): string[] {
  const letters = [...word.toUpperCase()];

  function search(index: number, path: string[], used: Set<number>): string[] | null {
    if (index === letters.length) return path;

    for (let nodeIndex = 0; nodeIndex < level.letters.length; nodeIndex += 1) {
      if (used.has(nodeIndex) || level.letters[nodeIndex] !== letters[index]) continue;
      const nextUsed = new Set(used);
      nextUsed.add(nodeIndex);
      const result = search(
        index + 1,
        [...path, letterNodeId(nodeIndex)],
        nextUsed,
      );
      if (result) return result;
    }
    return null;
  }

  return search(0, [], new Set()) ?? [];
}

function withAttempt(state: GameState): GameState {
  return { ...state, attempts: state.attempts + 1 };
}

function revealCells(state: GameState, cellKeys: string[], scorePerCell: number): { revealedCellKeys: string[]; score: number } {
  const revealed = new Set(state.revealedCellKeys);
  let added = 0;
  for (const key of cellKeys) {
    if (!revealed.has(key)) {
      revealed.add(key);
      added += 1;
    }
  }
  return { revealedCellKeys: [...revealed], score: state.score + added * scorePerCell };
}

export function applySubmission(
  level: LetterLinkLevel,
  state: GameState,
  path: string[],
): SubmissionResult {
  const word = pathToWord(level, path);
  if (!word) {
    return { kind: "empty", word, state, justCompleted: false };
  }

  const attemptedState = withAttempt(state);
  if (word.length < 3) {
    return {
      kind: "short",
      word,
      state: attemptedState,
      justCompleted: false,
    };
  }

  const target = level.words.find((candidate) => candidate.text === word);
  if (target && !state.solvedWordIds.includes(target.id)) {
    const solvedWordIds = [...state.solvedWordIds, target.id];
    const revealed = revealCells(
      state,
      getWordCells(target).map((position) => cellKey(position.row, position.column)),
      getScorePerCell(level),
    );

    const completed = level.words.every((candidate) => solvedWordIds.includes(candidate.id));
    const firstCompletion = completed && !state.completionClaimed;
    const nextState: GameState = {
      ...attemptedState,
      solvedWordIds,
      revealedCellKeys: revealed.revealedCellKeys,
      score: revealed.score,
      completed,
      completionClaimed: state.completionClaimed || firstCompletion,
    };

    return {
      kind: "target",
      word,
      state: nextState,
      justCompleted: firstCompletion,
    };
  }

  if (
    (target && state.solvedWordIds.includes(target.id)) ||
    state.claimedBonusWords.includes(word)
  ) {
    return {
      kind: "duplicate",
      word,
      state: attemptedState,
      justCompleted: false,
    };
  }

  if (level.bonusWords.includes(word)) {
    return {
      kind: "bonus",
      word,
      state: {
        ...attemptedState,
        claimedBonusWords: [...state.claimedBonusWords, word],
      },
      justCompleted: false,
    };
  }

  return {
    kind: "invalid",
    word,
    state: attemptedState,
    justCompleted: false,
  };
}

export function getHintCandidates(level: LetterLinkLevel, state: GameState): BoardCell[] {
  if (state.completed) return [];
  const revealed = new Set(state.revealedCellKeys);
  const unsolved = new Set(
    level.words.filter((word) => !state.solvedWordIds.includes(word.id)).map((word) => word.id),
  );

  return buildBoard(level)
    .filter((cell) => !revealed.has(cell.key) && cell.wordIds.some((id) => unsolved.has(id)))
    .sort((a, b) => {
      const aCrossings = a.wordIds.filter((id) => unsolved.has(id)).length;
      const bCrossings = b.wordIds.filter((id) => unsolved.has(id)).length;
      return bCrossings - aCrossings || a.row - b.row || a.column - b.column;
    });
}

export function applyHint(level: LetterLinkLevel, state: GameState, random: () => number = Math.random): HintResult {
  const candidates = getHintCandidates(level, state);
  if (candidates.length === 0) return { kind: "unavailable", state };
  if (getRemainingHints(state) === 0) return { kind: "limit-reached", state };

  const index = Math.min(candidates.length - 1, Math.max(0, Math.floor(random() * candidates.length)));
  const candidate = candidates[index]!;
  const revealed = revealCells(state, [candidate.key], getScorePerCell(level));

  return {
    kind: "revealed",
    cellKey: candidate.key,
    cellKeys: [candidate.key],
    state: {
      ...state,
      revealedCellKeys: revealed.revealedCellKeys,
      score: revealed.score,
      hintsUsed: state.hintsUsed + 1,
    },
  };
}

export function getLetterHintCandidates(level: LetterLinkLevel, state: GameState, letter: string): BoardCell[] {
  const normalized = letter.trim().toUpperCase();
  if (!/^[A-Z]$/.test(normalized)) return [];
  return getHintCandidates(level, state).filter((cell) => cell.letter === normalized);
}

export function getLetterHintLetters(level: LetterLinkLevel, state: GameState): string[] {
  const letters = new Set(getHintCandidates(level, state).map((cell) => cell.letter));
  return [...new Set(level.letters)].filter((letter) => letters.has(letter));
}

export function applyLetterHint(level: LetterLinkLevel, state: GameState, letter: string): HintResult {
  const candidates = getLetterHintCandidates(level, state, letter);
  if (candidates.length === 0) return { kind: "unavailable", state };
  if (getRemainingHints(state) === 0) return { kind: "limit-reached", state };

  const cellKeys = candidates.map((cell) => cell.key);
  const revealed = revealCells(state, cellKeys, getScorePerCell(level));
  return {
    kind: "revealed",
    cellKey: cellKeys[0],
    cellKeys,
    state: {
      ...state,
      revealedCellKeys: revealed.revealedCellKeys,
      score: revealed.score,
      hintsUsed: state.hintsUsed + 1,
    },
  };
}
