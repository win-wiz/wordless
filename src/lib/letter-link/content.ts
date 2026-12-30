import levelData from "../../data/letter-link-levels.json";
import manifestData from "../../data/letter-link-daily-manifest.json";
import {
  getDailySelection as selectDaily,
  selectPracticeLevel as selectPractice,
} from "./selection.ts";
import type {
  DailyManifestEntry,
  Difficulty,
  LetterLinkLevel,
} from "../../types/letter-link.ts";

export const letterLinkLevels = levelData as LetterLinkLevel[];
const manifestEntries = manifestData.entries as DailyManifestEntry[];

export type { DailySelection } from "./selection.ts";
export { getUtcDateKey, hashContentKey } from "./selection.ts";

export function getDailySelection(date = new Date()): ReturnType<typeof selectDaily> {
  return selectDaily(letterLinkLevels, manifestEntries, date);
}

export function getBundledDailyForDateKey(dateKey: string): ReturnType<typeof selectDaily> {
  return selectDaily(letterLinkLevels, manifestEntries, new Date(`${dateKey}T12:00:00Z`));
}

export function selectPracticeLevel(
  difficulty: Difficulty,
  recentPractice: string[],
  seed = "practice",
  excludedLevelId?: string,
  completedLevelIds: string[] = [],
): LetterLinkLevel {
  return selectPractice(letterLinkLevels, difficulty, recentPractice, seed, excludedLevelId, completedLevelIds);
}
