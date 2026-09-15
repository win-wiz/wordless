// Strands 每日题分配 + 库存补货 Cron Worker
// 职责：
//   1. 从 strands_puzzles 库存中取题写入 daily_strands（对照 scripts/assign-daily-strands.js 的轻量部分）；
//   2. 配置了 STRANDS_LLM_* 时具备 LLM 现场生成能力（管线移植自 scripts/lib/strands-generator.js）：
//      - 空库兜底：某日期无库存可分配时现场生成一道入库并重试该日期（只重试一次）；
//      - 库存补货：分配结束后库存低于 INVENTORY_ALERT_THRESHOLD 时循环生成补货，
//        受 GENERATE_MAX_PER_RUN 与 GENERATE_TIME_BUDGET_MS 双重限制。
//      两类生成都受 GENERATE_TIME_BUDGET_MS 预算守卫（按整次运行累计耗时计算）。
//   未配置 LLM 时退化为"只分配不生成"，库存不足通过 ALERT_WEBHOOK_URL 告警。

import { createTursoDb } from "./db";
import { generateStrandsPuzzle, insertStrandsPuzzle } from "./generator";
import type { GeneratedPuzzle, StrandsDb } from "./generator";
import type { LlmConfig } from "./llm";

export interface Env {
  TURSO_DATABASE_URL: string;
  TURSO_AUTH_TOKEN: string;
  ALERT_WEBHOOK_URL?: string;
  MANUAL_TRIGGER_TOKEN?: string;
  LOOKAHEAD_DAYS?: string;
  INVENTORY_ALERT_THRESHOLD?: string;
  STRANDS_LLM_BASE_URL?: string;
  STRANDS_LLM_API_KEY?: string;
  STRANDS_LLM_MODEL?: string;
  STRANDS_EMBEDDING_MODEL?: string;
  STRANDS_EMBEDDING_DIMENSION?: string;
  GENERATE_MAX_PER_RUN?: string;
  GENERATE_TIME_BUDGET_MS?: string;
}

interface PipelineValue {
  type: "null" | "integer" | "float" | "text";
  value?: string;
}

interface PipelineResult {
  cols: Array<{ name: string }>;
  rows: PipelineValue[][];
  affected_row_count?: number;
}

type Row = Record<string, string | number | null>;

const DEFAULT_LOOKAHEAD_DAYS = 3;
const DEFAULT_INVENTORY_ALERT_THRESHOLD = 4;
const DEFAULT_GENERATE_MAX_PER_RUN = 2;
const DEFAULT_GENERATE_TIME_BUDGET_MS = 720_000; // 12 分钟

/** 解析整数 env：非法或小于 min 时回退 fallback。min 默认 1（正整数）；传 0 允许零值。 */
function parsePositiveIntEnv(raw: string | undefined, fallback: number, min = 1): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(parsed) && parsed >= min ? parsed : fallback;
}

function encodeValue(value: unknown): PipelineValue {
  if (value === null || value === undefined) {
    return { type: "null" };
  }

  if (typeof value === "boolean") {
    return { type: "integer", value: value ? "1" : "0" };
  }

  if (typeof value === "number") {
    return Number.isInteger(value)
      ? { type: "integer", value: String(value) }
      : { type: "float", value: String(value) };
  }

  return { type: "text", value: String(value) };
}

function decodeValue(value: PipelineValue): string | number | null {
  if (!value || value.type === "null") {
    return null;
  }

  if (value.type === "integer" || value.type === "float") {
    return Number(value.value);
  }

  return value.value ?? null;
}

function mapRows(result: PipelineResult): Row[] {
  const cols = (result.cols ?? []).map((col) => String(col.name));

  return (result.rows ?? []).map((values) => {
    const row: Row = {};
    values.forEach((value, index) => {
      row[cols[index] ?? `col_${index}`] = decodeValue(value);
    });
    return row;
  });
}

export async function callPipeline(env: Env, statements: Array<{ sql: string; args?: unknown[] }>): Promise<Row[][]> {
  const baseUrl = env.TURSO_DATABASE_URL.replace(/^libsql:\/\//, "https://").replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/v2/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.TURSO_AUTH_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requests: [
        ...statements.map((stmt) => ({
          type: "execute",
          stmt: { sql: stmt.sql, args: (stmt.args ?? []).map(encodeValue), want_rows: true },
        })),
        { type: "close" },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Turso pipeline HTTP ${response.status}: ${await response.text()}`);
  }

  const payload = (await response.json()) as { results?: Array<{ type: string; response?: { result?: PipelineResult }; error?: unknown }> };
  const results = payload.results ?? [];

  return statements.map((_, index) => {
    const entry = results[index];

    if (!entry || entry.type !== "ok") {
      throw new Error(`Turso pipeline statement ${index} failed: ${JSON.stringify(entry ?? payload)}`);
    }

    return mapRows(entry.response?.result ?? { cols: [], rows: [] });
  });
}

function utcDateKey(offsetDays: number): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays));
  return date.toISOString().slice(0, 10);
}

async function sendAlert(env: Env, message: string): Promise<void> {
  console.warn(`[Strands Cron] ALERT: ${message}`);

  if (!env.ALERT_WEBHOOK_URL) {
    return;
  }

  try {
    await fetch(env.ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: `[wordless-strands-cron] ${message}` }),
    });
  } catch (error) {
    console.error("[Strands Cron] failed to send alert webhook:", error);
  }
}

/** STRANDS_LLM_BASE_URL / API_KEY / MODEL 三者齐备才返回配置，否则返回 null（跳过生成）。 */
function getLlmConfig(env: Env): LlmConfig | null {
  const { STRANDS_LLM_BASE_URL, STRANDS_LLM_API_KEY, STRANDS_LLM_MODEL } = env;
  if (!STRANDS_LLM_BASE_URL || !STRANDS_LLM_API_KEY || !STRANDS_LLM_MODEL) {
    return null;
  }

  const dimension = parsePositiveIntEnv(env.STRANDS_EMBEDDING_DIMENSION, 0);

  return {
    baseUrl: STRANDS_LLM_BASE_URL,
    apiKey: STRANDS_LLM_API_KEY,
    model: STRANDS_LLM_MODEL,
    embeddingModel: env.STRANDS_EMBEDDING_MODEL || undefined,
    embeddingDimension: dimension > 0 ? dimension : undefined,
  };
}

interface DateAction {
  date: string;
  action: "skip" | "assigned" | "failed";
  puzzleId?: string;
  message?: string;
}

interface GeneratedEntry {
  id: string;
  theme: string;
  topic: string;
  reason: "empty-stock-fallback" | "inventory-restock";
}

async function assignForDate(env: Env, date: string): Promise<DateAction> {
  const [existing] = await callPipeline(env, [
    { sql: "SELECT puzzle_id FROM daily_strands WHERE date = ? LIMIT 1", args: [date] },
  ]);

  if (existing.length > 0) {
    return { date, action: "skip", puzzleId: String(existing[0]?.puzzle_id) };
  }

  const [stock] = await callPipeline(env, [
    {
      sql: "SELECT id, theme, article FROM strands_puzzles WHERE used_at IS NULL ORDER BY created_at DESC LIMIT 1",
    },
  ]);

  const puzzle = stock[0];

  if (!puzzle) {
    return { date, action: "failed", message: "no stock puzzle available" };
  }

  const now = new Date().toISOString();
  await callPipeline(env, [
    { sql: "INSERT INTO daily_strands (date, puzzle_id, created_at) VALUES (?, ?, ?)", args: [date, puzzle.id, now] },
    { sql: "UPDATE strands_puzzles SET used_at = ? WHERE id = ?", args: [now, puzzle.id] },
  ]);

  if (!puzzle.article) {
    console.warn(`[Strands Cron] ${date}: assigned puzzle ${String(puzzle.id)} has no article`);
  }

  return { date, action: "assigned", puzzleId: String(puzzle.id) };
}

/** 现场生成一道题并写入库存，返回登记条目；失败抛错由调用方记录。 */
async function generateOnePuzzle(
  db: StrandsDb,
  llm: LlmConfig,
  reason: GeneratedEntry["reason"],
): Promise<GeneratedEntry> {
  const puzzle: GeneratedPuzzle = await generateStrandsPuzzle(db, llm);
  const { id } = await insertStrandsPuzzle(db, puzzle);
  return { id, theme: puzzle.theme, topic: puzzle.topic, reason };
}

async function runAssignment(env: Env): Promise<{
  actions: DateAction[];
  inventory: number;
  generated: GeneratedEntry[];
  llm: "configured" | "llm_not_configured";
}> {
  const runStartedAt = Date.now();
  const lookaheadDays = parsePositiveIntEnv(env.LOOKAHEAD_DAYS, DEFAULT_LOOKAHEAD_DAYS, 0);
  const alertThreshold = parsePositiveIntEnv(env.INVENTORY_ALERT_THRESHOLD, DEFAULT_INVENTORY_ALERT_THRESHOLD, 0);
  const maxPerRun = parsePositiveIntEnv(env.GENERATE_MAX_PER_RUN, DEFAULT_GENERATE_MAX_PER_RUN);
  const timeBudgetMs = parsePositiveIntEnv(env.GENERATE_TIME_BUDGET_MS, DEFAULT_GENERATE_TIME_BUDGET_MS);
  const llm = getLlmConfig(env);
  const db = llm ? createTursoDb((statements) => callPipeline(env, statements)) : null;
  const actions: DateAction[] = [];
  const generated: GeneratedEntry[] = [];

  for (let offset = 0; offset <= lookaheadDays; offset += 1) {
    const date = utcDateKey(offset);

    try {
      let action = await assignForDate(env, date);

      // 空库兜底：无库存可分配且 LLM 已配置时，现场生成一道入库后重试该日期（只重试一次）。
      // 受整次运行时间预算守卫：超预算则跳过生成、维持 failed。
      if (action.action === "failed" && action.message === "no stock puzzle available" && llm && db) {
        const elapsedMs = Date.now() - runStartedAt;
        if (elapsedMs > timeBudgetMs) {
          console.warn(`[Strands Cron] ${date}: 空库兜底跳过生成：已耗时 ${elapsedMs}ms 超过预算 ${timeBudgetMs}ms`);
        } else {
          try {
            const entry = await generateOnePuzzle(db, llm, "empty-stock-fallback");
            generated.push(entry);
            console.log(`[Strands Cron] ${date}: 空库兜底生成成功 ${entry.id}（${entry.theme}），重试分配`);
            action = await assignForDate(env, date);
          } catch (genError) {
            console.error(`[Strands Cron] ${date}: 空库兜底生成失败 —`, genError);
          }
        }
      }

      actions.push(action);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[Strands Cron] ${date}: failed — ${message}`);
      actions.push({ date, action: "failed", message });
    }
  }

  const [inventoryRows] = await callPipeline(env, [
    { sql: "SELECT COUNT(*) AS total FROM strands_puzzles WHERE used_at IS NULL" },
  ]);
  let inventory = Number(inventoryRows[0]?.total ?? 0);

  // 库存补货：库存低于阈值且 LLM 已配置时循环生成，受单次上限与总时间预算双重限制
  let restockFailures = 0;
  if (llm && db && inventory < alertThreshold) {
    let restocked = 0;
    while (inventory < alertThreshold && restocked < maxPerRun) {
      const elapsedMs = Date.now() - runStartedAt;
      if (elapsedMs > timeBudgetMs) {
        console.warn(`[Strands Cron] 补货停止：已耗时 ${elapsedMs}ms 超过预算 ${timeBudgetMs}ms`);
        break;
      }

      try {
        const entry = await generateOnePuzzle(db, llm, "inventory-restock");
        generated.push(entry);
        restocked += 1;
        inventory += 1;
        console.log(`[Strands Cron] 补货生成成功 ${entry.id}（${entry.theme}），库存 ${inventory}`);
      } catch (genError) {
        restockFailures += 1;
        console.error("[Strands Cron] 补货生成失败，停止本轮补货 —", genError);
        // 单题失败说明管线内部 3 轮重试已耗尽，立刻重试大概率同样失败，
        // 且在配置错误（401 等）场景下"失败→继续"会在预算内空转刷 LLM 请求，故直接停
        break;
      }
    }
  }

  const failed = actions.filter((action) => action.action === "failed");
  if (failed.length > 0) {
    await sendAlert(env, `${failed.length} 个日期分配失败: ${failed.map((f) => `${f.date}(${f.message})`).join(", ")}`);
  }
  if (inventory < alertThreshold) {
    await sendAlert(env, `Strands 库存不足：剩余 ${inventory} 道（阈值 ${alertThreshold}），请尽快运行 pnpm db:generate-strands-puzzles 补货`);
  }
  if (llm && inventory < alertThreshold && restockFailures > 0 && generated.filter((g) => g.reason === "inventory-restock").length === 0) {
    await sendAlert(env, `Strands 补货生成全部失败（${restockFailures} 次），库存仍不足：剩余 ${inventory} 道（阈值 ${alertThreshold}），请检查 LLM 配置或人工补货`);
  }

  return { actions, inventory, generated, llm: llm ? "configured" : "llm_not_configured" };
}

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runAssignment(env)
        .then((summary) => {
          console.log(`[Strands Cron] summary: ${JSON.stringify(summary)}`);
        })
        .catch(async (error: unknown) => {
          // 顶层故障（如 Turso 不可用）也要告警，不能只留在日志里
          const message = error instanceof Error ? error.message : String(error);
          console.error(`[Strands Cron] runAssignment 顶层失败: ${message}`, error);
          await sendAlert(env, `cron 运行顶层失败: ${message}`);
        }),
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/run") {
      // 手动触发：配置了 MANUAL_TRIGGER_TOKEN 时要求 ?token= 匹配
      if (env.MANUAL_TRIGGER_TOKEN && url.searchParams.get("token") !== env.MANUAL_TRIGGER_TOKEN) {
        return new Response("forbidden", { status: 403 });
      }

      const summary = await runAssignment(env);
      return Response.json({ ok: true, ...summary });
    }

    return new Response("wordless-strands-cron: ok. POST/GET /run 手动触发一次分配。", { status: 200 });
  },
};
