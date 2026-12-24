"use client";

import { LayoutGrid, Lightbulb, RotateCcw, Share2, Timer } from "lucide-react";

import { formatDurationMs } from "@/lib/word-search-engine";
import { cn } from "@/lib/utils";

type WordSearchTimerProps = {
  elapsedMs: number;
};

export function WordSearchTimer({ elapsedMs }: WordSearchTimerProps) {
  return (
    <div className="flex w-full items-center justify-between gap-4 rounded-2xl border border-violet-100 bg-white px-4 py-3 shadow-[0_8px_24px_rgba(76,29,110,0.05)]">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
          <Timer className="h-[18px] w-[18px]" />
        </span>
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-stone-500">
          Time
        </span>
      </div>
      <span className="text-2xl font-bold tabular-nums tracking-tight text-stone-800">
        {formatDurationMs(elapsedMs)}
      </span>
    </div>
  );
}

export function WordSearchTimerSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex w-full items-center justify-between rounded-2xl border border-violet-100 bg-white px-4 py-3"
    >
      <div className="h-9 w-24 animate-pulse rounded-xl bg-violet-50" />
      <div className="h-7 w-16 animate-pulse rounded-lg bg-stone-100" />
    </div>
  );
}

const BUTTON_BASE_CLASS =
  "inline-flex h-12 items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 focus-visible:ring-offset-2 active:translate-y-px";

const PRIMARY_BUTTON_CLASS = cn(
  BUTTON_BASE_CLASS,
  "border-violet-600 bg-violet-600 text-white shadow-[0_6px_16px_rgba(124,58,237,0.18)] hover:border-violet-700 hover:bg-violet-700",
);

const SECONDARY_BUTTON_CLASS = cn(
  BUTTON_BASE_CLASS,
  "border-stone-200 bg-white text-stone-700 shadow-[0_6px_16px_rgba(76,29,110,0.04)] hover:border-violet-200 hover:bg-violet-50 hover:text-violet-700",
);

type WordSearchActionsProps = {
  hintsRemaining: number;
  isPractice: boolean;
  isWon: boolean;
  onShare: () => void;
  onUseHint: () => void;
  onNewPracticePuzzle?: (() => void) | null;
  onBack: () => void;
};

export function WordSearchActions({
  hintsRemaining,
  isPractice,
  isWon,
  onShare,
  onUseHint,
  onNewPracticePuzzle,
  onBack,
}: WordSearchActionsProps) {
  const hintReady = hintsRemaining > 0 && !isWon;

  return (
    <div className="flex w-full flex-wrap items-stretch gap-2.5 lg:flex-col lg:flex-nowrap">
      <button
        type="button"
        disabled={!hintReady}
        onClick={onUseHint}
        className={cn(
          "min-w-[120px] flex-1 lg:flex-none",
          hintReady
            ? PRIMARY_BUTTON_CLASS
            : cn(
                BUTTON_BASE_CLASS,
                "cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400",
              ),
        )}
      >
        <Lightbulb className="h-4 w-4" />
        Hint
        <span
          className={cn(
            "inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums",
            hintReady
              ? "bg-violet-800/35 text-white"
              : "bg-stone-200 text-stone-500",
          )}
        >
          ×{hintsRemaining}
        </span>
      </button>

      {isWon ? (
        <button
          type="button"
          onClick={onShare}
          className={cn(
            "min-w-[120px] flex-1 lg:flex-none",
            PRIMARY_BUTTON_CLASS,
          )}
        >
          <Share2 className="h-4 w-4" />
          Share
        </button>
      ) : null}

      {isPractice && onNewPracticePuzzle ? (
        <button
          type="button"
          onClick={onNewPracticePuzzle}
          className={cn(
            "min-w-[120px] flex-1 lg:flex-none",
            SECONDARY_BUTTON_CLASS,
          )}
        >
          <RotateCcw className="h-4 w-4" />
          New puzzle
        </button>
      ) : null}

      <button
        type="button"
        onClick={onBack}
        className={cn(
          "min-w-[120px] flex-1 lg:flex-none",
          SECONDARY_BUTTON_CLASS,
        )}
      >
        <LayoutGrid className="h-4 w-4" />
        Change difficulty
      </button>
    </div>
  );
}

export function WordSearchActionsSkeleton() {
  return (
    <div aria-hidden="true" className="flex w-full gap-2.5 lg:flex-col">
      <div className="h-12 flex-1 animate-pulse rounded-2xl border border-violet-100 bg-violet-100/70" />
      <div className="h-12 flex-1 animate-pulse rounded-2xl border border-stone-200 bg-stone-100" />
    </div>
  );
}
