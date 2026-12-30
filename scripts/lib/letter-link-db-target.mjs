// @ts-nocheck
import path from "node:path";
import { createClient } from "@libsql/client";
import { loadLocalEnv } from "./load-local-env.js";

export function resolveLetterLinkDbTarget({ repoRoot = process.cwd(), remote = false } = {}) {
  loadLocalEnv(repoRoot);

  if (remote) {
    const url = process.env.TURSO_DATABASE_URL;
    const authToken = process.env.TURSO_AUTH_TOKEN;
    if (!url || !authToken) throw new Error("--remote 需要 TURSO_DATABASE_URL 与 TURSO_AUTH_TOKEN");
    return { url, authToken, label: url.replace(/^libsql:\/\//, "").split(".")[0] + " (remote Turso)" };
  }

  if (process.env.WORDLESS_LOCAL_DB_URL && process.env.WORDLESS_LOCAL_DB_URL !== "file:db/wordless-local.db") {
    return { url: process.env.WORDLESS_LOCAL_DB_URL, authToken: process.env.TURSO_AUTH_TOKEN || undefined, label: process.env.WORDLESS_LOCAL_DB_URL };
  }

  const configuredPath = process.env.LETTER_LINK_DB_PATH || process.env.WORDLESS_LOCAL_DB_PATH || "db/wordless-local.db";
  const absPath = path.isAbsolute(configuredPath) ? configuredPath : path.join(repoRoot, configuredPath);
  return { url: absPath.startsWith("file:") ? configuredPath : `file:${absPath}`, label: absPath };
}

export function openLetterLinkDb(target) {
  const isFile = target.url.startsWith("file:") || target.url === ":memory:";
  const client = createClient({
    url: target.url,
    authToken: isFile ? undefined : target.authToken,
  });

  const exec = async (statements) => {
    if (statements.length === 0) return [];
    const results = await client.batch(
      statements.map((stmt) => ({ sql: stmt.sql, args: stmt.args ?? [] })),
    );
    return results.map((result) => ({
      rows: result.rows.map((row) => ({ ...row })),
      affectedRowCount: Number(result.rowsAffected ?? result.affectedRowCount ?? 0),
    }));
  };

  return {
    client,
    exec,
    close: async () => client.close(),
  };
}
