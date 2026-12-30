import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createOpenAIChatCaller, generateValidatedPack } from "../src/lib/letter-link/content-generator.ts";
import { sampleSubsets } from "../src/lib/letter-link/level-factory.ts";

export { sampleSubsets };

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function modelConfig(prefix) {
  const baseUrl = process.env[`${prefix}_BASE_URL`] || "https://api.siliconflow.cn/v1";
  const apiKey = process.env[`${prefix}_API_KEY`] || process.env.LETTER_LINK_API_KEY || process.env.STRANDS_LLM_API_KEY;
  const model = process.env[`${prefix}_MODEL`];
  const family = process.env[`${prefix}_FAMILY`];
  if (!apiKey || !model || !family) {
    throw new Error(`${prefix}_MODEL and ${prefix}_FAMILY are required, plus ${prefix}_API_KEY or LETTER_LINK_API_KEY or STRANDS_LLM_API_KEY`);
  }
  return { baseUrl: baseUrl.replace(/\/$/, ""), apiKey, model, family };
}

async function main() {
  const mode = argument("mode", "daily");
  const difficulty = argument("difficulty", "medium");
  if (!["daily", "practice"].includes(mode) || !["easy", "medium", "hard"].includes(difficulty)) {
    throw new Error("Use --mode daily|practice and --difficulty easy|medium|hard");
  }
  const label = argument("theme", "");
  const parentId = argument("parent", "general");
  const contentVersion = Number(argument("content-version", "1"));
  const replacementReason = argument("replacement-reason", "").trim();
  if (!Number.isInteger(contentVersion) || contentVersion < 1 || (contentVersion > 1 && !replacementReason)) {
    throw new Error("Use a positive --content-version and provide --replacement-reason for versions above 1");
  }
  if (!process.argv.includes("--confirm-external-ai")) {
    throw new Error("This command calls external model APIs. Re-run with --confirm-external-ai after checking the target providers and cost.");
  }

  const generator = modelConfig("LETTER_LINK_GENERATOR");
  const reviewerB = modelConfig("LETTER_LINK_REVIEWER_B");
  const reviewerC = modelConfig("LETTER_LINK_REVIEWER_C");
  const dictionary = JSON.parse(await readFile(new URL("../content/letter-link-dictionary.json", import.meta.url), "utf8"));
  const parentCategory = mode === "daily" ? { id: parentId, label: label || parentId } : undefined;

  const slugBase = (label || `${difficulty}-practice`).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const levelId = argument("id", `${mode}-${slugBase || "puzzle"}-${Date.now().toString(36)}`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(levelId)) throw new Error("--id must be a lowercase kebab-case level ID");

  const result = await generateValidatedPack({
    id: levelId,
    mode,
    difficulty,
    dictionary,
    models: { generator, reviewerB, reviewerC },
    chat: createOpenAIChatCaller(),
    parentCategory: mode === "daily" ? parentCategory : undefined,
    fixedThemeLabel: mode === "daily" && label ? label : undefined,
    contentVersion,
    replacementReason: replacementReason || undefined,
  });

  const outputDirectory = new URL("../content/generated/", import.meta.url);
  await mkdir(outputDirectory, { recursive: true });
  const outputPath = new URL(`${result.pack.id}-v${result.pack.contentVersion}.json`, outputDirectory);
  await writeFile(outputPath, `${JSON.stringify(result.pack, null, 2)}\n`);
  console.log(`Generated validated content pack: ${outputPath.pathname}`);
  console.log("Run pnpm build:letter-link to revalidate and publish it into the game inventory.");
  console.log(`${result.stats.acceptedCount}/${result.stats.whitelistCount} candidates passed both reviewers; ${result.level.words.length} targets selected.`);
}

if (process.argv[1]?.endsWith("generate-letter-link-content.mjs")) {
  main().catch((error) => {
    console.error(`Content generation stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
