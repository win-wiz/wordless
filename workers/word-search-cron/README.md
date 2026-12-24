# wordless-word-search-cron

Word Search 每日题分配 + 库存水位告警的 Cloudflare Cron Worker。每天 UTC 00:12（北京时间 08:12，
与 strands-cron 的 00:05 错开）触发，覆盖 UTC 今天起 `LOOKAHEAD_DAYS`（默认 3，即共 4 天）内
每个日期 × 每档难度（easy/medium/hard）：若 `daily_word_search` 尚无分配，从 `word_search_puzzles`
的 daily 池取 `used_at IS NULL` 的题（`created_at ASC` 最早优先）写入分配并回写 `used_at`。

**职责边界（ADR-0001）**：只分配、只告警，不做谜题生成。大批量生成只在本地进行
（`pnpm db:generate-word-search-puzzles`），远端补货走人工
`pnpm db:sync-local-to-turso --tables=word_search_puzzles`。本地等价分配脚本是
`pnpm db:assign-daily-word-search`。

## 幂等与并发

HTTP pipeline 请求间无跨请求事务，原子性尽力而为：

- 已分配的 (date, difficulty) 直接跳过；重复触发不会重复写；
- `INSERT OR IGNORE` 依赖主键挡并发，仅插入真正生效（`affectedRowCount=1`）才回写 `used_at`；
- `used_at` 回写带 `used_at IS NULL` 条件，撞上并发消耗时只告警不纠错。

## 库存水位告警

每次运行后按远端表实际内容统计（不假设本地库存是否已同步）：

| 检查 | 默认阈值 | 含义 |
| --- | --- | --- |
| daily 池每档 `used_at IS NULL` 余量 | `< 14` | 约两周用量，需要在本地生成 daily 题并同步 |
| practice 池每档远端总行数 | `< 300` | 远端该补货/尚未同步 practice 全量 |

告警通过 `ALERT_WEBHOOK_URL` 发送，文案指明本地生成与同步命令；分配失败、
cron 顶层故障（如 Turso 不可用）同样告警。阈值在 `wrangler.toml` 的 `[vars]` 调整。

## 配置

密钥（`wrangler secret put`，勿写入 wrangler.toml）：

| Secret | 必需 | 说明 |
| --- | --- | --- |
| `TURSO_DATABASE_URL` | 是 | Turso 库地址，支持 `libsql://` 或 `https://`；dev 调试可指向本地 sqld |
| `TURSO_AUTH_TOKEN` | 是 | Turso 访问令牌（本地 sqld 无鉴权时任填） |
| `ALERT_WEBHOOK_URL` | 否 | 告警 webhook（Slack/Discord 兼容格式，POST `{text}`） |
| `MANUAL_TRIGGER_TOKEN` | 否 | 配置后 `/run?token=...` 需要匹配，防止公开触发 |

## 常用命令

```bash
pnpm word-search-cron:dev        # 本地调试（读取 workers/word-search-cron/.dev.vars）
pnpm word-search-cron:typecheck  # 类型检查
pnpm word-search-cron:deploy     # 部署到 Cloudflare
```

手动触发一次分配（线上）：

```bash
curl "https://wordless-word-search-cron.<account>.workers.dev/run?token=$MANUAL_TRIGGER_TOKEN"
```

本地逻辑验证（注入本地文件库执行 `runWordSearchOps`，断言分配/幂等/告警）：

```bash
pnpm db:verify-word-search-cron
```
