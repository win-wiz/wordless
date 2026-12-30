// @ts-nocheck
export const SILICONFLOW_DEFAULTS = {
  baseUrl: "https://api.siliconflow.cn/v1",
  generator: { model: "deepseek-ai/DeepSeek-V4-Flash", family: "deepseek" },
  reviewerB: { model: "Qwen/Qwen3.5-35B-A3B", family: "qwen" },
  reviewerC: { model: "THUDM/GLM-4-32B-0414", family: "glm" },
};

function buildEndpoint(env, prefix, defaults, sharedBaseUrl, sharedKey) {
  const baseUrl = env[`${prefix}_BASE_URL`] || sharedBaseUrl || SILICONFLOW_DEFAULTS.baseUrl;
  const apiKey = env[`${prefix}_API_KEY`] || env.LETTER_LINK_API_KEY || sharedKey || "";
  const model = env[`${prefix}_MODEL`] || defaults.model;
  const family = env[`${prefix}_FAMILY`] || defaults.family;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), apiKey, model, family };
}

export function buildModelsFromEnv(env = process.env) {
  const sharedBaseUrl = env.LETTER_LINK_LLM_BASE_URL || env.STRANDS_LLM_BASE_URL || SILICONFLOW_DEFAULTS.baseUrl;
  const sharedKey = env.LETTER_LINK_API_KEY || env.STRANDS_LLM_API_KEY || "";
  const generatorTemperature = Number(env.LETTER_LINK_GENERATOR_TEMPERATURE ?? "0.9");
  const generator = buildEndpoint(env, "LETTER_LINK_GENERATOR", SILICONFLOW_DEFAULTS.generator, sharedBaseUrl, sharedKey);
  return {
    generator: { ...generator, temperature: Number.isFinite(generatorTemperature) ? generatorTemperature : 0.9 },
    reviewerB: buildEndpoint(env, "LETTER_LINK_REVIEWER_B", SILICONFLOW_DEFAULTS.reviewerB, sharedBaseUrl, sharedKey),
    reviewerC: buildEndpoint(env, "LETTER_LINK_REVIEWER_C", SILICONFLOW_DEFAULTS.reviewerC, sharedBaseUrl, sharedKey),
  };
}

export function hasConfiguredApiKey(models) {
  return Boolean(models?.generator?.apiKey && models?.reviewerB?.apiKey && models?.reviewerC?.apiKey);
}
