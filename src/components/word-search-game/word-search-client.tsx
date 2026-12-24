"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check } from "lucide-react";

import {
  buildWordSearchShareText,
  dailyStorageKey,
  isScopeCompleted,
  readPracticeRecentIds,
  recordPracticeRecentId,
} from "@/lib/word-search-engine";
import { readWordSearchStats } from "@/lib/word-search-stats";
import { ShareDialog } from "@/components/share-dialog";
import WordSearchBoardLayout from "@/components/word-search-game/word-search-game-layout";
import WordSearchConfetti from "@/components/word-search-game/word-search-confetti";
import WordSearchGrid from "@/components/word-search-game/word-search-grid";
import {
  WordSearchActions,
  WordSearchActionsSkeleton,
  WordSearchTimer,
  WordSearchTimerSkeleton,
} from "@/components/word-search-game/word-search-hud";
import WordSearchWordList, {
  WordSearchWordListSkeleton,
} from "@/components/word-search-game/word-search-word-list";
import WordSearchWinModal from "@/components/word-search-game/word-search-win-modal";
import { useWordSearchGame } from "@/hooks/use-word-search-game";
import type {
  WordSearchDailyPayload,
  WordSearchDifficulty,
  WordSearchPuzzle,
} from "@/types/word-search";

const DIFFICULTIES: WordSearchDifficulty[] = ["easy", "medium", "hard"];

export function WordSearchLoadingSkeleton() {
  return (
    <div className="flex w-full flex-1 flex-col items-center lg:min-h-[max(38rem,calc(100dvh-10rem))] lg:justify-center lg:py-2">
      <WordSearchBoardLayout
        timer={<WordSearchTimerSkeleton />}
        wordList={<WordSearchWordListSkeleton />}
        actions={<WordSearchActionsSkeleton />}
        grid={
          <div className="w-full max-w-[560px] rounded-[28px] border border-[#d9c9e8] bg-[#45215f] p-3 shadow-[0_18px_45px_rgba(76,29,110,0.16)] sm:p-4">
            <div className="grid aspect-square w-full grid-cols-10 grid-rows-10">
              {Array.from({ length: 100 }, (_, i) => (
                <div
                  key={i}
                  className="m-[12%] animate-pulse rounded-full bg-white/10"
                />
              ))}
            </div>
          </div>
        }
      />
    </div>
  );
}

function WordSearchToast({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }

  return (
    <div
      role="status"
      className="fixed left-1/2 top-4 z-[110] -translate-x-1/2 rounded-full border border-purple-300/40 bg-[#3b0a5e]/95 px-5 py-2.5 text-sm font-semibold text-white shadow-lg"
    >
      {message}
    </div>
  );
}

type GameInnerProps = {
  puzzle: WordSearchPuzzle;
  mode: "daily" | "practice";
  date: string;
  onBack: () => void;
  onNewPracticePuzzle?: (() => void) | null;
};

function WordSearchGameInner({
  puzzle,
  mode,
  date,
  onBack,
  onNewPracticePuzzle,
}: GameInnerProps) {
  const game = useWordSearchGame({ puzzle, mode, date });
  const [confettiActive, setConfettiActive] = useState(false);
  const [winModalOpen, setWinModalOpen] = useState(false);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);

  // 胜利序列：仅"刚赢"（justWon）才自动播放；恢复的胜利保持静默
  useEffect(() => {
    if (!(game.isWon && game.isLoaded && game.justWon)) {
      return;
    }
    const confettiTimer = window.setTimeout(() => setConfettiActive(true), 50);
    const modalTimer = window.setTimeout(() => setWinModalOpen(true), 1500);
    return () => {
      window.clearTimeout(confettiTimer);
      window.clearTimeout(modalTimer);
    };
  }, [game.isWon, game.isLoaded, game.justWon]);

  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/word-search-game`
      : "https://wordlessgame.app/word-search-game";

  const shareText = buildWordSearchShareText({
    date,
    difficulty: game.difficulty,
    elapsedMs: game.elapsedMs,
    hintsUsed: game.hintsUsed,
    streak: game.isPractice ? 0 : (readWordSearchStats()?.currentStreak ?? 0),
    isPractice: game.isPractice,
    url: shareUrl,
  });

  const openShare = useCallback(() => setShareDialogOpen(true), []);

  return (
    <div className="flex w-full flex-1 select-none flex-col items-center lg:min-h-[max(38rem,calc(100dvh-10rem))] lg:justify-center lg:py-2">
      <WordSearchToast message={game.message} />
      <WordSearchConfetti active={confettiActive} />

      <WordSearchBoardLayout
        timer={<WordSearchTimer elapsedMs={game.elapsedMs} />}
        wordList={
          <WordSearchWordList words={game.words} foundWords={game.foundWords} />
        }
        actions={
          <WordSearchActions
            hintsRemaining={game.hintsRemaining}
            isPractice={game.isPractice}
            isWon={game.isWon}
            onBack={onBack}
            onShare={openShare}
            onUseHint={game.useHint}
            onNewPracticePuzzle={game.isPractice ? onNewPracticePuzzle : null}
          />
        }
        grid={
          <WordSearchGrid
            rows={game.rows}
            gridSize={game.gridSize}
            foundWords={game.foundWords}
            currentPath={game.currentPath}
            errorPath={game.errorPath}
            hintCell={game.hintCell}
            onCellPointerDown={game.handleCellPointerDown}
            onCellKeyDown={game.handleCellKeyDown}
            onPointerMove={game.handlePointerMove}
          />
        }
      />

      <ShareDialog
        isOpen={shareDialogOpen}
        onClose={() => setShareDialogOpen(false)}
        title="Share Word Search"
        description="Copy your Word Search result and challenge your friends."
        customShareText={shareText}
        url={shareUrl}
        theme="waffle"
      />

      <WordSearchWinModal
        isOpen={winModalOpen}
        isPractice={game.isPractice}
        isWon={game.isWon}
        difficulty={game.difficulty}
        elapsedMs={game.elapsedMs}
        hintsUsed={game.hintsUsed}
        shareText={shareText}
        onClose={() => setWinModalOpen(false)}
      />
    </div>
  );
}

const DIFFICULTY_META: Record<
  WordSearchDifficulty,
  { name: string; grid: string; words: string; blurb: string }
> = {
  easy: {
    name: "Easy",
    grid: "10×10",
    words: "6–8 words",
    blurb: "A relaxed warm-up",
  },
  medium: {
    name: "Medium",
    grid: "12×12",
    words: "8–10 words",
    blurb: "A balanced challenge",
  },
  hard: {
    name: "Hard",
    grid: "14×14",
    words: "12–14 words",
    blurb: "The biggest challenge",
  },
};

function DifficultySelect({
  mode,
  date,
  availableDifficulties = DIFFICULTIES,
  onSelect,
}: {
  mode: "daily" | "practice";
  date?: string;
  availableDifficulties?: WordSearchDifficulty[];
  onSelect: (difficulty: WordSearchDifficulty) => void;
}) {
  return (
    <div className="flex w-full flex-1 flex-col items-center justify-center gap-8 py-8 sm:py-12 lg:min-h-[max(38rem,calc(100dvh-10rem))]">
      <div className="flex max-w-xl flex-col items-center gap-3 text-center">
        <span className="rounded-full bg-violet-100 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-violet-700">
          {mode === "daily"
            ? `Daily Challenge · ${date ?? ""}`
            : "Unlimited Practice"}
        </span>
        <h2 className="text-3xl font-bold tracking-[-0.03em] text-stone-900 sm:text-4xl">
          Choose your difficulty
        </h2>
        <p className="text-sm leading-6 text-stone-500 sm:text-base">
          {mode === "daily"
            ? "Three boards today — words can run in all eight directions"
            : "Unlimited practice — words can run in all eight directions"}
        </p>
      </div>
      <div className="grid w-full max-w-3xl grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        {DIFFICULTIES.filter((difficulty) =>
          availableDifficulties.includes(difficulty),
        ).map((difficulty) => {
          const meta = DIFFICULTY_META[difficulty];
          const completed =
            mode === "daily" && date
              ? isScopeCompleted(dailyStorageKey(date, difficulty))
              : false;
          return (
            <button
              key={difficulty}
              type="button"
              onClick={() => onSelect(difficulty)}
              className="group flex flex-col items-start gap-2 rounded-3xl border border-stone-200 bg-white px-5 py-5 text-left shadow-[0_8px_24px_rgba(76,29,110,0.05)] transition-all duration-200 hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-[0_12px_28px_rgba(76,29,110,0.09)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 sm:px-6 sm:py-6"
            >
              <span className="flex items-center gap-1.5 text-xl font-bold tracking-tight text-stone-800">
                {meta.name}
                <Check
                  className={
                    completed ? "h-5 w-5 text-emerald-600" : "invisible h-5 w-5"
                  }
                  aria-label={completed ? "Completed" : undefined}
                  aria-hidden={completed ? undefined : true}
                />
              </span>
              <span className="text-sm font-semibold tabular-nums text-violet-700">
                {meta.grid} · {meta.words}
              </span>
              <span className="text-sm leading-6 text-stone-500">
                {meta.blurb}
              </span>
              {/* 完成徽标位置始终预留，避免完成态切换引发卡片高度变化 */}
              <span
                className={
                  completed
                    ? "mt-1 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-700"
                    : "invisible mt-1 rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-wider"
                }
                aria-hidden={completed ? undefined : true}
              >
                Completed
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

type WordSearchClientProps = {
  initialDate?: string;
};

export default function WordSearchClient({
  initialDate,
}: WordSearchClientProps) {
  const searchParams = useSearchParams();
  const modeParam = searchParams.get("mode");
  const isPractice = modeParam === "practice" || modeParam === "unlimited";
  const dateParam = searchParams.get("date") ?? initialDate ?? null;
  const difficultyParam = searchParams.get("difficulty");
  const hasUrlDifficulty = DIFFICULTIES.includes(
    difficultyParam as WordSearchDifficulty,
  );
  const initialDifficulty: WordSearchDifficulty = hasUrlDifficulty
    ? (difficultyParam as WordSearchDifficulty)
    : "easy";

  const [dailyPayload, setDailyPayload] =
    useState<WordSearchDailyPayload | null>(null);
  const [practicePuzzle, setPracticePuzzle] = useState<WordSearchPuzzle | null>(
    null,
  );
  const [dailyDifficulty, setDailyDifficulty] =
    useState<WordSearchDifficulty>(initialDifficulty);
  const [practiceDifficulty, setPracticeDifficulty] =
    useState<WordSearchDifficulty>(initialDifficulty);
  // 先选难度再进棋盘；URL 显式带 difficulty 时跳过选择
  const [dailyChosen, setDailyChosen] = useState(hasUrlDifficulty);
  const [practiceChosen, setPracticeChosen] = useState(hasUrlDifficulty);
  const [practiceRound, setPracticeRound] = useState(0);
  const [loading, setLoading] = useState(!isPractice);

  // 每日模式：一次拉取三档
  useEffect(() => {
    if (isPractice) {
      return;
    }
    let cancelled = false;

    async function loadDaily() {
      setLoading(true);
      try {
        const url = `/api/word-search/daily${dateParam ? `?date=${encodeURIComponent(dateParam)}` : ""}`;
        const response = await fetch(url, { cache: "no-store" });
        const payload = (await response.json()) as {
          data: WordSearchDailyPayload | null;
        };
        if (!cancelled) {
          setDailyPayload(payload.data ?? null);
        }
      } catch {
        if (!cancelled) {
          setDailyPayload(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadDaily();
    return () => {
      cancelled = true;
    };
  }, [isPractice, dateParam]);

  // 练习模式：选定难度后按难度抽题，practiceRound 变化时换新题
  useEffect(() => {
    if (!isPractice || !practiceChosen) {
      return;
    }
    let cancelled = false;

    async function loadPractice() {
      setLoading(true);
      try {
        // 排除最近见过的题（含中途放弃），与服务端最近完成排除互补
        const exclude = readPracticeRecentIds().join(",");
        const response = await fetch(
          `/api/word-search/practice?difficulty=${practiceDifficulty}${exclude ? `&exclude=${encodeURIComponent(exclude)}` : ""}`,
          { cache: "no-store" },
        );
        const payload = (await response.json()) as {
          data: WordSearchPuzzle | null;
        };
        if (!cancelled) {
          setPracticePuzzle(payload.data ?? null);
          if (payload.data) {
            recordPracticeRecentId(payload.data.puzzleId);
          }
        }
      } catch {
        if (!cancelled) {
          setPracticePuzzle(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadPractice();
    return () => {
      cancelled = true;
    };
  }, [isPractice, practiceChosen, practiceDifficulty, practiceRound]);

  const activeDailyPuzzle = useMemo(
    () =>
      dailyPayload?.puzzles.find((p) => p.difficulty === dailyDifficulty) ??
      null,
    [dailyPayload, dailyDifficulty],
  );

  const handleNewPracticePuzzle = useCallback(() => {
    setPracticeRound((round) => round + 1);
  }, []);

  if (loading) {
    return <WordSearchLoadingSkeleton />;
  }

  if (isPractice) {
    if (!practiceChosen) {
      return (
        <DifficultySelect
          mode="practice"
          onSelect={(difficulty) => {
            setPracticeDifficulty(difficulty);
            setPracticeChosen(true);
          }}
        />
      );
    }
    return (
      <div className="flex w-full flex-1 flex-col items-center gap-5">
        {practicePuzzle ? (
          <WordSearchGameInner
            key={practicePuzzle.puzzleId}
            puzzle={practicePuzzle}
            mode="practice"
            date={`practice_${practicePuzzle.puzzleId}`}
            onBack={() => {
              setPracticeChosen(false);
              setPracticePuzzle(null);
            }}
            onNewPracticePuzzle={handleNewPracticePuzzle}
          />
        ) : (
          <div className="flex min-h-[420px] w-full items-center justify-center">
            <p className="rounded-3xl border border-stone-200 bg-white px-8 py-6 text-center text-sm font-semibold text-stone-600 shadow-sm">
              No practice puzzle available right now.
            </p>
          </div>
        )}
      </div>
    );
  }

  if (!dailyPayload) {
    return (
      <div className="flex min-h-[420px] w-full items-center justify-center">
        <p className="rounded-3xl border border-stone-200 bg-white px-8 py-6 text-center text-sm font-semibold text-stone-600 shadow-sm">
          No puzzle available today.
        </p>
      </div>
    );
  }

  if (!dailyChosen || !activeDailyPuzzle) {
    return (
      <DifficultySelect
        mode="daily"
        date={dailyPayload.date}
        availableDifficulties={dailyPayload.puzzles.map(
          (puzzle) => puzzle.difficulty,
        )}
        onSelect={(difficulty) => {
          setDailyDifficulty(difficulty);
          setDailyChosen(true);
        }}
      />
    );
  }

  return (
    <div className="flex w-full flex-1 flex-col items-center gap-5">
      {/* 换题必须整体重挂载 */}
      <WordSearchGameInner
        key={activeDailyPuzzle.puzzleId}
        puzzle={activeDailyPuzzle}
        mode="daily"
        date={dailyPayload.date}
        onBack={() => setDailyChosen(false)}
      />
    </div>
  );
}
