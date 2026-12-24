import Link from "next/link";
import { type Metadata } from "next";

import WordSearchArchiveCalendar from "@/components/word-search-game/word-search-archive-calendar";

export const metadata: Metadata = {
  title: "Word Search Archive - Past Daily Puzzles | Wordless",
  description:
    "Browse and replay past daily Word Search puzzles. Each day offers Easy, Medium, and Hard boards — see which ones you have completed.",
  robots: "index, follow",
};

export default function WordSearchArchivePage() {
  return (
    <div className="flex min-h-dvh w-full flex-col bg-[#f5f0ea]">
      <div className="mx-auto w-full max-w-3xl px-4 py-10">
        <header className="mb-8 flex flex-col gap-2">
          <h1 className="text-3xl font-bold tracking-tight text-stone-800">
            Word Search Archive
          </h1>
          <p className="text-sm text-stone-500">
            Replay past daily boards and track your completions across all three
            difficulties.
          </p>
          <Link
            href="/word-search-game"
            className="text-sm font-medium text-stone-600 underline-offset-4 hover:text-stone-900 hover:underline"
          >
            ← Back to today&apos;s puzzles
          </Link>
        </header>

        <WordSearchArchiveCalendar />
      </div>
    </div>
  );
}
