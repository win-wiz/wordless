"use client";

import { useCallback } from "react";

import { getLinePath, pointKey } from "@/lib/word-search-engine";
import { cn } from "@/lib/utils";
import type { FoundWordSearchWord, WordSearchPoint } from "@/types/word-search";

const BOARD_BG = "#45215f";
const RING_OUTER_WIDTH = 92;
const RING_INNER_WIDTH = 64;

/**
 * 描边胶囊：外圈亮色描边，内圈用棋盘底色盖出圆环；
 * 字母层在 SVG 之上不受影响。animate 时外圈带绘制动画。
 */
function RingPath({
  d,
  color,
  animate = false,
}: {
  d: string;
  color: string;
  animate?: boolean;
}) {
  return (
    <g>
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={RING_OUTER_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.9}
        {...(animate
          ? {
              pathLength: 1,
              strokeDasharray: 1,
              className: "animate-path-draw",
            }
          : {})}
      />
      <path
        d={d}
        fill="none"
        stroke={BOARD_BG}
        strokeWidth={RING_INNER_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

type WordSearchGridProps = {
  rows: string[][];
  gridSize: number;
  foundWords: FoundWordSearchWord[];
  currentPath: WordSearchPoint[];
  errorPath: WordSearchPoint[];
  hintCell: WordSearchPoint | null;
  onCellPointerDown: (r: number, c: number) => void;
  onCellKeyDown: (
    event: React.KeyboardEvent<HTMLDivElement>,
    r: number,
    c: number,
  ) => void;
  onPointerMove: (event: {
    clientX: number;
    clientY: number;
    buttons: number;
  }) => void;
};

function fontSizeClassFor(gridSize: number): string {
  if (gridSize <= 10) {
    return "text-lg sm:text-xl md:text-2xl";
  }
  if (gridSize <= 12) {
    return "text-base sm:text-lg md:text-xl";
  }
  return "text-sm sm:text-base md:text-lg";
}

export default function WordSearchGrid({
  rows,
  gridSize,
  foundWords,
  currentPath,
  errorPath,
  hintCell,
  onCellPointerDown,
  onCellKeyDown,
  onPointerMove,
}: WordSearchGridProps) {
  const currentSet = new Set(currentPath.map(pointKey));
  const errorSet = new Set(errorPath.map(pointKey));
  const hintKey = hintCell ? pointKey(hintCell) : null;
  const viewBox = gridSize * 100;

  const handleCellPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>, r: number, c: number) => {
      // 释放指针捕获，否则后续 pointer 事件不会派发到其它格子元素
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // 某些浏览器在未捕获时抛出，忽略
      }
      event.preventDefault();
      onCellPointerDown(r, c);
    },
    [onCellPointerDown],
  );

  const handleContainerPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerMove(event);
    },
    [onPointerMove],
  );

  return (
    <div className="w-full max-w-[560px] rounded-[28px] border border-[#d9c9e8] bg-[#45215f] p-3 shadow-[0_18px_45px_rgba(76,29,110,0.16)] sm:p-4">
      <div
        className="relative aspect-square w-full touch-none select-none"
        role="grid"
        aria-label="Word Search grid"
        onPointerMove={handleContainerPointerMove}
      >
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${viewBox} ${viewBox}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {foundWords.map((fw) => (
            <RingPath
              key={fw.word}
              d={getLinePath(fw.path)}
              color="#c4b5fd"
              animate
            />
          ))}
          {currentPath.length > 0 && errorPath.length === 0 ? (
            <RingPath d={getLinePath(currentPath)} color="#fde047" />
          ) : null}
          {errorPath.length > 0 ? (
            <RingPath d={getLinePath(errorPath)} color="#f87171" />
          ) : null}
        </svg>

        <div
          className="absolute inset-0 grid"
          style={{
            gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${gridSize}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: gridSize }, (_, r) =>
            Array.from({ length: gridSize }, (_, c) => {
              const key = `${r},${c}`;
              const letter = rows[r]?.[c] ?? "";
              const isError = errorSet.has(key);
              const isHint = hintKey === key;
              const isCurrent = currentSet.has(key);

              return (
                <div
                  key={key}
                  data-word-search-cell="true"
                  data-row={r}
                  data-col={c}
                  onPointerDown={(event) => handleCellPointerDown(event, r, c)}
                  onKeyDown={(event) => onCellKeyDown(event, r, c)}
                  role="gridcell"
                  tabIndex={0}
                  aria-label={`${letter}, row ${r + 1}, column ${c + 1}`}
                  aria-selected={isCurrent}
                  className={cn(
                    "flex cursor-pointer items-center justify-center rounded-full font-bold uppercase transition-colors duration-150",
                    fontSizeClassFor(gridSize),
                    isError
                      ? "text-red-200"
                      : isHint
                        ? "text-amber-200 ring-2 ring-amber-300/80"
                        : isCurrent
                          ? "text-yellow-100"
                          : "text-white hover:bg-white/10",
                  )}
                >
                  {letter}
                </div>
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
