import { readFile } from "node:fs/promises";
import { ensureLetterLinkTables } from "../src/lib/letter-link/replenish.ts";
import { packHash, targetSignature } from "../src/lib/letter-link/level-factory.ts";
import { openLetterLinkDb, resolveLetterLinkDbTarget } from "./lib/letter-link-db-target.mjs";

const remote = process.argv.includes("--remote");
const target = resolveLetterLinkDbTarget({ remote });
const db = openLetterLinkDb(target);

const levels = JSON.parse(await readFile(new URL("../src/data/letter-link-levels.json", import.meta.url), "utf8"));
const manifest = JSON.parse(await readFile(new URL("../src/data/letter-link-daily-manifest.json", import.meta.url), "utf8"));
const nowIso = new Date().toISOString();

try {
  await ensureLetterLinkTables(db.exec);
  const statements = [];
  for (const level of levels) {
    statements.push({
      sql: `INSERT OR IGNORE INTO letter_link_levels
            (id, content_version, mode, difficulty, status, theme_id, parent_theme_id, target_signature, pack_hash, level_json, audit_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      args: [
        level.id,
        level.contentVersion,
        level.mode,
        level.difficulty,
        level.status,
        level.theme?.id ?? null,
        level.theme?.parentId ?? null,
        targetSignature(level.mode, level.words.map((w) => w.text)),
        packHash(level),
        JSON.stringify(level),
        nowIso,
      ],
    });
  }
  for (const entry of manifest.entries) {
    statements.push({
      sql: `INSERT OR IGNORE INTO letter_link_daily
            (date, locale, level_id, content_version, pack_hash, assigned_by, created_at)
            VALUES (?, ?, ?, ?, ?, 'seed', ?)`,
      args: [entry.date, entry.locale, entry.levelId, entry.contentVersion, entry.packHash, nowIso],
    });
  }

  let insertedLevels = 0;
  let insertedDaily = 0;
  const chunkSize = 50;
  for (let offset = 0; offset < statements.length; offset += chunkSize) {
    const chunk = statements.slice(offset, offset + chunkSize);
    const results = await db.exec(chunk);
    results.forEach((result, index) => {
      const globalIndex = offset + index;
      const affected = result.affectedRowCount > 0 ? 1 : 0;
      if (globalIndex < levels.length) insertedLevels += affected;
      else insertedDaily += affected;
    });
  }

  console.log(`Seeded ${target.label}: +${insertedLevels} level rows, +${insertedDaily} daily schedule rows (INSERT OR IGNORE, existing rows untouched).`);
} finally {
  await db.close();
}
