import { readFile } from "node:fs/promises";
import { createOpenAIChatCaller } from "../src/lib/letter-link/content-generator.ts";
import { runLetterLinkReplenishment } from "../src/lib/letter-link/replenish.ts";
import { buildModelsFromEnv, hasConfiguredApiKey } from "./lib/letter-link-models.mjs";
import { openLetterLinkDb, resolveLetterLinkDbTarget } from "./lib/letter-link-db-target.mjs";
import { loadLocalEnv } from "./lib/load-local-env.js";

function numberArg(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const dryRun = process.argv.includes("--dry-run");
const remote = process.argv.includes("--remote");
const noLlm = process.argv.includes("--no-llm") || dryRun;
const confirmExternalAi = process.argv.includes("--confirm-external-ai");

if (!noLlm && !confirmExternalAi) {
  console.error("本轮会调用外部大模型并产生费用。确认后请加 --confirm-external-ai；只想看排期/库存缺口请加 --dry-run（零写入、零模型调用）。");
  process.exit(1);
}

loadLocalEnv(process.cwd());

const dictionary = JSON.parse(await readFile(new URL("../content/letter-link-dictionary.json", import.meta.url), "utf8"));
const models = buildModelsFromEnv(process.env);

const maxGenerate = numberArg("--max-generate", 6);
const scheduleHorizonDays = numberArg("--days", 60);
const dailyPoolTarget = numberArg("--daily-target", 90);
const practiceTargetPerDifficulty = numberArg("--practice-target", 40);
const timeBudgetMs = numberArg("--budget-ms", 600_000);
const attemptsPerSlot = numberArg("--attempts-per-slot", 2);
const maxWheelLetters = numberArg("--max-wheel-letters", 12);

const target = resolveLetterLinkDbTarget({ remote });
const db = openLetterLinkDb(target);

// dry-run：只执行真实 SELECT，写语句模拟成功且不触碰数据库
const execWithDryRun = dryRun
  ? async (statements) => {
      const reads = statements.filter((stmt) => /^\s*(select|pragma|with)\b/i.test(stmt.sql));
      const readResults = new Map();
      if (reads.length > 0) {
        const realResults = await db.exec(reads);
        reads.forEach((stmt, index) => readResults.set(stmt, realResults[index]));
      }
      return statements.map((stmt) => {
        if (/^\s*(select|pragma|with)\b/i.test(stmt.sql)) return readResults.get(stmt);
        return { rows: [], affectedRowCount: 1 };
      });
    }
  : db.exec;

if (!noLlm && !hasConfiguredApiKey(models)) {
  console.error("未找到模型 API Key。请在 .env.local 配置 LETTER_LINK_API_KEY 或 STRANDS_LLM_API_KEY（或各角色 *_API_KEY）。");
  process.exit(1);
}
if (noLlm && !dryRun && !hasConfiguredApiKey(models)) {
  console.log("未配置完整模型 API Key，本轮按 --no-llm 仅做排期与库存检查。");
}

const alerter = async (message) => {
  const webhook = process.env.ALERT_WEBHOOK_URL;
  if (!webhook || dryRun) return;
  await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: `[letter-link-local] ${message}` }),
  }).catch(() => undefined);
};

try {
  const summary = await runLetterLinkReplenishment({
    exec: execWithDryRun,
    dictionary,
    chat: noLlm || !hasConfiguredApiKey(models) ? null : createOpenAIChatCaller({ timeoutMs: 60_000 }),
    models: noLlm || !hasConfiguredApiKey(models) ? null : models,
    config: {
      scheduleHorizonDays,
      dailyPoolTarget,
      practiceTargetPerDifficulty,
      generateMaxPerRun: maxGenerate,
      generateTimeBudgetMs: timeBudgetMs,
      attemptsPerSlot,
      maxWheelLetters,
    },
    alerter,
    logger: (line) => console.log(`[replenish] ${line}`),
  });

  console.log(JSON.stringify({
    mode: dryRun ? "dry-run (no writes, no LLM)" : remote ? "remote Turso" : `local (${target.label})`,
    llmStatus: summary.llmStatus,
    ok: summary.ok,
    dailyPoolCount: summary.dailyPoolCount,
    practicePoolCounts: summary.practicePoolCounts,
    scheduleCoverageDays: summary.scheduleCoverageDays,
    scheduleHorizonDays: summary.scheduleHorizonDays,
    scheduledInserted: summary.scheduledInserted,
    scheduledRepaired: summary.scheduledRepaired,
    unfilledDatesCount: summary.unfilledDates.length,
    relaxedLevelCooldownDays: summary.relaxedLevelCooldownDates.length,
    generatedCount: summary.generated.length,
    generated: summary.generated,
    failedAttemptsCount: summary.failedAttempts.length,
    failedAttemptsSample: summary.failedAttempts.slice(0, 3),
    alerts: summary.alerts,
    durationMs: summary.durationMs,
  }, null, 2));
} finally {
  await db.close();
}
