"use client";

import type { FoundWordSearchWord } from "@/types/word-search";
import { cn } from "@/lib/utils";

type WordSearchWordListProps = {
  words: string[];
  foundWords: FoundWordSearchWord[];
};

export default function WordSearchWordList({
  words,
  foundWords,
}: WordSearchWordListProps) {
  const foundSet = new Set(foundWords.map((fw) => fw.word));

  return (
    <section className="w-full rounded-3xl border border-violet-100 bg-white p-4 shadow-[0_8px_24px_rgba(76,29,110,0.05)] sm:p-5 lg:flex lg:h-full lg:max-h-[560px] lg:flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-violet-100/80 pb-3">
        <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-stone-600">
          Words to find
        </h2>
        <span className="shrink-0 whitespace-nowrap rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-violet-700">
          {foundWords.length} / {words.length}
          <span className="sr-only"> words found</span>
        </span>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-3 sm:gap-2 lg:mt-4 lg:min-h-0 lg:grid-cols-1 lg:gap-1.5 lg:overflow-y-auto lg:pr-1">
        {words.map((word) => {
          const isFound = foundSet.has(word);
          return (
            <li
              key={word}
              className={cn(
                "flex min-h-8 items-center rounded-xl px-2.5 text-[13px] font-semibold uppercase tracking-[0.08em] transition-colors duration-300 sm:min-h-9",
                isFound
                  ? "bg-emerald-50 text-emerald-700 line-through decoration-emerald-600/40 decoration-2"
                  : "bg-stone-50 text-stone-700",
              )}
            >
              {word}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function WordSearchWordListSkeleton() {
  return (
    <section
      aria-hidden="true"
      className="w-full rounded-3xl border border-violet-100 bg-white p-4 shadow-[0_8px_24px_rgba(76,29,110,0.05)] sm:p-5 lg:flex lg:h-full lg:max-h-[560px] lg:flex-col"
    >
      <div className="flex items-center justify-between border-b border-violet-100/80 pb-3">
        <div className="h-3 w-24 animate-pulse rounded-full bg-stone-200" />
        <div className="h-6 w-12 animate-pulse rounded-full bg-violet-50" />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-3 sm:gap-2 lg:grid-cols-1">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-9 animate-pulse rounded-xl bg-stone-100" />
        ))}
      </div>
    </section>
  );
}
