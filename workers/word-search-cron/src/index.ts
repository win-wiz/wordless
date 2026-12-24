// Word Search 每日题分配 + 库存水位告警 Cron Worker
// 职责边界（ADR-0001）：只做"分配"与"告警"，不做谜题生成。
//   谜题大批量生成只在本地进行（pnpm db:generate-word-search-puzzles），
//   远端 Turso 只接受人工一次性批量同步与 cron 的小量分配写入。
//   库存不足时仅通过 ALERT_WEBHOOK_URL 告警，提示人工补货。
// 本地等价脚本是 scripts/assign-daily-word-search.js（pnpm db:assign-daily-word-search）。
//
// 可测试性：核心逻辑 runWordSearchOps 不依赖 Workers 运行时，通过注入的
// StatementExecutor（SQL 执行）与 Alerter（告警）工作，可用 node 直接断言
// （见 scripts/verify-word-search-cron.js）。

export interface Env {
  TURSO_DATABASE_URL: string;
  TURSO_AUTH_TOKEN: string;
  ALERT_WEBHOOK_URL?: string;
  MANUAL_TRIGGER_TOKEN?: string;
  LOOKAHEAD_DAYS?: string;
  DAILY_POOL_ALERT_THRESHOLD?: string;
  PRACTICE_POOL_ALERT_THRESHOLD?: string;
}

// verify 脚本会 import 本文件，使根 tsconfig（无 @cloudflare/workers-types）也检查这里，
// 因此 scheduled/fetch 的 Workers 运行时类型用最小结构声明，而非全局的 ScheduledEvent/ExecutionContext
interface ScheduledEventLike {
  readonly cron?: string;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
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

export type Row = Record<string, string | number | null>;

export interface StatementResult {
  rows: Row[];
  affectedRowCount: number;
}

export interface Statement {
  sql: string;
  args?: unknown[];
}

export type StatementExecutor = (statements: Statement[]) => Promise<StatementResult[]>;
export type Alerter = (message: string) => Promise<void>;

/** 执行单条语句并保证返回结果（noUncheckedIndexedAccess 下数组解构可能为 undefined）。 */
async function execOne(exec: StatementExecutor, stmt: Statement): Promise<StatementResult> {
  const [result] = await exec([stmt]);
  if (!result) {
    throw new Error(`statement returned no result: ${stmt.sql.slice(0, 80)}`);
  }
  return result;
}

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

const DEFAULT_LOOKAHEAD_DAYS = 3;
const DEFAULT_DAILY_POOL_ALERT_THRESHOLD = 14;
const DEFAULT_PRACTICE_POOL_ALERT_THRESHOLD = 300;

/** 解析整数 env：非法或小于 min 时回退 fallback。min 默认 1（正整数）；传 0 允许零值。 */
function parseIntEnv(raw: string | undefined, fallback: number, min = 1): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  return parsed >= min ? parsed : fallback;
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

/** Turso HTTP /v2/pipeline 执行器（workers 运行时使用）。 */
export function createTursoPipelineExecutor(env: Env): StatementExecutor {
  return async (statements) => {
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

    const payload = (await response.json()) as {
      results?: Array<{ type: string; response?: { result?: PipelineResult }; error?: unknown }>;
    };
    const results = payload.results ?? [];

    return statements.map((_, index) => {
      const entry = results[index];

      if (!entry || entry.type !== "ok") {
        throw new Error(`Turso pipeline statement ${index} failed: ${JSON.stringify(entry ?? payload)}`);
      }

      const result = entry.response?.result ?? { cols: [], rows: [] };
      return { rows: mapRows(result), affectedRowCount: Number(result.affected_row_count ?? 0) };
    });
  };
}

function utcDateKey(offsetDays: number, now: Date): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays));
  return date.toISOString().slice(0, 10);
}

export interface AssignAction {
  date: string;
  difficulty: Difficulty;
  action: "skip" | "assigned" | "failed";
  puzzleId?: string;
  message?: string;
}

export interface InventoryLevel {
  difficulty: Difficulty;
  dailyUnused: number;
  practiceTotal: number;
}

export interface OpsSummary {
  actions: AssignAction[];
  inventory: InventoryLevel[];
  alerts: string[];
}

export interface WordSearchOpsOptions {
  lookaheadDays: number;
  dailyPoolAlertThreshold: number;
  practicePoolAlertThreshold: number;
  /** 可注入便于测试，默认当前时间。 */
  now?: Date;
}

const SELECT_EXISTING_SQL =
  "SELECT puzzle_id FROM daily_word_search WHERE date = ? AND difficulty = ? LIMIT 1";

/**
 * 为单个 日期×档位 分配一道 daily 池谜题。
 *
 * HTTP pipeline 的多次请求之间没有跨请求事务，原子性只能尽力而为：
 *   - INSERT OR IGNORE 依赖 (date, difficulty) 主键挡并发重跑，重复触发不会重复写；
 *   - 仅当 INSERT 真正生效（affectedRowCount=1）才回写 used_at；
 *   - used_at 回写带 used_at IS NULL 条件，撞上了说明该题已被消耗，只告警不纠错。
 */
async function assignForDate(
  exec: StatementExecutor,
  date: string,
  difficulty: Difficulty,
  nowIso: string,
): Promise<AssignAction> {
  const existing = await execOne(exec, { sql: SELECT_EXISTING_SQL, args: [date, difficulty] });

  if (existing.rows.length > 0) {
    return { date, difficulty, action: "skip", puzzleId: String(existing.rows[0]?.puzzle_id) };
  }

  const stock = await execOne(exec, {
    sql: `
        SELECT id FROM word_search_puzzles
        WHERE pool = 'daily' AND difficulty = ? AND used_at IS NULL
        ORDER BY created_at ASC
        LIMIT 1
      `,
    args: [difficulty],
  });

  const puzzle = stock.rows[0];

  if (!puzzle) {
    return { date, difficulty, action: "failed", message: "daily 池无库存" };
  }

  const puzzleId = String(puzzle.id);
  const insertResult = await execOne(exec, {
    sql: "INSERT OR IGNORE INTO daily_word_search (date, difficulty, puzzle_id, created_at) VALUES (?, ?, ?, ?)",
    args: [date, difficulty, puzzleId, nowIso],
  });

  if (insertResult.affectedRowCount === 0) {
    // 并发运行已抢先写入同一 (date, difficulty)，重查实际分配结果并视为跳过
    const recheck = await execOne(exec, { sql: SELECT_EXISTING_SQL, args: [date, difficulty] });
    return {
      date,
      difficulty,
      action: "skip",
      puzzleId: recheck.rows[0] ? String(recheck.rows[0].puzzle_id) : undefined,
      message: "concurrent assignment",
    };
  }

  const updateResult = await execOne(exec, {
    sql: "UPDATE word_search_puzzles SET used_at = ? WHERE id = ? AND used_at IS NULL", args: [nowIso, puzzleId],
  });

  if (updateResult.affectedRowCount === 0) {
    return {
      date,
      difficulty,
      action: "assigned",
      puzzleId,
      message: "warning: puzzle 的 used_at 已存在（并发消耗），未回写",
    };
  }

  return { date, difficulty, action: "assigned", puzzleId };
}

/** 分配 + 库存水位检查 + 告警。告警文案同时收集到 summary.alerts 便于测试断言。 */
export async function runWordSearchOps(
  exec: StatementExecutor,
  alert: Alerter,
  options: WordSearchOpsOptions,
): Promise<OpsSummary> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const actions: AssignAction[] = [];

  for (let offset = 0; offset <= options.lookaheadDays; offset += 1) {
    const date = utcDateKey(offset, now);

    for (const difficulty of DIFFICULTIES) {
      try {
        actions.push(await assignForDate(exec, date, difficulty, nowIso));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[Word Search Cron] ${date} ${difficulty}: failed — ${message}`);
        actions.push({ date, difficulty, action: "failed", message });
      }
    }
  }

  // 库存水位：一律按远端表实际内容统计，不假设本地库存是否已同步
  const dailyRows = await execOne(exec, {
    sql: `
        SELECT difficulty, SUM(CASE WHEN used_at IS NULL THEN 1 ELSE 0 END) AS unused
        FROM word_search_puzzles WHERE pool = 'daily' GROUP BY difficulty
      `,
  });
  const practiceRows = await execOne(exec, {
    sql: "SELECT difficulty, COUNT(*) AS total FROM word_search_puzzles WHERE pool = 'practice' GROUP BY difficulty",
  });

  const dailyByDifficulty = new Map(dailyRows.rows.map((row) => [String(row.difficulty), Number(row.unused ?? 0)]));
  const practiceByDifficulty = new Map(practiceRows.rows.map((row) => [String(row.difficulty), Number(row.total ?? 0)]));

  const inventory: InventoryLevel[] = DIFFICULTIES.map((difficulty) => ({
    difficulty,
    dailyUnused: dailyByDifficulty.get(difficulty) ?? 0,
    practiceTotal: practiceByDifficulty.get(difficulty) ?? 0,
  }));

  const alerts: string[] = [];
  const failed = actions.filter((action) => action.action === "failed");
  if (failed.length > 0) {
    alerts.push(
      `${failed.length} 个日期档位分配失败: ${failed.map((f) => `${f.date}/${f.difficulty}(${f.message})`).join(", ")}`,
    );
  }

  for (const level of inventory) {
    if (level.dailyUnused < options.dailyPoolAlertThreshold) {
      alerts.push(
        `Word Search daily 池 ${level.difficulty} 库存不足：未消耗余量 ${level.dailyUnused} 道（阈值 ${options.dailyPoolAlertThreshold}，约两周用量）。` +
          `请在本地运行 pnpm db:generate-word-search-puzzles --pool=daily --difficulty=${level.difficulty} --count=N，` +
          `然后 pnpm db:sync-local-to-turso --tables=word_search_puzzles 同步到远端`,
      );
    }

    if (level.practiceTotal < options.practicePoolAlertThreshold) {
      alerts.push(
        `Word Search practice 池 ${level.difficulty} 远端仅 ${level.practiceTotal} 道（阈值 ${options.practicePoolAlertThreshold}）。` +
          `如本地已生成全量 practice 题，运行 pnpm db:sync-local-to-turso --tables=word_search_puzzles 同步；` +
          `否则先 pnpm db:generate-word-search-puzzles --pool=practice --difficulty=${level.difficulty} --count=N 再同步`,
      );
    }
  }

  for (const message of alerts) {
    await alert(message);
  }

  return { actions, inventory, alerts };
}

function createWebhookAlerter(env: Env): Alerter {
  return async (message) => {
    console.warn(`[Word Search Cron] ALERT: ${message}`);

    if (!env.ALERT_WEBHOOK_URL) {
      return;
    }

    try {
      await fetch(env.ALERT_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `[wordless-word-search-cron] ${message}` }),
      });
    } catch (error) {
      console.error("[Word Search Cron] failed to send alert webhook:", error);
    }
  };
}

async function runFromEnv(env: Env): Promise<OpsSummary> {
  return runWordSearchOps(createTursoPipelineExecutor(env), createWebhookAlerter(env), {
    lookaheadDays: parseIntEnv(env.LOOKAHEAD_DAYS, DEFAULT_LOOKAHEAD_DAYS, 0),
    dailyPoolAlertThreshold: parseIntEnv(env.DAILY_POOL_ALERT_THRESHOLD, DEFAULT_DAILY_POOL_ALERT_THRESHOLD, 0),
    practicePoolAlertThreshold: parseIntEnv(env.PRACTICE_POOL_ALERT_THRESHOLD, DEFAULT_PRACTICE_POOL_ALERT_THRESHOLD, 0),
  });
}

export default {
  async scheduled(_event: ScheduledEventLike, env: Env, ctx: ExecutionContextLike): Promise<void> {
    ctx.waitUntil(
      runFromEnv(env)
        .then((summary) => {
          console.log(`[Word Search Cron] summary: ${JSON.stringify(summary)}`);
        })
        .catch(async (error: unknown) => {
          // 顶层故障（如 Turso 不可用）也要告警，不能只留在日志里
          const message = error instanceof Error ? error.message : String(error);
          console.error(`[Word Search Cron] runFromEnv 顶层失败: ${message}`, error);
          await createWebhookAlerter(env)(`cron 运行顶层失败: ${message}`);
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

      const summary = await runFromEnv(env);
      return Response.json({ ok: true, ...summary });
    }

    return new Response("wordless-word-search-cron: ok. POST/GET /run 手动触发一次分配。", { status: 200 });
  },
};
