import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = process.cwd();
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");

function argValue(name, fallback) {
  const hit = args.find((arg) => arg.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
}

const envFile = argValue("--file", ".env.local");
const configFile = argValue("--config", "workers/letter-link-cron/wrangler.toml");
const workerName = argValue("--name", "");

function readEnvFile(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index <= 0) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, "");
    result[key] = value;
  }
  return result;
}

const fileEnv = readEnvFile(path.resolve(repoRoot, envFile));
const pick = (key) => process.env[key] || fileEnv[key] || "";

const apiKey = pick("LETTER_LINK_API_KEY") || pick("STRANDS_LLM_API_KEY");
const secrets = {
  TURSO_DATABASE_URL: pick("TURSO_DATABASE_URL"),
  TURSO_AUTH_TOKEN: pick("TURSO_AUTH_TOKEN"),
  ...(apiKey ? { LETTER_LINK_API_KEY: apiKey } : {}),
  ...(pick("ALERT_WEBHOOK_URL") ? { ALERT_WEBHOOK_URL: pick("ALERT_WEBHOOK_URL") } : {}),
  ...(pick("MANUAL_TRIGGER_TOKEN") ? { MANUAL_TRIGGER_TOKEN: pick("MANUAL_TRIGGER_TOKEN") } : {}),
};

const missing = ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "LETTER_LINK_API_KEY"].filter((key) => !secrets[key]);
if (missing.length > 0) {
  console.error(`缺少 secrets: ${missing.join(", ")}。请在 ${envFile} 或环境变量中配置（LETTER_LINK_API_KEY 缺省可回退 STRANDS_LLM_API_KEY）。`);
  process.exit(1);
}

console.log(`目标 Worker: ${workerName || "wordless-letter-link-cron"} (config: ${configFile})`);
console.log(`将上传 secret keys: ${Object.keys(secrets).join(", ")}`);

if (dryRun) {
  console.log("--dry-run: 未实际上传。");
  process.exit(0);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "letter-link-secrets-"));
const jsonPath = path.join(tempDir, "secrets.json");
try {
  fs.writeFileSync(jsonPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  const cmdArgs = ["wrangler", "secret", "bulk", jsonPath, "--config", configFile];
  if (workerName) cmdArgs.push("--name", workerName);
  const result = spawnSync("npx", cmdArgs, { cwd: repoRoot, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
  console.log("Secrets 上传完成。");
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
