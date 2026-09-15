/**
 * Strands 谜题 LLM 生成管线（Worker 版）。
 *
 * 移植自根目录 scripts/lib/strands-generator.js。prompt、阈值、MAX_ATTEMPTS=3、
 * 所有校验规则逐字保留。差异仅限：
 * - node:crypto 的 crypto.randomInt 改用 crypto.getRandomValues 实现等价函数，
 *   crypto.randomUUID 改用 Workers 全局 crypto.randomUUID()；
 * - db 参数为鸭子类型接口 StrandsDb（仅 execute，对象形式 { sql, args }）；
 * - 所有 LLM 调用改走 ./llm.ts，LlmConfig 由函数参数注入；
 * - 原动态 import src/lib/strands-grid-solver.js 改为静态 import ./grid-solver。
 */

import { z } from "zod";

import { cosineDistance, strandsChatCompletion, strandsEmbedding } from "./llm";
import type { LlmConfig } from "./llm";
import { collectValidWords, findValidCombinations, GridSolver, hasUniqueWordPaths } from "./grid-solver";
import { TOTAL_CELLS } from "./grid-engine";

/** 鸭子类型数据库接口：Worker 里由 db.ts 的 Turso pipeline 适配器实现。 */
export interface StrandsDb {
  execute(stmt: { sql: string; args?: unknown[] }): Promise<{ rows: Array<Record<string, unknown>> }>;
}

// crypto.randomInt(0, n) 的 Workers 等价实现（拒绝采样保证均匀分布）
function randomInt(maxExclusive: number): number {
  const range = 0x1_0000_0000;
  const limit = range - (range % maxExclusive);
  const buffer = new Uint32Array(1);
  let value: number;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= limit);
  return value % maxExclusive;
}

const errMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// 各阶段重试轮次（主题生成 / 候选词 / 文章 / 主题级兜底）统一为 3
const MAX_ATTEMPTS = 3;
const THEME_SIMILARITY_THRESHOLD = 0.15;

// §4.2 主题生成 prompt（原文照搬）
const TOPIC_SYSTEM_PROMPT = `You are a creative puzzle editor for a NYT Strands-style game. 
Your job is to suggest a SINGLE, clever, and highly specific theme for a word-search puzzle.

CRITICAL RULES:
1. The theme MUST be relatable and fun.
2. It MUST be broad enough to have at least 5-8 related words, but specific enough to be interesting.
3. Good examples: "Types of pasta", "Things you find in a glovebox", "Words that start with 'Z'", "Famous scientists".
4. Bad examples (too generic): "Food", "Animals", "Nature".
5. Output ONLY the theme string in a JSON object under the key "topic".`;

const TOPIC_CATEGORIES = [
  { name: "Everyday objects",     examples: "Things in a junk drawer, contents of a purse, desk items" },
  { name: "Pop culture",          examples: "Famous movie quotes, iconic 80s bands, fictional detectives" },
  { name: "Nature & Geography",   examples: "Deep sea creatures, types of clouds, national parks" },
  { name: "Food & Cooking",       examples: "Ways to cook an egg, pizza shapes, spicy ingredients" },
  { name: "Professions & Hobbies",examples: "Tools of a carpenter, knitting terms, circus acts" },
  { name: "Abstract concepts",    examples: "Things that are invisible, things that spin, loud noises" },
  { name: "Specific Scenarios",   examples: "At the dentist, camping trip, rainy day activities" },
];

// §4.3 候选词生成 prompt（原文照搬框架；RULE 1 追加 theme 长度上限、RULE 2/3 按 NYT
// 原版词长分布收紧——原版主题词以 4~8 字母短词为主、spangram 常见 8~12 字母，
// LLM 默认产出偏长，必须显式要求短词占比，否则组合筛选无短词组合可选）
const CANDIDATES_SYSTEM_PROMPT = `You are an expert puzzle constructor for a NYT Strands-style game.
Your task is to brainstorm candidate words for a themed word search puzzle.

RULES:
1. You must provide a "theme" (a short, clever clue of AT MOST 6 words, ideally 1-4, NYT Strands style). It must be a witty CLUE or pun, not a plain category label — NYT examples: "What a softie" (soft things), "And the category is…" (game shows). Never put any answer word in the theme itself.
2. You must provide 1-5 candidate "spangrams" (a word or compound word that perfectly describes the theme, uppercase A-Z, no spaces). Aim for 8-12 letters — punchy, not exhaustive. It must read like natural English (e.g. PASTASHAPES, not VOLCANOFORMS).
3. You must provide a large list of 18-30 candidate "words" (uppercase A-Z, no spaces) related to the theme. CRITICAL length distribution — real NYT puzzles use mostly SHORT words:
   - At least 12 words of exactly 4-6 letters (everyday, common words)
   - At most 5 words of 7-8 letters
   - At most 2 words longer than 8 letters
4. Do not use obscure words. Keep it fun and accessible.
5. THEMATIC ACCURACY IS NON-NEGOTIABLE: every word must STRICTLY and UNAMBIGUOUSLY fit the theme. If you are not 100% certain a word belongs (e.g. SpongeBob is YELLOW, not red), leave it out. A famous counterexample in the final puzzle ruins it.
6. Output MUST be valid JSON matching the requested schema.`;

// §4.6 攻略文章 prompt
// 这块内容要吃 Google 长尾词流量，核心是对抗"内容农场"判定，三层手段：
// 1) VOICE RULES 封杀 LLM 高频腔调（模板问候开场、陈词滥调、虚构个人轶事、俚语堆叠）；
// 2) FACTS（buildArticleFacts 从谜题数据计算的确定性事实）强制文章引用只有本站
//    才知道的具体数字，构成信息增量，替代"放之四海皆准"的 filler；
// 3) FORMAT 轮换文章结构，避免日更专栏每天同一副面孔（批量同质内容是 Google
//    helpful content 系统重点打击的特征）。
// BANNED_ARTICLE_PHRASES 同时嵌入 prompt 禁令和 validateArticle 硬校验，单一数据源。
const BANNED_ARTICLE_PHRASES = [
  "trip down memory lane",
  "dive in",
  "dive into",
  "diving into",
  "dive deep",
  "delve",
  "it's giving",
  "pun intended",
  "rabbit hole",
  "game-changer",
  "buckle up",
  "we've got you covered",
  "fear not",
  "look no further",
  "see you tomorrow",
  "stay tuned",
  "without further ado",
  "hidden gem",
  "little slice of",
  "word-wranglers",
  "puzzle pals",
  "hey there",
];

// 结构轮换：同一 prompt 下模型会退回自己最顺手的散文结构，日更后读者和搜索引擎
// 都能看出模板。按主题哈希轮换，保证相邻日期的文章形态不同。
const ARTICLE_FORMATS = [
  {
    id: "difficulty-report",
    instruction:
      "FORMAT: Write a difficulty report. Intro = a blunt verdict on how hard today's board is and why (use FACTS). themeAnalysis = what specifically makes it easy or nasty. Tone: a coach's field notes, not a hype man.",
  },
  {
    id: "theme-explainer",
    instruction:
      "FORMAT: Write a theme explainer. Intro = the theme's real-world subject and why it makes a treacherous or satisfying puzzle. themeAnalysis = background knowledge a solver can actually use to guess words, plus FACTS. Tone: a knowledgeable friend, zero hype.",
  },
  {
    id: "solver-strategy",
    instruction:
      "FORMAT: Write a strategy column. Intro = where an experienced player would start on this kind of theme. themeAnalysis = concrete tactics for THIS word list (attack the long word first? common starting letters? use FACTS), then note the trickiest entry without naming it. Tone: practical and dry.",
  },
];

const ARTICLE_SYSTEM_PROMPT = `You are a staff writer for a daily word-puzzle column (NYT Strands-style). You have written this column for years. Your voice is dry, warm, occasionally self-deprecating, and above all SPECIFIC to today's puzzle.

This column competes in Google Search against dozens of low-effort, AI-generated "hints and answers" pages. Google explicitly downranks mass-produced content that could be pasted under any puzzle. What keeps this column ranked is that every article contains verifiable, board-specific observations that no content farm can fake.

VOICE RULES (violating any of these is a failure):
1. NEVER open with a greeting or direct address ("Hey there", "Hi", "Welcome", "Alright, folks", nicknames for the reader). Start mid-thought: an observation, a question, or a complaint about the puzzle. The intro must NEVER begin with "Today" or "Today's".
2. BANNED PHRASES (case-insensitive, in any prose field — title, intro, themeAnalysis, spangramHint, hints, outro): ${BANNED_ARTICLE_PHRASES.map((phrase) => `"${phrase}"`).join(", ")}.
3. At most ONE first-person aside in the entire article, 12 words or fewer, and it must be about solving this puzzle (e.g. "I burned two hints on the long one") — never an invented memory, dream, documentary, or childhood story.
4. At most ONE piece of current internet slang in the entire article. Prefer none.
5. No stacked similes ("like a X or a Y"). At most one image per paragraph.
6. At most ONE em dash in the entire article.
7. No "the [adjective] equivalent of X, but for Y" constructions.
8. Do not praise the puzzle, the theme, or the reader ("what a fun theme!", "this one's a delight"). Report, nudge, complain lightly — but never cheerlead.

ACCURACY RULES:
9. Pop-culture references must be directly about one of the answer words (its actual show, movie, or real-world meaning). NEVER invent in-universe details, character names, or place names you are not 100% certain of. When in doubt, describe the thing instead of referencing it.
10. The FACTS block in the user message is verified ground truth computed from the actual puzzle. Weave at least TWO of those facts into the intro or themeAnalysis. Concrete numbers are what separate this column from content-farm filler.
11. NEVER name an answer word in the title, intro, themeAnalysis, spangramHint, or outro. Answer words appear only inside wordHints.

You must return a valid JSON object matching this schema exactly:
{
  "slug": "A highly search-optimized URL slug (kebab-case, lowercase, no special chars except hyphens). It MUST target high-intent long-tail keywords that players search when stuck on this specific theme. Example: 'strands-hints-answers-today-board-games-theme'",
  "title": "A short headline (max 10 words) naming today's subject matter plainly, with at most light wit. It must be specific to TODAY's theme — a reader who saw yesterday's title should never confuse the two. NEVER start with 'Stuck on'.",
  "intro": "2-4 sentences. NO greeting, NO direct address. Lead with a concrete observation about solving today's puzzle: how it plays, what is deceptive about the theme wording, or one FACT. Sound like a columnist mid-conversation, not a receptionist.",
  "themeAnalysis": "4-6 sentences of real substance: why this word list is cohesive or sneaky, at least two FACTS worked in naturally, and how an experienced solver would approach it. No invented personal memories. No answer words.",
  "spangramHint": "A practical nudge in 1-2 sentences: the category the spangram belongs to, plus its word count or letter count from FACTS. No riddles, no philosophy.",
  "wordHints": [
    {
      "word": "WORD",
      "hint": "8-18 words. NEVER contains the answer word or any inflection of it. Pick the TWO most concrete, everyday words in the list: their hints MUST be context-style — a usage scenario or fill-in-the-blank situation starting with 'What', 'When', 'Where', or 'The person/thing/one...' (illustrative example from ANOTHER puzzle, never reuse verbatim: 'What you reach for when the power goes out and you're reading under the covers.'). The remaining words may use plain, accurate definitions. AT MOST one outright joke in the whole list."
    }
  ],
  "outro": "One sentence, and NOT a peppy sign-off. Pick exactly one closing move: a difficulty verdict with a concrete reason, a challenge to the reader, or one blunt practical note — phrased entirely in your own words, varying the wording freely. No theme puns. If the intro already gave a difficulty verdict, the outro MUST use a different move."
}`;

// §4.3 输出校验（Zod schema，原文语义；theme 追加词数上限，与 prompt RULE 1 呼应）
// 数量/长度上限集中在此，cleanCandidates 的过滤与截断复用同一组常量；
// 改动时请同步 CANDIDATES_SYSTEM_PROMPT 的 RULES 文案（数字写死在 prompt 散文里）。
const THEME_MAX_WORDS = 6;
const SPANGRAM_MIN_LENGTH = 6;
// spangram 上限收紧到 12（原版常见 8~12）：spangram 每多吃 1 格，主题词词长预算就紧一分，
// 15 顶格会把主题词压到 5 个；收到 12 后主题词预算稳定在 36+ 格，6~7 个词成为常态
const SPANGRAM_MAX_LENGTH = 12;
const SPANGRAM_MAX_COUNT = 5;
const WORD_MIN_LENGTH = 4;
const WORDS_MIN_COUNT = 15;
const WORDS_MAX_COUNT = 30;

const StrandsOutputSchema = z.object({
  theme: z
    .string()
    .refine(
      (value) => value.trim().split(/\s+/).filter(Boolean).length <= THEME_MAX_WORDS,
      { message: `theme 必须是至多 ${THEME_MAX_WORDS} 个词的短谜面（NYT Strands 风格）` },
    ),
  spangrams: z.array(
    z.string().min(SPANGRAM_MIN_LENGTH).max(SPANGRAM_MAX_LENGTH).regex(/^[A-Z]+$/),
  ).min(1).max(SPANGRAM_MAX_COUNT),
  words: z.array(
    z.string().min(WORD_MIN_LENGTH).regex(/^[A-Z]+$/),
  ).min(WORDS_MIN_COUNT).max(WORDS_MAX_COUNT),
});

function logStep(step: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ tag: "strands-generator", step, at: new Date().toISOString(), ...data }));
}

function parseJsonObject(content: string, label: string): any {
  try {
    return JSON.parse(content);
  } catch {
    // 容错：截取首个 { 到末尾 } 之间的内容再试一次
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(content.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new Error(`${label} 输出不是合法 JSON: ${content.slice(0, 200)}`);
  }
}

async function isTopicDuplicateByEmbedding(
  db: StrandsDb,
  embedding: number[],
): Promise<{ duplicate: boolean; matchedTheme?: string; distance?: number }> {
  const result = await db.execute({
    sql: "SELECT id, theme, theme_embedding FROM strands_puzzles WHERE theme_embedding IS NOT NULL AND length(theme_embedding) > 100",
  });

  for (const row of result.rows) {
    let stored: unknown;
    try {
      stored = JSON.parse(String(row.theme_embedding));
    } catch {
      continue;
    }

    if (!Array.isArray(stored)) {
      continue;
    }

    const distance = cosineDistance(stored, embedding);
    if (distance < THEME_SIMILARITY_THRESHOLD) {
      return { duplicate: true, matchedTheme: String(row.theme ?? ""), distance };
    }
  }

  return { duplicate: false };
}

// 精确降级比对 topic 列（4.2 生成用种子主题），不是 theme 列（4.3 谜面）——
// 两者文本不同，比 theme 永不命中
async function isTopicDuplicateExact(db: StrandsDb, topic: string): Promise<boolean> {
  const result = await db.execute({
    sql: "SELECT id FROM strands_puzzles WHERE topic = ? LIMIT 1",
    args: [topic],
  });

  return result.rows.length > 0;
}

// §4.2 主题生成（LLM + 向量去重，最多 MAX_ATTEMPTS 轮）
// excludedTopics：本轮运行中已失败的主题（小写），避免换题兜底时重复生成撞题
export async function generateTopic(
  db: StrandsDb,
  llm: LlmConfig,
  excludedTopics: Set<string> = new Set(),
): Promise<{ topic: string; embedding: number[] | null }> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const startedAt = Date.now();
    const category = TOPIC_CATEGORIES[randomInt(TOPIC_CATEGORIES.length)];
    const randomSeed = randomInt(10000);
    const user = `Generate a new, highly creative theme.
Category constraint: "${category.name}" (e.g., ${category.examples})
Uniqueness Seed: ${randomSeed} (Use this number to randomly influence your choice so it is completely different from obvious answers).`;

    const content = await strandsChatCompletion(llm, {
      system: TOPIC_SYSTEM_PROMPT,
      user,
      temperature: 1.0,
    });

    const parsed = parseJsonObject(content, "主题生成");
    const topic = String(parsed?.topic ?? "")
      .trim()
      .replace(/^["']+|["']+$/g, "")
      .replace(/\.+$/, "")
      .trim();

    if (!topic) {
      logStep("topic.retry", { attempt, reason: "LLM 未返回 topic 字段", durationMs: Date.now() - startedAt });
      continue;
    }

    if (excludedTopics.has(topic.toLowerCase())) {
      logStep("topic.retry", { attempt, topic, reason: "本轮运行中已失败过的主题，跳过", durationMs: Date.now() - startedAt });
      continue;
    }

    const embedding = await strandsEmbedding(llm, topic);

    if (Array.isArray(embedding)) {
      const verdict = await isTopicDuplicateByEmbedding(db, embedding);
      if (!verdict.duplicate) {
        logStep("topic.ok", { attempt, topic, dedup: "embedding", durationMs: Date.now() - startedAt });
        return { topic, embedding };
      }
      logStep("topic.retry", {
        attempt,
        topic,
        reason: `与历史主题 "${verdict.matchedTheme}" 语义撞车（cosineDistance=${(verdict.distance ?? 0).toFixed(4)} < ${THEME_SIMILARITY_THRESHOLD}）`,
        durationMs: Date.now() - startedAt,
      });
      continue;
    }

    if (!(await isTopicDuplicateExact(db, topic))) {
      logStep("topic.ok", { attempt, topic, dedup: "exact-fallback", durationMs: Date.now() - startedAt });
      return { topic, embedding: null };
    }

    logStep("topic.retry", {
      attempt,
      topic,
      reason: "与历史主题精确撞车（embedding 不可用，降级精确匹配）",
      durationMs: Date.now() - startedAt,
    });
  }

  throw new Error(`主题生成连续 ${MAX_ATTEMPTS} 轮撞车或无效，放弃`);
}

function buildCandidatesUserPrompt(topic: string, errors: string[]): string {
  const base = `Create candidate words for a Strands puzzle about: "${topic}". Provide 18-30 words, mostly SHORT everyday words (4-6 letters).`;

  if (errors.length === 0) {
    return base;
  }

  return `${base}

Your previous attempts failed because:
${errors.map((error) => `- ${error}`).join("\n")}

Please provide MORE candidate words, especially SHORT ones (4-6 letters).`;
}

// 候选词清洗：统一大写、剔除非 A-Z 字符与短词，被剔除的词点名写进重试反馈——
// 比 "words.14: String must contain at least 4 character(s)" 这类索引式报错更可执行
function normalizeCandidateWord(value: unknown): string {
  return String(value ?? "").toUpperCase().replace(/[^A-Z]/g, "");
}

// 谜面大小写规范化：LLM 偶尔返回全大写 theme（如 "LAVA LANDSCAPES"），
// 与原版展示风格（普通大小写）不符；仅对纯全大写输入转小写，不碰混合大小写
function normalizeThemeCase(theme: string): string {
  const trimmed = theme.trim();
  return /[A-Z]/.test(trimmed) && !/[a-z]/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

interface CleanedCandidates {
  theme: string;
  spangrams: string[];
  words: string[];
  dropped: string[];
}

function cleanCandidates(raw: any): CleanedCandidates {
  const dropped: string[] = [];

  const spangrams = [...new Set((Array.isArray(raw?.spangrams) ? raw.spangrams as unknown[] : []).map(normalizeCandidateWord))]
    .filter(Boolean);
  const words = [...new Set((Array.isArray(raw?.words) ? raw.words as unknown[] : []).map(normalizeCandidateWord))]
    .filter(Boolean);

  const validSpangrams = spangrams.filter((word) => {
    if (word.length < SPANGRAM_MIN_LENGTH) {
      dropped.push(`spangram "${word}" 不足 ${SPANGRAM_MIN_LENGTH} 字母`);
      return false;
    }
    if (word.length > SPANGRAM_MAX_LENGTH) {
      dropped.push(`spangram "${word}" 超过 ${SPANGRAM_MAX_LENGTH} 字母`);
      return false;
    }
    return true;
  });
  const validWords = words.filter((word) => {
    const ok = word.length >= WORD_MIN_LENGTH;
    if (!ok) dropped.push(`word "${word}" 不足 ${WORD_MIN_LENGTH} 字母`);
    return ok;
  });

  // 超出上限（spangrams / words 过多）按序截断——候选多给无害，不必为此浪费一轮重试
  return {
    theme: normalizeThemeCase(String(raw?.theme ?? "")),
    spangrams: validSpangrams.slice(0, SPANGRAM_MAX_COUNT),
    words: validWords.slice(0, WORDS_MAX_COUNT),
    dropped,
  };
}

// §4.3.5 主题契合度自审（LLM 审 LLM）：确定性校验无法判断"词是否严格符合主题"
// （如 SpongeBob 之于 "red characters"），独立审计调用的错误率比生成时凑数低一个量级。
// 审计失败（网络/解析）时降级为跳过，不阻断生成。
const AUDIT_SYSTEM_PROMPT = `You are a fact-checking editor for a themed word puzzle.
Judge each candidate by the REASONABLE PLAYER standard: would a typical player accept this word as belonging to the theme without objection? Loose-but-defensible associations are fine — themes are meant to be playful.
Still reject CLEAR mismatches and famous near-misses (e.g. for theme "red characters": SpongeBob is yellow → reject; Garfield is an orange cat → reject).
For spangrams, additionally reject awkward, non-idiomatic compounds — the spangram must read like natural English (e.g. reject VOLCANOFORMS for "volcanic formations"; accept PASTASHAPES for "types of pasta").
Output ONLY valid JSON.`;

async function auditCandidates(
  llm: LlmConfig,
  { topic, theme, spangrams, words }: { topic: string; theme: string; spangrams: string[]; words: string[] },
): Promise<{ spangrams: string[]; words: string[]; rejected: string[] }> {
  const user = `Puzzle topic: "${topic}"
Theme shown to players: "${theme}"
Spangram candidates: ${JSON.stringify(spangrams)}
Word candidates: ${JSON.stringify(words)}

Judge each candidate. Return JSON exactly in this shape:
{
  "spangrams": [{ "word": "WORD", "fits": true, "reason": "short reason" }],
  "words": [{ "word": "WORD", "fits": true, "reason": "short reason" }]
}`;

  const content = await strandsChatCompletion(llm, {
    system: AUDIT_SYSTEM_PROMPT,
    user,
    temperature: 0.2,
  });

  const parsed = parseJsonObject(content, "主题自审");
  /** 词 → fits 映射（大写规范化；审计漏报的词默认保留并记日志） */
  const verdicts = new Map<string, { fits: boolean; reason: string }>();
  for (const list of [parsed?.spangrams, parsed?.words]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const word = normalizeCandidateWord(entry?.word);
      if (word) verdicts.set(word, { fits: entry?.fits !== false, reason: String(entry?.reason ?? "") });
    }
  }

  const rejected: string[] = [];
  const keep = (word: string): boolean => {
    const verdict = verdicts.get(word);
    if (!verdict) return true; // 漏报默认保留
    if (!verdict.fits) rejected.push(`${word}（${verdict.reason || "不符合主题"}）`);
    return verdict.fits;
  };

  return {
    spangrams: spangrams.filter(keep),
    words: words.filter(keep),
    rejected,
  };
}

// 自审后候选池下限：组合筛选只需够凑出总长=48 的 4~8 词组合，10 个词已能提供充足组合空间；
// 定 15 会让"审计正常剔除 + 池子尚可"的轮次被白白浪费
const POST_AUDIT_MIN_WORDS = 10;

// §4.3 + §4.4 候选词生成（LLM + 清洗 + Zod 校验 + 主题自审 + 组合筛选 + 铺网，外层最多 3 轮）
export async function generateCandidates(
  llm: LlmConfig,
  topic: string,
): Promise<{ theme: string; spangram: string; words: string[]; grid: string[][] }> {
  const errors: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const startedAt = Date.now();

    try {
      const content = await strandsChatCompletion(llm, {
        system: CANDIDATES_SYSTEM_PROMPT,
        user: buildCandidatesUserPrompt(topic, errors),
        temperature: 0.8,
      });

      const cleaned = cleanCandidates(parseJsonObject(content, "候选词"));
      const parsed = StrandsOutputSchema.safeParse(cleaned);
      if (!parsed.success) {
        const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
        const droppedNote = cleaned.dropped.length > 0 ? `；已剔除不合格词: ${cleaned.dropped.join(", ")}` : "";
        throw new Error(`Zod 校验失败: ${details}${droppedNote}`);
      }

      const { theme, spangrams, words } = parsed.data;

      // §4.3.5 主题契合度自审：剔除不严格扣题的词；审计本身失败则跳过（降级不阻断）
      let auditedSpangrams = spangrams;
      let auditedWords = words;
      try {
        const audit = await auditCandidates(llm, { topic, theme, spangrams, words });
        auditedSpangrams = audit.spangrams;
        auditedWords = audit.words;
        if (audit.rejected.length > 0) {
          logStep("candidates.audit", { attempt, rejected: audit.rejected });
        }
      } catch (auditError) {
        logStep("candidates.audit.skip", { attempt, reason: errMessage(auditError) });
      }

      if (auditedSpangrams.length === 0 || auditedWords.length < POST_AUDIT_MIN_WORDS) {
        throw new Error(
          `主题自审后候选不足：spangram 剩 ${auditedSpangrams.length} 个、words 剩 ${auditedWords.length} 个（需 ≥${POST_AUDIT_MIN_WORDS}）。请提供更严格扣题的候选词`,
        );
      }

      const combinations = findValidCombinations({ spangrams: auditedSpangrams, words: auditedWords, targetLength: TOTAL_CELLS, maxResults: 200 });

      if (!Array.isArray(combinations) || combinations.length === 0) {
        throw new Error("组合筛选为空：没有满足 spangram + 4~8 个词总长 = 48 的组合");
      }

      // 谜面泄露检查（确定性）：theme 文本不得完整包含 spangram 或任何主题词——
      // NYT 从不在谜面里送答案（实测反例：theme "lava landscapes" 泄露 LAVA）。
      // 词边界匹配避免误伤（"brisk" 里的 RISK 不算泄露）
      const findLeakedWords = (combo: { spangram: string; words: string[] }): string[] =>
        [combo.spangram, ...combo.words].filter((w) => containsWord(theme, w));

      let leakSkipped = 0;
      for (const combination of combinations) {
        const leaked = findLeakedWords(combination);
        if (leaked.length > 0) {
          leakSkipped += 1;
          logStep("candidates.themeLeak", { attempt, theme, leaked });
          continue;
        }

        const solver = new GridSolver(
          [
            { text: combination.spangram, isSpangram: true },
            ...combination.words.map((word) => ({ text: word, isSpangram: false })),
          ],
          { requireUniquePaths: true },
        );
        const grid = await solver.generate();

        if (!grid) {
          continue;
        }

        // §4.4 方案A 安全网：求解器已在搜索期强制唯一路径，此处复核兜底
        if (!hasUniqueWordPaths(grid, combination.spangram, combination.words)) {
          logStep("candidates.multipath", {
            attempt,
            spangram: combination.spangram,
            words: combination.words,
          });
          continue;
        }

        logStep("candidates.ok", {
          attempt,
          theme,
          spangram: combination.spangram,
          words: combination.words,
          durationMs: Date.now() - startedAt,
        });
        return { theme, spangram: combination.spangram, words: combination.words, grid };
      }

      const leakNote = leakSkipped > 0
        ? `；其中 ${leakSkipped} 个组合因谜面泄露答案词被跳过——theme 不得包含任何答案词，请重写一个不含答案词的谜面`
        : "";
      throw new Error(`全部 ${combinations.length} 个组合铺网失败、存在多路径歧义或谜面泄露${leakNote}`);
    } catch (error) {
      errors.push(errMessage(error));
      logStep("candidates.retry", { attempt, reason: errMessage(error), durationMs: Date.now() - startedAt });
    }
  }

  throw new Error(`候选词生成连续 ${MAX_ATTEMPTS} 轮失败: ${errors.join(" | ")}`);
}

// §4.5 validWords 收集（词典 DFS）
// 词典只取 is_common_word = 1 的常用词（约 8 千，core+common 层）：
// 参照 NYT 原版行为——生僻词判 "not in word list"，hint 充能词池保持干净可控。
// 全量 19 万词会产出 2000+ validWords，提示严重泛滥（实测 235 vs 2013）。
export async function collectValidWordsForGrid(
  db: StrandsDb,
  grid: string[][],
  spangram: string,
  words: string[],
): Promise<string[]> {
  const startedAt = Date.now();

  const result = await db.execute({
    sql: "SELECT word FROM lexicon_words WHERE word_length >= 4 AND is_common_word = 1",
  });
  const dictWords = result.rows
    .map((row) => String(row.word ?? "").toUpperCase())
    .filter((word) => /^[A-Z]+$/.test(word));

  const validWords = collectValidWords(grid, dictWords, [spangram, ...words]);

  logStep("validWords.ok", {
    dictSize: dictWords.length,
    validWords: validWords.length,
    durationMs: Date.now() - startedAt,
  });

  return validWords;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 词边界匹配:检测 text 中是否出现 word（答案词泄露/剧透检测共用）
function containsWord(text: string, word: string): boolean {
  return new RegExp(`\\b${escapeRegExp(word)}\\b`, "i").test(text);
}

// 确定性事实：从谜题数据计算，作为 prompt 的 FACTS 注入。
// 只放长度/字母分布等聚合信息，不放答案词本身，避免模型在正文里泄露答案。
function buildArticleFacts({ spangram, words }: { spangram: string; words: string[] }): string[] {
  const themeWords = words.map((word) => String(word).toUpperCase());
  if (themeWords.length === 0) {
    throw new Error("buildArticleFacts: words 为空");
  }
  const lengths = themeWords.map((word) => word.length);
  const startingLetters = [...new Set(themeWords.map((word) => word[0]))].sort();
  const spangramCompact = String(spangram).toUpperCase().replace(/[^A-Z]/g, "");
  const spangramWordCount = String(spangram).trim().split(/\s+/).length;

  return [
    `${themeWords.length} theme words, ${lengths.reduce((sum, n) => sum + n, 0)} letters in total`,
    `Longest theme word: ${Math.max(...lengths)} letters; shortest: ${Math.min(...lengths)} letters`,
    `Distinct starting letters among theme words: ${startingLetters.join(", ")} (some words may share a starting letter; never pair a starting letter with a specific word)`,
    `Spangram: ${spangramWordCount} word(s), ${spangramCompact.length} letters`,
  ];
}

function pickArticleFormat(theme: string): { id: string; instruction: string } {
  let hash = 0;
  for (const ch of String(theme)) {
    hash = (hash + ch.charCodeAt(0)) % 997;
  }
  return ARTICLE_FORMATS[hash % ARTICLE_FORMATS.length];
}

// 场景式 hint 的判定 pattern,validateArticle 与 repairContextHints 共用一份
const CONTEXT_HINT_PATTERN = /^(what|when|where|the (person|thing|one))\b/i;

/** 文章 JSON 结构（wordHints 之外字段均为字符串；校验前视为松散对象）。 */
export interface StrandsArticle {
  slug: string;
  title: string;
  intro: string;
  themeAnalysis: string;
  spangramHint: string;
  wordHints: Array<{ word: string; hint: string }>;
  outro: string;
}

export function validateArticle(
  article: any,
  { theme, spangram, words }: { theme: string; spangram: string; words: string[] },
): StrandsArticle {
  if (!article || typeof article !== "object" || Array.isArray(article)) {
    throw new Error("文章输出不是 JSON 对象");
  }

  for (const field of ["slug", "title", "intro", "themeAnalysis", "spangramHint", "wordHints", "outro"]) {
    const value = article[field];
    if (value === undefined || value === null || value === "") {
      throw new Error(`文章缺少必需字段: ${field}`);
    }
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(article.slug))) {
    throw new Error(`slug 不是合法 kebab-case: "${article.slug}"`);
  }

  if (!Array.isArray(article.wordHints)) {
    throw new Error("文章 wordHints 字段不是数组");
  }

  const hintedWords = new Set(article.wordHints.map((hint: any) => String(hint?.word ?? "").toUpperCase()));
  const missing = words.filter((word) => !hintedWords.has(String(word).toUpperCase()));
  if (missing.length > 0) {
    throw new Error(`wordHints 未覆盖全部主题词，缺: ${missing.join(", ")}`);
  }

  // 质量硬校验：命中禁用短语直接判失败重试，不让 AI 腔内容进库
  const prose = [
    article.title,
    article.intro,
    article.themeAnalysis,
    article.spangramHint,
    article.outro,
    ...article.wordHints.map((hint: any) => String(hint?.hint ?? "")),
  ].join("\n").toLowerCase();
  const bannedHit = BANNED_ARTICLE_PHRASES.find((phrase) => prose.includes(phrase));
  if (bannedHit) {
    throw new Error(`文章含被禁短语: "${bannedHit}"`);
  }

  if (/^stuck on\b/i.test(String(article.title))) {
    throw new Error('标题以 "Stuck on" 开头（模板化标题）');
  }

  // "Today's..." 是模型被禁问候开场后塌缩到的新模板，机械可查，硬校验拦住
  if (/^today'?s?\b/i.test(String(article.intro).trim())) {
    throw new Error('intro 以 "Today/Today\'s" 开头（模板化开场）');
  }

  // 场景式 hint 数量是表层约束，机械可查：少于 2 条说明整表退回定义式流水账。
  // 带稳定 code 抛出——generateArticle 据此决定是否走定向修复，
  // 不要靠匹配错误文案做分支（文案一改修复路径会静默失效）。
  const contextHints = article.wordHints.filter((hint: any) =>
    CONTEXT_HINT_PATTERN.test(String(hint?.hint ?? "").trim()),
  );
  if (contextHints.length < 2) {
    const quotaError = new Error(`场景式 hint 不足 2 条（实际 ${contextHints.length} 条）`) as Error & { code?: string };
    quotaError.code = "CONTEXT_HINT_QUOTA";
    throw quotaError;
  }

  // hint 里直接出现答案词等于自我剧透，判失败重试
  for (const hint of article.wordHints) {
    const word = String(hint?.word ?? "").toUpperCase();
    const hintText = String(hint?.hint ?? "");
    if (word && containsWord(hintText, word)) {
      throw new Error(`hint 直接包含答案词: ${word}`);
    }
  }

  // 正文（title/intro/themeAnalysis/spangramHint/outro）答案词泄露校验，
  // 是 prompt ACCURACY RULE 11 的代码兜底。豁免出现在谜面 theme 里的词：
  // 谜面在游戏界面本就公开，这类词（如 theme "Lava landscapes" 里的 LAVA）
  // 再禁会导致正文无法正常引用主题。
  const themeText = String(theme ?? "");
  const guardWords = [...words.map(String), String(spangram ?? "")]
    .map((word) => word.trim().toUpperCase())
    .filter((word) => word.length >= 3 && !containsWord(themeText, word));
  const proseFields = [
    article.title,
    article.intro,
    article.themeAnalysis,
    article.spangramHint,
    article.outro,
  ]
    .map(String)
    .join("\n");
  const leakedWord = guardWords.find((word) => containsWord(proseFields, word));
  if (leakedWord) {
    throw new Error(`正文泄露答案词: ${leakedWord}`);
  }

  return article as StrandsArticle;
}

// 场景式 hint 定向修复。实测:整表重写时模型有很强的定义腔先验,"至少 N 条场景式"
// 的配额指令稳定失守;拆成"只改写指定 1-2 条"的小任务后遵从度显著提高。
// 挑选修复对象:非场景式 hint 里词长最短的(短词更可能是日常词,更适合写场景)。
async function repairContextHints(llm: LlmConfig, article: StrandsArticle): Promise<StrandsArticle> {
  const hints = article.wordHints;
  const contextCount = hints.filter((hint) =>
    CONTEXT_HINT_PATTERN.test(String(hint?.hint ?? "").trim()),
  ).length;
  const need = 2 - contextCount;
  if (need <= 0) {
    return article;
  }

  const targets = hints
    .filter((hint) => !CONTEXT_HINT_PATTERN.test(String(hint?.hint ?? "").trim()))
    .sort((a, b) => String(a.word).length - String(b.word).length)
    .slice(0, need);

  const user = `Rewrite the following word-game hints as usage scenarios.

Rules for each rewritten hint:
- MUST start with 'What', 'When', 'Where', or 'The person/thing/one...'
- 8-18 words, describing a concrete everyday situation, not a definition
- NEVER contains the answer word or any inflection of it

Hints to rewrite:
${targets.map((target) => `- ${target.word}: "${target.hint}"`).join("\n")}

Return JSON only: {"hints":[{"word":"WORD","hint":"..."}]}`;

  const content = await strandsChatCompletion(llm, {
    system:
      "You rewrite word-game hint lines. You follow formatting constraints exactly and return only the requested JSON.",
    user,
    temperature: 0.7,
  });

  const repaired = parseJsonObject(content, "hint 修复");
  const repairedByWord = new Map<string, string>(
    (Array.isArray(repaired.hints) ? repaired.hints : []).map((hint: any) => [
      String(hint?.word ?? "").toUpperCase(),
      String(hint?.hint ?? ""),
    ]),
  );
  for (const target of targets) {
    const newHint = repairedByWord.get(String(target.word).toUpperCase());
    if (newHint) {
      target.hint = newHint;
    }
  }

  return article;
}

// §4.6 攻略文章生成（LLM，最多 3 轮）
export async function generateArticle(
  llm: LlmConfig,
  { theme, spangram, words }: { theme: string; spangram: string; words: string[] },
): Promise<StrandsArticle> {
  const facts = buildArticleFacts({ spangram, words });
  const format = pickArticleFormat(theme);

  const user = `Here is today's puzzle data:
Theme: "${theme}"
Spangram: "${spangram}"
Words: ${JSON.stringify(words)}

${format.instruction}

FACTS (verified, computed from the actual puzzle — weave at least two into the intro or themeAnalysis):
${facts.map((fact) => `- ${fact}`).join("\n")}

Please generate the article JSON now. Ensure every word in the 'Words' array has a corresponding hint.`;

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const startedAt = Date.now();

    try {
      const content = await strandsChatCompletion(llm, {
        system: ARTICLE_SYSTEM_PROMPT,
        user,
        temperature: 0.7,
      });

      const parsed = parseJsonObject(content, "文章");
      let article: StrandsArticle;
      try {
        article = validateArticle(parsed, { theme, spangram, words });
      } catch (validationError) {
        // 只差场景式 hint 配额时走定向修复,而不是整篇重 roll
        if ((validationError as { code?: string })?.code !== "CONTEXT_HINT_QUOTA") {
          throw validationError;
        }
        logStep("article.repairHints", { attempt, reason: errMessage(validationError) });
        article = validateArticle(await repairContextHints(llm, parsed), { theme, spangram, words });
      }
      logStep("article.ok", { attempt, slug: article.slug, format: format.id, durationMs: Date.now() - startedAt });
      return article;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      logStep("article.retry", { attempt, reason: errMessage(error), durationMs: Date.now() - startedAt });
    }
  }

  throw new Error(`文章生成连续 ${MAX_ATTEMPTS} 轮失败: ${lastError?.message}`);
}

export interface GeneratedPuzzle {
  theme: string;
  topic: string;
  embedding: number[] | null;
  spangram: string;
  words: string[];
  validWords: string[];
  grid: string[][];
  article: StrandsArticle | null;
}

// 完整管线：主题 → 候选词+铺网 → validWords → 文章
// 窄/抽象主题在自审下可能凑不够严格扣题的词（实测："Last of their kind"、
// "预示到达的声音"），候选词阶段失败时换主题重来（每阶段最多 MAX_ATTEMPTS 轮）；
// 失败主题本轮内登记去重，避免重复生成撞题。
// 文章阶段失败不烧主题轮次：谜题已铺好，文章留空入库，由分配脚本（assign-daily-strands）
// 在排期时补生成。
export async function generateStrandsPuzzle(db: StrandsDb, llm: LlmConfig): Promise<GeneratedPuzzle> {
  const startedAt = Date.now();
  const failedTopics = new Set<string>();
  let lastError: Error | null = null;

  for (let topicRound = 1; topicRound <= MAX_ATTEMPTS; topicRound += 1) {
    const { topic, embedding } = await generateTopic(db, llm, failedTopics);

    try {
      const { theme, spangram, words, grid } = await generateCandidates(llm, topic);
      const validWords = await collectValidWordsForGrid(db, grid, spangram, words);

      let article: StrandsArticle | null = null;
      try {
        article = await generateArticle(llm, { theme, spangram, words });
      } catch (articleError) {
        logStep("puzzle.articleFailed", { topicRound, theme, reason: errMessage(articleError) });
      }

      logStep("puzzle.ok", { theme, topic, spangram, wordCount: words.length, validWordCount: validWords.length, hasArticle: article !== null, durationMs: Date.now() - startedAt });
      return { theme, topic, embedding, spangram, words, validWords, grid, article };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      failedTopics.add(topic.toLowerCase());
      logStep("puzzle.topicFailed", { topicRound, topic, reason: errMessage(error), durationMs: Date.now() - startedAt });
    }
  }

  throw new Error(`连续 ${MAX_ATTEMPTS} 个主题的候选词阶段均失败: ${lastError?.message}`);
}

// 写入 strands_puzzles 库存（used_at = NULL，等待分配）
export async function insertStrandsPuzzle(
  db: StrandsDb,
  puzzle: GeneratedPuzzle,
): Promise<{ id: string; createdAt: string }> {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  await db.execute({
    sql: `
      INSERT INTO strands_puzzles (
        id,
        theme,
        topic,
        theme_embedding,
        spangram,
        words,
        valid_words,
        grid,
        article,
        difficulty,
        used_at,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?)
    `,
    args: [
      id,
      puzzle.theme,
      puzzle.topic ?? null,
      Array.isArray(puzzle.embedding) ? JSON.stringify(puzzle.embedding) : null,
      puzzle.spangram,
      JSON.stringify(puzzle.words),
      JSON.stringify(puzzle.validWords ?? []),
      JSON.stringify(puzzle.grid),
      puzzle.article ? JSON.stringify(puzzle.article) : null,
      createdAt,
    ],
  });

  return { id, createdAt };
}
