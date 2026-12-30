import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLevel, buildManifest, collectPriorVersions, packHash, validateLevel } from "./lib/letter-link-content.mjs";
import { promoteGeneratedLevel, validatePublication } from "./lib/letter-link-validation.mjs";

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const startDate = argument("start", new Date().toISOString().slice(0, 10));
const rescheduleFrom = argument("reschedule-from", undefined);
const requestedDays = Number(argument("days", "120"));
if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !Number.isInteger(requestedDays) || requestedDays < 1) {
  throw new Error("Use --start YYYY-MM-DD and a positive --days value");
}
if (rescheduleFrom !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(rescheduleFrom) || rescheduleFrom < startDate)) {
  throw new Error("Use --reschedule-from YYYY-MM-DD on or after --start");
}

const seeds = JSON.parse(await readFile(new URL("../content/letter-link-seeds.json", import.meta.url), "utf8"));
const dictionary = JSON.parse(await readFile(new URL("../content/letter-link-dictionary.json", import.meta.url), "utf8"));
const levelsPath = new URL("../src/data/letter-link-levels.json", import.meta.url);
const manifestPath = new URL("../src/data/letter-link-daily-manifest.json", import.meta.url);
const previousLevels = JSON.parse(await readFile(levelsPath, "utf8"));
const currentManifest = JSON.parse(await readFile(manifestPath, "utf8"));

let days = requestedDays;
if (rescheduleFrom !== undefined && !process.argv.includes("--days")) {
  const lastExistingDate = currentManifest.entries.map((entry) => entry.date).sort().at(-1);
  if (lastExistingDate && lastExistingDate >= startDate) {
    const spanDays = Math.round((Date.parse(`${lastExistingDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000) + 1;
    days = Math.max(days, spanDays);
  }
}

const levels = [];
for (const pack of seeds.packs) {
  const level = buildLevel(pack, dictionary, {
    approved: true,
    method: "curated-seed",
    reviewers: ["curated-common-word-review"],
    rubricVersion: seeds.rubricVersion,
    dictionaryVersion: seeds.dictionaryVersion,
  });
  validatePublication(level, dictionary);
  for (const prior of collectPriorVersions(previousLevels, levels, level)) {
    validateLevel(prior);
    levels.push(prior);
  }
  levels.push(level);
}

const generatedDirectory = new URL("../content/generated/", import.meta.url);
let generatedFiles = [];
try {
  generatedFiles = (await readdir(generatedDirectory)).filter((file) => file.endsWith(".json")).sort();
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}
for (const file of generatedFiles) {
  const pack = JSON.parse(await readFile(new URL(file, generatedDirectory), "utf8"));
  const level = promoteGeneratedLevel(pack, dictionary);
  for (const prior of collectPriorVersions(previousLevels, levels, level)) {
    validateLevel(prior);
    levels.push(prior);
  }
  levels.push(level);
}

const latestById = new Map();
for (const level of levels) {
  const current = latestById.get(level.id);
  if (!current || level.contentVersion > current.contentVersion) latestById.set(level.id, level);
}
const contentSignatures = new Map();
for (const level of latestById.values()) {
  const signature = `${level.mode}:${level.words.map((word) => word.text).sort().join(",")}`;
  const previous = contentSignatures.get(signature);
  if (previous && previous.id !== level.id) {
    throw new Error(`${level.id}: target words duplicate ${previous.id}`);
  }
  contentSignatures.set(signature, level);
}

const manifest = buildManifest(levels, startDate, days, currentManifest.entries, rescheduleFrom ? { rescheduleFrom } : {});
for (const entry of manifest.entries) {
  const level = levels.find((candidate) => candidate.id === entry.levelId && candidate.contentVersion === entry.contentVersion);
  if (!level || packHash(level) !== entry.packHash) throw new Error(`${entry.date}: manifest content hash is invalid`);
}
for (const level of latestById.values()) {
  console.log(`${level.id}@v${level.contentVersion}: ${level.words.length} targets, ${level.letters.length} letters, ${level.bonusWords.length} bonus words, ${packHash(level)}`);
}

const temporaryDirectory = await mkdtemp(join(tmpdir(), "letter-link-build-"));
try {
  const stagedLevelsPath = join(temporaryDirectory, "levels.json");
  await writeFile(stagedLevelsPath, `${JSON.stringify(levels, null, 2)}\n`);
  const validation = spawnSync("python3", [
    ".agents/skills/letter-link-crossword/scripts/validate_levels.py",
    stagedLevelsPath,
    "--strict-adjacency",
  ], { stdio: "inherit" });
  if (validation.status !== 0) process.exit(validation.status ?? 1);

  await writeFile(levelsPath, `${JSON.stringify(levels, null, 2)}\n`);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
console.log(`Built ${latestById.size} current levels (${levels.length} with retained history) and preserved or scheduled ${manifest.entries.length} daily entries.`);
