/**
 * Strands 生成用 LLM 客户端（OpenAI 兼容端点）。
 *
 * 移植自根目录 scripts/lib/strands-llm.js。差异：
 * - 配置改为函数参数注入（LlmConfig），不再读 process.env；
 * - 单次请求超时 180s → 60s（Worker 调用方有总时间预算守卫）；
 * - 瞬态重试（429/5xx/网络错误，退避 3s/10s 共 2 次）与火山方舟 thinking /
 *   多模态 embedding 回退逻辑原样保留。
 */

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  embeddingModel?: string;
  embeddingDimension?: number;
}

const LLM_TIMEOUT_MS = 60_000;

function joinEndpoint(baseUrl: string, suffix: string): string {
  // baseURL 可能已含完整路径（如 .../v1/chat/completions），避免重复拼接
  return baseUrl.endsWith(suffix) ? baseUrl : `${baseUrl}${suffix}`;
}

// 瞬态故障（限流 429 / 服务端 5xx / 网络断连）自动重试：退避 3s、10s，共 2 次。
// 超时不重试（60s 已说明对端真的慢，立即重试无意义）。
const TRANSIENT_RETRY_DELAYS_MS = [3_000, 10_000];

function isTransientFailure(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? "");
  return (
    /HTTP (429|5\d\d)/.test(message) ||
    /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(message)
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function postJsonOnce(url: string, apiKey: string, payload: unknown): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");
      throw new Error(
        `LLM 请求失败: HTTP ${response.status} ${response.statusText} — ${bodyText.slice(0, 500)}`,
      );
    }

    return await response.json();
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") {
      throw new Error(`LLM 请求超时（>${LLM_TIMEOUT_MS / 1000}s）: ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function postJson(url: string, apiKey: string, payload: unknown): Promise<any> {
  for (let attempt = 0; attempt <= TRANSIENT_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await postJsonOnce(url, apiKey, payload);
    } catch (error) {
      if (attempt >= TRANSIENT_RETRY_DELAYS_MS.length || !isTransientFailure(error)) {
        throw error;
      }
      await sleep(TRANSIENT_RETRY_DELAYS_MS[attempt]);
    }
  }
  // 不可达：循环最后一次迭代必然 return 或 throw
  throw new Error("unreachable");
}

export interface ChatCompletionInput {
  system: string;
  user: string;
  temperature: number;
}

export async function strandsChatCompletion(
  config: LlmConfig,
  { system, user, temperature }: ChatCompletionInput,
): Promise<string> {
  const { apiKey, model } = config;
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const url = joinEndpoint(baseUrl, "/chat/completions");

  const payload: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature,
    response_format: { type: "json_object" },
  };

  // 火山方舟带"深度思考"标签的模型（如 doubao-seed-evolving/2.x）默认开启思考，
  // 创意生成不需要思考链，且思考会把响应拖过超时——仅对火山方舟关闭；
  // 其它平台（硅基流动等）不带此参数，避免报未知参数错误。
  if (baseUrl.includes("volces.com")) {
    payload.thinking = { type: "disabled" };
  }

  const data = await postJson(url, apiKey, payload);

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new Error(
      `LLM 响应缺少 choices[0].message.content: ${JSON.stringify(data).slice(0, 500)}`,
    );
  }

  return content;
}

// §4.2 embedding 契约：向量接口分两类——
//   标准文本向量（硅基流动 BAAI/bge-m3、火山方舟 doubao-embedding 系列）: POST /embeddings
//   火山多模态向量（doubao-embedding-vision 系列）: POST /embeddings/multimodal（自动切换）
// 维度按模型原生值接受（bge-m3=1024，doubao 系列 2048/2560/4096），只校验"非空且全为有限数"；
// 跨主题的向量可比性由 cosineDistance 的等长校验保证（不同维度距离恒为 1，即跨模型换维度时
// 历史向量自动失效降级，不会误判重复）。
// 如需强制固定维度，可在 LlmConfig.embeddingDimension 配置，不匹配的向量将降级为精确匹配。
const EMBEDDING_ENDPOINTS = {
  text: {
    path: "/embeddings",
    buildInput: (text: string): unknown => text,
    pickVector: (data: any): unknown => data?.data?.[0]?.embedding,
  },
  multimodal: {
    path: "/embeddings/multimodal",
    buildInput: (text: string): unknown => [{ type: "text", text }],
    pickVector: (data: any): unknown => data?.data?.embedding ?? data?.data?.[0]?.embedding,
  },
} as const;

type EmbeddingEndpoint = (typeof EMBEDDING_ENDPOINTS)[keyof typeof EMBEDDING_ENDPOINTS];

async function postEmbedding({
  apiKey,
  baseUrl,
  model,
  text,
  endpoint,
}: {
  apiKey: string;
  baseUrl: string;
  model: string;
  text: string;
  endpoint: EmbeddingEndpoint;
}): Promise<unknown> {
  const url = joinEndpoint(baseUrl, endpoint.path);
  const data = await postJson(url, apiKey, { model, input: endpoint.buildInput(text) });
  return endpoint.pickVector(data);
}

export async function strandsEmbedding(config: LlmConfig, text: string): Promise<number[] | null> {
  const model = config.embeddingModel;
  if (!model) {
    return null;
  }

  const expectedDimension = config.embeddingDimension;
  const baseUrl = config.baseUrl.replace(/\/+$/, "");

  try {
    const { apiKey } = config;

    let vector: unknown;
    try {
      vector = await postEmbedding({ apiKey, baseUrl, model, text, endpoint: EMBEDDING_ENDPOINTS.text });
    } catch (error) {
      // 模型走多模态接口时文本接口会报 "does not support this api"，自动切换重试
      if (!/does not support this api/i.test(String((error as { message?: unknown })?.message))) {
        throw error;
      }
      vector = await postEmbedding({ apiKey, baseUrl, model, text, endpoint: EMBEDDING_ENDPOINTS.multimodal });
    }

    if (
      !Array.isArray(vector) ||
      vector.length === 0 ||
      !vector.every((value) => Number.isFinite(value))
    ) {
      return null;
    }

    if (
      Number.isInteger(expectedDimension) &&
      (expectedDimension as number) > 0 &&
      vector.length !== expectedDimension
    ) {
      return null;
    }

    return vector as number[];
  } catch {
    return null;
  }
}

export function cosineDistance(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 1;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }

  if (normA === 0 || normB === 0) {
    return 1;
  }

  return 1 - dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
