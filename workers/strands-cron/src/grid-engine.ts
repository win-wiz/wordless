/**
 * Strands 游戏纯逻辑引擎（运行时部分）。
 *
 * 移植自根目录 src/lib/strands-engine.js（逐行等价，仅把 JSDoc 类型换成 TS 标注），
 * 供 Worker 内的铺网求解器使用。本模块不依赖 React / DOM / 环境变量。
 */

export const WIDTH = 6;
export const HEIGHT = 8;
export const TOTAL_CELLS = 48;

/** §2.4 提示能量槽上限：充满 3 格可用一次提示。 */
export const HINT_METER_MAX = 3;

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

export interface StrandsFoundWord {
  word: string;
  path: StrandsPoint[];
  isSpangram: boolean;
}

export interface StrandsStats {
  played: number;
  won: number;
  currentStreak: number;
  maxStreak: number;
  perfectGames: number;
  lastPlayedDate?: string;
  lastWonDate?: string;
}

export type StrandsSubmissionKind =
  | 'found'
  | 'alreadyFound'
  | 'spangramNoEdge'
  | 'charged'
  | 'alreadyCounted'
  | 'tooShort'
  | 'notInList';

export interface StrandsSubmissionResult {
  kind: StrandsSubmissionKind;
  canonicalWord?: string;
  isSpangram?: boolean;
  message?: string;
}

/**
 * 收窄下标读取结果。仅在调用方已由逻辑（循环边界、长度检查）保证下标界内时使用，
 * 等价于 TS 的非空断言。
 */
export const defined = <T>(value: T | undefined): T => value as T;

export function pointKey(point: StrandsPoint): string {
  return `${point.r},${point.c}`;
}

/** 练习局日期形如 'practice_<epochMillis>'。 */
export function isPracticeDate(date: string): boolean {
  return date.startsWith('practice_');
}

/** 读取格子字母（调用方保证 r/c 在界内）。 */
export const cellAt = (grid: string[][], r: number, c: number): string => defined(defined(grid[r])[c]);

/** 写入格子字母（调用方保证 r/c 在界内）。 */
export const setCell = (grid: string[][], r: number, c: number, ch: string): void => {
  defined(grid[r])[c] = ch;
};

const fmt = (n: number): number => Number(n.toFixed(2));

/**
 * §3.5 SVG 平滑路径。viewBox 固定 0 0 600 800，格中心 = 格坐标 * 100 + 50。
 * 返回 SVG path d 字符串。
 */
export function getSmoothPath(points: StrandsPoint[]): string {
  if (!points || points.length === 0) return '';
  const coords = points.map((p) => ({ x: p.c * 100 + 50, y: p.r * 100 + 50 }));
  /** 读取第 i 个坐标点（调用方保证 i 在界内）。 */
  const at = (i: number) => defined(coords[i]);
  if (coords.length === 1) {
    return `M ${fmt(at(0).x)} ${fmt(at(0).y)} L ${fmt(at(0).x)} ${fmt(at(0).y)}`;
  }
  if (coords.length === 2) {
    return `M ${fmt(at(0).x)} ${fmt(at(0).y)} L ${fmt(at(1).x)} ${fmt(at(1).y)}`;
  }
  const radius = 0.3;
  let d = `M ${fmt(at(0).x)} ${fmt(at(0).y)}`;
  for (let i = 1; i < coords.length - 1; i++) {
    const prev = at(i - 1);
    const curr = at(i);
    const next = at(i + 1);
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const cross = v1x * v2y - v1y * v2x;
    if (Math.abs(cross) < 0.01) {
      d += ` L ${fmt(curr.x)} ${fmt(curr.y)}`;
    } else {
      const p1 = { x: curr.x - v1x * radius, y: curr.y - v1y * radius };
      const p2 = { x: curr.x + v2x * radius, y: curr.y + v2y * radius };
      d += ` L ${fmt(p1.x)} ${fmt(p1.y)} Q ${fmt(curr.x)} ${fmt(curr.y)}, ${fmt(p2.x)} ${fmt(p2.y)}`;
    }
  }
  const last = at(coords.length - 1);
  d += ` L ${fmt(last.x)} ${fmt(last.y)}`;
  return d;
}

const cellKey = (r: number, c: number): string => `${r},${c}`;

/**
 * §3.4 在网格中回溯找出 word 的一条可行路径。blocked 格子不可通过；
 * 正向失败时对反转串重试。返回首个成功的路径，找不到返回 null。
 */
export function findPathForWord(
  word: string,
  grid: string[][],
  blocked: Set<string>,
): StrandsPoint[] | null {
  const target = word.toUpperCase();
  return search(target) || search([...target].reverse().join(''));

  function search(t: string): StrandsPoint[] | null {
    for (let r = 0; r < HEIGHT; r++) {
      for (let c = 0; c < WIDTH; c++) {
        if (cellAt(grid, r, c) !== t.charAt(0) || blocked.has(cellKey(r, c))) continue;
        const visited = new Set([cellKey(r, c)]);
        const path = [{ r, c }];
        const result = dfs(r, c, 1, t, visited, path);
        if (result) return result;
      }
    }
    return null;
  }

  function dfs(
    r: number,
    c: number,
    index: number,
    t: string,
    visited: Set<string>,
    path: StrandsPoint[],
  ): StrandsPoint[] | null {
    if (index === t.length) return path.map((p) => ({ r: p.r, c: p.c }));
    for (const [dr, dc] of DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= HEIGHT || nc < 0 || nc >= WIDTH) continue;
      const key = cellKey(nr, nc);
      if (visited.has(key) || blocked.has(key)) continue;
      if (cellAt(grid, nr, nc) !== t.charAt(index)) continue;
      visited.add(key);
      path.push({ r: nr, c: nc });
      const result = dfs(nr, nc, index + 1, t, visited, path);
      if (result) return result;
      path.pop();
      visited.delete(key);
    }
    return null;
  }
}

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

/**
 * §3.3 单词校验决策树。
 *
 * ⚠️ 保持不对称：主题词 / spangram 判定接受反转，validWords 充能分支只匹配
 * 正向（规格 §3.3 明确勿修）。
 */
export function evaluateSubmission({
  path,
  grid,
  spangram,
  words,
  validWords,
  foundWords,
  chargedWords,
}: {
  path: StrandsPoint[];
  grid: string[][];
  spangram: string;
  words: string[];
  validWords: string[];
  foundWords: StrandsFoundWord[];
  chargedWords: string[];
}): StrandsSubmissionResult {
  const word = path.map((p) => cellAt(grid, p.r, p.c)).join('');
  const rev = [...word].reverse().join('');

  const isThemeWord = words.includes(word) || words.includes(rev);
  const actualSpangram = spangram === word || spangram === rev;
  const canonicalWord = actualSpangram
    ? spangram
    : words.includes(rev) && !words.includes(word)
      ? rev
      : word;
  const isAlreadyFound = foundWords.some((fw) => fw.word === canonicalWord);
  const isSpangramValid = actualSpangram ? pathTouchesOppositeEdges(path) : false;

  if ((isThemeWord || (actualSpangram && isSpangramValid)) && !isAlreadyFound) {
    return { kind: 'found', canonicalWord, isSpangram: actualSpangram };
  }
  if (isAlreadyFound) {
    return { kind: 'alreadyFound', canonicalWord, message: 'Already found' };
  }
  if (actualSpangram && !isSpangramValid) {
    return { kind: 'spangramNoEdge', canonicalWord: spangram, message: 'Spangram must touch opposite edges' };
  }
  if (!actualSpangram && validWords.includes(word)) {
    if (chargedWords.includes(word)) {
      return { kind: 'alreadyCounted', message: 'Already counted' };
    }
    return { kind: 'charged', canonicalWord: word, message: 'Good word!' };
  }
  if (word.length < 4) {
    return { kind: 'tooShort', message: 'Too short' };
  }
  return { kind: 'notInList', message: 'Not in word list' };
}

/** date 'YYYY-MM-DD' → UTC 毫秒时间戳 */
const utcDay = (date: string): number =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));

/**
 * §2.4 长期统计更新。practice_ 前缀与同日均直接返回原 stats；
 * 连胜按 lastWonDate 的 UTC 日期差恰好 1 天计算。
 */
export function updateStrandsStats(
  stats: StrandsStats,
  date: string,
  isWon: boolean,
  hintsUsed: number,
): StrandsStats {
  if (isPracticeDate(date)) return stats;
  if (stats.lastPlayedDate === date) return stats;

  stats.played += 1;
  stats.lastPlayedDate = date;

  if (isWon) {
    stats.won += 1;
    if (hintsUsed === 0) stats.perfectGames += 1;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const prev = stats.lastWonDate ? utcDay(stats.lastWonDate) : null;
    const cur = utcDay(date);
    if (prev !== null && (cur - prev) / DAY_MS === 1) {
      stats.currentStreak += 1;
    } else {
      stats.currentStreak = 1;
    }
    stats.maxStreak = Math.max(stats.maxStreak, stats.currentStreak);
    stats.lastWonDate = date;
  } else {
    stats.currentStreak = 0;
  }
  return stats;
}

/** §3.7 分享文案。emoji 行为硬编码占位（规格明确勿动态映射）。 */
export function buildShareText({
  theme,
  hintsUsed,
  isPractice,
  url,
}: {
  theme: string;
  hintsUsed: number;
  isPractice: boolean;
  url: string;
}): string {
  const hints = hintsUsed === 0 ? 'None' : String(hintsUsed);
  return `Strands${isPractice ? ' (Practice)' : ''}\n${theme}\nHints used: ${hints}\n💡💡🔵🟡🔵\nPlay at: ${url}`;
}
