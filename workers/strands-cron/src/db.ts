/**
 * Turso pipeline → generator 鸭子类型 db 接口的适配器。
 *
 * execute({sql, args}) → callPipeline 单语句 → { rows }。
 * callPipeline 以依赖注入传入（定义在 index.ts），避免 db.ts ↔ index.ts 循环依赖。
 */

import type { StrandsDb } from "./generator";

export type Row = Record<string, string | number | null>;

export type CallPipelineFn = (statements: Array<{ sql: string; args?: unknown[] }>) => Promise<Row[][]>;

export function createTursoDb(callPipeline: CallPipelineFn): StrandsDb {
  return {
    async execute(stmt: { sql: string; args?: unknown[] }) {
      const [rows] = await callPipeline([{ sql: stmt.sql, args: stmt.args }]);
      return { rows };
    },
  };
}
