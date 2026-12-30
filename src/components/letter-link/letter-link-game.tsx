"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  Crosshair,
  HelpCircle,
  Lightbulb,
  Share2,
  Star,
  Trophy,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { CrosswordBoard } from "./crossword-board";
import { LetterWheel } from "./letter-wheel";
import { CompletionDialog } from "./completion-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  FREE_HINTS_PER_PUZZLE,
  applyHint,
  applyLetterHint,
  applySubmission,
  createInitialState,
  getHintCandidates,
  getRemainingHints,
} from "@/lib/letter-link/engine";
import { getDailySelection, getUtcDateKey, letterLinkLevels, selectPracticeLevel, type DailySelection } from "@/lib/letter-link/content";
import {
  createEmptySave,
  getCompletedPracticeIds,
  getCompletedPracticeIdsFromSave,
  getSavedState,
  isLetterLinkLevelShape,
  loadSave,
  persistSave,
  storeState,
} from "@/lib/letter-link/persistence";
import type {
  Difficulty,
  GameMode,
  GameState,
  LetterLinkLevel,
  SaveData,
} from "@/types/letter-link";
import { cn } from "@/lib/utils";

const difficultyLabels: Array<{ id: Difficulty; label: string }> = [
  { id: "easy", label: "Easy" },
  { id: "medium", label: "Medium" },
  { id: "hard", label: "Hard" },
];

function formatDailyDate(dateKey: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${dateKey}T12:00:00Z`));
}

function isPracticeUrlMode(value: string | null): boolean {
  return value === "unlimited" || value === "practice";
}

function getAllCompletedPracticeIds(stored: SaveData): string[] {
  return [...new Set([
    ...getCompletedPracticeIds(stored, letterLinkLevels),
    ...getCompletedPracticeIdsFromSave(stored),
  ])];
}

function assemblePracticeEntry(stored: SaveData, nextDifficulty: Difficulty, nextLevel: LetterLinkLevel, feedbackOverride?: string) {
  const completedIds = getAllCompletedPracticeIds(stored);
  const isFreshReplay = completedIds.includes(nextLevel.id);
  const difficultyPracticeIds = new Set(
    letterLinkLevels
      .filter((item) => item.mode === "practice" && item.difficulty === nextDifficulty)
      .map((item) => item.id),
  );
  const allDifficultyCompleted = difficultyPracticeIds.size > 0 && [...difficultyPracticeIds].every((id) => completedIds.includes(id));
  const nextSave: SaveData = {
    ...stored,
    recentPractice: [nextLevel.id, ...stored.recentPractice.filter((id) => id !== nextLevel.id)].slice(0, 12),
    lastPracticeByDifficulty: { ...stored.lastPracticeByDifficulty, [nextDifficulty]: nextLevel },
    practice: isFreshReplay
      ? { ...stored.practice, [nextLevel.id]: createInitialState(nextLevel) }
      : stored.practice,
  };
  const nextGame = getSavedState(nextSave, "practice", nextLevel);
  const feedback = feedbackOverride
    ? feedbackOverride
    : isFreshReplay && allDifficultyCompleted
      ? `All ${nextDifficulty} puzzles are complete — starting a fresh replay.`
      : isFreshReplay
        ? "Replaying a completed puzzle on a fresh board. New puzzles may also be loading."
        : nextGame.completed
          ? "You already completed this one. Try the next puzzle!"
          : "No theme, no timer. Just find the words.";
  return { level: nextLevel, save: nextSave, game: nextGame, feedback };
}

function pickLocalPracticeLevel(stored: SaveData, nextDifficulty: Difficulty, excludedLevelId?: string): LetterLinkLevel {
  const completedIds = getAllCompletedPracticeIds(stored);
  return selectPracticeLevel(
    nextDifficulty,
    stored.recentPractice,
    `${Date.now()}`,
    excludedLevelId,
    completedIds,
  );
}

async function fetchServerDaily(signal?: AbortSignal): Promise<DailySelection | null> {
  const response = await fetch("/api/letter-link/daily", { signal, headers: { Accept: "application/json" } });
  if (!response.ok) return null;
  const payload = await response.json() as { data?: { level?: unknown; dateKey?: unknown; contentKey?: unknown; isFallback?: unknown } | null };
  const data = payload?.data;
  if (!data || !isLetterLinkLevelShape(data.level) || data.level.mode !== "daily") return null;
  if (typeof data.dateKey !== "string" || typeof data.contentKey !== "string") return null;
  return {
    level: data.level,
    dateKey: data.dateKey,
    contentKey: data.contentKey,
    isFallback: Boolean(data.isFallback),
  };
}

async function fetchServerPracticeLevel(input: {
  difficulty: Difficulty;
  recentIds: string[];
  completedIds: string[];
  excludeId?: string;
}, signal?: AbortSignal): Promise<LetterLinkLevel | null> {
  const response = await fetch("/api/letter-link/practice", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      difficulty: input.difficulty,
      recentIds: input.recentIds,
      completedIds: input.completedIds,
      excludeId: input.excludeId,
      seed: `${Date.now()}:${Math.random().toString(36).slice(2)}`,
    }),
    signal,
  });
  if (!response.ok) return null;
  const payload = await response.json() as { data?: { level?: unknown } | null };
  const level = payload?.data?.level;
  if (!isLetterLinkLevelShape(level) || level.mode !== "practice" || level.difficulty !== input.difficulty) return null;
  return level;
}

export default function LetterLinkGame() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlMode: GameMode = isPracticeUrlMode(searchParams.get("mode")) ? "practice" : "daily";
  const [daily, setDaily] = useState(() => getDailySelection());
  const [mode, setMode] = useState<GameMode>(urlMode);
  const [level, setLevel] = useState<LetterLinkLevel>(daily.level);
  const [game, setGame] = useState<GameState>(() => getSavedState(
    createEmptySave(),
    "daily",
    daily.level,
    daily.contentKey,
  ));
  const [save, setSave] = useState<SaveData>(createEmptySave);
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [feedback, setFeedback] = useState("Connect letters to find every hidden word.");
  const [completionOpen, setCompletionOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [letterHintMode, setLetterHintMode] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [practiceLoading, setPracticeLoading] = useState(false);
  const gameRef = useRef(game);
  const saveRef = useRef(save);
  const dailyRef = useRef(daily);
  const modeRef = useRef(mode);
  const difficultyRef = useRef(difficulty);
  const requestSeqRef = useRef(0);
  const serverDailyRef = useRef<DailySelection | null>(null);

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const applyDailyLevel = useCallback((today: DailySelection, stored: SaveData, feedbackOverride?: string, updateUrl = true) => {
    const nextGame = getSavedState(stored, "daily", today.level, today.contentKey);
    modeRef.current = "daily";
    dailyRef.current = today;
    setMode("daily");
    setDaily(today);
    setLevel(today.level);
    gameRef.current = nextGame;
    setGame(nextGame);
    setCompletionOpen(false);
    setLetterHintMode(false);
    setFeedback(feedbackOverride ?? (nextGame.completed ? "Today’s puzzle is complete. Great work!" : "Connect letters to find every hidden word."));
    if (updateUrl) router.replace(pathname, { scroll: false });
  }, [pathname, router]);

  const syncDailyFromServer = useCallback(async (seq: number) => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const result = await fetchServerDaily(controller.signal);
      if (!result) return;
      serverDailyRef.current = result;
      if (seq !== requestSeqRef.current || modeRef.current !== "daily") return;
      if (dailyRef.current.contentKey !== result.contentKey || dailyRef.current.level.id !== result.level.id) {
        applyDailyLevel(result, saveRef.current, undefined, false);
      }
    } catch {
      return;
    } finally {
      window.clearTimeout(timer);
    }
  }, [applyDailyLevel]);

  const openDaily = useCallback((stored: SaveData) => {
    const seq = ++requestSeqRef.current;
    const cached = serverDailyRef.current;
    const today = cached && cached.dateKey === getUtcDateKey() ? cached : getDailySelection();
    applyDailyLevel(today, stored, undefined, true);
    void syncDailyFromServer(seq);
  }, [applyDailyLevel, syncDailyFromServer]);

  const applyPracticeResult = useCallback((entry: { level: LetterLinkLevel; save: SaveData; game: GameState; feedback: string }) => {
    modeRef.current = "practice";
    difficultyRef.current = entry.level.difficulty;
    setMode("practice");
    setDifficulty(entry.level.difficulty);
    setLevel(entry.level);
    saveRef.current = entry.save;
    setSave(entry.save);
    setGame(entry.game);
    gameRef.current = entry.game;
    setCompletionOpen(false);
    setLetterHintMode(false);
    setFeedback(entry.feedback);
    router.replace(`${pathname}?mode=unlimited`, { scroll: false });
  }, [pathname, router]);

  const openPractice = useCallback(async (
    stored: SaveData,
    nextDifficulty: Difficulty = difficultyRef.current,
    options?: { forceNew?: boolean; excludedLevelId?: string },
  ) => {
    const seq = ++requestSeqRef.current;

    if (!options?.forceNew) {
      const savedLevel = stored.lastPracticeByDifficulty?.[nextDifficulty];
      if (savedLevel && isLetterLinkLevelShape(savedLevel) && savedLevel.difficulty === nextDifficulty) {
        try {
          const savedGame = getSavedState(stored, "practice", savedLevel);
          if (!savedGame.completed) {
            const nextSave: SaveData = {
              ...stored,
              recentPractice: [savedLevel.id, ...stored.recentPractice.filter((id) => id !== savedLevel.id)].slice(0, 12),
            };
            applyPracticeResult({
              level: savedLevel,
              save: nextSave,
              game: savedGame,
              feedback: "Resumed your in-progress puzzle.",
            });
            return;
          }
        } catch {
          // Fall through to fresh selection if a cached level is malformed.
        }
      }
    }

    const localLevel = pickLocalPracticeLevel(stored, nextDifficulty, options?.excludedLevelId);
    applyPracticeResult(assemblePracticeEntry(stored, nextDifficulty, localLevel));

    setPracticeLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const serverLevel = await fetchServerPracticeLevel({
        difficulty: nextDifficulty,
        recentIds: stored.recentPractice,
        completedIds: getAllCompletedPracticeIds(stored),
        excludeId: options?.excludedLevelId,
      }, controller.signal);
      if (!serverLevel) return;
      if (seq !== requestSeqRef.current || modeRef.current !== "practice") return;
      if (gameRef.current.attempts > 0 || gameRef.current.solvedWordIds.length > 0) return;
      applyPracticeResult(assemblePracticeEntry(saveRef.current, nextDifficulty, serverLevel, "No theme, no timer. Just find the words."));
    } catch {
      // Keep the bundled local practice board that is already on screen.
    } finally {
      window.clearTimeout(timer);
      if (seq === requestSeqRef.current) setPracticeLoading(false);
    }
  }, [applyPracticeResult]);

  useEffect(() => {
    let rolloverTimer = 0;

    function scheduleRefresh(refresh: () => void) {
      window.clearTimeout(rolloverTimer);
      const nextUtcDay = new Date();
      nextUtcDay.setUTCHours(24, 0, 0, 50);
      rolloverTimer = window.setTimeout(refresh, nextUtcDay.getTime() - Date.now());
    }

    function refreshDaily() {
      const today = getDailySelection();
      if (today.dateKey !== dailyRef.current.dateKey) {
        dailyRef.current = today;
        setDaily(today);
        if (modeRef.current === "daily") {
          const nextGame = getSavedState(saveRef.current, "daily", today.level, today.contentKey);
          applyDailyLevel(today, saveRef.current, nextGame.completed ? "Today’s puzzle is complete. Great work!" : "A new UTC daily puzzle is ready.", false);
          void syncDailyFromServer(requestSeqRef.current);
        }
      }
      scheduleRefresh(refreshDaily);
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") refreshDaily();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    scheduleRefresh(refreshDaily);
    return () => {
      window.clearTimeout(rolloverTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [applyDailyLevel, syncDailyFromServer]);

  useEffect(() => {
    const stored = loadSave();
    saveRef.current = stored;
    setSave(stored);
    if (modeRef.current === "practice") {
      void openPractice(stored, difficultyRef.current);
    } else {
      const seq = ++requestSeqRef.current;
      applyDailyLevel(getDailySelection(), stored, undefined, false);
      void syncDailyFromServer(seq);
    }
    setHydrated(true);
  }, [applyDailyLevel, openPractice, syncDailyFromServer]);

  useEffect(() => {
    if (urlMode === modeRef.current) return;
    if (urlMode === "daily") openDaily(saveRef.current);
    else void openPractice(saveRef.current, difficultyRef.current);
  }, [urlMode, openDaily, openPractice]);

  useEffect(() => {
    if (hydrated) persistSave(save);
  }, [hydrated, save]);

  useEffect(() => {
    if (!letterHintMode) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setLetterHintMode(false);
      setFeedback("Letter hint canceled.");
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [letterHintMode]);

  function commitGame(nextState: GameState) {
    const nextSave = storeState(saveRef.current, mode, level, nextState, daily.contentKey);
    gameRef.current = nextState;
    saveRef.current = nextSave;
    setGame(nextState);
    setSave(nextSave);
  }

  function handleSubmit(path: string[]) {
    const result = applySubmission(level, gameRef.current, path);
    if (result.kind === "empty") return;
    commitGame(result.state);

    if (result.kind === "target") {
      setFeedback(result.justCompleted
        ? "All words found! Every target word is on the board."
        : `${result.word} connected!`);
    } else if (result.kind === "bonus") {
      setFeedback(`${result.word} is a bonus word — added to your bonus count.`);
    } else if (result.kind === "duplicate") {
      setFeedback(`${result.word} is already on your list. Try a new connection.`);
    } else if (result.kind === "short") {
      setFeedback("Words need at least three letters.");
    } else {
      setFeedback(`${result.word} is not in this puzzle. Keep connecting.`);
    }

    if (result.justCompleted) setCompletionOpen(true);
  }

  function handleHint() {
    setLetterHintMode(false);
    const result = applyHint(level, gameRef.current);
    if (result.kind === "revealed") {
      commitGame(result.state);
      const remaining = getRemainingHints(result.state);
      setFeedback(`A letter has been revealed. ${remaining} free ${remaining === 1 ? "hint" : "hints"} left.`);
    } else if (result.kind === "limit-reached") {
      setFeedback("No free hints left for this puzzle. Keep connecting!");
    } else {
      setFeedback("There are no more letters to reveal.");
    }
  }

  function handleLetterHintToggle() {
    if (!letterHintMode && (gameRef.current.completed || getRemainingHints(gameRef.current) === 0)) {
      setFeedback("No free hints left for this puzzle. Keep connecting!");
      return;
    }
    if (!letterHintMode && getHintCandidates(level, gameRef.current).length === 0) {
      setFeedback("There are no more letters to reveal.");
      return;
    }
    const next = !letterHintMode;
    setLetterHintMode(next);
    setFeedback(next
      ? `Pick a letter on the wheel to reveal all of its hidden spaces (uses 1 of your ${getRemainingHints(gameRef.current)} remaining hints), or press Cancel.`
      : "Letter hint canceled.");
  }

  function handleCancelLetterHint() {
    setLetterHintMode(false);
    setFeedback("Letter hint canceled.");
  }

  function handleLetterPick(letter: string) {
    const result = applyLetterHint(level, gameRef.current, letter);
    if (result.kind === "revealed") {
      const count = result.cellKeys?.length ?? 1;
      commitGame(result.state);
      setLetterHintMode(false);
      const remaining = getRemainingHints(result.state);
      setFeedback(`Revealed ${count} hidden ${count === 1 ? "space" : "spaces"} for ${letter}. ${remaining} free ${remaining === 1 ? "hint" : "hints"} left.`);
    } else if (result.kind === "limit-reached") {
      setLetterHintMode(false);
      setFeedback("No free hints left for this puzzle. Keep connecting!");
    } else {
      setFeedback(`No hidden spaces left for ${letter}. Pick another letter or press Cancel.`);
    }
  }

  async function shareDailyResult() {
    const text = [
      `Letter Links · ${daily.dateKey}`,
      `${"🟩".repeat(level.words.length)} ${level.words.length}/${level.words.length} words`,
      `💡 ${game.hintsUsed} hints used · ✨ ${game.claimedBonusWords.length} bonus`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Result copied to clipboard");
    } catch {
      toast.error("Clipboard access is unavailable");
    }
  }

  const solvedCount = game.solvedWordIds.length;
  const remainingHints = getRemainingHints(game);
  const hintsExhausted = remainingHints === 0;
  const noHintableCells = getHintCandidates(level, game).length === 0;

  return (
    <main className="flex w-full select-none flex-col justify-center lg:min-h-[calc(100dvh-8rem)]">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 sm:gap-5">
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex h-11 items-center rounded-full border border-stone-200 bg-white px-1 shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
            <div
              className="inline-flex h-8 items-center gap-1.5 px-2.5 text-sm font-bold tabular-nums text-stone-800 sm:px-3"
              title="Free hints remaining on this puzzle"
              data-remaining-hints={remainingHints}
              aria-label={`${remainingHints} of ${FREE_HINTS_PER_PUZZLE} free hints remaining`}
            >
              <Lightbulb className="h-4 w-4 text-amber-500" /> {remainingHints}/{FREE_HINTS_PER_PUZZLE}
            </div>
            <span className="h-4 w-px bg-stone-200" aria-hidden="true" />
            <div
              className="inline-flex h-8 items-center gap-1.5 px-2.5 text-sm font-bold tabular-nums text-stone-800 sm:px-3"
              title="Puzzle score: 10 points per newly revealed space"
              aria-label={`Puzzle score: ${game.score}`}
            >
              <Star className="h-4 w-4 text-violet-500" /> {game.score}
            </div>
            <span className="h-4 w-px bg-stone-200" aria-hidden="true" />
            <div
              className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-semibold tabular-nums text-stone-600 sm:px-3"
              title="Bonus words found"
              aria-label={`Bonus words found: ${game.claimedBonusWords.length}`}
            >
              <Trophy className="h-4 w-4 text-amber-500" />
              {game.claimedBonusWords.length}
              <span className="hidden md:inline">bonus</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-stone-200 bg-white text-stone-500 shadow-[0_1px_2px_rgba(28,25,23,0.04)] transition-colors hover:border-violet-200 hover:bg-violet-50 hover:text-violet-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 motion-reduce:transition-none"
            aria-label="How to play Letter Links"
          >
            <HelpCircle className="h-5 w-5" />
          </button>
        </div>

        <div className="rounded-[28px] border border-stone-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.03),0_16px_36px_-28px_rgba(28,25,23,0.18)] sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-stone-100 pb-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-xl font-semibold leading-7 tracking-tight text-stone-800">
                {mode === "daily" ? level.theme?.label : "Free play"}
              </h2>
              <p className="text-xs leading-5 text-stone-500">
                {mode === "daily" ? level.theme?.description : "No theme and no timer. Just find the words."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-stone-500">
              {mode === "practice" && (
                <div className="flex shrink-0 rounded-xl border border-stone-200 bg-white p-1" aria-label="Practice difficulty">
                  {difficultyLabels.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={difficulty === item.id}
                      onClick={() => {
                        if (item.id !== difficulty) void openPractice(saveRef.current, item.id);
                      }}
                      className={cn(
                        "h-8 rounded-lg px-3 text-xs font-semibold transition-colors motion-reduce:transition-none",
                        difficulty === item.id ? "bg-violet-600 text-white shadow-sm" : "text-stone-500 hover:text-violet-700",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
              <span className="tabular-nums">{mode === "daily" ? formatDailyDate(daily.dateKey) : "Practice"}</span>
              <span className="inline-flex items-center gap-2.5">
                <span className="text-stone-300" aria-hidden="true">·</span>
                <span className="font-semibold tabular-nums text-stone-600">
                  {solvedCount}/{level.words.length} found
                </span>
                {game.completed && (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                    <Check className="h-3.5 w-3.5" /> Complete
                  </span>
                )}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2 lg:gap-8">
            <section className="flex w-full min-w-0 flex-col p-3 sm:p-5">
              <CrosswordBoard level={level} state={game} />
            </section>

            <section className="mx-auto flex w-full max-w-[500px] flex-col border-t border-stone-100 p-3 pt-5 sm:p-5 lg:max-w-none lg:border-t-0">
              <LetterWheel
                level={level}
                disabled={game.completed}
                hintPickingLetter={letterHintMode}
                onLetterPick={handleLetterPick}
                onCancelLetterHint={handleCancelLetterHint}
                onSubmit={handleSubmit}
              />

              <div className="mt-2 grid w-full grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleHint}
                  disabled={game.completed || hintsExhausted || noHintableCells}
                  title="Reveal one random hidden space (uses 1 free hint)"
                  className={cn(
                    "inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition-colors sm:text-[13px] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-200 motion-reduce:transition-none",
                    game.completed || hintsExhausted || noHintableCells
                      ? "cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400"
                      : "border-amber-200/90 bg-amber-50/80 text-amber-950 hover:border-amber-300 hover:bg-amber-100/80",
                  )}
                >
                  <Lightbulb className="h-4 w-4 shrink-0 text-amber-600" />
                  <span className="whitespace-nowrap tabular-nums">Hint · {remainingHints} left</span>
                </button>
                <button
                  type="button"
                  onClick={handleLetterHintToggle}
                  disabled={game.completed || ((hintsExhausted || noHintableCells) && !letterHintMode)}
                  aria-pressed={letterHintMode}
                  title="Pick a letter to reveal all of its hidden spaces (uses 1 free hint)"
                  className={cn(
                    "inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition-colors sm:text-[13px] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 motion-reduce:transition-none",
                    game.completed || ((hintsExhausted || noHintableCells) && !letterHintMode)
                      ? "cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400"
                      : letterHintMode
                        ? "border-violet-600 bg-violet-600 text-white"
                        : "border-stone-200 bg-white text-stone-700 hover:border-violet-200 hover:bg-violet-50/60",
                  )}
                >
                  {letterHintMode ? (
                    <X className="h-4 w-4 shrink-0" />
                  ) : (
                    <Crosshair className="h-4 w-4 shrink-0 text-violet-600" />
                  )}
                  <span className="whitespace-nowrap tabular-nums">
                    {letterHintMode ? "Cancel" : `Letter · ${remainingHints} left`}
                  </span>
                </button>
              </div>

              <div className="mt-2 flex min-h-6 w-full items-center justify-center px-2 text-center text-xs leading-5 text-stone-500" role="status" aria-live="polite">
                {feedback}
              </div>

              {game.completed && (
                <button
                  type="button"
                  disabled={mode === "practice" && practiceLoading}
                  onClick={() => {
                    if (mode === "daily") void openPractice(saveRef.current);
                    else void openPractice(saveRef.current, difficulty, { forceNew: true, excludedLevelId: level.id });
                  }}
                  className="mt-3 inline-flex h-11 w-full items-center justify-center rounded-xl bg-white px-6 text-sm font-semibold text-violet-700 ring-1 ring-violet-200 transition-colors hover:bg-violet-50 disabled:opacity-60 motion-reduce:transition-none"
                >
                  {mode === "daily" ? "Continue in practice" : practiceLoading ? "Loading puzzle…" : "Play another puzzle"}
                </button>
              )}
            </section>
          </div>
        </div>
      </div>

      <CompletionDialog
        open={completionOpen}
        onOpenChange={setCompletionOpen}
        mode={mode}
        level={level}
        state={game}
        onNext={() => {
          if (mode === "daily") void openPractice(saveRef.current);
          else void openPractice(saveRef.current, difficulty, { forceNew: true, excludedLevelId: level.id });
        }}
        onShare={() => { void shareDailyResult(); }}
      />

      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-w-md rounded-3xl border-stone-200 bg-white p-6 text-stone-800 sm:p-7">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold text-stone-800">How to play</DialogTitle>
            <DialogDescription className="text-stone-500">Connect letters. Complete the crossword.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-4 text-sm leading-6 text-stone-600">
            <li className="flex gap-3"><span className="font-bold text-violet-600">01</span><span>Use the Daily / Unlimited switcher in the sidebar menu to pick the themed daily puzzle or unthemed practice.</span></li>
            <li className="flex gap-3"><span className="font-bold text-violet-600">02</span><span>Drag through letters without reusing a node and release to submit, or tap letters one at a time and press Submit.</span></li>
            <li className="flex gap-3"><span className="font-bold text-violet-600">03</span><span>Words from this puzzle’s bonus list add to your bonus count and are never required to finish. Repeats never count twice.</span></li>
            <li className="flex gap-3"><span className="font-bold text-violet-600">04</span><span>You get 3 free hints per puzzle, shared between Hint (one random space) and Letter (all hidden spaces for a letter you pick). Keyboard: Space selects, Enter submits, Backspace undoes, Escape clears or cancels letter hint.</span></li>
          </ol>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <a
              href="#how-to-play"
              onClick={(event) => {
                event.preventDefault();
                setHelpOpen(false);
                const section = document.getElementById("how-to-play");
                if (!section) return;
                const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
                section.scrollIntoView({ behavior, block: "start" });
                window.requestAnimationFrame(() => section.focus({ preventScroll: true }));
              }}
              className="text-sm font-semibold text-violet-700 underline decoration-violet-200 underline-offset-4 hover:text-violet-800"
            >
              Watch demos & guide
            </a>
            {mode === "daily" && game.completed && (
              <button type="button" onClick={() => { void shareDailyResult(); }} className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700">
                <Share2 className="h-4 w-4" /> Share daily result
              </button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
