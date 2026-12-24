"use client";

import { useMemo, useState } from "react";
import { Share2 } from "lucide-react";

import {
  DIFFICULTY_LABELS,
  formatDurationMs,
} from "@/lib/word-search-engine";
import { readWordSearchStats } from "@/lib/word-search-stats";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { WordSearchDifficulty } from "@/types/word-search";

type WordSearchWinModalProps = {
  isOpen: boolean;
  isPractice: boolean;
  isWon: boolean;
  difficulty: WordSearchDifficulty;
  elapsedMs: number;
  hintsUsed: number;
  shareText: string;
  onClose: () => void;
};

export default function WordSearchWinModal({
  isOpen,
  isPractice,
  isWon,
  difficulty,
  elapsedMs,
  hintsUsed,
  shareText,
  onClose,
}: WordSearchWinModalProps) {
  const [copied, setCopied] = useState(false);

  // 练习局不加载统计
  const stats = useMemo(
    () => (isOpen && !isPractice ? readWordSearchStats() : null),
    [isOpen, isPractice],
  );

  const handleShare = async () => {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ text: shareText });
        return;
      }
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // 用户取消分享或剪贴板不可用，静默
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-w-sm rounded-3xl border border-purple-200 bg-[#faf5ff]">
        <DialogHeader>
          <DialogTitle className="text-center text-2xl font-bold text-purple-950">
            {isWon ? "Puzzle complete!" : "Word Search Stats"}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4">
          <p className="text-center text-sm text-purple-700">
            Difficulty:{" "}
            <span className="font-semibold text-purple-950">
              {DIFFICULTY_LABELS[difficulty]}
            </span>
          </p>

          <div className="grid w-full grid-cols-2 gap-2 text-center">
            <div className="rounded-2xl border border-purple-200 bg-white px-2 py-3">
              <div className="text-xl font-bold tabular-nums text-purple-950">
                ⏱ {formatDurationMs(elapsedMs)}
              </div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-purple-500">
                Time
              </div>
            </div>
            <div className="rounded-2xl border border-purple-200 bg-white px-2 py-3">
              <div className="text-xl font-bold text-purple-950">
                {hintsUsed === 0 ? "⚡ None" : `💡 ${hintsUsed}`}
              </div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-purple-500">
                Hints
              </div>
            </div>
          </div>

          {stats ? (
            <div className="grid w-full grid-cols-4 gap-2 text-center">
              {[
                { label: "Played", value: stats.played },
                { label: "Won", value: stats.won },
                { label: "Streak", value: stats.currentStreak },
                { label: "No-hint clears", value: stats.perfectGames },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-2xl border border-purple-200 bg-white px-2 py-3"
                >
                  <div className="text-xl font-bold text-purple-950">{item.value}</div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-purple-500">
                    {item.label}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {isWon ? (
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#7c3aed] text-sm font-semibold text-white transition-colors hover:bg-[#6d28a8]"
            >
              <Share2 className="h-4 w-4" />
              {copied ? "Copied!" : "Share result"}
            </button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
