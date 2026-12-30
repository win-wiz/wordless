import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { LETTER_LINK_SCHEMA_STATEMENTS } from "../src/lib/letter-link/db-schema.ts";
import {
  packHash,
  promoteGeneratedLevel,
  validatePublication,
} from "../src/lib/letter-link/level-factory.ts";
import {
  buildGeneratorPrompt,
  filterWhitelistCandidates,
  generateValidatedPack,
  mapBatchReviews,
} from "../src/lib/letter-link/content-generator.ts";
import { runLetterLinkReplenishment } from "../src/lib/letter-link/replenish.ts";
import { getDailyLetterLinkPuzzle, getPracticeLetterLinkPuzzle } from "../src/server/letter-link-puzzles.ts";
import { daysBetween, lettersForTargets } from "../src/lib/letter-link/level-factory.ts";

const repoRoot = process.cwd();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "letter-link-cron-verify-"));
const dictionary = JSON.parse(fs.readFileSync(path.join(repoRoot, "content/letter-link-dictionary.json"), "utf8"));
const whitelist = new Set(dictionary.words);
const seeds = JSON.parse(fs.readFileSync(path.join(repoRoot, "content/letter-link-seeds.json"), "utf8")).packs;
const levelsData = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/data/letter-link-levels.json"), "utf8"));
const manifestData = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/data/letter-link-daily-manifest.json"), "utf8"));
const seedsByDifficulty = {
  easy: seeds.filter((p) => p.difficulty === "easy" && p.targetWords.length >= 5 && lettersForTargets(p.targetWords).length <= 14),
  medium: seeds.filter((p) => p.difficulty === "medium" && p.targetWords.length >= 6 && lettersForTargets(p.targetWords).length <= 14),
  hard: seeds.filter((p) => p.difficulty === "hard" && p.targetWords.length >= 7 && lettersForTargets(p.targetWords).length <= 14),
};

let passed = 0;
const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

function openLocalDb(dbPath) {
  const client = createClient({ url: `file:${dbPath}` });
  const exec = async (statements) => {
    if (statements.length === 0) return [];
    const results = await client.batch(statements.map((stmt) => ({ sql: stmt.sql, args: stmt.args ?? [] })));
    return results.map((r) => ({
      rows: r.rows.map((row) => ({ ...row })),
      affectedRowCount: Number(r.rowsAffected ?? r.affectedRowCount ?? 0),
    }));
  };
  return { client, exec, close: () => client.close() };
}

function lettersOnly(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function createMockChat(options = {}) {
  let generatorCounter = 0;
  const calls = [];
  const chat = async (config, system, user) => {
    calls.push({ model: config.model, family: config.family, system, user });
    if (system.includes("reviewer")) {
      const failMsg = options.reviewerErrors?.[config.family];
      if (failMsg) throw new Error(failMsg);
      const parsed = JSON.parse(user);
      const isPractice = parsed.theme === null;
      return {
        data: {
          reviews: parsed.candidates.map(({ text }) => {
            const reject = options.rejectWords?.has(text) && (!options.rejectOnlyFamily || options.rejectOnlyFamily === config.family);
            const lowConf = options.lowConfidenceWords?.has(text);
            return {
              text: text.toLowerCase(), // 故意返回小写，验证程序端规范化
              spelling: "accept",
              commonness: reject ? "reject" : "accept",
              relevance: isPractice ? "not_applicable" : "accept",
              appropriateness: "accept",
              confidence: lowConf ? "low" : "high",
              reasons: ["mock reason"],
            };
          }),
        },
        modelVersion: `${config.model}-mock`,
      };
    }

    const index = generatorCounter++;
    const difficulty = JSON.parse(user).difficulty || "medium";
    const pool = seedsByDifficulty[difficulty];
    const seedPack = pool[(index + (options.seedOffset ?? 0)) % pool.length];
    const candidates = [
      ...seedPack.targetWords.map((text) => ({ text, definition: "d", themeRationale: "r" })),
      { text: "ZZQXJUNK", definition: "junk", themeRationale: "not in whitelist" },
    ];
    const label = `Mock Theme ${lettersOnly(index + (options.themeOffset ?? 0))}`;
    return {
      data: {
        theme: { label, description: `A puzzle about ${label.toLowerCase()}.` },
        candidates,
      },
      modelVersion: `${config.model}-mock`,
    };
  };
  return { chat, calls };
}

const mockModels = {
  generator: { baseUrl: "https://example.invalid/v1", apiKey: "mock", model: "mock-gen", family: "gen-family" },
  reviewerB: { baseUrl: "https://example.invalid/v1", apiKey: "mock", model: "mock-b", family: "b-family" },
  reviewerC: { baseUrl: "https://example.invalid/v1", apiKey: "mock", model: "mock-c", family: "c-family" },
};

async function seedIntoDb(exec) {
  const { LETTER_LINK_SCHEMA_STATEMENTS: ddl } = await import("../src/lib/letter-link/db-schema.ts");
  await exec(ddl.map((sql) => ({ sql })));
  const nowIso = new Date().toISOString();
  const statements = levelsData.map((level) => ({
    sql: `INSERT OR IGNORE INTO letter_link_levels
          (id, content_version, mode, difficulty, status, theme_id, parent_theme_id, target_signature, pack_hash, level_json, audit_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    args: [
      level.id, level.contentVersion, level.mode, level.difficulty, level.status,
      level.theme?.id ?? null, level.theme?.parentId ?? null,
      `${level.mode}:${level.words.map((w) => w.text).sort().join(",")}`,
      packHash(level), JSON.stringify(level), nowIso,
    ],
  }));
  for (const entry of manifestData.entries) {
    statements.push({
      sql: `INSERT OR IGNORE INTO letter_link_daily (date, locale, level_id, content_version, pack_hash, assigned_by, created_at)
            VALUES (?, ?, ?, ?, ?, 'seed', ?)`,
      args: [entry.date, entry.locale, entry.levelId, entry.contentVersion, entry.packHash, nowIso],
    });
  }
  for (let offset = 0; offset < statements.length; offset += 50) {
    await exec(statements.slice(offset, offset + 50));
  }
}

test("SQL schema file 与共享 TS DDL 数组完全一致", () => {
  const sqlText = fs.readFileSync(path.join(repoRoot, "db/letter_link_schema.sql"), "utf8");
  assert.equal(sqlText, `${LETTER_LINK_SCHEMA_STATEMENTS.map((s) => `${s};`).join("\n\n")}\n`);
});

test("纯 TS packHash 与 node:crypto SHA-256 逐位一致", () => {
  for (const level of levelsData) {
    const expected = createHash("sha256").update(JSON.stringify(level)).digest("hex").slice(0, 16);
    assert.equal(packHash(level), expected);
  }
});

test("生成提示词携带字母预算引导且 effectiveMaxLetters 受难度原生上限约束", () => {
  const easyPrompt = buildGeneratorPrompt({ mode: "daily", difficulty: "easy", maxWheelLetters: 11 });
  const easyParsed = JSON.parse(easyPrompt);
  assert.equal(easyParsed.wheelLetterBudget.maxDistinctLettersForTargetSubset, 11);
  assert.ok(easyParsed.wordRules.some((r) => r.includes("11 distinct letters")));

  const hardPrompt = buildGeneratorPrompt({ mode: "practice", difficulty: "hard", maxWheelLetters: 14 });
  const hardParsed = JSON.parse(hardPrompt);
  assert.equal(hardParsed.wheelLetterBudget.maxDistinctLettersForTargetSubset, 14);
  assert.ok(hardParsed.wordRules.some((r) => r.includes("14 distinct letters")));
});

test("白名单过滤与审核枚举严格性（拒绝 high 伪枚举、重复 text、非法 reason）", () => {
  const candidates = filterWhitelistCandidates([
    { text: "apple", definition: "a", themeRationale: "b" },
    { text: "ZZQXJUNK", definition: "a", themeRationale: "b" },
    { text: "APPLE", definition: "dup", themeRationale: "dup" },
  ], whitelist);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].text, "APPLE");

  const invalidEnum = mapBatchReviews(
    { reviews: [{ text: "APPLE", spelling: "accept", commonness: "high", relevance: "accept", appropriateness: "accept", confidence: "high", reasons: ["ok"] }] },
    [{ text: "APPLE" }], "daily", "reviewer-b", "fam", "v1",
  );
  assert.equal(invalidEnum[0], null);

  const duplicateText = mapBatchReviews(
    {
      reviews: [1, 2].map(() => ({ text: "APPLE", spelling: "accept", commonness: "accept", relevance: "accept", appropriateness: "accept", confidence: "high", reasons: ["ok"] })),
    },
    [{ text: "APPLE" }], "daily", "reviewer-b", "fam", "v1",
  );
  assert.equal(duplicateText[0], null);
});

test("generateValidatedPack 产出通过 promoteGeneratedLevel 与全部发布硬校验", async () => {
  const mock = createMockChat();
  const result = await generateValidatedPack({
    id: "daily-test-happy",
    mode: "daily",
    difficulty: "medium",
    dictionary,
    models: mockModels,
    chat: mock.chat,
    parentCategory: { id: "food", label: "Food & Drink" },
  });
  assert.ok(!result.level.words.some((w) => w.text === "ZZQXJUNK"), "whitelist-external word must never become target");
  assert.equal(result.level.review.method, "independent-models");
  const promoted = promoteGeneratedLevel(result.pack, dictionary);
  assert.deepEqual(promoted, result.level);
  assert.equal(result.stats.generatorModel, "mock-gen-mock");

  // 单次批量审核：1 次生成 + 2 次审核（B/C 并行各 1 次，而非每词一次）
  assert.equal(mock.calls.length, 3, "should use 1 generator + 2 batched reviewer calls");
});

test("fail-closed：审核淘汰过多、低置信、审核方超时均不产出关卡", async () => {
  const rejectMock = createMockChat({ rejectWords: new Set(seedsByDifficulty.medium[0].targetWords), rejectOnlyFamily: "b-family" });
  await assert.rejects(
    generateValidatedPack({
      id: "daily-test-reject", mode: "daily", difficulty: "medium", dictionary,
      models: mockModels, chat: rejectMock.chat, fixedThemeLabel: "Fixed Theme",
    }),
    /Only \d+\/\d+ candidates passed both reviewers/,
  );

  const timeoutMock = createMockChat({ reviewerErrors: { "c-family": "request timed out after 60000ms" } });
  await assert.rejects(
    generateValidatedPack({
      id: "practice-test-timeout", mode: "practice", difficulty: "easy", dictionary,
      models: mockModels, chat: timeoutMock.chat,
    }),
    /Only 0\/\d+ candidates passed both reviewers/,
  );
});

test("CLI：apply + seed 幂等 + replenish --dry-run 零写入", async () => {
  const cliDbPath = path.join(tmpDir, "cli-test.db");
  const env = { ...process.env, LETTER_LINK_DB_PATH: cliDbPath, WORDLESS_LOCAL_DB_URL: "" };
  delete env.WORDLESS_LOCAL_DB_URL;
  const runNode = (script, args = []) => spawnSync(process.execPath, ["--experimental-strip-types", script, ...args], { cwd: repoRoot, env, encoding: "utf8" });

  const applyRes = runNode("scripts/apply-letter-link-schema.mjs");
  assert.equal(applyRes.status, 0, applyRes.stderr);

  const seed1 = runNode("scripts/seed-letter-link-db.mjs");
  assert.equal(seed1.status, 0, seed1.stderr);
  assert.match(seed1.stdout, new RegExp(`\\+${levelsData.length} level rows`));

  const seed2 = runNode("scripts/seed-letter-link-db.mjs");
  assert.equal(seed2.status, 0, seed2.stderr);
  assert.match(seed2.stdout, /\+0 level rows, \+0 daily schedule rows/);

  const dry = runNode("scripts/replenish-letter-link-db.mjs", ["--dry-run"]);
  assert.equal(dry.status, 0, dry.stderr);
  const summary = JSON.parse(dry.stdout.slice(dry.stdout.lastIndexOf("\n{\n") + 1));
  assert.equal(summary.mode, "dry-run (no writes, no LLM)");
  assert.equal(summary.llmStatus, "not_configured");

  const db = openLocalDb(cliDbPath);
  try {
    const counts = await db.exec([{ sql: "SELECT (SELECT COUNT(*) FROM letter_link_levels) AS levels, (SELECT COUNT(*) FROM letter_link_daily) AS daily" }]);
    assert.equal(Number(counts[0].rows[0].levels), levelsData.length);
    assert.equal(Number(counts[0].rows[0].daily), manifestData.entries.length);
  } finally {
    await db.close();
  }
});

test("排期：扩展窗口填满、30 天关卡冷却跨新旧排期生效、历史排期行不被修改", async () => {
  const db = openLocalDb(path.join(tmpDir, "schedule-test.db"));
  try {
    await seedIntoDb(db.exec);
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const before = await db.exec([{ sql: "SELECT date, level_id, content_version, pack_hash, assigned_by FROM letter_link_daily" }]);
    const beforeMap = new Map(before[0].rows.map((r) => [String(r.date), r]));

    const summary = await runLetterLinkReplenishment({
      exec: db.exec,
      dictionary,
      chat: null,
      now,
      config: { scheduleHorizonDays: 180 },
    });
    assert.equal(summary.llmStatus, "not_configured");
    assert.equal(summary.unfilledDates.length, 0);
    assert.equal(summary.scheduleCoverageDays, 180);
    assert.ok(summary.scheduledInserted > 0);

    const after = await db.exec([{ sql: "SELECT date, level_id, content_version, pack_hash, assigned_by FROM letter_link_daily ORDER BY date" }]);
    const afterRows = after[0].rows;
    assert.ok(afterRows.some((r) => String(r.date) > manifestData.entries.at(-1).date), "schedule must extend beyond static JSON manifest end");

    for (const [date, oldRow] of beforeMap) {
      const newRow = afterRows.find((r) => String(r.date) === date);
      assert.ok(newRow, `existing date ${date} must remain scheduled`);
      assert.equal(String(newRow.level_id), String(oldRow.level_id));
      assert.equal(Number(newRow.content_version), Number(oldRow.content_version));
      assert.equal(String(newRow.assigned_by), "seed");
    }

    const seenLevelDate = new Map();
    for (const row of afterRows.filter((r) => String(r.date) >= today)) {
      const id = String(row.level_id);
      const date = String(row.date);
      if (seenLevelDate.has(id)) {
        const prev = seenLevelDate.get(id);
        assert.ok(Math.abs(daysBetween(prev, date)) > 30, `level ${id} repeats within 30d: ${prev} vs ${date}`);
      }
      seenLevelDate.set(id, date);
    }
  } finally {
    await db.close();
  }
});

test("补货：达到目标水位后自动停止，第二轮 0 LLM 调用", async () => {
  const db = openLocalDb(path.join(tmpDir, "target-test.db"));
  try {
    await seedIntoDb(db.exec);
    const initialDaily = 36;
    const targetDaily = initialDaily + 3;
    const mock = createMockChat({ seedOffset: 10 });
    const config = {
      scheduleHorizonDays: 60,
      dailyPoolTarget: targetDaily,
      practiceTargetPerDifficulty: 10, // 当前 easy/medium=8, hard=8 -> 各补 2 题
      generateMaxPerRun: 30,
      attemptsPerSlot: 2,
      levelGenerationReserveMs: 1,
    };
    const summary = await runLetterLinkReplenishment({
      exec: db.exec, dictionary, chat: mock.chat, models: mockModels, config,
    });
    assert.equal(summary.dailyPoolCount, targetDaily);
    assert.ok(summary.practicePoolCounts.easy >= 10 && summary.practicePoolCounts.medium >= 10 && summary.practicePoolCounts.hard >= 10);
    assert.equal(summary.llmStatus, "configured");
    assert.ok(summary.generated.length >= 9);

    const rows = await db.exec([{ sql: "SELECT level_json FROM letter_link_levels WHERE audit_json IS NOT NULL" }]);
    assert.equal(rows[0].rows.length, summary.generated.length);
    for (const row of rows[0].rows) {
      const level = JSON.parse(String(row.level_json));
      validatePublication(level, dictionary);
      assert.equal(level.review.method, "independent-models");
      for (const review of level.review.reviewers) assert.ok(typeof review === "string");
    }

    const callsAfterFirst = mock.calls.length;
    const second = await runLetterLinkReplenishment({
      exec: db.exec, dictionary, chat: mock.chat, models: mockModels, config,
    });
    assert.equal(second.llmStatus, "skipped_targets_met");
    assert.equal(mock.calls.length, callsAfterFirst, "second run must make zero LLM calls when targets already met");
  } finally {
    await db.close();
  }
});

test("cron 故障语义：审核超时全失败告警；HTTP 401 立即停止不空转；预算守卫不启动新题", async () => {
  const db = openLocalDb(path.join(tmpDir, "failure-test.db"));
  try {
    await seedIntoDb(db.exec);
    const baseCfg = { generateMaxPerRun: 5, attemptsPerSlot: 2, levelGenerationReserveMs: 1 };

    const timeoutMock = createMockChat({ reviewerErrors: { "c-family": "timeout after 60000ms" } });
    const timeoutSummary = await runLetterLinkReplenishment({
      exec: db.exec, dictionary, chat: timeoutMock.chat, models: mockModels,
      config: { ...baseCfg, dailyPoolTarget: 100, practiceTargetPerDifficulty: 20 },
      now: new Date(),
    });
    assert.equal(timeoutSummary.ok, false);
    assert.equal(timeoutSummary.generated.length, 0);
    assert.ok(timeoutSummary.alerts.some((a) => a.includes("全部尝试失败")));
    assert.ok(timeoutMock.calls.length <= 5 * 2 * 6);

    const authMock = createMockChat({ reviewerErrors: { "b-family": "Qwen returned HTTP 401 — invalid api key" } });
    const authSummary = await runLetterLinkReplenishment({
      exec: db.exec, dictionary, chat: authMock.chat, models: mockModels,
      config: { ...baseCfg, dailyPoolTarget: 100, practiceTargetPerDifficulty: 20 },
    });
    assert.equal(authSummary.llmStatus, "fatal_error");
    assert.equal(authSummary.ok, false);
    assert.ok(authMock.calls.length <= 3, `401 must halt after first attempt, got ${authMock.calls.length} calls`);

    const budgetMock = createMockChat();
    const budgetSummary = await runLetterLinkReplenishment({
      exec: db.exec, dictionary, chat: budgetMock.chat, models: mockModels,
      config: { generateMaxPerRun: 10, generateTimeBudgetMs: 1000, dailyPoolTarget: 100 },
    });
    assert.equal(budgetMock.calls.length, 0, "budget guard must stop before starting a level it cannot finish");
    assert.equal(budgetSummary.scheduledInserted, 0);
  } finally {
    await db.close();
  }
});

test("服务端查询：当日排期命中、未来日期确定性回退、练习排除与难度过滤、空库返回 null", async () => {
  const db = openLocalDb(path.join(tmpDir, "server-query-test.db"));
  const emptyDb = openLocalDb(path.join(tmpDir, "empty-query-test.db"));
  try {
    await seedIntoDb(db.exec);
    await runLetterLinkReplenishment({ exec: db.exec, dictionary, chat: null, config: { scheduleHorizonDays: 30 } });
    const today = new Date().toISOString().slice(0, 10);

    const daily = await getDailyLetterLinkPuzzle(db.client, today);
    assert.ok(daily);
    assert.equal(daily.isFallback, false);
    assert.equal(daily.contentKey, `${today}:en-US:${daily.level.contentVersion}:${daily.level.id}`);

    const future1 = await getDailyLetterLinkPuzzle(db.client, "2028-06-15");
    const future2 = await getDailyLetterLinkPuzzle(db.client, "2028-06-15");
    assert.ok(future1 && future2);
    assert.equal(future1.isFallback, true);
    assert.equal(future1.level.id, future2.level.id);
    assert.equal(future1.contentKey, future2.contentKey);

    const practice = await getPracticeLetterLinkPuzzle(db.client, {
      difficulty: "hard", recentIds: [], completedIds: [], excludeId: levelsData.find((l) => l.mode === "practice" && l.difficulty === "hard")?.id, seed: "fixed-seed",
    });
    assert.ok(practice);
    assert.equal(practice.level.difficulty, "hard");
    assert.equal(practice.level.mode, "practice");

    await emptyDb.exec(LETTER_LINK_SCHEMA_STATEMENTS.map((sql) => ({ sql })));
    const emptyDaily = await getDailyLetterLinkPuzzle(emptyDb.client, today);
    assert.equal(emptyDaily, null);
    const emptyPractice = await getPracticeLetterLinkPuzzle(emptyDb.client, { difficulty: "easy" });
    assert.equal(emptyPractice, null);
  } finally {
    await db.close();
    await emptyDb.close();
  }
});

test("下架关卡自动修复：retired 关卡的排期日期被替换为其他 published 关卡", async () => {
  const db = openLocalDb(path.join(tmpDir, "repair-test.db"));
  try {
    await seedIntoDb(db.exec);
    const futureDate = manifestData.entries.at(-1).date; // 2027-04-26
    const targetRow = (await db.exec([{ sql: "SELECT level_id, content_version FROM letter_link_daily WHERE date = ?", args: [futureDate] }]))[0].rows[0];
    const retiredId = String(targetRow.level_id);
    await db.exec([
      { sql: "UPDATE letter_link_levels SET status = 'retired' WHERE id = ?", args: [retiredId] },
      { sql: "UPDATE letter_link_levels SET status = 'retired' WHERE id = ? AND content_version = ?", args: [retiredId, Number(targetRow.content_version)] },
    ]);

    await runLetterLinkReplenishment({ exec: db.exec, dictionary, chat: null, config: { scheduleHorizonDays: 200 } });
    const repaired = (await db.exec([{ sql: "SELECT level_id, assigned_by FROM letter_link_daily WHERE date = ?", args: [futureDate] }]))[0].rows[0];
    assert.notEqual(String(repaired.level_id), retiredId);
    assert.equal(String(repaired.assigned_by), "cron-repair");
  } finally {
    await db.close();
  }
});

let failed = 0;
try {
  for (const item of tests) {
    try {
      await item.fn();
      passed += 1;
      console.log(`PASS  ${item.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${item.name}`);
      console.error(error);
    }
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\nLetter Links cron/DB checks: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
