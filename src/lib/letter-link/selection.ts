import type {
  DailyManifestEntry,
  Difficulty,
  LetterLinkLevel,
} from "../../types/letter-link.ts";

export const DAILY_LEVEL_COOLDOWN_DAYS = 30;

function latestVersions(levels: LetterLinkLevel[]): LetterLinkLevel[] {
  const latest = new Map<string, LetterLinkLevel>();
  for (const level of levels) {
    const current = latest.get(level.id);
    if (!current || level.contentVersion > current.contentVersion) latest.set(level.id, level);
  }
  return [...latest.values()];
}

export function getUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function hashContentKey(value: string): number {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export type DailySelection = {
  level: LetterLinkLevel;
  dateKey: string;
  contentKey: string;
  isFallback: boolean;
};

export function getDailySelection(
  levels: LetterLinkLevel[],
  manifestEntries: DailyManifestEntry[],
  date = new Date(),
): DailySelection {
  const dailyLevels = latestVersions(levels).filter(
    (level) => level.status === "published" && level.review.approved && level.mode === "daily" && level.theme,
  );
  if (dailyLevels.length === 0) throw new Error("No validated daily levels are available");
  const dateKey = getUtcDateKey(date);
  const entry = manifestEntries.find(
    (candidate) => candidate.date === dateKey && candidate.locale === "en-US",
  );
  const scheduledLevel = entry
    ? levels.find(
        (level) =>
          level.id === entry.levelId &&
          level.contentVersion === entry.contentVersion &&
          level.status === "published" &&
          level.review.approved &&
          level.mode === "daily" &&
          Boolean(level.theme),
      )
    : undefined;
  const recentLevelIds = new Set(
    manifestEntries.filter((candidate) => {
      if (candidate.locale !== "en-US" || candidate.date >= dateKey) return false;
      const age = Math.round((Date.parse(`${dateKey}T00:00:00Z`) - Date.parse(`${candidate.date}T00:00:00Z`)) / 86400000);
      return age > 0 && age <= DAILY_LEVEL_COOLDOWN_DAYS;
    }).map((candidate) => candidate.levelId),
  );
  const fallbackPool = dailyLevels.filter((level) => !recentLevelIds.has(level.id));
  const fallbackCandidates = fallbackPool.length > 0 ? fallbackPool : dailyLevels;
  const level = scheduledLevel ?? fallbackCandidates[hashContentKey(`en-US:${dateKey}:fallback`) % fallbackCandidates.length];
  if (!level) throw new Error(`No daily fallback is available for ${dateKey}`);

  return {
    level,
    dateKey,
    contentKey: `${dateKey}:en-US:${level.contentVersion}:${level.id}`,
    isFallback: !scheduledLevel,
  };
}

export function selectPracticeLevel(
  levels: LetterLinkLevel[],
  difficulty: Difficulty,
  recentPractice: string[],
  seed = "practice",
  excludedLevelId?: string,
  completedLevelIds: string[] = [],
): LetterLinkLevel {
  const practiceLevels = latestVersions(levels).filter(
    (level) => level.status === "published" && level.review.approved && level.mode === "practice" && !level.theme,
  );
  const difficultyLevels = practiceLevels.filter((level) => level.difficulty === difficulty);
  if (difficultyLevels.length === 0) throw new Error(`No ${difficulty} practice levels are available`);

  const completed = new Set(completedLevelIds);
  const uncompleted = difficultyLevels.filter((level) => !completed.has(level.id));
  const withoutCurrent = uncompleted.filter((level) => level.id !== excludedLevelId);
  const freshUncompleted = withoutCurrent.filter((level) => !recentPractice.includes(level.id));

  let pool: LetterLinkLevel[];
  if (freshUncompleted.length > 0) {
    pool = freshUncompleted;
  } else if (withoutCurrent.length > 0) {
    pool = withoutCurrent;
  } else {
    const replayBase = difficultyLevels.filter((level) => level.id !== excludedLevelId);
    const rotationBase = replayBase.length > 0 ? replayBase : difficultyLevels;
    const freshReplay = rotationBase.filter((level) => !recentPractice.includes(level.id));
    pool = freshReplay.length > 0 ? freshReplay : rotationBase;
  }

  const level = pool[hashContentKey(`${difficulty}:${seed}:${recentPractice.join(",")}`) % pool.length];
  if (!level) throw new Error(`No practice level can be selected for ${difficulty}`);
  return level;
}
