import type { Difficulty, LetterLinkLevel } from "../../types/letter-link.ts";
import { DAILY_LEVEL_COOLDOWN_DAYS } from "./selection.ts";
import { LETTER_LINK_SCHEMA_STATEMENTS } from "./db-schema.ts";
import { addDays, daysBetween, packHash, targetSignature } from "./level-factory.ts";
import { DAILY_TIMEZONE, getDateKeyInTimeZone } from "./daily-clock.ts";
import {
  PARENT_CATEGORIES,
  generateValidatedPack,
  isFatalModelConfigError,
  type ChatCaller,
  type ModelEndpointConfig,
} from "./content-generator.ts";

export type SqlStatement = { sql: string; args?: Array<string | number | null> };
export type SqlStatementResult = { rows: Array<Record<string, unknown>>; affectedRowCount: number };
export type StatementExecutor = (statements: SqlStatement[]) => Promise<SqlStatementResult[]>;
export type Alerter = (message: string) => Promise<void>;

export type LetterLinkReplenishModels = {
  generator: ModelEndpointConfig;
  reviewerB: ModelEndpointConfig;
  reviewerC: ModelEndpointConfig;
};

export type ReplenishConfig = {
  locale: string;
  scheduleHorizonDays: number;
  dailyPoolTarget: number;
  practiceTargetPerDifficulty: number;
  dailyAlertThreshold: number;
  practiceAlertThreshold: number;
  generateMaxPerRun: number;
  generateTimeBudgetMs: number;
  levelGenerationReserveMs: number;
  attemptsPerSlot: number;
  maxWheelLetters: number;
};

export const DEFAULT_REPLENISH_CONFIG: ReplenishConfig = {
  locale: "en-US",
  scheduleHorizonDays: 60,
  dailyPoolTarget: 90,
  practiceTargetPerDifficulty: 40,
  dailyAlertThreshold: 36,
  practiceAlertThreshold: 16,
  generateMaxPerRun: 6,
  generateTimeBudgetMs: 600_000,
  levelGenerationReserveMs: 150_000,
  attemptsPerSlot: 2,
  maxWheelLetters: 12,
};

export const SCHEDULE_COOLDOWNS = {
  parent: 1,
  subtheme: 14,
  word: 7,
  level: DAILY_LEVEL_COOLDOWN_DAYS,
};

const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];

export async function ensureLetterLinkTables(exec: StatementExecutor): Promise<void> {
  await exec(LETTER_LINK_SCHEMA_STATEMENTS.map((sql) => ({ sql })));
}

type ExistingEntry = {
  date: string;
  locale: string;
  level_id: string;
  content_version: number;
  pack_hash: string;
};

function minDistance(dates: string[] | undefined, targetDate: string): number {
  if (!dates || dates.length === 0) return Number.POSITIVE_INFINITY;
  let min = Number.POSITIVE_INFINITY;
  for (const date of dates) {
    const distance = Math.abs(daysBetween(date, targetDate));
    if (distance < min) min = distance;
  }
  return min;
}

function lastDateBefore(dates: string[] | undefined, targetDate: string): string {
  if (!dates || dates.length === 0) return "0000-00-00";
  let last = "0000-00-00";
  for (const date of dates) {
    if (date < targetDate && date > last) last = date;
  }
  return last;
}

function pushMapValue(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

function latestById(levels: LetterLinkLevel[]): Map<string, LetterLinkLevel> {
  const latest = new Map<string, LetterLinkLevel>();
  for (const level of levels) {
    const current = latest.get(level.id);
    if (!current || level.contentVersion > current.contentVersion) latest.set(level.id, level);
  }
  return latest;
}

export function planScheduleExtension(
  levels: LetterLinkLevel[],
  existingEntries: ExistingEntry[],
  startDate: string,
  days: number,
  options: { locale?: string } = {},
) {
  const locale = options.locale ?? "en-US";
  const localeEntries = existingEntries.filter((entry) => entry.locale === locale);
  const existingByDate = new Map(localeEntries.map((entry) => [entry.date, entry]));

  const byIdAndVersion = new Map<string, LetterLinkLevel>();
  for (const level of levels) {
    byIdAndVersion.set(`${level.id}@${level.contentVersion}`, level);
  }
  const daily = [...latestById(levels).values()].filter(
    (level) => level.mode === "daily" && level.status === "published" && level.review?.approved && level.theme,
  );

  const datesByLevel = new Map<string, string[]>();
  const datesBySubtheme = new Map<string, string[]>();
  const datesByWord = new Map<string, string[]>();
  const datesByParent = new Map<string, string[]>();

  for (const entry of localeEntries) {
    const level = byIdAndVersion.get(`${entry.level_id}@${entry.content_version}`);
    pushMapValue(datesByLevel, entry.level_id, entry.date);
    if (!level) continue;
    pushMapValue(datesBySubtheme, level.theme!.id, entry.date);
    pushMapValue(datesByParent, level.theme!.parentId, entry.date);
    for (const word of level.words) pushMapValue(datesByWord, word.text, entry.date);
  }

  function recordUse(level: LetterLinkLevel, date: string) {
    pushMapValue(datesByLevel, level.id, date);
    pushMapValue(datesBySubtheme, level.theme!.id, date);
    pushMapValue(datesByParent, level.theme!.parentId, date);
    for (const word of level.words) pushMapValue(datesByWord, word.text, date);
  }

  const planned: Array<{ date: string; locale: string; contentVersion: number; levelId: string; packHash: string }> = [];
  const repairs: Array<{ date: string; previousLevelId: string; levelId: string; contentVersion: number; packHash: string }> = [];
  const unfilledDates: string[] = [];
  const relaxedLevelCooldownDates: string[] = [];
  let coverageDays = 0;

  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(startDate, offset);
    const existing = existingByDate.get(date);
    if (existing) {
      const valid = byIdAndVersion.get(`${existing.level_id}@${existing.content_version}`);
      if (valid && valid.status === "published") {
        coverageDays += 1;
        continue;
      }
    }

    const outside = (map: Map<string, string[]>, id: string, cooldown: number) => minDistance(map.get(id), date) > cooldown;
    const levelCandidates = daily.filter((level) => outside(datesByLevel, level.id, SCHEDULE_COOLDOWNS.level));
    let baseCandidates = levelCandidates.filter((level) =>
      level.words.every((word) => outside(datesByWord, word.text, SCHEDULE_COOLDOWNS.word))
    );
    if (baseCandidates.length === 0) baseCandidates = levelCandidates;
    if (baseCandidates.length === 0) baseCandidates = daily;
    let candidates = baseCandidates.filter((level) =>
      outside(datesByParent, level.theme!.parentId, SCHEDULE_COOLDOWNS.parent) &&
      outside(datesBySubtheme, level.theme!.id, SCHEDULE_COOLDOWNS.subtheme)
    );
    if (candidates.length === 0) candidates = baseCandidates;

    if (levelCandidates.length === 0 && daily.length > 0) relaxedLevelCooldownDates.push(date);
    if (candidates.length === 0) {
      unfilledDates.push(date);
      continue;
    }

    candidates.sort((a, b) => {
      const aLast = lastDateBefore(datesByLevel.get(a.id), date);
      const bLast = lastDateBefore(datesByLevel.get(b.id), date);
      return aLast.localeCompare(bLast) || a.id.localeCompare(b.id);
    });
    const chosen = candidates[0]!;
    const entry = {
      date,
      locale,
      contentVersion: chosen.contentVersion,
      levelId: chosen.id,
      packHash: packHash(chosen),
    };
    if (existing) {
      repairs.push({ date, previousLevelId: existing.level_id, levelId: entry.levelId, contentVersion: entry.contentVersion, packHash: entry.packHash });
    } else {
      planned.push(entry);
    }
    recordUse(chosen, date);
    coverageDays += 1;
  }

  return { planned, repairs, unfilledDates, relaxedLevelCooldownDates, coverageDays };
}

export type ReplenishSummary = {
  ok: boolean;
  llmStatus: "configured" | "not_configured" | "skipped_targets_met" | "fatal_error";
  dailyPoolCount: number;
  practicePoolCounts: Record<Difficulty, number>;
  dailyPoolTarget: number;
  practiceTargetPerDifficulty: number;
  scheduleHorizonDays: number;
  scheduleCoverageDays: number;
  scheduledInserted: number;
  scheduledRepaired: number;
  unfilledDates: string[];
  relaxedLevelCooldownDates: string[];
  generated: Array<{ id: string; mode: string; difficulty: string; theme?: string; acceptedCount: number }>;
  failedAttempts: Array<{ pool: string; error: string }>;
  alerts: string[];
  durationMs: number;
};

async function readAllPublishedLevels(exec: StatementExecutor): Promise<LetterLinkLevel[]> {
  const result = await exec([{
    sql: `SELECT id, content_version, level_json, pack_hash FROM letter_link_levels WHERE status = 'published' ORDER BY created_at DESC, content_version DESC`,
  }]);
  const levels: LetterLinkLevel[] = [];
  for (const row of result[0]?.rows ?? []) {
    try {
      const level = JSON.parse(String(row.level_json)) as LetterLinkLevel;
      if (level && typeof level.id === "string" && Array.isArray(level.words)) levels.push(level);
    } catch {
      continue;
    }
  }
  return levels;
}

export async function runLetterLinkReplenishment(input: {
  exec: StatementExecutor;
  dictionary: { version: string; words: string[] };
  chat?: ChatCaller | null;
  models?: LetterLinkReplenishModels | null;
  now?: Date;
  config?: Partial<ReplenishConfig>;
  alerter?: Alerter;
  logger?: (line: string) => void;
}): Promise<ReplenishSummary> {
  const startedAt = Date.now();
  const config: ReplenishConfig = { ...DEFAULT_REPLENISH_CONFIG, ...(input.config ?? {}) };
  const now = input.now ?? new Date();
  const todayKey = getDateKeyInTimeZone(now, DAILY_TIMEZONE === "local" ? "UTC" : DAILY_TIMEZONE);
  const alerts: string[] = [];
  const sendAlert = async (message: string) => {
    alerts.push(message);
    if (input.alerter) await input.alerter(message).catch(() => undefined);
  };

  const isTransientDbError = (error: unknown) =>
    /connect\s*timeout|connecttimeout|fetch failed|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|HTTP 5\d\d|HTTP 429|timed out/i.test(
      String((error as { message?: unknown })?.message ?? error ?? ""),
    );

  // 补题写操作均为幂等（INSERT OR IGNORE 或带旧 level_id 条件的 UPDATE），网络瞬断可安全重试
  const exec: StatementExecutor = async (statements) => {
    const delays = [2_000, 5_000];
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await input.exec(statements);
      } catch (error) {
        if (attempt >= delays.length || !isTransientDbError(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }
  };

  await ensureLetterLinkTables(exec);

  const loadExistingEntries = async (): Promise<ExistingEntry[]> => {
    const result = await exec([{
      sql: `SELECT date, locale, level_id, content_version, pack_hash FROM letter_link_daily WHERE locale = ?`,
      args: [config.locale],
    }]);
    return (result[0]?.rows ?? []).map((row) => ({
      date: String(row.date),
      locale: String(row.locale),
      level_id: String(row.level_id),
      content_version: Number(row.content_version),
      pack_hash: String(row.pack_hash),
    }));
  };

  let existingEntries = await loadExistingEntries();
  let levels = await readAllPublishedLevels(input.exec);

  const applySchedulePlan = async () => {
    const plan = planScheduleExtension(levels, existingEntries, todayKey, config.scheduleHorizonDays, { locale: config.locale });
    const statements: SqlStatement[] = plan.planned.map((entry) => ({
      sql: `INSERT OR IGNORE INTO letter_link_daily (date, locale, level_id, content_version, pack_hash, assigned_by, created_at)
            VALUES (?, ?, ?, ?, ?, 'cron', ?)`,
      args: [entry.date, entry.locale, entry.levelId, entry.contentVersion, entry.packHash, now.toISOString()],
    }));
    for (const repair of plan.repairs) {
      statements.push({
        sql: `UPDATE letter_link_daily
              SET level_id = ?, content_version = ?, pack_hash = ?, assigned_by = 'cron-repair'
              WHERE date = ? AND locale = ? AND level_id = ?`,
        args: [repair.levelId, repair.contentVersion, repair.packHash, repair.date, config.locale, repair.previousLevelId],
      });
    }
    let inserted = 0;
    let repaired = 0;
    if (statements.length > 0) {
      const results = await exec(statements);
      results.forEach((result, index) => {
        if (index < plan.planned.length) inserted += result.affectedRowCount > 0 ? 1 : 0;
        else repaired += result.affectedRowCount > 0 ? 1 : 0;
      });
    }
    if (statements.length > 0) {
      existingEntries = await loadExistingEntries();
    }
    return { ...plan, scheduledInserted: inserted, scheduledRepaired: repaired };
  };

  const computePoolCounts = () => {
    const latest = latestById(levels);
    const dailyPoolCount = [...latest.values()].filter((l) => l.mode === "daily" && l.review?.approved && l.theme).length;
    const practicePoolCounts: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
    for (const level of latest.values()) {
      if (level.mode === "practice" && level.review?.approved && !level.theme && DIFFICULTIES.includes(level.difficulty)) {
        practicePoolCounts[level.difficulty] += 1;
      }
    }
    return { latest, dailyPoolCount, practicePoolCounts };
  };

  const log = input.logger ?? (() => undefined);
  const initialSchedule = await applySchedulePlan();
  const initialPools = computePoolCounts();
  log(`initial pools: daily=${initialPools.dailyPoolCount} practice=${JSON.stringify(initialPools.practicePoolCounts)} schedule=${initialSchedule.coverageDays}/${config.scheduleHorizonDays}d (+${initialSchedule.scheduledInserted} new)`);

  const summaryGenerated: ReplenishSummary["generated"] = [];
  const failedAttempts: ReplenishSummary["failedAttempts"] = [];
  let llmStatus: ReplenishSummary["llmStatus"] = input.chat && input.models ? "configured" : "not_configured";

  const deficitsAtStart = {
    daily: Math.max(0, config.dailyPoolTarget - initialPools.dailyPoolCount),
    practice: {
      easy: Math.max(0, config.practiceTargetPerDifficulty - initialPools.practicePoolCounts.easy),
      medium: Math.max(0, config.practiceTargetPerDifficulty - initialPools.practicePoolCounts.medium),
      hard: Math.max(0, config.practiceTargetPerDifficulty - initialPools.practicePoolCounts.hard),
    },
  };
  const hasDeficitsAtStart =
    deficitsAtStart.daily > 0 ||
    DIFFICULTIES.some((d) => deficitsAtStart.practice[d] > 0) ||
    initialSchedule.unfilledDates.length > 0;

  if (!input.chat || !input.models) {
    llmStatus = "not_configured";
  } else if (!hasDeficitsAtStart || config.generateMaxPerRun <= 0) {
    llmStatus = "skipped_targets_met";
  } else {
    const chat = input.chat;
    const models = input.models;
    const usedLevelIds = new Set<string>(levels.map((level) => level.id));
    const existingThemeIds = new Set<string>();
    for (const level of levels) if (level.theme) existingThemeIds.add(level.theme.id);
    const existingSignatures = new Set<string>();
    for (const level of latestById(levels).values()) {
      existingSignatures.add(targetSignature(level.mode, level.words.map((w) => w.text)));
    }
    const avoidWordsPool = new Set<string>();
    for (const level of levels) for (const word of level.words) avoidWordsPool.add(word.text);

    const parentLastUsedDate = new Map<string, string>();
    const levelByKey = new Map(levels.map((level) => [`${level.id}@${level.contentVersion}`, level]));
    for (const entry of [...existingEntries].sort((a, b) => a.date.localeCompare(b.date))) {
      const level = levelByKey.get(`${entry.level_id}@${entry.content_version}`);
      if (level?.theme?.parentId) parentLastUsedDate.set(level.theme.parentId, entry.date);
    }

    let fatalError = false;

    const pickNextSlot = (scheduleUnfilledCount: number):
      | { kind: "daily"; difficulty: Difficulty; parentCategory: { id: string; label: string } }
      | { kind: "practice"; difficulty: Difficulty }
      | null => {
      const pools = computePoolCounts();
      const dailyDeficit = Math.max(0, config.dailyPoolTarget - pools.dailyPoolCount);
      const dailyPressure = (dailyDeficit > 0 ? dailyDeficit / Math.max(1, config.dailyPoolTarget) : 0) + (scheduleUnfilledCount > 0 ? 1 : 0);
      const options: Array<{ slot: { kind: "daily"; difficulty: Difficulty; parentCategory: { id: string; label: string } } | { kind: "practice"; difficulty: Difficulty }; pressure: number }> = [
        {
          slot: {
            kind: "daily",
            difficulty: leastRepresentedDailyDifficulty(pools.latest),
            parentCategory: leastRecentlyUsedParent(parentLastUsedDate, pools.latest),
          },
          pressure: dailyPressure,
        },
        ...DIFFICULTIES.map((difficulty) => ({
          slot: { kind: "practice" as const, difficulty },
          pressure: pools.practicePoolCounts[difficulty] < config.practiceTargetPerDifficulty
            ? Math.max(0, config.practiceTargetPerDifficulty - pools.practicePoolCounts[difficulty]) / Math.max(1, config.practiceTargetPerDifficulty)
            : 0,
        })),
      ];
      options.sort((a, b) => b.pressure - a.pressure);
      return options[0] && options[0].pressure > 0 ? options[0].slot : null;
    };

    for (let slotIndex = 0; slotIndex < config.generateMaxPerRun; slotIndex += 1) {
      const elapsed = Date.now() - startedAt;
      if (elapsed + config.levelGenerationReserveMs > config.generateTimeBudgetMs) break;

      const unfilledCount = planScheduleExtension(levels, existingEntries, todayKey, config.scheduleHorizonDays, { locale: config.locale }).unfilledDates.length;
      const slot = pickNextSlot(unfilledCount);
      if (!slot) break;

      const avoidThemeLabels = [...existingThemeIds].map((slug) => slug.replace(/-/g, " "));
      const avoidWords = [...avoidWordsPool].slice(-80);
      let produced: Awaited<ReturnType<typeof generateValidatedPack>> | null = null;
      let lastSlotError = "";

      for (let attempt = 1; attempt <= Math.max(1, config.attemptsPerSlot); attempt += 1) {
        const suffix = `${now.getTime().toString(36)}${(slotIndex * 31 + attempt * 7).toString(36)}`;
        const levelId = slot.kind === "daily"
          ? `daily-${slot.parentCategory.id}-${suffix}`
          : `practice-${slot.difficulty}-${suffix}`;
        if (usedLevelIds.has(levelId)) continue;

        try {
          produced = await generateValidatedPack({
            id: levelId,
            mode: slot.kind,
            difficulty: slot.difficulty,
            dictionary: input.dictionary,
            models,
            chat,
            parentCategory: slot.kind === "daily" ? slot.parentCategory : undefined,
            existingThemeIds,
            existingSignatures,
            avoidThemeLabels,
            avoidWords,
            seed: `${levelId}:attempt${attempt}`,
            maxWheelLetters: config.maxWheelLetters,
          });
          break;
        } catch (error) {
          lastSlotError = error instanceof Error ? error.message : String(error);
          if (isFatalModelConfigError(error) || /HTTP (400|401|403|404)\b/.test(lastSlotError)) {
            fatalError = true;
            break;
          }
        }
      }

      if (!produced) {
        failedAttempts.push({
          pool: slot.kind === "daily" ? `daily:${slot.difficulty}` : `practice:${slot.difficulty}`,
          error: lastSlotError || "duplicate level id",
        });
        log(`slot ${slotIndex + 1} failed after attempts (${Math.round((Date.now() - startedAt) / 1000)}s elapsed): ${lastSlotError}`);
        if (fatalError) {
          await sendAlert(`Letter Links 自动补题遇到模型配置/鉴权错误，已停止本轮生成：${lastSlotError}`);
          break;
        }
        continue;
      }

      const insertResult = await exec([{
        sql: `INSERT OR IGNORE INTO letter_link_levels
              (id, content_version, mode, difficulty, status, theme_id, parent_theme_id, target_signature, pack_hash, level_json, audit_json, created_at)
              VALUES (?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          produced.level.id,
          produced.level.contentVersion,
          produced.level.mode,
          produced.level.difficulty,
          produced.level.theme?.id ?? null,
          produced.level.theme?.parentId ?? null,
          targetSignature(produced.level.mode, produced.level.words.map((w) => w.text)),
          packHash(produced.level),
          JSON.stringify(produced.level),
          JSON.stringify({ generator: produced.pack.generator, stats: produced.stats, candidates: produced.pack.candidates }),
          now.toISOString(),
        ],
      }]);

      if ((insertResult[0]?.affectedRowCount ?? 0) <= 0) {
        failedAttempts.push({ pool: slot.kind, error: `duplicate level row ${produced.level.id}` });
        continue;
      }

      levels.push(produced.level);
      usedLevelIds.add(produced.level.id);
      if (produced.level.theme) {
        existingThemeIds.add(produced.level.theme.id);
        parentLastUsedDate.set(produced.level.theme.parentId, todayKey);
      }
      existingSignatures.add(targetSignature(produced.level.mode, produced.level.words.map((w) => w.text)));
      for (const word of produced.level.words) avoidWordsPool.add(word.text);
      summaryGenerated.push({
        id: produced.level.id,
        mode: produced.level.mode,
        difficulty: produced.level.difficulty,
        theme: produced.level.theme?.label,
        acceptedCount: produced.stats.acceptedCount,
      });
      log(`generated #${summaryGenerated.length} ${produced.level.id} (${produced.level.mode}/${produced.level.difficulty}${produced.level.theme ? ", " + produced.level.theme.label : ""}, accepted ${produced.stats.acceptedCount}/${produced.stats.whitelistCount}, total ${Math.round((Date.now() - startedAt) / 1000)}s)`);
    }

    if (fatalError) llmStatus = "fatal_error";
    else if (summaryGenerated.length === 0 && failedAttempts.length > 0) {
      await sendAlert(`Letter Links 本轮自动补题全部尝试失败（0 题入库）：${failedAttempts.slice(0, 3).map((f) => f.error).join(" | ")}`);
    }
  }

  const finalSchedule = await applySchedulePlan();
  const finalPools = computePoolCounts();

  if (finalSchedule.unfilledDates.length > 0) {
    await sendAlert(`Letter Links 每日排期库存不足：未来 ${config.scheduleHorizonDays} 天内还有 ${finalSchedule.unfilledDates.length} 天无法排期（首批缺口 ${finalSchedule.unfilledDates.slice(0, 3).join(", ")}）`);
  }
  if (finalSchedule.relaxedLevelCooldownDates.length > 0) {
    alerts.push(`排期放宽了 ${finalSchedule.relaxedLevelCooldownDates.length} 天的 30 天关卡冷却（每日池过小，当前 ${finalPools.dailyPoolCount} 题）`);
  }
  if (finalPools.dailyPoolCount < config.dailyAlertThreshold) {
    await sendAlert(`Letter Links 每日主题池低于告警线：当前 ${finalPools.dailyPoolCount} 题（阈值 ${config.dailyAlertThreshold}）`);
  }
  for (const difficulty of DIFFICULTIES) {
    if (finalPools.practicePoolCounts[difficulty] < config.practiceAlertThreshold) {
      await sendAlert(`Letter Links 练习池 ${difficulty} 低于告警线：当前 ${finalPools.practicePoolCounts[difficulty]} 题（阈值 ${config.practiceAlertThreshold}）`);
    }
  }

  const failedCompletely = hasDeficitsAtStart && failedAttempts.length > 0 && summaryGenerated.length === 0;
  return {
    ok: finalSchedule.unfilledDates.length === 0 && !failedCompletely && llmStatus !== "fatal_error",
    llmStatus,
    dailyPoolCount: finalPools.dailyPoolCount,
    practicePoolCounts: finalPools.practicePoolCounts,
    dailyPoolTarget: config.dailyPoolTarget,
    practiceTargetPerDifficulty: config.practiceTargetPerDifficulty,
    scheduleHorizonDays: config.scheduleHorizonDays,
    scheduleCoverageDays: finalSchedule.coverageDays,
    scheduledInserted: initialSchedule.scheduledInserted + finalSchedule.scheduledInserted,
    scheduledRepaired: initialSchedule.scheduledRepaired + finalSchedule.scheduledRepaired,
    unfilledDates: finalSchedule.unfilledDates,
    relaxedLevelCooldownDates: finalSchedule.relaxedLevelCooldownDates,
    generated: summaryGenerated,
    failedAttempts,
    alerts,
    durationMs: Date.now() - startedAt,
  };
}

function leastRepresentedDailyDifficulty(latest: Map<string, LetterLinkLevel>): Difficulty {
  const counts: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  for (const level of latest.values()) {
    if (level.mode === "daily" && DIFFICULTIES.includes(level.difficulty)) counts[level.difficulty] += 1;
  }
  return [...DIFFICULTIES].sort((a, b) => counts[a] - counts[b])[0]!;
}

function leastRecentlyUsedParent(lastUsed: Map<string, string>, latest: Map<string, LetterLinkLevel>): { id: string; label: string } {
  const poolCounts = new Map<string, number>();
  for (const level of latest.values()) {
    if (level.mode === "daily" && level.theme) poolCounts.set(level.theme.parentId, (poolCounts.get(level.theme.parentId) ?? 0) + 1);
  }
  return [...PARENT_CATEGORIES].sort((a, b) => {
    const countDiff = (poolCounts.get(a.id) ?? 0) - (poolCounts.get(b.id) ?? 0);
    if (countDiff !== 0) return countDiff;
    const aDate = lastUsed.get(a.id) ?? "0000-00-00";
    const bDate = lastUsed.get(b.id) ?? "0000-00-00";
    return aDate.localeCompare(bDate) || a.id.localeCompare(b.id);
  })[0]!;
}
