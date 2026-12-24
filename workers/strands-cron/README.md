# wordless-strands-cron

Strands 每日题分配 + 库存补货的 Cloudflare Cron Worker。每天 UTC 00:05（北京时间 08:05）触发，
从 Turso `strands_puzzles` 库存（`used_at IS NULL`，最新创建优先）取题写入 `daily_strands`，
覆盖今天起 `LOOKAHEAD_DAYS`（默认 3）天内未排期的日期，并把题目的 `used_at` 标记掉。

**职责边界**：分配 + （可选的）LLM 现场生成。配置了 `STRANDS_LLM_BASE_URL` / `STRANDS_LLM_API_KEY` /
`STRANDS_LLM_MODEL` 三个 secret 后启用生成能力（管线移植自 `scripts/lib/strands-generator.js`，
prompt 与校验规则逐字保留）；未配置时退化为"只分配不生成"，库存不足仅告警。
本地等价脚本是 `pnpm db:assign-daily-strands` 与 `pnpm db:generate-strands-puzzles`。

## 生成行为

- **空库兜底**：某日期分配时无库存（"no stock puzzle available"），且 LLM 已配置，
  现场 `generateStrandsPuzzle` 生成一道入库，然后重试该日期的分配（只重试一次）；
  生成失败则维持 failed 并告警。与补货一样受 `GENERATE_TIME_BUDGET_MS` 预算守卫：
  本次运行累计耗时超预算时跳过生成、维持 failed。
- **库存补货**：分配循环结束后，库存 < `INVENTORY_ALERT_THRESHOLD` 且 LLM 已配置时，
  循环生成直到库存达标、或成功生成数达到 `GENERATE_MAX_PER_RUN`（默认 2）、
  或本次运行累计耗时超过 `GENERATE_TIME_BUDGET_MS`（默认 720000，12 分钟）。
  单题生成失败记日志并停止本轮补货（管线内部已有 3 轮重试，配置错误时空转
  重试只会刷 LLM 请求）。
- **摘要与告警**：`/run` 返回与日志摘要中包含 `generated: [{id, theme, topic, reason}]`
  和 `llm: "configured" | "llm_not_configured"`；库存不足告警文案不变，
  补货生成全部失败且库存仍不足时追加一条告警。

## 配置

密钥（`wrangler secret put`，勿写入 wrangler.toml）：

| Secret | 必需 | 说明 |
| --- | --- | --- |
| `TURSO_DATABASE_URL` | 是 | Turso 库地址，支持 `libsql://` 或 `https://` |
| `TURSO_AUTH_TOKEN` | 是 | Turso 访问令牌 |
| `ALERT_WEBHOOK_URL` | 否 | 库存告警 webhook（Slack/Discord 兼容格式） |
| `MANUAL_TRIGGER_TOKEN` | 否 | 配置后 `/run?token=...` 需要匹配，防止公开触发 |
| `STRANDS_LLM_BASE_URL` | 生成必需 | LLM OpenAI 兼容端点（如硅基流动 `https://api.siliconflow.cn/v1`） |
| `STRANDS_LLM_API_KEY` | 生成必需 | LLM API Key |
| `STRANDS_LLM_MODEL` | 生成必需 | LLM 对话模型（如 `deepseek-ai/DeepSeek-V3`） |
| `STRANDS_EMBEDDING_MODEL` | 否 | embedding 模型（如 `BAAI/bge-m3`）；缺省时主题去重降级为精确匹配 |
| `STRANDS_EMBEDDING_DIMENSION` | 否 | 强制校验 embedding 维度，不匹配的向量降级为精确匹配 |

`LOOKAHEAD_DAYS`、`INVENTORY_ALERT_THRESHOLD`、`GENERATE_MAX_PER_RUN`、`GENERATE_TIME_BUDGET_MS`
在 `wrangler.toml` 的 `[vars]` 中调整。

## 常用命令

```bash
pnpm strands-cron:dev        # 本地调试（读取 .dev.vars）
pnpm strands-cron:typecheck  # 类型检查
pnpm strands-cron:deploy     # 部署到 Cloudflare
pnpm strands-cron:sync-secrets # 从 .env.local 一键同步 Strands 相关 secrets
```

同步脚本默认只推送 Strands cron 需要的这些 key，不会把整份 `.env.local` 全量上传：

- `STRANDS_LLM_BASE_URL`
- `STRANDS_LLM_API_KEY`
- `STRANDS_LLM_MODEL`
- `STRANDS_EMBEDDING_MODEL`（若存在）
- `STRANDS_EMBEDDING_DIMENSION`（若存在）
- `MANUAL_TRIGGER_TOKEN`（若存在）

也可以只做预检查，不实际上传：

```bash
pnpm strands-cron:sync-secrets -- --dry-run
```

手动触发一次分配（线上）：

```bash
curl "https://wordless-strands-cron.<account>.workers.dev/run?token=$MANUAL_TRIGGER_TOKEN"
```

分配是幂等的：已排期的日期会跳过，重复触发不会重复写。
