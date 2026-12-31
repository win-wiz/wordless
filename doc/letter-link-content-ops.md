# Letter Links 题库模型选型与自动补题运维手册

本文档对应 Letter Links 的“硅基流动模型组合 + Turso 题库 + Cloudflare Cron 自动补题”方案（2026-12-30 实测验证）。

## 1. 推荐模型组合（已在硅基流动本账号实测）

三个角色分别来自 **DeepSeek / Qwen / GLM 三个不同模型家族**，不仅满足代码强制的“Reviewer B 与 C 不同家族不同模型”，还让生成器 A 也独立于两个审核模型，降低同源错误同时发生的概率。

| 角色 | 模型 ID | `FAMILY` | 实测表现（`response_format: json_object` + `enable_thinking: false`） | 参考价格（元 / 百万 tokens，输入 / 输出） |
| --- | --- | --- | --- | --- |
| Generator A（出题 + 挑新子主题） | `deepseek-ai/DeepSeek-V4-Flash` | `deepseek` | 支持 JSON mode，0 思考 token；17 词审核测试 9.9s，出题约 10–16s | 常规约 1.00 / 2.00（缓存命中约 0.02；分时段计价，闲时更低，以官网为准） |
| Reviewer B（审核 1） | `Qwen/Qwen3.5-35B-A3B` | `qwen` | 支持 JSON mode，关闭思考后 0 推理 token；17 词紧凑 JSON 批量审核 **7.1s**，17/17 枚举合法 | `<128K` 输入 0.40 / 输出 3.20 |
| Reviewer C（审核 2） | `THUDM/GLM-4-32B-0414` | `glm` | 原生非思考、支持 JSON mode、原生紧凑 JSON；17 词批量审核约 16.8s，17/17 枚举合法 | 1.89 / 1.89 |

参考来源：[硅基流动模型中心](https://www.siliconflow.cn/models)、[硅基流动价格页](https://www2.siliconflow.cn/pricing)、[硅基流动 DeepSeek-V4-Flash 价格参考](https://skillstop.online/models/siliconflow%2Fdeepseek-ai%2FDeepSeek-V4-Flash)、[Qwen3.5-35B-A3B 价格参考](https://news.qiniu.com/archives/maas-platform-cheaper-than-alibaba-cloud-4-compliant-billing-2026-12)。价格为快照参考，随时段/上下文分档可能浮动，请以模型中心实时价格为准。

**实测单题成本估算**：1 次生成（输入约 250 token / 输出约 1200 token）+ 2 次批量审核（各输入约 900 / 输出约 700 token），单题合计约 **¥0.01–0.03**，即使计入审核淘汰重试通常也低于 ¥0.05/题。初始把题库从 36 主题 / 练习各 8 题补到 90 主题 / 练习各 40 题，一次性模型费用约 ¥3–8。

**实测排雷（不要换这些型号做审核/生成）**：
- `zai-org/GLM-4.5-Air`：不支持 `response_format: json_object`，直接 HTTP 400 `Json mode is not supported`。
- `zai-org/GLM-5.3-Flash`：支持 JSON mode，但强制思考（`enable_thinking: false` 无效，实测 `reasoning_tokens: 213`、单次 12.7s），批量审核更慢。
- `ByteDance-Seed/Seed-OSS-36B-Instruct`：在 `enable_thinking: false` 组合下返回空 `content`。
- `tencent/Hy4.1-flash`：批量审核实测 60s 超时。
- **提示词必须带紧凑 JSON 指令与字面量约束**：Qwen 不加“compact minified JSON (no indentation)”时默认美化 JSON，17 词审核要 14.6s；加上后降到 7.1s。不写 `Use literal "accept" or "reject"` 时，Qwen 会把 `commonness` 填成 `"high"`，程序严格枚举校验会整批判拒（0 通过）。当前 `buildReviewPrompt` 已固化这两条约束，并进一步采用**每 12 词一批并行审核 + 2 词具体 JSON 示例 + 缺失/非法项定向补审 1 次 + 程序生成审计 reasons**（2026-12-30 真实联调发现 Qwen 对 24 词长散文说明偶尔只返回 1 条 reviews；改后真实 5 题补货 5/5 成功、0 失败尝试，平均约 23.6s/题，双审通过率 22–24/24）。

## 2. 架构与数据流

```
Cloudflare Cron (UTC 18:20 = 北京 02:20 闲时)
  workers/letter-link-cron
    ├─ 1. 确保表存在 & 扩展每日排期（先 0 LLM 用库存排满 horizon 窗口）
    ├─ 2. 缺口驱动补货：pool 低于目标水位才调 LLM（3 次请求/题：1 生成 + 2 并行批量审核）
    │     白名单/词形硬门 -> B/C 双独立审核全过 -> 布局+严格邻接+连通性+自动通关 -> INSERT OR IGNORE 入库
    │     目标全部达标后，后续每日 cron 0 LLM 调用（只做排期与水位监控）
    └─ 3. 缺口排期再补一轮 + 水位/失败/冷却放宽告警（ALERT_WEBHOOK_URL）

Turso DB
  letter_link_levels(id, content_version PK, mode, difficulty, status, theme_id, parent_theme_id,
                     target_signature, pack_hash, level_json, audit_json, created_at)
  letter_link_daily(date, locale PK, level_id, content_version, pack_hash, assigned_by, created_at)

Next Edge API
  GET  /api/letter-link/daily?date=YYYY-MM-DD
  POST /api/letter-link/practice  { difficulty, recentIds, completedIds, excludeId, seed }

前端 letter-link-game.tsx
  - 首屏先用打包静态 JSON（src/data/letter-link-*.json）立即渲染，同时异步拉服务端每日题；
  - API 报错 / 超时（8s）/ 返回 data:null 时保留本地静态题，DB 未建表上线也不挂；
  - 练习优先本地恢复该难度未完成棋盘（lastPracticeByDifficulty）；需要新题时立即使用已预取的
    服务端题队列或本地兜底题，并在后台预取后续服务端题，展示后不再二次替换棋盘；
  - localStorage key 不变，SaveData version 仍为 2（可选 lastPracticeByDifficulty 与 completedPracticeIds
    字段均做清洗；practice 完整状态最多保留最近 60 条，淘汰的已完成关卡 ID 记入 completedPracticeIds）；
  - 每日接口正常路径使用单条 JOIN 查询，并在 Edge isolate 内存缓存非空结果 5 分钟（最多 8 个日期）；
  - `useSearchParams` 隔离在独立 Suspense 子组件中，首屏 HTML 直接输出棋盘与 `<h1>`，首帧日期由
    `initialDateKey` prop 固定以避免 hydration 不一致，挂载后再同步当天日期与 URL 模式；模式切换统一由
    URL（`urlMode` effect + `lastAppliedUrlModeRef` 防重入）驱动，页内“Continue in practice”等按钮只改 URL。
```

**为什么不触发 ADR-0001 的“试探写库”问题**：生成与审核、布局搜索、`validatePublication`（含自动求解、提示边界、额外词重复结算）全部在内存完成，只有最终**通过全部校验并标记 `published` 的成品**执行一次 `INSERT OR IGNORE` 写入 Turso；中间态、被拒词、失败布局一律不写库。

**排期不可变与冷却规则**：
- `letter_link_daily` 中已存在且对应关卡仍为 `published` 的日期行**永不修改**（过去日期与未来已排日期都不改）。
- 新增排期要求：关卡冷却 30 天、子主题冷却 14 天、目标词冷却 7 天、父主题冷却 1 天；检查对新旧所有已排日期取最小绝对距离（包含未来已排日期，避免把新题插到已排同题的 30 天内）。库存不足时按“先放宽词/子主题/父主题、最后放宽关卡 30 天冷却”的阶梯降级，并在 summary 与日志中记录放宽日期数；绝不临时降低词汇质量或用未审核内容填空。
- 若某已排日期引用的关卡被 `retired` 或不存在，cron 用带旧 `level_id` 条件的 `UPDATE` 自愈替换为另一关（`assigned_by = 'cron-repair'`）。
- 每日回退：API 查不到当日排期时，在服务端从已发布 daily 池剔除前 30 天已排关卡后按 `hashContentKey('en-US:'+date+':fallback')` 确定性选取，所有玩家同一回退结果（不会出现静态清单耗尽后冷却窗口冻死的问题）。

## 3. 配置与 Secrets

### 本地（`.env.local`）
```bash
# 推荐：单配一个 Key，本地脚本自动读；已有 STRANDS_LLM_API_KEY 时甚至不用新增
LETTER_LINK_API_KEY="sk-..."
# 也可以不显式配置 LETTER_LINK_API_KEY，本地脚本会自动回退读 STRANDS_LLM_API_KEY

# 以下模型与 base URL 均有默认值，不配就是推荐三模型组合：
LETTER_LINK_LLM_BASE_URL="https://api.siliconflow.cn/v1"
# LETTER_LINK_GENERATOR_MODEL="deepseek-ai/DeepSeek-V4-Flash"
# LETTER_LINK_GENERATOR_FAMILY="deepseek"
# LETTER_LINK_REVIEWER_B_MODEL="Qwen/Qwen3.5-35B-A3B"
# LETTER_LINK_REVIEWER_B_FAMILY="qwen"
# LETTER_LINK_REVIEWER_C_MODEL="THUDM/GLM-4-32B-0414"
# LETTER_LINK_REVIEWER_C_FAMILY="glm"
```
本地脚本默认写本地 SQLite 文件（`LETTER_LINK_DB_PATH` -> `WORDLESS_LOCAL_DB_PATH` -> `db/wordless-local.db`）。只有显式传 `--remote` 才会连远端 `TURSO_DATABASE_URL` 写生产库；`--dry-run` 只读不写也不调模型。

### Cloudflare Worker（`workers/letter-link-cron`）
`wrangler.toml [vars]` 已内置推荐模型名、家族名、默认目标水位和 cron 时间，非敏感参数改 `wrangler.toml` 即可。
Secrets（上传到 `wordless-letter-link-cron`，不进 git）：
- `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN`
- `LETTER_LINK_API_KEY`（未设时 Worker 会回退读 Worker secret `STRANDS_LLM_API_KEY`）
- 可选：`ALERT_WEBHOOK_URL`（POST `{text}`）、`MANUAL_TRIGGER_TOKEN`（强烈建议配置，`/run` 鉴权）

一键同步 secrets（自动把本地 `.env.local` 里的 `STRANDS_LLM_API_KEY` 映射为 Worker 的 `LETTER_LINK_API_KEY`；临时文件 0600 权限并在结束后删除）：
```bash
pnpm letter-link-cron:sync-secrets -- --dry-run   # 预检只打印 key 名
pnpm letter-link-cron:sync-secrets                # 实际上传（会写线上 Worker secret，需确认后执行）
```

## 4. 常用命令与首次上线顺序

| 命令 | 作用 | 是否触远端/付费模型 |
| --- | --- | --- |
| `pnpm check:letter-link` | 既有 1410 断言 + Python 严格邻接校验 | 否 |
| `pnpm db:verify-letter-link-cron` | 11 组 cron/DB/审核/回退/排期本地测试（mock LLM + 临时 SQLite） | 否 |
| `pnpm letter-link-cron:typecheck` | Worker 及共享模块类型检查 | 否 |
| `pnpm db:replenish-letter-link -- --dry-run` | 查看库存缺口与排期计划，零写入零模型调用 | 否 |
| `pnpm db:apply-letter-link-schema` | 建表（默认本地库；`-- --remote` 写远端） | 仅加 `--remote` 时写远端 |
| `pnpm db:seed-letter-link` | 把打包静态关卡与静态排期种子导入 DB（幂等，默认本地库） | 仅加 `--remote` 时写远端 |
| `pnpm db:replenish-letter-link -- --confirm-external-ai ...` | 本地执行同一套补题核心（无 Worker 时长限制，适合初始大批量灌库） | 调模型；加 `--remote` 才写远端 |
| `pnpm letter-link-cron:deploy` | 部署 `wordless-letter-link-cron` Worker | 写线上 Worker |

**首次上线推荐步骤**（每一步涉及远端/线上执行的都要先确认目标环境）：

1. 本地验证通过：`pnpm check:letter-link && pnpm db:verify-letter-link-cron && pnpm letter-link-cron:typecheck`。
2. 在远端 Turso 建表并导入现有静态种子（幂等）：
   ```bash
   pnpm db:apply-letter-link-schema -- --remote
   pnpm db:seed-letter-link -- --remote
   ```
3. 初始题库大批量灌库（建议从本地脚本直接写远端，速度快、不受单次 cron 10 分钟预算限制；也可先写本地库再同步）：
   ```bash
   # 目标：每日 90 主题、练习每难度 40 题（可按需调低/调高）
   pnpm db:replenish-letter-link -- --remote --confirm-external-ai \
     --max-generate 90 --days 90 --daily-target 90 --practice-target 40 \
     --budget-ms 3600000
   ```
   注意：`--max-generate` 是单次运行**最多尝试的槽位数**（失败的槽位也计入，防止管线故障时无限重试刷模型费用），池子达到 `--daily-target` / `--practice-target` 会自动提前停止（0 多余 LLM 调用）；每个槽位最多尝试 `--attempts-per-slot`（默认 2）次。
4. 配置并部署 cron Worker：
   ```bash
   pnpm letter-link-cron:sync-secrets
   pnpm letter-link-cron:deploy
   curl "https://wordless-letter-link-cron.<account>.workers.dev/run?token=$MANUAL_TRIGGER_TOKEN&maxGenerate=1"
   ```
5. 部署 Next 应用（主站），验证线上：
   - `https://wordless.online/api/letter-link/daily` 返回 `{ data: { level: {...}, isFallback: false } }`；
   - `/letter-link-game` 正常渲染、每日与练习切换正常；即使先上线主站后建表，页面也会自动走本地静态兜底，不会出现白屏或报错。

## 5. 默认水位、告警与运维操作

Worker `wrangler.toml` 默认值：
- `SCHEDULE_HORIZON_DAYS = "60"`：保持从今天（含）起至少 60 天 UTC 排期。
- `DAILY_POOL_TARGET = "90"`、`PRACTICE_POOL_TARGET_PER_DIFFICULTY = "40"`：题库目标规模。未达目标时每次 cron 最多补 `GENERATE_MAX_PER_RUN = 6` 题，受 `GENERATE_TIME_BUDGET_MS = 600000`（10 分钟）与单题预算守卫 `levelGenerationReserveMs = 150000` 双重约束（剩余预算不足 150s 不再开新题，保证 15 分钟 cron 硬上限内收尾）。
- 告警阈值：`DAILY_POOL_ALERT_THRESHOLD = "36"`、`PRACTICE_POOL_ALERT_THRESHOLD = "16"`；另在以下情况告警：当日/未来排期存在无法填补的日期、模型 400/401/403/404 致命配置错误（立即停止本轮，避免刷请求空转）、需要补货但本轮尝试全部失败。429/5xx/网络错误按 3s、10s 自动退避重试 2 次，单次 LLM 请求超时 60s（超时不重试）。

手动运维：
- **手动触发补货**：`/run?token=<MANUAL_TRIGGER_TOKEN>&maxGenerate=<0-30>`（`maxGenerate` 上限 30，仍受时间预算约束；要一次灌几十上百题用本地脚本）。
- **下架有问题的关卡**：
  ```sql
  UPDATE letter_link_levels SET status = 'retired' WHERE id = '<level_id>';
  ```
  下一次 cron（或手动 `/run?maxGenerate=0`）会自动把该关卡尚未生效的已排日期替换为其他已发布关卡（`assigned_by='cron-repair'`），历史日期已生成的成绩/存档 `contentKey` 不受影响。
- **临时切换模型**：改 `workers/letter-link-cron/wrangler.toml` 的 `LETTER_LINK_*_MODEL` / `*_FAMILY` 后重新 `pnpm letter-link-cron:deploy`（B 与 C 的 family 和 model 不能相同，否则该轮生成会报错并被 fail-closed 拒绝）。

## 6. 已知边界

- 关卡生成器当前每日新题默认 `difficulty` 取现有每日池最薄弱档（easy/medium/hard 均衡），练习新题按缺口难度生成；所有生成题 `review.method = "independent-models"`，`curated-seed` 只来自初始种子导入。
- 前端 `persistence.ts` 的 `lastPracticeByDifficulty` 缓存各难度最近一个练习关卡；点 Unlimited 优先恢复该难度未完成棋盘。`practice` 完整棋盘状态只保留最近 60 条（最近游玩的棋盘不会被淘汰），更早被淘汰的未完成棋盘若再次选中会从头开始，已完成关卡通过 `completedPracticeIds` 继续排除/识别重玩。

## 7. 当前生产部署状态（2026-12-30）

- **远端 Turso**（`wordle-games-tjlovelion123.aws-ap-northeast-1.turso.io`）：已执行 `db:apply-letter-link-schema -- --remote` 和 `db:seed-letter-link -- --remote`，仅新增 `letter_link_levels`（初始 76 行）和 `letter_link_daily`（初始 123 行，2026-12-25 ~ 2027-04-26）两张表，未改动其他游戏表。
- **Cloudflare Worker**：`wordless-letter-link-cron` 已部署，workers.dev 地址 `https://wordless-letter-link-cron.tjsglion.workers.dev`，Cron Trigger `20 18 * * *`（UTC）已绑定。4 个 secrets（`TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN`、`LETTER_LINK_API_KEY`、`MANUAL_TRIGGER_TOKEN`）已上传。
- **鉴权与链路实测**：不带 token 访问 `/run` 返回 403；带 token `/run` 成功连接远端 Turso 并返回排期覆盖与库存摘要。
- **本地访问 `workers.dev` 网络注意**：本机直连 `*.workers.dev` 会超时（运营商/DNS 拦截），需走本机系统代理（如 `curl -x http://127.0.0.1:7897 ...` 或 `HTTPS_PROXY=http://127.0.0.1:7897`）。Cloudflare 上的定时 cron 运行在 Cloudflare 边缘网络，不依赖本机代理；本地脚本写 Turso、调硅基流动均为国内/直连可达。
- **发布顺序安全性**：先灌库、后发布主站完全安全——旧版主站没有调用 `/api/letter-link/*`，新表数据只在后台累积；主站（Cloudflare Pages）发布新版代码后自动开始消费 DB 题库（主站代码 push / Pages 发布由仓库所有者执行）。若主站先于灌库完成发布，也有打包静态题兜底，不会白屏。

- **换题时区与前端口径（2026-12-30 起）**：每日题按美东时间 `America/New_York` 午夜换题（自动处理夏令时，冬令时对应 UTC 05:00、夏令时 UTC 04:00），`dateKey` 与 `contentKey` 中的日期为美东日历日（`YYYY-MM-DD` 格式不变，与 `letter_link_daily.date` 兼容）。`src/lib/letter-link/daily-clock.ts` 统一计算前端跨日定时器、API 默认日期与 cron 排期窗口起点；cron 仍在 UTC 18:20（北京 02:20）运行，提前几十天排好后续日期，不依赖换题时刻现场生成。
- **新增生成轮盘上限**：新 AI 生成关卡默认 `MAX_WHEEL_LETTERS = "14"`（本地脚本 `--max-wheel-letters`，且自动受各难度原生 `maxLetters` 约束，Easy 实际仍 ≤11；生成 prompt 同步带字母预算引导，并在 `buildLevel` 前先按字母并集大小预筛，避免事后硬筛拖垮补题成功率；该值经真实生成候选包回放测得布局通过率 94–100%），缓解手机端字母节点过密；该上限只约束新生成关卡，不影响已入库的 210 关（`validatePublication` 规则未变）。
- **GA4 自定义事件**（`src/lib/letter-link/analytics.ts`，复用全站 `nextjs-google-analytics` 注入的 `window.gtag`；无 gtag 时安全空操作）：`letter_link_level_start`（按每次新棋盘/新重玩的首次提交或提示发一次；通过存档内持久化的 `startTracked` 标记去重，刷新恢复同一块进行中棋盘不重发，fresh replay 重置棋盘后新一轮会重新计一次）、`letter_link_submit`（只发 `result_kind`/`word_length`，不发词面内容）、`letter_link_hint` / `letter_link_hint_blocked`（`reason` 区分 `limit-reached`、`completed`、`unavailable` 等）、`letter_link_complete`（每关只发一次，刷新不重发）、`letter_link_mode_change`、`letter_link_difficulty`、`letter_link_share`、`letter_link_api_fallback`（统计静态兜底触发频率）。生产构建在 GA4 后台可将上述自定义参数注册为自定义维度。
- **SEO 与分享**：页面含独立 `openGraph`/`twitter`/`canonical`、`opengraph-image.tsx` 动态 PNG 图、`VideoGame` JSON-LD、单一 `<h1>`，根 layout 已补 `metadataBase: https://wordless.online`；分享文案自带 `https://wordless.online/letter-link-game` 并优先使用 Web Share API。
- **初始库存灌满结果（2026-12-30 完成）**：远端 `letter_link_levels` 最新已发布关卡共 **210 个**——每日 90 个独立主题（Easy/Medium/Hard 各 30，主题 slug 去重正好 90），练习 Easy/Medium/Hard 各 40。全部 210 关独立复核 `validatePublication` 与 Python `validate_levels.py --strict-adjacency` 全过。生产 Worker 手动 `/run`（默认参数）实测返回 `ok: true`、`llmStatus: "skipped_targets_met"`、`generatedCount: 0`（达标后 0 LLM 调用）、耗时约 0.9s。Worker 当前部署版本 `85d3d3e0`（含生成器 temperature 0.9、12 词分批审核+补审、最新优先主题防重与父主题均衡）。

