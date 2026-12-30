// @ts-nocheck
import path from "node:path";
import { createClient } from "@libsql/client";
import { loadLocalEnv } from "./load-local-env.js";
import { createTursoClient } from "./turso-client.js";

export function resolveLetterLinkDbTarget({ repoRoot = process.cwd(), remote = false } = {}) {
  loadLocalEnv(repoRoot);

  if (remote) {
    const url = process.env.TURSO_DATABASE_URL;
    const authToken = process.env.TURSO_AUTH_TOKEN;
    if (!url || !authToken) throw new Error("--remote 需要 TURSO_DATABASE_URL 与 TURSO_AUTH_TOKEN");
    return { url, authToken, label: url.replace(/^libsql:\/\//, "").split(".")[0] + " (remote Turso)" };
  }

  if (process.env.WORDLESS_LOCAL_DB_URL) {
    return { url: process.env.WORDLESS_LOCAL_DB_URL, authToken: process.env.TURSO_AUTH_TOKEN || undefined, label: process.env.WORDLESS_LOCAL_DB_URL };
  }

  const configuredPath = process.env.LETTER_LINK_DB_PATH || process.env.WORDLESS_LOCAL_DB_PATH || "db/wordless-local.db";
  const absPath = path.isAbsolute(configuredPath) ? configuredPath : path.join(repoRoot, configuredPath);
  return { url: configuredPath.startsWith("file:") ? configuredPath : `file:${absPath}`, label: absPath };
}

function normalizeRows(rows) {
  return (rows ?? []).map((row) => ({ ...row }));
}

export function openLetterLinkDb(target) {
  const isFile = target.url.startsWith("file:") || target.url === ":memory:";
  const isLoopbackHttp = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(target.url);

  // 远端 Turso 走仓库统一的 curl -4 重试管线，避免 Node undici 直连跨洋偶发连接超时打断长任务
  if (!isFile && !isLoopbackHttp) {
    const httpClient = createTursoClient({ databaseUrl: target.url, authToken: target.authToken });
    const exec = async (statements) => {
      if (statements.length === 0) return [];
      const results = await httpClient.batch(statements);
      return results.map((r) => ({ rows: r.rows ?? [], affectedRowCount: Number(r.affectedRowCount ?? 0) }));
    };
    return {
      client: { execute: (stmt) => httpClient.execute(stmt) },
      exec,
      close: async () => httpClient.close(),
    };
  }

  const client = createClient({
    url: target.url,
    authToken: isFile ? undefined : target.authToken,
  });

  const exec = async (statements) => {
    if (statements.length === 0) return [];
    const results = await client.batch(statements.map((stmt) => ({ sql: stmt.sql, args: stmt.args ?? [] })));
    return results.map((result) => ({
      rows: normalizeRows(result.rows),
      affectedRowCount: Number(result.rowsAffected ?? result.affectedRowCount ?? 0),
    }));
  };

  return {
    client,
    exec,
    close: async () => client.close(),
  };
}
