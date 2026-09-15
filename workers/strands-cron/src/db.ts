/**
 * Turso pipeline → generator 鸭子类型 db 接口的适配器。
 *
 * execute({sql, args}) → callPipeline 单语句 → { rows }。
 * callPipeline 由 index.ts 导出（函数声明提升，模块循环引用安全）。
 */

import { callPipeline } from "./index";
import type { Env } from "./index";
import type { StrandsDb } from "./generator";

export function createTursoDb(env: Env): StrandsDb {
  return {
    async execute(stmt: { sql: string; args?: unknown[] }) {
      const [rows] = await callPipeline(env, [{ sql: stmt.sql, args: stmt.args }]);
      return { rows };
    },
  };
}
