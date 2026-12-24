import type { WordSearchStats } from "@/types/word-search";

export const WORD_SEARCH_STATS_KEY = "word_search_stats";

export const EMPTY_WORD_SEARCH_STATS: WordSearchStats = {
  played: 0,
  won: 0,
  currentStreak: 0,
  maxStreak: 0,
  perfectGames: 0,
};

/**
 * 读取 localStorage 中的长期统计；缺失或损坏时返回 null。
 * 读取结果与 EMPTY_WORD_SEARCH_STATS 合并，容忍旧存档缺字段。
 */
export function readWordSearchStats(): WordSearchStats | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(WORD_SEARCH_STATS_KEY);
    return raw
      ? ({
          ...EMPTY_WORD_SEARCH_STATS,
          ...(JSON.parse(raw) as WordSearchStats),
        } as WordSearchStats)
      : null;
  } catch {
    return null;
  }
}

const utcDay = (date: string) =>
  Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
  );

/**
 * 每日连胜统计更新（纯函数）。完成当天任意 1 题即续 streak：
 * 同一天重复完成（不同难度）只计一次。练习模式不要调用。
 */
export function updateWordSearchStats(
  stats: WordSearchStats,
  date: string,
  hintsUsed: number,
): WordSearchStats {
  if (stats.lastWonDate === date) {
    return stats;
  }

  stats.played += 1;
  stats.won += 1;
  if (hintsUsed === 0) {
    stats.perfectGames += 1;
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  const prev = stats.lastWonDate ? utcDay(stats.lastWonDate) : null;
  const cur = utcDay(date);
  if (prev !== null && (cur - prev) / DAY_MS === 1) {
    stats.currentStreak += 1;
  } else {
    stats.currentStreak = 1;
  }
  stats.maxStreak = Math.max(stats.maxStreak, stats.currentStreak);
  stats.lastWonDate = date;
  return stats;
}
