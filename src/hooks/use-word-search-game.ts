"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  FOUND_WORD_COLORS,
  WORD_SEARCH_HINT_LIMIT,
  buildSelectionPath,
  matchCandidate,
  parseGrid,
  parseSavedState,
  serializeState,
  storageKeyForScope,
  wordFromPath,
} from "@/lib/word-search-engine";
import {
  EMPTY_WORD_SEARCH_STATS,
  WORD_SEARCH_STATS_KEY,
  readWordSearchStats,
  updateWordSearchStats,
} from "@/lib/word-search-stats";
import type {
  FoundWordSearchWord,
  SavedWordSearchState,
  WordSearchInteractionMode,
  WordSearchMode,
  WordSearchPlacement,
  WordSearchPoint,
  WordSearchPuzzle,
} from "@/types/word-search";

const ERROR_FLASH_MS = 600;
const TOAST_MS = 2000;

type Interaction = {
  mode: WordSearchInteractionMode;
  start: WordSearchPoint | null;
  path: WordSearchPoint[];
};

const IDLE_INTERACTION: Interaction = { mode: "idle", start: null, path: [] };

function shuffle<T>(items: T[]) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = result[i] as T;
    result[i] = result[j] as T;
    result[j] = a;
  }
  return result;
}

function loadSavedState(
  storageKey: string,
  scope: string,
  puzzleId: string,
  words: string[],
  gridSize: number,
): SavedWordSearchState | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const saved = parseSavedState(
      window.localStorage.getItem(storageKey),
      scope,
      puzzleId,
    );
    if (!saved) {
      return null;
    }

    const wordSet = new Set(words);
    const foundSet = new Set(
      saved.foundWords.map((foundWord) => foundWord.word),
    );
    const isValidPoint = (point: WordSearchPoint) =>
      point.r < gridSize && point.c < gridSize;
    const validFoundWords =
      foundSet.size === saved.foundWords.length &&
      saved.foundWords.every(
        (foundWord) =>
          wordSet.has(foundWord.word) && foundWord.path.every(isValidPoint),
      );
    const validHint = saved.hintCell === null || isValidPoint(saved.hintCell);
    const validHintWord =
      saved.hintWord === null || wordSet.has(saved.hintWord);

    if (!validFoundWords || !validHint || !validHintWord) {
      return null;
    }

    return saved;
  } catch {
    return null;
  }
}

export type UseWordSearchGameInput = {
  puzzle: WordSearchPuzzle;
  mode: WordSearchMode;
  /** daily 为 'YYYY-MM-DD'；practice 用 'practice_<puzzleId>' */
  date: string;
};

export function useWordSearchGame({
  puzzle,
  mode,
  date,
}: UseWordSearchGameInput) {
  const { puzzleId, difficulty, gridSize, grid, words } = puzzle;
  const isPractice = mode === "practice";

  const rows = useMemo(() => parseGrid(grid, gridSize), [grid, gridSize]);
  const storageKey = storageKeyForScope(mode, date, difficulty, puzzleId);
  const scope = isPractice ? `practice_${puzzleId}` : `${date}_${difficulty}`;

  const [initialSaved] = useState<SavedWordSearchState | null>(() =>
    loadSavedState(storageKey, scope, puzzleId, words, gridSize),
  );

  const [foundWords, setFoundWords] = useState<FoundWordSearchWord[]>(
    () => initialSaved?.foundWords ?? [],
  );
  const [hintsUsed, setHintsUsed] = useState(
    () => initialSaved?.hintsUsed ?? 0,
  );
  const [hintCell, setHintCell] = useState<WordSearchPoint | null>(
    () => initialSaved?.hintCell ?? null,
  );
  const [hintWord, setHintWord] = useState<string | null>(
    () => initialSaved?.hintWord ?? null,
  );
  const [elapsedMs, setElapsedMs] = useState(
    () => initialSaved?.elapsedMs ?? 0,
  );
  const [scoreSubmitted, setScoreSubmitted] = useState(
    () => initialSaved?.scoreSubmitted ?? false,
  );
  const [justWon, setJustWon] = useState(false);
  const [errorPath, setErrorPath] = useState<WordSearchPoint[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [interaction, setInteraction] = useState<Interaction>(IDLE_INTERACTION);

  const interactionRef = useRef(interaction);
  interactionRef.current = interaction;
  const errorTimerRef = useRef<number | null>(null);
  const messageTimerRef = useRef<number | null>(null);
  const pendingWordRef = useRef(false);
  const pendingHintRef = useRef(false);

  const isWon = foundWords.length >= words.length;
  const remainingWords = useMemo(
    () => words.filter((word) => !foundWords.some((fw) => fw.word === word)),
    [words, foundWords],
  );

  useEffect(() => {
    setIsLoaded(true);
  }, []);

  // 计时器：进行中每秒推进；胜利或恢复已完成局面时停止
  useEffect(() => {
    if (!isLoaded || isWon) {
      return;
    }
    const id = window.setInterval(() => {
      setElapsedMs((prev) => prev + 1000);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isLoaded, isWon]);

  // 持久化：进度/提示/用时全部落盘；justWon/errorPath/message 瞬态不落盘
  useEffect(() => {
    if (!isLoaded || typeof window === "undefined") {
      return;
    }

    const saved: SavedWordSearchState = {
      scope,
      puzzleId,
      foundWords,
      hintsUsed,
      hintCell,
      hintWord,
      elapsedMs,
      completed: isWon,
      scoreSubmitted,
    };

    try {
      window.localStorage.setItem(storageKey, serializeState(saved));
    } catch {
      // 存储不可用时静默跳过
    }
  }, [
    isLoaded,
    scope,
    puzzleId,
    storageKey,
    foundWords,
    hintsUsed,
    hintCell,
    hintWord,
    elapsedMs,
    isWon,
    scoreSubmitted,
  ]);

  useEffect(
    () => () => {
      if (errorTimerRef.current !== null) {
        window.clearTimeout(errorTimerRef.current);
      }
      if (messageTimerRef.current !== null) {
        window.clearTimeout(messageTimerRef.current);
      }
    },
    [],
  );

  const showMessage = useCallback((text: string) => {
    if (messageTimerRef.current !== null) {
      window.clearTimeout(messageTimerRef.current);
    }
    setMessage(text);
    messageTimerRef.current = window.setTimeout(() => {
      setMessage(null);
      messageTimerRef.current = null;
    }, TOAST_MS);
  }, []);

  const flashError = useCallback((path: WordSearchPoint[]) => {
    if (errorTimerRef.current !== null) {
      window.clearTimeout(errorTimerRef.current);
    }
    setErrorPath(path);
    errorTimerRef.current = window.setTimeout(() => {
      setErrorPath([]);
      setInteraction(IDLE_INTERACTION);
      errorTimerRef.current = null;
    }, ERROR_FLASH_MS);
  }, []);

  const reportScore = useCallback(() => {
    // fire-and-forget：失败静默
    void fetch("/api/word-search/scores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        puzzleId,
        mode,
        difficulty,
        ...(isPractice ? {} : { date }),
      }),
    }).catch(() => undefined);
  }, [puzzleId, mode, difficulty, isPractice, date]);

  const finishGame = useCallback(
    (hints: number) => {
      setJustWon(true);
      setScoreSubmitted(true);
      if (!isPractice) {
        try {
          const updated = updateWordSearchStats(
            readWordSearchStats() ?? { ...EMPTY_WORD_SEARCH_STATS },
            date,
            hints,
          );
          window.localStorage.setItem(
            WORD_SEARCH_STATS_KEY,
            JSON.stringify(updated),
          );
        } catch {
          // 统计写入失败静默
        }
      }
      reportScore();
    },
    [date, isPractice, reportScore],
  );

  const submitPath = useCallback(
    (path: WordSearchPoint[]) => {
      if (pendingWordRef.current) {
        return;
      }

      const candidate = wordFromPath(rows, path);
      const canonical = matchCandidate(candidate, remainingWords);
      if (!canonical) {
        flashError(path);
        return;
      }

      pendingWordRef.current = true;
      setInteraction(IDLE_INTERACTION);

      // 本地命中后仍需服务端权威确认
      void (async () => {
        try {
          const response = await fetch("/api/word-search/check", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ puzzleId, word: canonical, path }),
          });
          const result = (await response.json()) as {
            valid: boolean;
          };
          if (!result.valid) {
            flashError(path);
            return;
          }

          const foundWord: FoundWordSearchWord = {
            word: canonical,
            path,
            colorIndex: foundWords.length % FOUND_WORD_COLORS.length,
          };
          const nextFoundWords = [...foundWords, foundWord];
          setFoundWords(nextFoundWords);
          if (hintWord === canonical) {
            setHintCell(null);
            setHintWord(null);
          }
          if (nextFoundWords.length >= words.length) {
            finishGame(hintsUsed);
          }
        } catch {
          // 网络失败不计入找到，提示后由玩家重试，服务端权威不放行
          showMessage("Network error — please try again");
          setInteraction(IDLE_INTERACTION);
        } finally {
          pendingWordRef.current = false;
        }
      })();
    },
    [
      rows,
      remainingWords,
      flashError,
      showMessage,
      puzzleId,
      foundWords,
      hintWord,
      words.length,
      finishGame,
      hintsUsed,
    ],
  );

  const useHint = useCallback(() => {
    if (
      pendingHintRef.current ||
      isWon ||
      hintsUsed >= WORD_SEARCH_HINT_LIMIT ||
      remainingWords.length === 0
    ) {
      return;
    }

    const target = shuffle(remainingWords)[0];
    if (!target) {
      return;
    }

    pendingHintRef.current = true;
    void (async () => {
      try {
        const response = await fetch("/api/word-search/hint", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ puzzleId, word: target }),
        });
        const result = (await response.json()) as {
          valid: boolean;
          placement?: WordSearchPlacement;
        };
        if (!result.valid || !result.placement) {
          showMessage("No hint available");
          return;
        }
        setHintsUsed((count) => count + 1);
        setHintCell({ r: result.placement.row, c: result.placement.col });
        setHintWord(target);
      } catch {
        showMessage("Hint unavailable offline");
      } finally {
        pendingHintRef.current = false;
      }
    })();
  }, [isWon, hintsUsed, remainingWords, puzzleId, showMessage]);

  // 交互状态机：按下起点 → 拖动吸附直线 → 松手提交
  const handleCellPointerDown = useCallback(
    (r: number, c: number) => {
      if (isWon || pendingWordRef.current) {
        return;
      }
      const start = { r, c };
      setInteraction({ mode: "selecting", start, path: [start] });
    },
    [isWon],
  );

  const handleCellKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, r: number, c: number) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      event.preventDefault();
      if (isWon || pendingWordRef.current) {
        return;
      }

      const current = interactionRef.current;
      if (current.mode === "selecting" && current.start) {
        const path = buildSelectionPath(current.start, { r, c }, gridSize);
        if (path.length > 1) {
          submitPath(path);
        } else {
          setInteraction(IDLE_INTERACTION);
        }
        return;
      }

      const start = { r, c };
      setInteraction({ mode: "selecting", start, path: [start] });
    },
    [gridSize, isWon, submitPath],
  );

  const handlePointerMove = useCallback(
    (event: { clientX: number; clientY: number; buttons: number }) => {
      // 门控：纯 hover（未按键）不得选择
      if (event.buttons === 0) {
        return;
      }

      const { mode, start, path } = interactionRef.current;
      if (mode !== "selecting" || !start) {
        return;
      }

      const element = document.elementFromPoint(event.clientX, event.clientY);
      const cell = element?.closest("[data-word-search-cell]");
      if (!cell) {
        return;
      }

      const r = Number(cell.getAttribute("data-row"));
      const c = Number(cell.getAttribute("data-col"));
      if (!Number.isInteger(r) || !Number.isInteger(c)) {
        return;
      }

      const nextPath = buildSelectionPath(start, { r, c }, gridSize);
      if (
        nextPath.length !== path.length ||
        nextPath.some(
          (point, i) =>
            point.r !== (path[i]?.r ?? -1) || point.c !== (path[i]?.c ?? -1),
        )
      ) {
        setInteraction({ mode: "selecting", start, path: nextPath });
      }
    },
    [gridSize],
  );

  const handlePointerUp = useCallback(() => {
    const { mode, path } = interactionRef.current;
    if (mode !== "selecting") {
      return;
    }
    if (path.length > 1) {
      submitPath(path);
    } else {
      setInteraction(IDLE_INTERACTION);
    }
  }, [submitPath]);

  useEffect(() => {
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [handlePointerUp]);

  return {
    rows,
    gridSize,
    date,
    difficulty,
    isPractice,
    isLoaded,
    isWon,
    words,
    foundWords,
    hintsUsed,
    hintsRemaining: WORD_SEARCH_HINT_LIMIT - hintsUsed,
    hintCell,
    elapsedMs,
    justWon,
    errorPath,
    message,
    currentPath: interaction.path,
    handleCellPointerDown,
    handleCellKeyDown,
    handlePointerMove,
    useHint,
  };
}

export type UseWordSearchGameReturn = ReturnType<typeof useWordSearchGame>;
