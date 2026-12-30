import type { Difficulty, GameMode, LevelTheme, LetterLinkLevel } from "../../types/letter-link.ts";
import {
  DIFFICULTY_CONFIG,
  buildLevel,
  normalizeReview,
  packHash,
  reviewAccepts,
  lettersForTargets,
  sampleCrossingSubsets,
  seededShuffle,
  targetSignature,
  validatePublication,
  type GeneratedPack,
  type ReviewDecisionRecord,
} from "./level-factory.ts";

export type ModelEndpointConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  family: string;
  temperature?: number;
};

export type ChatOptions = { maxTokens?: number; timeoutMs?: number };
export type ChatCaller = (
  config: ModelEndpointConfig,
  system: string,
  user: string,
  options?: ChatOptions,
) => Promise<{ data: unknown; modelVersion: string }>;

const TRANSIENT_RETRY_DELAYS_MS = [3_000, 10_000];

export function isFatalModelConfigError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? error ?? "");
  return /HTTP (400|401|403|404)\b/.test(message);
}

function isTransientFailure(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? error ?? "");
  return (
    /HTTP (429|5\d\d)\b/.test(message) ||
    /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(message)
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseModelJson(content: string): unknown {
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  return JSON.parse(cleaned);
}

export function createOpenAIChatCaller(defaults: { timeoutMs?: number } = {}): ChatCaller {
  const defaultTimeoutMs = defaults.timeoutMs ?? 60_000;

  return async (config, system, user, options) => {
    const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;
    const baseUrl = config.baseUrl.replace(/\/+$/, "");
    const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
    const payload: Record<string, unknown> = {
      model: config.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: config.temperature ?? 0.2,
      response_format: { type: "json_object" },
    };
    if (options?.maxTokens) payload.max_tokens = options.maxTokens;
    if (baseUrl.includes("siliconflow.cn")) {
      payload.enable_thinking = false;
    }

    let lastError: unknown = null;
    for (let attempt = 0; attempt <= TRANSIENT_RETRY_DELAYS_MS.length; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!response.ok) {
          const bodyText = await response.text().catch(() => "");
          throw new Error(`${config.model} returned HTTP ${response.status} — ${bodyText.slice(0, 300)}`);
        }
        const body = (await response.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string | null } }>;
        };
        const content = body?.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content.trim()) {
          throw new Error(`${config.model} returned empty content`);
        }
        return { data: parseModelJson(content), modelVersion: body?.model ?? config.model };
      } catch (error) {
        const normalized = (error as { name?: string })?.name === "AbortError"
          ? new Error(`${config.model} request timed out after ${timeoutMs}ms`)
          : error;
        lastError = normalized;
        if (attempt >= TRANSIENT_RETRY_DELAYS_MS.length || isFatalModelConfigError(normalized) || !isTransientFailure(normalized)) {
          throw normalized;
        }
        await sleep(TRANSIENT_RETRY_DELAYS_MS[attempt]!);
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError;
  };
}

export const PARENT_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "food", label: "Food & Drink" },
  { id: "animals", label: "Animals" },
  { id: "nature", label: "Nature & Outdoors" },
  { id: "weather", label: "Weather & Sky" },
  { id: "home", label: "Home & Everyday Objects" },
  { id: "travel", label: "Travel & Places" },
  { id: "sports", label: "Sports & Games" },
  { id: "music", label: "Music & Arts" },
  { id: "clothing", label: "Clothing & Accessories" },
  { id: "body", label: "Body & Health" },
  { id: "ocean", label: "Ocean & Water" },
  { id: "farm", label: "Farm & Garden" },
  { id: "tools", label: "Tools & Crafts" },
  { id: "jobs", label: "Jobs & Community Helpers" },
  { id: "school", label: "School & Learning" },
  { id: "seasons", label: "Seasons & Celebrations" },
  { id: "space", label: "Space & Science" },
  { id: "transport", label: "Vehicles & Transport" },
  { id: "city", label: "City Life & Shops" },
  { id: "forest", label: "Forest & Plants" },
];

export const CREATIVE_SPARK_ANCHORS = [
  "ocean", "bakery", "garden", "bicycle", "cinema", "market", "mountain", "telescope",
  "suitcase", "violin", "coffee", "harbor", "lantern", "forest", "desert", "volcano",
  "orchard", "lighthouse", "library", "museum", "picnic", "rocket", "submarine", "castle",
  "compass", "mirror", "candle", "bridge", "village", "waterfall", "meadow", "cabin",
  "notebook", "umbrella", "backpack", "painter", "bakery cart", "station", "harvest", "coral",
  "clock", "maple", "pebble", "thunder", "breeze", "campfire", "festival", "market stall",
  "window", "button", "ribbon", "pocket", "ladder", "barrel", "basket", "kettle",
];

export function slugifyTheme(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function buildGeneratorPrompt(input: {
  mode: GameMode;
  difficulty: Difficulty;
  parentCategory?: { id: string; label: string };
  fixedThemeLabel?: string;
  avoidThemeLabels?: string[];
  avoidWords?: string[];
  creativeSpark?: string[];
  maxWheelLetters?: number;
}) {
  const commonWordRules = [
    "3 to 8 uppercase English letters (A-Z only)",
    "standalone base-form dictionary words (no plurals, conjugated verbs, comparative forms, prefixes, suffixes, hyphenated or apostrophe forms, or abbreviations)",
    "CEFR A1-B2 vocabulary that a typical Wordle player immediately recognizes (no obscure, archaic, or technical words)",
    "family-friendly (no slurs, explicit content, or distressing words)",
  ];

  if (input.mode === "daily") {
    if (input.fixedThemeLabel) {
      return JSON.stringify({
        task: `Propose 24 common English word candidates for the exact theme "${input.fixedThemeLabel}".`,
        fixedThemeLabel: input.fixedThemeLabel,
        wordRules: [...commonWordRules, "All candidates must connect directly to the exact theme", "At least 16 of the 24 candidates must be easy enough that two strict reviewers would both accept them", ...(input.maxWheelLetters ? [`Letter economy: candidates should share a compact letter alphabet so target subsets stay within ${input.maxWheelLetters} distinct letters total`] : [])],
        avoidRepeatingTheseTargetWordsWhenPossible: (input.avoidWords ?? []).slice(0, 80),
        output: {
          candidates: [{ text: "WORD", definition: "short meaning", themeRationale: "direct connection to theme" }],
        },
      });
    }
    return JSON.stringify({
      task: "Choose ONE fresh, specific, concrete everyday subtheme inside the given broad category and propose 24 common English word candidates for it.",
      broadCategory: input.parentCategory ?? { id: "general", label: "Everyday Life" },
      difficulty: input.difficulty,
      ...(input.maxWheelLetters ? { wheelLetterBudget: { maxDistinctLettersForTargetSubset: input.maxWheelLetters } } : {}),
      subthemeRules: [
        "Label is 2 to 4 simple English words (letters and spaces only), concrete and familiar, not broad or abstract",
        "All target words must have a direct, easily explained connection to the subtheme (not a loose association)",
        "Do not reuse any label from avoidThemeLabels or a near-identical paraphrase of them",
      ],
      avoidThemeLabels: (input.avoidThemeLabels ?? []).slice(0, 250),
      wordRules: [...commonWordRules, "At least 16 of the 24 candidates must be easy enough that two strict reviewers would both accept them as theme-relevant", ...(input.maxWheelLetters ? [`Letter economy matters for crosswords: choose candidates that reuse a compact shared alphabet so a subset of target words has AT MOST ${input.maxWheelLetters} distinct letters in total (avoid rare letters Q/X/Z/J/K unless heavily shared)`] : [])],
      avoidRepeatingTheseTargetWordsWhenPossible: (input.avoidWords ?? []).slice(0, 80),
      output: {
        theme: { label: "Specific Subtheme Label", description: "A puzzle about specific subtheme." },
        candidates: [{ text: "WORD", definition: "short meaning", themeRationale: "direct connection to theme" }],
      },
    });
  }

  return JSON.stringify({
    task: "Propose 24 common English word candidates for an unthemed crossword practice puzzle.",
    mode: "practice",
    difficulty: input.difficulty,
    ...(input.maxWheelLetters ? { wheelLetterBudget: { maxDistinctLettersForTargetSubset: input.maxWheelLetters } } : {}),
    wordRules: [...commonWordRules, "Vary word lengths from 3 to 8 letters, and make sure the words share many common letters with each other so they can cross in a crossword grid (words do NOT need to share a topic theme)", ...(input.maxWheelLetters ? [`Letter economy: choose candidates sharing a compact letter alphabet so a subset of target words stays within ${input.maxWheelLetters} distinct letters in total (avoid rare letters Q/X/Z/J/K unless heavily shared)`] : [])],
    internalCreativeAnchors: (input.creativeSpark ?? []),
    creativeAnchorRule: "Use these hidden anchors only to diversify your word pool ideas. Do NOT include anchors or a theme in output; candidates remain general unthemed words and must not all come from the same topic.",
    avoidRepeatingTheseTargetWordsWhenPossible: (input.avoidWords ?? []).slice(0, 80),
    output: {
      candidates: [{ text: "WORD", definition: "short meaning", themeRationale: "" }],
    },
  });
}

export function buildReviewPrompt(mode: GameMode, theme: LevelTheme | undefined, candidates: Array<{ text: string }>): string {
  const relevanceValue = mode === "daily" ? "accept" : "not_applicable";
  const makeSample = (word: string) => ({
    text: word,
    spelling: "accept",
    commonness: "accept",
    relevance: relevanceValue,
    appropriateness: "accept",
    confidence: "high",
  });
  const sampleWords = candidates.slice(0, 2).map((c) => c.text);
  while (sampleWords.length < 2) sampleWords.push(sampleWords.length === 0 ? "APPLE" : "BREAD");

  return JSON.stringify({
    task: `Review all ${candidates.length} candidates and output exactly ${candidates.length} review objects inside "reviews", in the exact input order.`,
    theme: mode === "daily" ? theme?.label ?? null : null,
    rules: {
      spelling: "accept if correctly spelled standalone base-form English word (no proper noun, abbreviation, hyphen, apostrophe); otherwise reject.",
      commonness: 'accept only if a typical Wordle player (CEFR A1-B2) knows it; otherwise "reject".',
      relevance: mode === "daily" ? 'accept if directly related to theme; otherwise "reject".' : 'must always be the literal string "not_applicable".',
      appropriateness: "accept unless slur, explicit, or distressing; otherwise reject.",
      confidence: 'always one of "high", "medium", "low"; use "low" if unsure.',
    },
    formatRule:
      `Return ONLY compact minified JSON shaped like the example below, with EXACTLY ${candidates.length} items in "reviews" (never 1 item). ` +
      `Each of spelling/commonness/relevance/appropriateness MUST be literal "accept" or "reject"${mode === "practice" ? ' (relevance is always "not_applicable")' : ""}; never use "high" or "low" for these fields.`,
    exampleOutput: { reviews: [makeSample(sampleWords[0]!), makeSample(sampleWords[1]!)] },
    candidates: candidates.map(({ text }) => ({ text })),
  });
}

export type CandidateAuditItem = {
  text: string;
  normalizedText: string;
  definition: string;
  themeRationale: string;
  source: string;
  reviews: Array<ReviewDecisionRecord | null>;
};

export function filterWhitelistCandidates(rawCandidates: unknown, whitelist: Set<string>): CandidateAuditItem[] {
  const list = Array.isArray(rawCandidates) ? rawCandidates : [];
  const seen = new Set<string>();
  const result: CandidateAuditItem[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const text = typeof item.text === "string" ? item.text.trim().toUpperCase() : "";
    if (!/^[A-Z]{3,8}$/.test(text) || !whitelist.has(text) || seen.has(text)) continue;
    seen.add(text);
    result.push({
      text,
      normalizedText: text,
      definition: typeof item.definition === "string" ? item.definition.slice(0, 200) : "",
      themeRationale: typeof item.themeRationale === "string" ? item.themeRationale.slice(0, 200) : "",
      source: "whitelist",
      reviews: [],
    });
  }
  return result;
}

export function mapBatchReviews(
  reviewsPayload: unknown,
  candidates: Array<{ text: string }>,
  mode: GameMode,
  reviewerId: string,
  modelFamily: string,
  modelVersion: string,
): Array<ReviewDecisionRecord | null> {
  const list = reviewsPayload && typeof reviewsPayload === "object" && Array.isArray((reviewsPayload as Record<string, unknown>).reviews)
    ? (reviewsPayload as Record<string, unknown>).reviews as unknown[]
    : [];
  const grouped = new Map<string, unknown[]>();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const rawText = (entry as Record<string, unknown>).text;
    if (typeof rawText !== "string") continue;
    const normalized = rawText.trim().toUpperCase();
    const bucket = grouped.get(normalized) ?? [];
    bucket.push(entry);
    grouped.set(normalized, bucket);
  }

  return candidates.map((candidate) => {
    const matches = grouped.get(candidate.text);
    if (!matches || matches.length !== 1) return null;
    const item = matches[0] as Record<string, unknown>;
    const modelReasons = Array.isArray(item.reasons) && item.reasons.length > 0 && item.reasons.every((r) => typeof r === "string")
      ? (item.reasons as string[]).slice(0, 3)
      : buildAuditReasons(item, mode);
    const raw = { ...item, text: candidate.text, reasons: modelReasons };
    return normalizeReview(raw, candidate.text, mode, reviewerId, modelFamily, modelVersion);
  });
}

function buildAuditReasons(item: Record<string, unknown>, mode: GameMode): string[] {
  const rejectedDimensions = ["spelling", "commonness", "appropriateness"]
    .filter((field) => item[field] !== "accept");
  if (item.relevance !== (mode === "daily" ? "accept" : "not_applicable")) rejectedDimensions.push("relevance");
  if (rejectedDimensions.length > 0) return [`rejected dimensions: ${rejectedDimensions.join(", ")}`];
  if (item.confidence === "low") return ["low reviewer confidence"];
  return ["all required dimensions accepted"];
}

const REVIEW_CHUNK_SIZE = 12;

async function reviewForSingleReviewer(input: {
  reviewer: ModelEndpointConfig;
  reviewerId: string;
  mode: GameMode;
  theme: LevelTheme | undefined;
  candidates: Array<{ text: string }>;
  chat: ChatCaller;
}): Promise<Array<ReviewDecisionRecord | null>> {
  const { reviewer, reviewerId, mode, theme, candidates, chat } = input;
  const system = "You are an independent fail-closed content reviewer. Return compact valid JSON and do not infer another reviewer decision.";
  const result: Array<ReviewDecisionRecord | null> = Array<ReviewDecisionRecord | null>(candidates.length).fill(null);

  const runChunk = async (indices: number[]) => {
    const subset = indices.map((i) => candidates[i]!);
    const response = await chat(reviewer, system, buildReviewPrompt(mode, theme, subset), { maxTokens: 2_200 });
    const mapped = mapBatchReviews(response.data, subset, mode, reviewerId, reviewer.family, response.modelVersion);
    indices.forEach((candidateIndex, position) => {
      result[candidateIndex] = mapped[position] ?? null;
    });
  };

  const chunks: number[][] = [];
  for (let start = 0; start < candidates.length; start += REVIEW_CHUNK_SIZE) {
    chunks.push(candidates.slice(start, start + REVIEW_CHUNK_SIZE).map((_, offset) => start + offset));
  }

  let fatalError: unknown = null;
  await Promise.all(chunks.map(async (chunkIndices) => {
    try {
      await runChunk(chunkIndices);
    } catch (error) {
      const message = (error as Error)?.message ?? String(error);
      if (isFatalModelConfigError(error) || /HTTP (400|401|403|404)\b/.test(message)) {
        fatalError = error;
        return;
      }
    }
  }));
  if (fatalError !== null) {
    throw fatalError instanceof Error ? fatalError : new Error(String(fatalError));
  }

  const missingIndices = result.map((value, index) => (value === null ? index : -1)).filter((index) => index >= 0);
  if (missingIndices.length === 0) return result;

  for (let start = 0; start < missingIndices.length; start += REVIEW_CHUNK_SIZE) {
    const retryIndices = missingIndices.slice(start, start + REVIEW_CHUNK_SIZE);
    try {
      await runChunk(retryIndices);
    } catch (error) {
      const message = (error as Error)?.message ?? String(error);
      if (isFatalModelConfigError(error) || /HTTP (400|401|403|404)\b/.test(message)) throw error;
      // 二次补审仍失败：对应候选保持 null（fail-closed 淘汰）
    }
  }

  return result;
}

export function parseGeneratedTheme(data: unknown, parentCategory?: { id: string; label: string }): LevelTheme {
  if (!data || typeof data !== "object") throw new Error("Generator returned non-object JSON");
  const rawTheme = (data as Record<string, unknown>).theme as Record<string, unknown> | undefined;
  const cleanedLabel = typeof rawTheme?.label === "string" ? rawTheme.label.trim().replace(/\s+/g, " ") : "";
  const rawLabel = cleanedLabel ? `${cleanedLabel.charAt(0).toUpperCase()}${cleanedLabel.slice(1)}` : "";
  if (!/^[A-Za-z][A-Za-z ]{2,39}$/.test(rawLabel) || rawLabel.split(" ").length > 5) {
    throw new Error(`Generator produced an invalid theme label: ${JSON.stringify(rawLabel)}`);
  }
  const slug = slugifyTheme(rawLabel);
  if (slug.length < 2) throw new Error(`Generator theme slug is too short: ${slug}`);
  const rawDescription = typeof rawTheme?.description === "string" ? rawTheme.description.trim().replace(/\s+/g, " ") : "";
  return {
    id: slug,
    parentId: parentCategory?.id ?? "general",
    label: rawLabel,
    description: rawDescription && rawDescription.length <= 140 ? rawDescription : `A puzzle about ${rawLabel.toLowerCase()}.`,
    kind: "evergreen",
  };
}

export type GeneratedLevelResult = {
  level: LetterLinkLevel;
  pack: GeneratedPack;
  stats: {
    proposedCount: number;
    whitelistCount: number;
    acceptedCount: number;
    generatorModel: string;
    reviewerModels: string[];
  };
};

export async function generateValidatedPack(input: {
  id: string;
  mode: GameMode;
  difficulty: Difficulty;
  dictionary: { version: string; words: string[] };
  models: { generator: ModelEndpointConfig; reviewerB: ModelEndpointConfig; reviewerC: ModelEndpointConfig };
  chat: ChatCaller;
  parentCategory?: { id: string; label: string };
  fixedThemeLabel?: string;
  existingThemeIds?: Set<string>;
  existingSignatures?: Set<string>;
  avoidThemeLabels?: string[];
  avoidWords?: string[];
  contentVersion?: number;
  replacementReason?: string;
  seed?: string;
  creativeSparkSeed?: string;
  maxLayoutSamples?: number;
  maxWheelLetters?: number;
}): Promise<GeneratedLevelResult> {
  const { models, chat, dictionary, mode, difficulty } = input;
  if (models.reviewerB.family === models.reviewerC.family || models.reviewerB.model === models.reviewerC.model) {
    throw new Error("Reviewers must use different model families and model names");
  }
  const reviewers = [models.reviewerB, models.reviewerC];
  const limits = DIFFICULTY_CONFIG[difficulty];
  const effectiveMaxLetters = input.maxWheelLetters && input.maxWheelLetters > 0
    ? Math.min(limits.maxLetters, input.maxWheelLetters)
    : limits.maxLetters;
  const whitelist = new Set(dictionary.words);

  const generatorSystem = "You propose candidates only. You never approve or publish puzzle content. Return compact valid JSON.";
  const sparkSeedText = input.creativeSparkSeed ?? `${input.id}:${input.seed ?? ""}`;
  const sparkIndices = new Set<number>();
  const sparkValues: string[] = [];
  for (let s = 0; sparkValues.length < 4 && s < 40; s += 1) {
    let h = 2166136261;
    const str = `${sparkSeedText}:${s}`;
    for (const ch of str) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619) >>> 0;
    const idx = h % CREATIVE_SPARK_ANCHORS.length;
    if (!sparkIndices.has(idx)) {
      sparkIndices.add(idx);
      sparkValues.push(CREATIVE_SPARK_ANCHORS[idx]!);
    }
  }

  const userPrompt = buildGeneratorPrompt({
    mode,
    difficulty,
    parentCategory: input.parentCategory,
    fixedThemeLabel: input.fixedThemeLabel,
    avoidThemeLabels: input.avoidThemeLabels,
    avoidWords: input.avoidWords,
    creativeSpark: sparkValues,
    maxWheelLetters: effectiveMaxLetters,
  });

  const generated = await chat(
    models.generator,
    generatorSystem,
    userPrompt,
    { maxTokens: 3_200 },
  );
  const generatedData = (generated.data ?? {}) as Record<string, unknown>;
  const theme = mode === "daily"
    ? input.fixedThemeLabel
      ? {
          id: slugifyTheme(input.fixedThemeLabel),
          parentId: input.parentCategory?.id ?? "general",
          label: input.fixedThemeLabel,
          description: `A puzzle about ${input.fixedThemeLabel.toLowerCase()}.`,
          kind: "evergreen" as const,
        }
      : parseGeneratedTheme(generated.data, input.parentCategory)
    : undefined;
  if (theme && input.existingThemeIds?.has(theme.id)) {
    throw new Error(`Generated theme slug "${theme.id}" already exists in inventory`);
  }

  const candidates = filterWhitelistCandidates(generatedData.candidates, whitelist);
  if (candidates.length < limits.minWords) {
    throw new Error(`Only ${candidates.length} candidates passed whitelist (need ${limits.minWords})`);
  }

  const [reviewsB, reviewsC] = await Promise.all([
    reviewForSingleReviewer({
      reviewer: models.reviewerB,
      reviewerId: "reviewer-b",
      mode,
      theme,
      candidates,
      chat,
    }).catch((error: unknown) => {
      throw new Error(`Reviewer B (${models.reviewerB.model}) failed: ${(error as Error)?.message ?? String(error)}`);
    }),
    reviewForSingleReviewer({
      reviewer: models.reviewerC,
      reviewerId: "reviewer-c",
      mode,
      theme,
      candidates,
      chat,
    }).catch((error: unknown) => {
      throw new Error(`Reviewer C (${models.reviewerC.model}) failed: ${(error as Error)?.message ?? String(error)}`);
    }),
  ]);

  const audit: CandidateAuditItem[] = candidates.map((candidate, index) => ({
    ...candidate,
    reviews: [reviewsB[index] ?? null, reviewsC[index] ?? null],
  }));
  const accepted = audit.filter((candidate) =>
    candidate.reviews.length === 2 && candidate.reviews.every((review) => reviewAccepts(review, mode))
  );
  if (accepted.length < limits.minWords) {
    throw new Error(`Only ${accepted.length}/${candidates.length} candidates passed both reviewers (need ${limits.minWords})`);
  }

  const contentVersion = input.contentVersion ?? 1;
  const randomSeed = `${input.seed ?? input.id}:${accepted.map((candidate) => candidate.text).sort().join(",")}`;
  const random = (() => {
    let state = 2166136261;
    for (const ch of randomSeed) state = Math.imul(state ^ (ch.codePointAt(0) ?? 0), 16777619) >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  })();
  const shuffledAccepted = seededShuffle(accepted, random);

  let level: LetterLinkLevel | null = null;
  for (let size = limits.minWords; size <= Math.min(limits.maxWords, accepted.length) && !level; size += 1) {
    const sampleCount = size === limits.minWords ? Math.max(input.maxLayoutSamples ?? 400, 400) : 120;
    for (const subset of sampleCrossingSubsets(shuffledAccepted, size, sampleCount, random)) {
      const targetWords = subset.map((candidate) => candidate.text);
      if (lettersForTargets(targetWords).length > effectiveMaxLetters) continue;
      if (input.existingSignatures?.has(targetSignature(mode, targetWords))) continue;
      try {
        const candidateLevel = buildLevel(
          {
            id: input.id,
            mode,
            difficulty,
            theme,
            targetWords,
            contentVersion,
            replacementReason: input.replacementReason,
          },
          dictionary,
          {
            approved: true,
            method: "independent-models",
            reviewers: reviewers.map((reviewer) => `${reviewer.family}:${reviewer.model}`),
            rubricVersion: "common-word-v1",
            dictionaryVersion: dictionary.version,
          },
        );
        validatePublication(candidateLevel, dictionary);
        level = candidateLevel;
        break;
      } catch {
        continue;
      }
    }
  }
  if (!level) {
    throw new Error("No reviewed word subset produced a non-duplicate, connected, strictly valid, auto-solved level");
  }

  const validatedPackBase = { ...level, status: "validated" as const };
  const pack: GeneratedPack = {
    ...validatedPackBase,
    packHash: packHash(validatedPackBase),
    autoSolved: true,
    generator: { family: models.generator.family, model: generated.modelVersion },
    candidates: audit,
  };

  return {
    level,
    pack,
    stats: {
      proposedCount: Array.isArray(generatedData.candidates) ? generatedData.candidates.length : 0,
      whitelistCount: candidates.length,
      acceptedCount: accepted.length,
      generatorModel: generated.modelVersion,
      reviewerModels: [models.reviewerB.model, models.reviewerC.model],
    },
  };
}
