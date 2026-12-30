import dictionaryData from "../../../content/letter-link-dictionary.json";
import {
  runLetterLinkReplenishment,
  type LetterLinkReplenishModels,
  type ReplenishConfig,
  type SqlStatement,
  type SqlStatementResult,
} from "../../../src/lib/letter-link/replenish.ts";
import { createOpenAIChatCaller } from "../../../src/lib/letter-link/content-generator.ts";

export interface Env {
  TURSO_DATABASE_URL: string;
  TURSO_AUTH_TOKEN: string;
  LETTER_LINK_API_KEY?: string;
  STRANDS_LLM_API_KEY?: string;
  ALERT_WEBHOOK_URL?: string;
  MANUAL_TRIGGER_TOKEN?: string;
  LETTER_LINK_LLM_BASE_URL?: string;
  LETTER_LINK_GENERATOR_MODEL?: string;
  LETTER_LINK_GENERATOR_FAMILY?: string;
  LETTER_LINK_REVIEWER_B_MODEL?: string;
  LETTER_LINK_REVIEWER_B_FAMILY?: string;
  LETTER_LINK_REVIEWER_C_MODEL?: string;
  LETTER_LINK_REVIEWER_C_FAMILY?: string;
  SCHEDULE_HORIZON_DAYS?: string;
  DAILY_POOL_TARGET?: string;
  PRACTICE_POOL_TARGET_PER_DIFFICULTY?: string;
  DAILY_POOL_ALERT_THRESHOLD?: string;
  PRACTICE_POOL_ALERT_THRESHOLD?: string;
  GENERATE_MAX_PER_RUN?: string;
  GENERATE_TIME_BUDGET_MS?: string;
  MAX_WHEEL_LETTERS?: string;
}

type PipelineValue = {
  type: "null" | "integer" | "float" | "text";
  value?: string;
};

type PipelineResult = {
  cols: Array<{ name: string }>;
  rows: PipelineValue[][];
  affected_row_count?: number;
};

function encodeValue(value: unknown): PipelineValue {
  if (value === null || value === undefined) return { type: "null" };
  if (typeof value === "boolean") return { type: "integer", value: value ? "1" : "0" };
  if (typeof value === "number") {
    return Number.isInteger(value) ? { type: "integer", value: String(value) } : { type: "float", value: String(value) };
  }
  return { type: "text", value: String(value) };
}

function decodeValue(value: PipelineValue): string | number | null {
  if (!value || value.type === "null") return null;
  if (value.type === "integer" || value.type === "float") return Number(value.value);
  return value.value ?? null;
}

function mapRows(result: PipelineResult): Array<Record<string, string | number | null>> {
  const cols = (result.cols ?? []).map((col) => String(col.name));
  return (result.rows ?? []).map((values) => {
    const row: Record<string, string | number | null> = {};
    values.forEach((value, index) => {
      row[cols[index] ?? `col_${index}`] = decodeValue(value);
    });
    return row;
  });
}

function createTursoHttpExecutor(env: Env) {
  const rawBase = env.TURSO_DATABASE_URL.replace(/^libsql:\/\//, "https://").replace(/\/$/, "");
  const baseUrl = rawBase.startsWith("http") ? rawBase : `https://${rawBase}`;

  return async (statements: SqlStatement[]): Promise<SqlStatementResult[]> => {
    const output: SqlStatementResult[] = [];
    const chunkSize = 50;
    for (let offset = 0; offset < statements.length; offset += chunkSize) {
      const chunk = statements.slice(offset, offset + chunkSize);
      const response = await fetch(`${baseUrl}/v2/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.TURSO_AUTH_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requests: [
            ...chunk.map((stmt) => ({
              type: "execute",
              stmt: { sql: stmt.sql, args: (stmt.args ?? []).map(encodeValue), want_rows: true },
            })),
            { type: "close" },
          ],
        }),
      });
      if (!response.ok) {
        throw new Error(`Turso pipeline HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
      }
      const payload = (await response.json()) as {
        results?: Array<{ type: string; response?: { result?: PipelineResult }; error?: unknown }>;
      };
      chunk.forEach((_, index) => {
        const entry = payload.results?.[index];
        if (!entry || entry.type !== "ok") {
          throw new Error(`Turso pipeline statement failed: ${JSON.stringify(entry ?? payload).slice(0, 300)}`);
        }
        const result = entry.response?.result ?? { cols: [], rows: [] };
        output.push({
          rows: mapRows(result) as Array<Record<string, unknown>>,
          affectedRowCount: Number(result.affected_row_count ?? 0),
        });
      });
    }
    return output;
  };
}

function parseIntEnv(raw: string | undefined, fallback: number, min = 0): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(parsed) && parsed >= min ? parsed : fallback;
}

async function sendAlert(env: Env, message: string): Promise<void> {
  console.warn(`[LetterLink Cron] ALERT: ${message}`);
  if (!env.ALERT_WEBHOOK_URL) return;
  try {
    await fetch(env.ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: `[wordless-letter-link-cron] ${message}` }),
    });
  } catch (error) {
    console.error("[LetterLink Cron] failed to send alert webhook:", error);
  }
}

export async function runReplenishment(env: Env, overrides: { maxGenerate?: number } = {}) {
  const apiKey = env.LETTER_LINK_API_KEY || env.STRANDS_LLM_API_KEY || "";
  const baseUrl = env.LETTER_LINK_LLM_BASE_URL || "https://api.siliconflow.cn/v1";
  const models: LetterLinkReplenishModels = {
    generator: {
      baseUrl,
      apiKey,
      model: env.LETTER_LINK_GENERATOR_MODEL || "deepseek-ai/DeepSeek-V4-Flash",
      family: env.LETTER_LINK_GENERATOR_FAMILY || "deepseek",
      temperature: 0.9,
    },
    reviewerB: {
      baseUrl,
      apiKey,
      model: env.LETTER_LINK_REVIEWER_B_MODEL || "Qwen/Qwen3.5-35B-A3B",
      family: env.LETTER_LINK_REVIEWER_B_FAMILY || "qwen",
    },
    reviewerC: {
      baseUrl,
      apiKey,
      model: env.LETTER_LINK_REVIEWER_C_MODEL || "THUDM/GLM-4-32B-0414",
      family: env.LETTER_LINK_REVIEWER_C_FAMILY || "glm",
    },
  };

  const config: Partial<ReplenishConfig> = {
    scheduleHorizonDays: parseIntEnv(env.SCHEDULE_HORIZON_DAYS, 60, 1),
    dailyPoolTarget: parseIntEnv(env.DAILY_POOL_TARGET, 90, 0),
    practiceTargetPerDifficulty: parseIntEnv(env.PRACTICE_POOL_TARGET_PER_DIFFICULTY, 40, 0),
    dailyAlertThreshold: parseIntEnv(env.DAILY_POOL_ALERT_THRESHOLD, 36, 0),
    practiceAlertThreshold: parseIntEnv(env.PRACTICE_POOL_ALERT_THRESHOLD, 16, 0),
    generateMaxPerRun: overrides.maxGenerate ?? parseIntEnv(env.GENERATE_MAX_PER_RUN, 6, 0),
    generateTimeBudgetMs: parseIntEnv(env.GENERATE_TIME_BUDGET_MS, 600_000, 60_000),
    maxWheelLetters: parseIntEnv(env.MAX_WHEEL_LETTERS, 14, 0),
  };

  if (!apiKey) {
    await sendAlert(env, "未配置 LETTER_LINK_API_KEY，本轮仅做排期与库存检查，不执行 LLM 生成");
  }

  return runLetterLinkReplenishment({
    exec: createTursoHttpExecutor(env),
    dictionary: dictionaryData as { version: string; words: string[] },
    chat: apiKey ? createOpenAIChatCaller({ timeoutMs: 60_000 }) : null,
    models: apiKey ? models : null,
    config,
    alerter: (message) => sendAlert(env, message),
    logger: (line) => console.log(`[LetterLink Cron] ${line}`),
  });
}

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runReplenishment(env)
        .then((summary) => {
          console.log(`[LetterLink Cron] summary: ${JSON.stringify(summary)}`);
        })
        .catch(async (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`[LetterLink Cron] 顶层失败: ${message}`, error);
          await sendAlert(env, `cron 运行顶层失败: ${message}`);
        }),
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/run") {
      if (env.MANUAL_TRIGGER_TOKEN && url.searchParams.get("token") !== env.MANUAL_TRIGGER_TOKEN) {
        return new Response("forbidden", { status: 403 });
      }
      const maxGenerateRaw = url.searchParams.get("maxGenerate");
      const maxGenerate = maxGenerateRaw !== null ? parseIntEnv(maxGenerateRaw, NaN, 0) : undefined;
      if (maxGenerateRaw !== null && !Number.isInteger(maxGenerate)) {
        return Response.json({ ok: false, error: "maxGenerate must be a non-negative integer" }, { status: 400 });
      }
      try {
        const summary = await runReplenishment(env, {
          maxGenerate: maxGenerate !== undefined ? Math.min(maxGenerate, 30) : undefined,
        });
        return Response.json(summary);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await sendAlert(env, `/run 手动触发顶层失败: ${message}`);
        return Response.json({ ok: false, error: message }, { status: 500 });
      }
    }

    return new Response("wordless-letter-link-cron: ok. GET /run?token=... 手动触发排期与自动补题。", { status: 200 });
  },
};
