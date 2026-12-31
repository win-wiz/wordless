import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import {
  FREE_HINTS_PER_PUZZLE,
  applyHint,
  applyLetterHint,
  applySubmission,
  buildBoard,
  createInitialState,
  enterNode,
  findPathForWord,
  getHintCandidates,
  getLetterHintCandidates,
  getLetterHintLetters,
  getRemainingHints,
  pathToWord,
} from "../src/lib/letter-link/engine.ts";
import { getDailySelection, selectPracticeLevel } from "../src/lib/letter-link/selection.ts";
import { getDateKeyInTimeZone, nextMidnightDelayMs, getDailyDateKey, DAILY_TIMEZONE } from "../src/lib/letter-link/daily-clock.ts";
import { buildLetterLinkShareText, LETTER_LINK_SHARE_URL } from "../src/lib/letter-link/share.ts";
import { createEmptySave, getCompletedPracticeIds, getCompletedPracticeIdsFromSave, getEffectiveCompletedPracticeIds, getSavedState, MAX_PRACTICE_STATES, sanitizeGameState, sanitizeSave, storeState } from "../src/lib/letter-link/persistence.ts";
import { DIFFICULTY_CONFIG, buildLevel, buildManifest, collectPriorVersions, layoutWords, normalizeReview, packHash, reviewAccepts, validateLevel } from "./lib/letter-link-content.mjs";
import { promoteGeneratedLevel, validatePublication } from "./lib/letter-link-validation.mjs";
import { sampleSubsets } from "./generate-letter-link-content.mjs";

let checks = 0;
function check(value, message) {
  assert.ok(value, message);
  checks += 1;
}

const levels = JSON.parse(await readFile(new URL("../src/data/letter-link-levels.json", import.meta.url), "utf8"));
const manifest = JSON.parse(await readFile(new URL("../src/data/letter-link-daily-manifest.json", import.meta.url), "utf8"));
const dictionary = JSON.parse(await readFile(new URL("../content/letter-link-dictionary.json", import.meta.url), "utf8"));
const latestById = new Map();
for (const level of levels) {
  if (!latestById.has(level.id) || level.contentVersion > latestById.get(level.id).contentVersion) latestById.set(level.id, level);
}
const currentLevels = [...latestById.values()];
const currentDaily = currentLevels.filter((level) => level.mode === "daily");
const currentPractice = currentLevels.filter((level) => level.mode === "practice");
check(currentDaily.length >= 30, "Expected at least 30 current daily levels");
check(currentPractice.filter((level) => level.difficulty === "easy").length >= 8, "Expected at least 8 easy practice levels");
check(currentPractice.filter((level) => level.difficulty === "medium").length >= 8, "Expected at least 8 medium practice levels");
check(currentPractice.filter((level) => level.difficulty === "hard").length >= 8, "Expected at least 8 hard practice levels");
check(new Set(currentLevels.map((level) => level.id)).size === currentLevels.length, "Current level IDs must be unique");
check(new Set(levels.map((level) => `${level.id}@${level.contentVersion}`)).size === levels.length, "Level version keys must be unique");
check(levels.filter((level) => level.mode === "daily").every((level) => level.theme), "Every daily level needs a theme");
check(levels.filter((level) => level.mode === "practice").every((level) => !level.theme), "Practice levels must not contain themes");

const repeatedLetterLevel = {
  ...levels[0],
  id: "engine-repeated-letter-check",
  letters: ["A", "T", "A"],
  words: [{ id: "at", text: "AT", row: 0, column: 0, direction: "across" }],
  bonusWords: [],
  rows: 1,
  columns: 2,
  rewards: { target: 5, bonus: 2, completion: 20 },
  hintCost: 20,
  startingCoins: 50,
};
check(enterNode(["letter-0", "letter-1"], "letter-0").join(",") === "letter-0", "Backtracking removes the last node");
check(enterNode(["letter-0", "letter-1"], "letter-0").length === 1, "Backtracking does not append a duplicate");
check(pathToWord(repeatedLetterLevel, ["letter-0", "letter-1"]) === "AT", "Ordered path spells the target");
check(pathToWord(repeatedLetterLevel, ["letter-1", "letter-0"]) === "TA", "Sorted letters cannot replace path order");
check(pathToWord(repeatedLetterLevel, ["letter-0", "letter-0"]) === "", "A node cannot be reused");
check(pathToWord(repeatedLetterLevel, ["letter-", "letter-1"]) === "", "Malformed node IDs cannot alias a real node");
check(pathToWord(repeatedLetterLevel, ["letter-00", "letter-1"]) === "", "Alternate node ID formats cannot bypass node identity");
check(sanitizeGameState(levels[0], { solvedWordIds: [levels[0].words[0].id] }).revealedCellKeys.length >= levels[0].words[0].text.length, "Restoring a solved word rebuilds all its revealed cells");
check(findPathForWord(repeatedLetterLevel, "AT").join(",") === "letter-0,letter-1", "Solver distinguishes repeated letter nodes");

for (const level of levels) {
  let state = createInitialState(level);
  const hintCandidates = getHintCandidates(level, state);
  check(hintCandidates.length > 0, `${level.id}: hint candidates exist`);
  let hintState = state;
  for (let index = 0; index < FREE_HINTS_PER_PUZZLE; index += 1) {
    const hint = applyHint(level, hintState, () => 0);
    check(
      hint.kind === "revealed" &&
      hint.state.hintsUsed === index + 1 &&
      hint.state.revealedCellKeys.length === hintState.revealedCellKeys.length + 1 &&
      hint.state.score === hintState.score + (level.scorePerCell ?? 10),
      `${level.id}: free hint reveals and scores exactly one new cell`,
    );
    hintState = hint.state;
  }
  check(getRemainingHints(hintState) === 0, `${level.id}: hints exhausted after FREE_HINTS_PER_PUZZLE uses`);
  const overLimitHint = applyHint(level, hintState, () => 0);
  check(overLimitHint.kind === "limit-reached" && overLimitHint.state.revealedCellKeys.length === hintState.revealedCellKeys.length, `${level.id}: over-limit hint is atomic`);
  const availableLetter = getLetterHintLetters(level, hintState)[0] ?? level.letters[0];
  const overLimitLetter = applyLetterHint(level, hintState, availableLetter);
  if (getLetterHintCandidates(level, hintState, availableLetter).length > 0) {
    check(overLimitLetter.kind === "limit-reached" && overLimitLetter.state.revealedCellKeys.length === hintState.revealedCellKeys.length, `${level.id}: over-limit letter hint shares the free hint limit`);
  } else {
    check(overLimitLetter.kind === "unavailable" && overLimitLetter.state.hintsUsed === hintState.hintsUsed, `${level.id}: empty letter hint takes unavailable branch without using a hint`);
  }

  if (level.bonusWords[0]) {
    const bonus = level.bonusWords[0];
    const bonusResult = applySubmission(level, state, findPathForWord(level, bonus));
    check(bonusResult.kind === "bonus" && bonusResult.state.claimedBonusWords.length === 1, `${level.id}: bonus counted once`);
    const duplicateBonus = applySubmission(level, bonusResult.state, findPathForWord(level, bonus));
    check(duplicateBonus.kind === "duplicate" && duplicateBonus.state.claimedBonusWords.length === 1, `${level.id}: duplicate bonus not counted again`);
  }

  for (const word of level.words) {
    const result = applySubmission(level, state, findPathForWord(level, word.text));
    check(result.kind === "target", `${level.id}: solver finds ${word.text}`);
    state = result.state;
  }
  check(state.completed && state.completionClaimed, `${level.id}: completion is claimed`);
  const lastWord = level.words.at(-1);
  const replay = applySubmission(level, state, findPathForWord(level, lastWord.text));
  check(replay.kind === "duplicate" && replay.state.solvedWordIds.length === state.solvedWordIds.length, `${level.id}: repeated final word cannot duplicate progress`);
}

const dailyDate = new Date("2026-12-25T23:59:59.000Z");
const dailyA = getDailySelection(levels, manifest.entries, dailyDate);
const dailyB = getDailySelection(levels, manifest.entries, dailyDate);
check(dailyA.contentKey === dailyB.contentKey && dailyA.level.id === dailyB.level.id, "Daily selection is deterministic");
check(!dailyA.isFallback, "Scheduled date uses the manifest");
const fallbackA = getDailySelection(levels, [], new Date("2030-01-01T00:00:00Z"));
const fallbackB = getDailySelection(levels, [], new Date("2030-01-01T00:00:00Z"));
check(fallbackA.isFallback && fallbackA.level.id === fallbackB.level.id && fallbackA.contentKey === fallbackB.contentKey, "Missing manifest uses deterministic fallback");
const invalidEntry = { ...manifest.entries[0], contentVersion: 99 };
const invalidFallback = getDailySelection(levels, [invalidEntry], dailyDate);
check(invalidFallback.isFallback && invalidFallback.contentKey === `${dailyDate.toISOString().slice(0, 10)}:en-US:${invalidFallback.level.contentVersion}:${invalidFallback.level.id}`, "Fallback uses the selected level version, not an invalid manifest version");
const afterManifest = new Date(`${manifest.entries.at(-1).date}T00:00:00Z`);
afterManifest.setUTCDate(afterManifest.getUTCDate() + 1);
const fallbackHistory = manifest.entries.slice(-3);
const cooledFallback = getDailySelection(levels, fallbackHistory, afterManifest);
const recentDailyIds = new Set(fallbackHistory.filter((entry) => {
  const age = (afterManifest.getTime() - Date.parse(`${entry.date}T00:00:00Z`)) / 86400000;
  return age > 0 && age <= 30;
}).map((entry) => entry.levelId));
check(!recentDailyIds.has(cooledFallback.level.id), "Fallback respects recent level history when inventory allows it");
function daysCovering(start, endInclusive) {
  return Math.round((Date.parse(`${endInclusive}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
}
function levelCooldownViolations(manifestResult) {
  const lastUsed = new Map();
  return manifestResult.entries.filter((entry) => {
    const previous = lastUsed.get(entry.levelId);
    lastUsed.set(entry.levelId, entry.date);
    return Boolean(previous && (Date.parse(`${entry.date}T00:00:00Z`) - Date.parse(`${previous}T00:00:00Z`)) / 86400000 <= manifestResult.cooldowns.level);
  });
}
const manifestFirstDate = manifest.entries[0].date;
const manifestLastDate = manifest.entries.at(-1).date;
const lastNonLatestPinIndex = manifest.entries.reduce(
  (lastIndex, entry, index) => latestById.get(entry.levelId).contentVersion !== entry.contentVersion ? index : lastIndex,
  -1,
);
const preserveFromDate = manifest.entries[lastNonLatestPinIndex + 1]?.date ?? manifestFirstDate;
const rebuiltManifest = buildManifest(levels, preserveFromDate, daysCovering(preserveFromDate, manifestLastDate), manifest.entries);
check(JSON.stringify(rebuiltManifest.entries) === JSON.stringify(manifest.entries), "Manifest regeneration over its full span preserves every published entry");
const extensionStart = new Date(`${manifest.entries.at(-1).date}T00:00:00Z`);
extensionStart.setUTCDate(extensionStart.getUTCDate() + 1);
const extendedManifest = buildManifest(levels, extensionStart.toISOString().slice(0, 10), 30, manifest.entries);
check(extendedManifest.entries.length === manifest.entries.length + 30 && JSON.stringify(extendedManifest.entries.slice(0, manifest.entries.length)) === JSON.stringify(manifest.entries), "Extending inventory preserves history and appends new dates");
const lastUsed = new Map();
check(extendedManifest.entries.every((entry) => {
  const previous = lastUsed.get(entry.levelId);
  lastUsed.set(entry.levelId, entry.date);
  return !previous || (Date.parse(`${entry.date}T00:00:00Z`) - Date.parse(`${previous}T00:00:00Z`)) / 86400000 > extendedManifest.cooldowns.level;
}), "Every consecutive repeat across scheduled batches respects the 30-day level cooldown");
const manifestLastUsed = new Map();
check(manifest.entries.every((entry) => {
  const previous = manifestLastUsed.get(entry.levelId);
  manifestLastUsed.set(entry.levelId, entry.date);
  return !previous || (Date.parse(`${entry.date}T00:00:00Z`) - Date.parse(`${previous}T00:00:00Z`)) / 86400000 > manifest.cooldowns.level;
}), "Published manifest never schedules the same level within its declared 30-day cooldown");
const rescheduleCutoff = manifest.entries[2].date;
const rescheduleSpan = daysCovering(rescheduleCutoff, manifestLastDate);
const rescheduledManifest = buildManifest(levels, rescheduleCutoff, rescheduleSpan, manifest.entries, { rescheduleFrom: rescheduleCutoff });
const rescheduledAgain = buildManifest(levels, rescheduleCutoff, rescheduleSpan, manifest.entries, { rescheduleFrom: rescheduleCutoff });
check(JSON.stringify(rescheduledManifest.entries) === JSON.stringify(rescheduledAgain.entries), "Full-span rescheduling from a cutoff is deterministic");
check(
  JSON.stringify(rescheduledManifest.entries.filter((entry) => entry.date < rescheduleCutoff)) === JSON.stringify(manifest.entries.filter((entry) => entry.date < rescheduleCutoff)),
  "Rescheduling keeps every manifest entry before its cutoff unchanged",
);
check(rescheduledManifest.entries.length === manifest.entries.length && levelCooldownViolations(rescheduledManifest).length === 0, "Full-span rescheduling covers all existing dates and respects the level cooldown");
const fromScratch = buildManifest(levels, manifestFirstDate, daysCovering(manifestFirstDate, manifestLastDate), manifest.entries, { rescheduleFrom: manifestFirstDate });
check(fromScratch.entries.length === manifest.entries.length && levelCooldownViolations(fromScratch).length === 0, "Rescheduling from the first manifest date produces a full cooldown-valid schedule");
for (const partialDays of [5, 12, 30, 45]) {
  let partialResult = null;
  let partialError = null;
  try {
    partialResult = buildManifest(levels, manifestFirstDate, partialDays, manifest.entries, { rescheduleFrom: rescheduleCutoff });
  } catch (error) {
    partialError = error;
  }
  if (partialResult) {
    check(levelCooldownViolations(partialResult).length === 0, `Partial reschedule window (${partialDays} days) emits no cooldown violations when it succeeds`);
  } else {
    check(partialError.message.includes("level cooldown"), `Partial reschedule window (${partialDays} days) fails closed on tail cooldown conflicts`);
  }
}
check(extendedManifest.cooldowns.level > extendedManifest.cooldowns.word, "Full levels have a longer configured cooldown than individual words");
check(manifest.entries.every((entry) => packHash(levels.find((level) => level.id === entry.levelId && level.contentVersion === entry.contentVersion)) === entry.packHash), "Every scheduled pack hash matches its exact level version");
check(manifest.entries.every((entry) => {
  const selection = getDailySelection(levels, manifest.entries, new Date(`${entry.date}T12:00:00Z`));
  return !selection.isFallback && selection.level.id === entry.levelId && selection.level.contentVersion === entry.contentVersion;
}), "Every manifest date resolves deterministically to its pinned level version");

const practice = selectPracticeLevel(levels, "easy", [], "fixed-seed");
check(practice.mode === "practice" && !practice.theme, "Practice selection never exposes a theme");
let save = createEmptySave();
const dailyState = createInitialState(dailyA.level);
const practiceState = createInitialState(practice);
save = storeState(save, "daily", dailyA.level, { ...dailyState, hintsUsed: 2, solvedWordIds: [dailyA.level.words[0].id] }, dailyA.contentKey);
save = storeState(save, "practice", practice, { ...practiceState, hintsUsed: 1 });
check(!("coins" in save), "Save data has no top-level wallet");
check(getSavedState(save, "daily", dailyA.level, dailyA.contentKey).hintsUsed === 2, "Daily keeps its own hint usage independent of practice");
check(getSavedState(save, "daily", dailyA.level, dailyA.contentKey).solvedWordIds.length === 1, "Daily solved words stay isolated by content key");
check(getSavedState(save, "practice", practice).hintsUsed === 1, "Practice keeps its own hint usage independent of daily");
let prunedPracticeSave = createEmptySave();
const earlyPracticeId = "practice-prune-early-completed";
prunedPracticeSave = storeState(prunedPracticeSave, "practice", { ...practice, id: earlyPracticeId }, { ...practiceState, completed: true, attempts: 4 });
for (let index = 0; index < MAX_PRACTICE_STATES + 15; index += 1) {
  prunedPracticeSave = storeState(prunedPracticeSave, "practice", { ...practice, id: `practice-prune-${index}` }, { ...practiceState, attempts: index });
}
check(Object.keys(prunedPracticeSave.practice).length === MAX_PRACTICE_STATES, "Practice save states stay bounded at the configured cap");
check(!(earlyPracticeId in prunedPracticeSave.practice), "Oldest practice state is evicted once cap is exceeded");
check(getCompletedPracticeIdsFromSave(prunedPracticeSave).includes(earlyPracticeId), "Completed ID of an evicted practice state is still remembered");
const resanitizedPracticeSave = sanitizeSave(JSON.parse(JSON.stringify(prunedPracticeSave)));
check(resanitizedPracticeSave && Object.keys(resanitizedPracticeSave.practice).length === MAX_PRACTICE_STATES && getCompletedPracticeIdsFromSave(resanitizedPracticeSave).includes(earlyPracticeId), "Sanitizing a legacy oversized practice save prunes states without losing completed IDs");
const retainedCompletedId = Object.keys(prunedPracticeSave.practice).at(-1);
prunedPracticeSave = storeState(prunedPracticeSave, "practice", { ...practice, id: retainedCompletedId }, { ...practiceState, completed: true, attempts: 2 });
check(!(prunedPracticeSave.completedPracticeIds ?? []).includes(retainedCompletedId), "Retained completed states are not duplicated into evicted completedPracticeIds");
check(getCompletedPracticeIdsFromSave(prunedPracticeSave).includes(retainedCompletedId), "Retained completed state is still reported from practice map");
check(Object.isFrozen(buildBoard(dailyA.level)) && Object.isFrozen(buildBoard(dailyA.level)[0]?.wordIds), "Cached buildBoard output is frozen against accidental mutation");
const legacySave = sanitizeSave({
  version: 1,
  coins: 120,
  daily: {
    ...save.daily,
    [dailyA.contentKey]: { ...dailyState, coins: 120, solvedWordIds: [dailyA.level.words[0].id] },
    "2026-01-01:en-US:1:untouched-daily": { ...dailyState, coins: 77, hintsUsed: 9 },
  },
  practice: { ...save.practice, "untouched-practice": { ...practiceState, coins: 33 } },
  recentPractice: ["a"],
});
check(legacySave && legacySave.version === 2 && !("coins" in legacySave), "v1 save migrates to v2 without a wallet");
check(
  legacySave &&
  Object.values(legacySave.daily).every((entry) => !("coins" in entry)) &&
  Object.values(legacySave.practice).every((entry) => !("coins" in entry)) &&
  legacySave.daily["2026-01-01:en-US:1:untouched-daily"]?.hintsUsed === 9,
  "sanitizeSave strips nested legacy coins from every untouched entry while keeping historical hintsUsed",
);
check(getSavedState(legacySave, "daily", dailyA.level, dailyA.contentKey).solvedWordIds.length === 1, "v1 migration keeps daily progress");
let completedDaily = createInitialState(dailyA.level);
for (const word of dailyA.level.words) {
  completedDaily = applySubmission(dailyA.level, completedDaily, findPathForWord(dailyA.level, word.text)).state;
}
save = storeState(save, "daily", dailyA.level, completedDaily, dailyA.contentKey);
const nextContentVersion = Math.max(...levels.filter((level) => level.id === dailyA.level.id).map((level) => level.contentVersion)) + 1;
const replacementLevel = { ...dailyA.level, contentVersion: nextContentVersion, replacementReason: "Correct a published content issue" };
const replacementKey = `${dailyA.dateKey}:en-US:${nextContentVersion}:${dailyA.level.id}`;
const migrated = getSavedState(save, "daily", replacementLevel, replacementKey);
check(migrated.completed && migrated.completionClaimed && migrated.solvedWordIds.length === completedDaily.solvedWordIds.length, "Daily version migration preserves progress and completion state");
const changedReplacement = { ...replacementLevel, words: replacementLevel.words.map((word, index) => index === 0 ? { ...word, id: "replacement-target" } : word) };
const migratedChanged = getSavedState(save, "daily", changedReplacement, replacementKey);
check(!migratedChanged.completed && migratedChanged.completionClaimed, "Changed replacement content cannot complete or claim completion twice");
const replacementManifest = buildManifest([...levels, replacementLevel], dailyA.dateKey, 1, manifest.entries);
check(replacementManifest.entries.find((entry) => entry.date === dailyA.dateKey)?.contentVersion === nextContentVersion, "A reasoned replacement upgrades the affected manifest entry");
const futureManifest = buildManifest([...levels, replacementLevel], "2026-12-26", 1, manifest.entries);
check(futureManifest.entries.find((entry) => entry.date === dailyA.dateKey)?.contentVersion === dailyA.level.contentVersion, "Replacements do not rewrite dates before their effective date");

const acceptedReview = normalizeReview({
  text: "RAIN",
  spelling: "accept",
  commonness: "accept",
  relevance: "accept",
  appropriateness: "accept",
  confidence: "high",
  reasons: ["Common weather word"],
}, "RAIN", "daily", "reviewer-b", "family-b", "model-b");
check(reviewAccepts(acceptedReview, "daily"), "A complete independent review can pass");
check(!reviewAccepts({ ...acceptedReview, confidence: "low" }, "daily"), "Low confidence fails closed");
check(!reviewAccepts({ ...acceptedReview, commonness: "reject" }, "daily"), "A reviewer rejection fails closed");
check(normalizeReview({ text: "RAIN" }, "RAIN", "daily", "reviewer-b", "family-b", "model-b") === null, "Malformed review fails closed");
const practiceReview = normalizeReview({
  text: "RAIN",
  spelling: "accept",
  commonness: "accept",
  relevance: "not_applicable",
  appropriateness: "accept",
  confidence: "medium",
  reasons: [],
}, "RAIN", "practice", "reviewer-c", "family-c", "model-c");
check(reviewAccepts(practiceReview, "practice"), "Practice review does not require theme relevance");
const validatedGeneratedLevel = {
  ...currentDaily.find((level) => level.difficulty === "easy" && level.contentVersion === 1),
  status: "validated",
  review: {
    approved: true,
    method: "independent-models",
    reviewers: ["family-b:model-b", "family-c:model-c"],
    rubricVersion: "common-word-v1",
    dictionaryVersion: dictionary.version,
  },
};
const generatedPack = {
  ...validatedGeneratedLevel,
  packHash: packHash(validatedGeneratedLevel),
  autoSolved: true,
  candidates: validatedGeneratedLevel.words.map((word) => ({
    text: word.text,
    reviews: [
      normalizeReview({ text: word.text, spelling: "accept", commonness: "accept", relevance: "accept", appropriateness: "accept", confidence: "high", reasons: [] }, word.text, "daily", "reviewer-b", "family-b", "model-b"),
      normalizeReview({ text: word.text, spelling: "accept", commonness: "accept", relevance: "accept", appropriateness: "accept", confidence: "high", reasons: [] }, word.text, "daily", "reviewer-c", "family-c", "model-c"),
    ],
  })),
};
check(promoteGeneratedLevel(generatedPack, dictionary).status === "published", "A fully reviewed generated pack can be promoted into runtime inventory");
assert.throws(() => promoteGeneratedLevel({ ...generatedPack, packHash: "invalid" }, dictionary));
checks += 1;
const lowConfidencePack = { ...generatedPack, candidates: generatedPack.candidates.map((candidate, index) => index === 0 ? { ...candidate, reviews: [{ ...candidate.reviews[0], confidence: "low" }, candidate.reviews[1]] } : candidate) };
assert.throws(() => promoteGeneratedLevel(lowConfidencePack, dictionary));
checks += 1;
const sameFamilyPack = { ...generatedPack, candidates: generatedPack.candidates.map((candidate) => ({ ...candidate, reviews: [candidate.reviews[0], { ...candidate.reviews[1], modelFamily: "family-b" }] })) };
assert.throws(() => promoteGeneratedLevel(sameFamilyPack, dictionary));
checks += 1;
assert.throws(() => buildLevel({ id: "bad", mode: "practice", difficulty: "easy", targetWords: ["NOTINDICT", "RAIN", "WIND"] }, dictionary, {}));
checks += 1;

function checkThrows(fn, message) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  check(threw, message);
}

// Practice completed exclusion and non-sticky replay
const easyPractice = currentPractice.filter((level) => level.difficulty === "easy");
const firstTwoEasyIds = easyPractice.slice(0, 2).map((level) => level.id);
for (let seed = 0; seed < 40; seed += 1) {
  const selected = selectPracticeLevel(levels, "easy", [], `seed-${seed}`, undefined, firstTwoEasyIds);
  check(!firstTwoEasyIds.includes(selected.id), "Practice selection excludes completed levels");
}
const allEasyIds = easyPractice.map((level) => level.id);
const replayPick = selectPracticeLevel(levels, "easy", [], "replay-seed", allEasyIds[0], allEasyIds);
check(easyPractice.some((level) => level.id === replayPick.id) && replayPick.id !== allEasyIds[0], "Exhausted difficulty falls back to replaying an unplayed excluded level");

check(getCompletedPracticeIds(createEmptySave(), levels).length === 0, "Empty save has no completed practice IDs");
const bogusCompleted = {
  ...createEmptySave(),
  practice: { [easyPractice[0].id]: { ...createInitialState(easyPractice[0]), completed: true, solvedWordIds: [] } },
};
check(!getCompletedPracticeIds(bogusCompleted, levels).includes(easyPractice[0].id), "Corrupt raw completed flag without solved words does not exclude practice level");

const v1Practice = levels.find((level) => level.id === "practice-star-rats" && level.contentVersion === 1);
const v2Practice = levels.find((level) => level.id === "practice-star-rats" && level.contentVersion === 2);
let v1Completed = createInitialState(v1Practice);
for (const word of v1Practice.words) v1Completed = applySubmission(v1Practice, v1Completed, findPathForWord(v1Practice, word.text)).state;
const migratedPracticeSave = sanitizeSave({ version: 1, daily: {}, practice: { [v1Practice.id]: v1Completed }, recentPractice: [] });
const migratedPractice = getSavedState(migratedPracticeSave, "practice", v2Practice);
check(
  v1Practice.words.every((word) => migratedPractice.solvedWordIds.includes(word.id)) &&
  migratedPractice.revealedCellKeys.length >= v1Completed.revealedCellKeys.length &&
  !migratedPractice.completed &&
  migratedPractice.completionClaimed &&
  !getCompletedPracticeIds(migratedPracticeSave, levels).includes(v2Practice.id),
  "v1 completed practice keeps all solved words on v2 superset and is not excluded from play",
);
check(
  !getEffectiveCompletedPracticeIds(migratedPracticeSave, levels).includes(v2Practice.id),
  "Effective completed IDs trust validated bundled state over raw legacy completed flags",
);

const midReplayLevel = easyPractice[0];
const midReplaySave = {
  ...createEmptySave(),
  practice: Object.fromEntries(easyPractice.map((level, index) => [
    level.id,
    index === 0
      ? { ...createInitialState(level), solvedWordIds: [level.words[0].id] }
      : { ...createInitialState(level), solvedWordIds: level.words.map((w) => w.id), completed: true },
  ])),
  recentPractice: [midReplayLevel.id],
};
const midReplayCompletedIds = getCompletedPracticeIds(midReplaySave, levels);
const nextChoices = new Set();
for (let seed = 0; seed < 30; seed += 1) {
  const picked = selectPracticeLevel(levels, "easy", midReplaySave.recentPractice, `replay-${seed}`, midReplayLevel.id, midReplayCompletedIds);
  if (picked.id !== midReplayLevel.id) nextChoices.add(picked.id);
}
check(nextChoices.size >= 2, "Replay selection does not get stuck on the one in-progress replay level");

const lastOpenEasyId = allEasyIds.at(-1);
const sevenCompletedEasyIds = allEasyIds.slice(0, -1);
const recentAllEasyIds = [...allEasyIds];
const lastOpenAlwaysPicked = Array.from({ length: 60 }, (_, seed) =>
  selectPracticeLevel(levels, "easy", recentAllEasyIds, `last-open-${seed}`, allEasyIds[0], sevenCompletedEasyIds).id === lastOpenEasyId
).every(Boolean);
check(lastOpenAlwaysPicked, "The single remaining uncompleted practice level is always picked even when every easy level is in recentPractice");

let testRngState = 12345;
const testRng = () => {
  testRngState = (Math.imul(testRngState, 1664525) + 1013904223) >>> 0;
  return testRngState / 4294967296;
};
const values16 = Array.from({ length: 16 }, (_, index) => `W${index}`);
const sampledSubsets = sampleSubsets(values16, 9, 400, testRng);
const uniqueSubsetKeys = new Set(sampledSubsets.map((subset) => [...subset].sort().join(",")));
const forcedCoreWords = values16.filter((word) => sampledSubsets.every((subset) => subset.includes(word)));
check(sampledSubsets.length === 400 && uniqueSubsetKeys.size === 400 && forcedCoreWords.length === 0, "Subset sampling produces 400 distinct subsets without a forced prefix core");
check(sampleSubsets(values16, 2, 400, testRng).length === 120, "Subset sampling exhausts small combination spaces and stops cleanly");
check(
  DIFFICULTY_CONFIG.easy.minWords === 5 && DIFFICULTY_CONFIG.medium.maxWords === 8 && DIFFICULTY_CONFIG.hard.maxLetters === 15,
  "Shared difficulty config exposes the publication limits",
);

// Engine feature checks: pre-opened cells, crossing score non-duplication, random and letter hints
const featureLevel = {
  id: "feature-test",
  mode: "practice",
  locale: "en-US",
  contentVersion: 1,
  status: "published",
  difficulty: "easy",
  rows: 4,
  columns: 3,
  letters: ["C", "A", "T", "R", "E"],
  words: [
    { id: "cat", text: "CAT", row: 0, column: 0, direction: "across" },
    { id: "care", text: "CARE", row: 0, column: 0, direction: "down" },
  ],
  bonusWords: ["CAR", "ARE", "EAR"],
  rewards: { target: 10, bonus: 5, completion: 30 },
  hintCost: 30,
  letterHintCost: 90,
  startingCoins: 0,
  scorePerCell: 10,
  opened: ["0:1"],
};
const featureInitial = createInitialState(featureLevel);
check(featureInitial.revealedCellKeys.length === 1 && featureInitial.revealedCellKeys[0] === "0:1" && featureInitial.score === 0, "Pre-opened cells start revealed without scoring");
check(getHintCandidates(featureLevel, featureInitial).every((cell) => cell.key !== "0:1"), "Hint candidates never include pre-opened cells");
const afterCat = applySubmission(featureLevel, featureInitial, findPathForWord(featureLevel, "CAT"));
check(afterCat.kind === "target" && afterCat.state.score === 20, "Solving a word with a pre-opened cell scores only the two newly revealed cells");
const afterCare = applySubmission(featureLevel, afterCat.state, findPathForWord(featureLevel, "CARE"));
check(afterCare.kind === "target" && afterCare.state.score === 50, "Crossing cell shared with CAT is not scored twice");

const hintA = applyHint(featureLevel, featureInitial, () => 0);
const hintB = applyHint(featureLevel, featureInitial, () => 0.999);
check(hintA.kind === "revealed" && hintB.kind === "revealed" && hintA.cellKey !== hintB.cellKey, "Random source selects different cells for single-cell hint");
const letterCandidates = getLetterHintCandidates(featureLevel, featureInitial, "A");
check(letterCandidates.length === 1 && letterCandidates.every((cell) => cell.key !== "0:1"), "Letter hint candidates exclude already revealed A cell");
const letterHint = applyLetterHint(featureLevel, featureInitial, "a");
check(
  letterHint.kind === "revealed" &&
  letterHint.state.hintsUsed === 1 &&
  letterHint.state.revealedCellKeys.length === letterCandidates.length + featureInitial.revealedCellKeys.length &&
  letterCandidates.every((cell) => letterHint.state.revealedCellKeys.includes(cell.key)),
  "Letter hint is case-insensitive, uses 1 free hint, and reveals all matching unrevealed spaces atomically",
);
const exhaustedLetter = applyLetterHint(featureLevel, letterHint.state, "A");
check(exhaustedLetter.kind === "unavailable" && exhaustedLetter.state.hintsUsed === 1, "Revealing an exhausted letter does not consume a free hint");

let sharedPoolState = featureInitial;
for (let index = 0; index < FREE_HINTS_PER_PUZZLE; index += 1) {
  sharedPoolState = applyHint(featureLevel, sharedPoolState, () => index / FREE_HINTS_PER_PUZZLE).state;
}
const remainingLetterAfterRandom = getLetterHintLetters(featureLevel, sharedPoolState)[0];
check(Boolean(remainingLetterAfterRandom), "Feature level still has an unrevealed hint letter after 3 single-cell hints");
const letterAfterRandomHints = applyLetterHint(featureLevel, sharedPoolState, remainingLetterAfterRandom);
check(
  letterAfterRandomHints.kind === "limit-reached" &&
  letterAfterRandomHints.state.hintsUsed === FREE_HINTS_PER_PUZZLE &&
  letterAfterRandomHints.state.revealedCellKeys.length === sharedPoolState.revealedCellKeys.length,
  "Letter hint is strictly blocked by the shared 3-hint allowance after single-cell hints",
);

const legacySavedState = sanitizeGameState(featureLevel, { ...featureInitial, coins: 500, hintsUsed: 2 });
check(!("coins" in legacySavedState) && legacySavedState.hintsUsed === 2, "sanitizeGameState drops legacy coins and keeps hint usage");

const legacyHighUsage = sanitizeGameState(featureLevel, { ...featureInitial, hintsUsed: 5 });
const highUsageHint = applyHint(featureLevel, legacyHighUsage, () => 0);
check(
  legacyHighUsage.hintsUsed === 5 && getRemainingHints(legacyHighUsage) === 0 &&
  highUsageHint.kind === "limit-reached" && highUsageHint.state.hintsUsed === 5,
  "Legacy paid-era hint usage above 3 is preserved as history and grants no extra free hints",
);

const allCellsRevealedKeys = getHintCandidates(featureLevel, { ...featureInitial, revealedCellKeys: [] }).map((cell) => cell.key);
const fullyRevealedState = {
  ...featureInitial,
  revealedCellKeys: [...featureInitial.revealedCellKeys, ...allCellsRevealedKeys],
  hintsUsed: 1,
};
const unavailableHint = applyHint(featureLevel, fullyRevealedState, () => 0);
const unavailableLetterHint = applyLetterHint(featureLevel, fullyRevealedState, "A");
check(
  getHintCandidates(featureLevel, fullyRevealedState).length === 0 &&
  unavailableHint.kind === "unavailable" && unavailableHint.state.hintsUsed === 1 &&
  unavailableLetterHint.kind === "unavailable" && unavailableLetterHint.state.hintsUsed === 1,
  "Hints return unavailable without spending hints when all board cells are already revealed",
);

// Layout MRV bridge-word regression and bounded layout
const bridgeLayout = layoutWords(["TRAIN", "TIDE", "DEEP"], { maxDimension: 6 });
check(bridgeLayout.words.length === 3 && bridgeLayout.rows <= 6 && bridgeLayout.columns <= 6, "Bridge word layout succeeds within maxDimension for a leaf word with zero anchor overlap");
const bridgeBuilt = buildLevel({ id: "bridge-built", mode: "practice", difficulty: "easy", targetWords: ["TRAIN", "TIDE", "DEEP"] }, dictionary, {
  approved: true, method: "curated-seed", reviewers: ["curated-common-word-review"], rubricVersion: "common-word-v1", dictionaryVersion: dictionary.version,
});
validateLevel(bridgeBuilt);
check(true, "Bridge layout level passes validateLevel strict geometry and adjacency");

const validBuilt = currentLevels.find((level) => level.difficulty === "easy" && level.scorePerCell === 10 && level.opened?.length > 0);
checkThrows(() => validatePublication({ ...validBuilt, scorePerCell: -10 }, dictionary), "Negative scorePerCell is rejected by publication validation");
checkThrows(() => validateLevel({ ...validBuilt, opened: [validBuilt.opened[0], validBuilt.opened[0]] }), "Duplicate opened cells are rejected");
checkThrows(() => validateLevel({ ...validBuilt, opened: ["99:99"] }), "Off-board opened cells are rejected");

const genV1 = { ...generatedPack, id: "generated-replace-test", contentVersion: 1, status: "published" };
const genV2 = { ...genV1, contentVersion: 2, replacementReason: "Fix generated pack" };
check(collectPriorVersions([], [genV1], genV2).length === 0, "Batch-retained v1 already satisfies generated v2 lineage");
check(collectPriorVersions([genV1], [], genV2).length === 1, "Published generated v1 from previousLevels is retained when only v2 candidate is on disk");
checkThrows(() => collectPriorVersions([], [], genV2), "Replacement without any published or batch prior version fails closed");

check(DAILY_TIMEZONE === "America/New_York", "Daily rollover timezone is America/New_York (ET)");
check(getDateKeyInTimeZone(new Date("2026-12-31T04:59:59Z"), "America/New_York") === "2026-12-30", "ET date stays on previous calendar day until ET midnight, not UTC midnight");
check(getDateKeyInTimeZone(new Date("2026-12-31T05:00:01Z"), "America/New_York") === "2026-12-31", "ET date flips at ET midnight (05:00 UTC in winter)");
check(getDateKeyInTimeZone(new Date("2027-07-01T03:59:59Z"), "America/New_York") === "2027-06-30", "ET date respects EDT (UTC-4) in summer");
const etDelayMs = nextMidnightDelayMs(new Date("2026-12-31T04:59:00Z"), "America/New_York");
check(Math.abs(etDelayMs - 60_050) < 50, "nextMidnightDelayMs targets next ET midnight with a small buffer");
const dstNextKey = getDateKeyInTimeZone(new Date(new Date("2027-03-15T03:59:00Z").getTime() + nextMidnightDelayMs(new Date("2027-03-15T03:59:00Z"), "America/New_York")), "America/New_York");
check(dstNextKey === "2027-03-15", "nextMidnightDelayMs lands on next calendar date across DST");
check(getDailyDateKey(new Date("2027-01-01T04:30:00Z")) === "2026-12-31", "getDailyDateKey uses ET calendar date");
const bundledForKey = getDailySelection(levels, manifest.entries, new Date("2027-02-03T12:00:00Z"));
check(bundledForKey.dateKey === "2027-02-03" && bundledForKey.contentKey.startsWith("2027-02-03:en-US:"), "Bundled fallback can be selected for an explicit ET dateKey");
const shareText = buildLetterLinkShareText({ dateKey: "2027-02-03", targetCount: 6, hintsUsed: 1, bonusCount: 2 });
check(shareText.includes("https://wordless.online/letter-link-game") && shareText.endsWith(LETTER_LINK_SHARE_URL) && shareText.includes("1 hint ·"), "Share text includes game URL and correct singular hint label");

const trackedSaveProbe = sanitizeGameState(levels[0], { ...createInitialState(levels[0]), startTracked: true });
check(trackedSaveProbe.startTracked === true, "sanitizeGameState preserves startTracked=true for durable level_start deduplication");
check(!("startTracked" in sanitizeGameState(levels[0], createInitialState(levels[0]))), "sanitizeGameState omits startTracked key for untouched legacy state");
const springSwitchDayNoonDelay = nextMidnightDelayMs(new Date("2027-03-14T06:59:00Z"), "America/New_York");
const springSwitchDayAfter = new Date(new Date("2027-03-14T06:59:00Z").getTime() + springSwitchDayNoonDelay);
check(getDateKeyInTimeZone(springSwitchDayAfter, "America/New_York") === "2027-03-15", "Spring-forward switch day (2027-03-14) next midnight lands on March 15 across the 23-hour day");
const fallBackPreMidnightDelay = nextMidnightDelayMs(new Date("2027-11-07T05:59:00Z"), "America/New_York");
const fallBackAfter = new Date(new Date("2027-11-07T05:59:00Z").getTime() + fallBackPreMidnightDelay);
check(getDateKeyInTimeZone(fallBackAfter, "America/New_York") === "2027-11-08" && fallBackPreMidnightDelay > 22 * 3600_000 && fallBackPreMidnightDelay < 24 * 3600_000, "Fall-back switch day (2027-11-07, 25-hour day) rollover delay stays on 2027-11-08 without repeating midnight");

const validation = spawnSync("python3", [
  ".agents/skills/letter-link-crossword/scripts/validate_levels.py",
  "src/data/letter-link-levels.json",
  "--strict-adjacency",
], { encoding: "utf8" });
check(validation.status === 0, validation.stderr || "Strict level validation failed");
console.log(`Letter Links checks passed: ${checks} assertions, ${levels.length} auto-solved levels, ${manifest.entries.length} scheduled days.`);
console.log(validation.stdout.trim());
