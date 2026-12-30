"use client";

import { ArrowRight, Check, Lightbulb, Share2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { GameMode, GameState, LetterLinkLevel } from "@/types/letter-link";

type CompletionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: GameMode;
  level: LetterLinkLevel;
  state: GameState;
  onNext: () => void;
  onShare: () => void;
};

export function CompletionDialog({
  open,
  onOpenChange,
  mode,
  level,
  state,
  onNext,
  onShare,
}: CompletionDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target =
            document.querySelector<HTMLButtonElement>("[data-letter-node-id]:not([disabled])") ??
            document.querySelector<HTMLButtonElement>('button[aria-label="How to play Letter Links"]');
          target?.focus({ preventScroll: true });
        }}
        className="max-w-md rounded-3xl border-violet-100 bg-white p-6 text-stone-800 shadow-[0_24px_60px_rgba(76,29,110,0.14)] sm:p-8"
      >
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
          <Check className="h-8 w-8" strokeWidth={2.5} />
        </div>
        <DialogHeader className="text-center sm:text-center">
          <div className="mb-1 flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-violet-600">
            Puzzle complete
          </div>
          <DialogTitle className="text-2xl font-bold tracking-tight text-stone-800 sm:text-3xl">
            {mode === "daily" ? "Today’s connections are complete" : "Beautifully connected"}
          </DialogTitle>
          <DialogDescription className="pt-2 text-sm leading-6 text-stone-500">
            {mode === "daily" && level.theme
              ? `You finished “${level.theme.label}”. Come back tomorrow for a fresh theme.`
              : "You found every word. Another puzzle is ready when you are."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl border border-violet-100 bg-violet-50/50 px-2 py-3">
            <div className="text-xl font-bold tabular-nums text-stone-800">{level.words.length}</div>
            <div className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Words</div>
          </div>
          <div className="rounded-2xl border border-violet-100 bg-violet-50/50 px-2 py-3">
            <div className="text-xl font-bold tabular-nums text-stone-800">{state.claimedBonusWords.length}</div>
            <div className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Bonus</div>
          </div>
          <div className="rounded-2xl border border-violet-100 bg-violet-50/50 px-2 py-3">
            <div className="flex items-center justify-center gap-1 text-xl font-bold tabular-nums text-stone-800">
              <Lightbulb className="h-4 w-4 text-amber-500" /> {state.hintsUsed}
            </div>
            <div className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-stone-500">Hints used</div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row">
          {mode === "daily" && (
            <button
              type="button"
              onClick={onShare}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-stone-200 bg-white px-5 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 motion-reduce:transition-none"
            >
              <Share2 className="h-4 w-4" /> Share result
            </button>
          )}
          <button
            type="button"
            onClick={onNext}
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-violet-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 focus-visible:ring-offset-2 motion-reduce:transition-none"
          >
            {mode === "daily" ? "Try practice" : "Next puzzle"} <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
