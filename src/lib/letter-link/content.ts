import levelData from "../../data/letter-link-levels.json";
import manifestData from "../../data/letter-link-daily-manifest.json";
import {
  getDailySelection as selectDaily,
  selectPracticeLevel as selectPractice,
} from "./selection";
import type {
  DailyManifestEntry,
  Difficulty,
  LetterLinkLevel,
} from "../../types/letter-link";

export const letterLinkLevels = levelData as LetterLinkLevel[];
const manifestEntries = manifestData.entries as DailyManifestEntry[];

export type { DailySelection } from "./selection";
export { getUtcDateKey, hashContentKey } from "./selection";

export function getDailySelection(date = new Date()): ReturnType<typeof selectDaily> {
  return selectDaily(letterLinkLevels, manifestEntries, date);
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
