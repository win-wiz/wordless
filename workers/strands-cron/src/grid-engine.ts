/**
 * Strands 网格引擎的求解器子集（Worker 生成用）。
 *
 * 移植自根目录 src/lib/strands-engine.js，但刻意裁剪：只保留 grid-solver.ts
 * 实际 import 的导出（常量 + cellAt/setCell/defined/pathTouchesOppositeEdges）。
 * 客户端运行时逻辑（evaluateSubmission、updateStrandsStats、buildShareText、
 * getSmoothPath、findPathForWord、isPracticeDate 等）在 Worker 内无引用，未移植；
 * 如需同步请以 src/lib/strands-engine.js 为准。
 */

export const WIDTH = 6;
export const HEIGHT = 8;
export const TOTAL_CELLS = 48;

/** 8 方向 [dr, dc]，顺序与规格 §4.4 一致。 */
export const DIRS: Array<[number, number]> = [
  [-1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
];

export interface StrandsPoint {
  r: number;
  c: number;
}

/**
 * 收窄下标读取结果。仅在调用方已由逻辑（循环边界、长度检查）保证下标界内时使用，
 * 等价于 TS 的非空断言。
 */
export const defined = <T>(value: T | undefined): T => value as T;

/** 读取格子字母（调用方保证 r/c 在界内）。 */
export const cellAt = (grid: string[][], r: number, c: number): string => defined(defined(grid[r])[c]);

/** 写入格子字母（调用方保证 r/c 在界内）。 */
export const setCell = (grid: string[][], r: number, c: number, ch: string): void => {
  defined(grid[r])[c] = ch;
};

/** §3.3 判定辅助：路径是否触达相对两边（c=0 且 c=5，或 r=0 且 r=7）。 */
export function pathTouchesOppositeEdges(path: StrandsPoint[]): boolean {
  let minR = Infinity;
  let maxR = -Infinity;
  let minC = Infinity;
  let maxC = -Infinity;
  for (const p of path) {
    if (p.r < minR) minR = p.r;
    if (p.r > maxR) maxR = p.r;
    if (p.c < minC) minC = p.c;
    if (p.c > maxC) maxC = p.c;
  }
  return (minC === 0 && maxC === WIDTH - 1) || (minR === 0 && maxR === HEIGHT - 1);
}
