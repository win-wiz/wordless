"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import type {
  WordSearchArchiveEntry,
  WordSearchDifficulty,
} from "@/types/word-search";

const DIFFICULTY_ORDER: WordSearchDifficulty[] = ["easy", "medium", "hard"];

const DIFFICULTY_DOT_COLORS: Record<WordSearchDifficulty, string> = {
  easy: "#86efac",
  medium: "#fcd34d",
  hard: "#f9a8d4",
};

const WEEKDAY_LABELS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function currentUtcMonth(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(month: string, delta: number): string {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1 + delta;
  const shifted = new Date(Date.UTC(year, monthIndex, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string): string {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1;
  return new Date(Date.UTC(year, monthIndex, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function daysInMonth(month: string): number {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1;
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function firstWeekday(month: string): number {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1;
  return new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
}

export default function WordSearchArchiveCalendar() {
  const [month, setMonth] = useState(currentUtcMonth);
  const [entries, setEntries] = useState<WordSearchArchiveEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const response = await fetch(`/api/word-search/archive?month=${month}`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          data?: WordSearchArchiveEntry[];
        };
        if (!cancelled) {
          setEntries(payload.data ?? []);
        }
      } catch {
        if (!cancelled) {
          setEntries([]);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [month]);

  const byDate = useMemo(() => {
    const map = new Map<string, WordSearchArchiveEntry>();
    for (const entry of entries ?? []) {
      map.set(entry.date, entry);
    }
    return map;
  }, [entries]);

  const todayUtc = useMemo(() => {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
  }, []);

  const atCurrentMonth = month >= currentUtcMonth();

  const cells: (string | null)[] = useMemo(() => {
    const offset = firstWeekday(month);
    const total = daysInMonth(month);
    const list: (string | null)[] = Array.from({ length: offset }, () => null);
    for (let day = 1; day <= total; day += 1) {
      list.push(`${month}-${String(day).padStart(2, "0")}`);
    }
    return list;
  }, [month]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setMonth((m) => shiftMonth(m, -1))}
          className="inline-flex h-9 items-center gap-1 rounded-full border border-stone-200 bg-white px-4 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-100"
        >
          <ChevronLeft className="h-4 w-4" />
          Previous
        </button>
        <h2 className="text-lg font-bold text-stone-800">{monthLabel(month)}</h2>
        <button
          type="button"
          disabled={atCurrentMonth}
          onClick={() => setMonth((m) => shiftMonth(m, 1))}
          className={cn(
            "inline-flex h-9 items-center gap-1 rounded-full border px-4 text-sm font-medium transition-colors",
            atCurrentMonth
              ? "cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400"
              : "border-stone-200 bg-white text-stone-600 hover:bg-stone-100",
          )}
        >
          Next
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {WEEKDAY_LABELS.map((label) => (
          <div
            key={label}
            className="pb-1 text-center text-[11px] font-semibold uppercase tracking-wide text-stone-400"
          >
            {label}
          </div>
        ))}

        {cells.map((date, index) => {
          if (date === null) {
            return <div key={`blank-${index}`} />;
          }

          const entry = byDate.get(date);
          const isFuture = date > todayUtc;
          const completedDifficulties = new Set(
            entry?.puzzles.filter((p) => p.completed).map((p) => p.difficulty) ??
              [],
          );
          const anyCompleted = completedDifficulties.size > 0;

          const dayNumber = Number(date.slice(8, 10));
          const content = (
            <>
              <span
                className={cn(
                  "text-sm font-semibold",
                  anyCompleted ? "text-stone-900" : "text-stone-600",
                )}
              >
                {dayNumber}
              </span>
              {entry ? (
                <span className="flex items-center gap-1" aria-hidden="true">
                  {DIFFICULTY_ORDER.map((difficulty) => (
                    <span
                      key={difficulty}
                      className="h-1.5 w-1.5 rounded-full border border-stone-300 sm:h-2 sm:w-2"
                      style={
                        completedDifficulties.has(difficulty)
                          ? {
                              backgroundColor: DIFFICULTY_DOT_COLORS[difficulty],
                              borderColor: "transparent",
                            }
                          : undefined
                      }
                    />
                  ))}
                </span>
              ) : null}
            </>
          );

          const cellClass = cn(
            "flex aspect-square flex-col items-center justify-center gap-1 rounded-2xl border text-center transition-colors",
            anyCompleted
              ? "border-emerald-300 bg-emerald-50 shadow-sm"
              : "border-stone-200 bg-white/80",
            entry && !isFuture ? "hover:bg-stone-100" : "opacity-60",
          );

          if (!entry || isFuture) {
            return (
              <div key={date} className={cellClass} aria-disabled="true">
                {content}
              </div>
            );
          }

          return (
            <Link
              key={date}
              href={`/word-search-game?date=${date}`}
              className={cellClass}
              aria-label={`Play Word Search for ${date}`}
            >
              {content}
            </Link>
          );
        })}
      </div>

      {entries !== null && entries.length === 0 ? (
        <p className="rounded-3xl border border-stone-200 bg-white/80 px-6 py-8 text-center text-sm text-stone-600">
          No archived puzzles for this month yet.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-4 text-xs text-stone-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: DIFFICULTY_DOT_COLORS.easy }} />
          Easy
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: DIFFICULTY_DOT_COLORS.medium }} />
          Medium
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: DIFFICULTY_DOT_COLORS.hard }} />
          Hard
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-sm border border-emerald-300 bg-emerald-50" />
          Day complete (any difficulty)
        </span>
      </div>
    </div>
  );
}
