"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Shuffle } from "lucide-react";
import { enterNode, letterNodeId, pathToWord } from "@/lib/letter-link/engine";
import type { LetterLinkLevel } from "@/types/letter-link";
import { cn } from "@/lib/utils";

type LetterWheelProps = {
  level: LetterLinkLevel;
  disabled: boolean;
  hintPickingLetter?: boolean;
  onLetterPick?: (letter: string) => void;
  onCancelLetterHint?: () => void;
  onSubmit: (path: string[]) => void;
};

export function LetterWheel({ level, disabled, hintPickingLetter = false, onLetterPick, onCancelLetterHint, onSubmit }: LetterWheelProps) {
  const [path, setPath] = useState<string[]>([]);
  const [order, setOrder] = useState(() => level.letters.map((_, index) => index));
  const pathRef = useRef<string[]>([]);
  const activePointer = useRef<number | null>(null);
  const captureElement = useRef<HTMLElement | null>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);
  const didDrag = useRef(false);

  useEffect(() => {
    pathRef.current = [];
    setPath([]);
    setOrder(level.letters.map((_, index) => index));
    activePointer.current = null;
  }, [level]);

  const positions = useMemo(() => order.map((nodeIndex, positionIndex) => {
    const angle = -Math.PI / 2 + (positionIndex * Math.PI * 2) / order.length;
    return {
      nodeIndex,
      x: 50 + Math.cos(angle) * 37,
      y: 50 + Math.sin(angle) * 37,
    };
  }), [order]);

  const selectedPoints = path.map((nodeId) => {
    const nodeIndex = Number(nodeId.replace("letter-", ""));
    return positions.find((position) => position.nodeIndex === nodeIndex);
  }).filter((position): position is NonNullable<typeof position> => Boolean(position));

  function updatePath(nextPath: string[]) {
    pathRef.current = nextPath;
    setPath(nextPath);
  }

  function addNode(nodeId: string) {
    if (disabled) return;
    updatePath(enterNode(pathRef.current, nodeId));
  }

  function cancelPath() {
    activePointer.current = null;
    captureElement.current = null;
    updatePath([]);
  }

  function submitPath() {
    if (disabled || pathRef.current.length === 0) return;
    onSubmit(pathRef.current);
    updatePath([]);
  }

  useEffect(() => {
    if (!hintPickingLetter) return;
    pathRef.current = [];
    setPath([]);
    activePointer.current = null;
    captureElement.current = null;
  }, [hintPickingLetter]);

  function handlePointerDown(event: React.PointerEvent<HTMLButtonElement>, nodeId: string) {
    if (disabled || hintPickingLetter || !event.isPrimary || event.button !== 0 || activePointer.current !== null) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointer.current = event.pointerId;
    captureElement.current = event.currentTarget;
    didDrag.current = false;
    addNode(nodeId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (activePointer.current !== event.pointerId) return;
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const node = element?.closest<HTMLElement>("[data-letter-node-id]");
    if (!node || !wheelRef.current?.contains(node)) return;
    const nodeId = node.dataset.letterNodeId;
    if (nodeId && pathRef.current.at(-1) !== nodeId) {
      didDrag.current = true;
      addNode(nodeId);
    }
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (activePointer.current !== event.pointerId) return;
    const captured = captureElement.current;
    activePointer.current = null;
    captureElement.current = null;
    if (captured?.hasPointerCapture(event.pointerId)) captured.releasePointerCapture(event.pointerId);
    if (didDrag.current) {
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 0);
      submitPath();
    }
  }

  function shuffleLetters() {
    cancelPath();
    setOrder((current) => {
      const next = [...current];
      for (let index = next.length - 1; index > 0; index -= 1) {
        const target = Math.floor(Math.random() * (index + 1));
        [next[index], next[target]] = [next[target]!, next[index]!];
      }
      return next;
    });
  }

  const maxNodeSize = order.length >= 14 ? 52 : order.length >= 11 ? 56 : 64;
  const nodeDiameterPercent = 2 * 37 * Math.sin(Math.PI / Math.max(order.length, 1)) * 0.86;
  const nodeSize = `min(${maxNodeSize}px, ${nodeDiameterPercent.toFixed(2)}%)`;

  return (
    <div className="flex w-full flex-1 flex-col">
      <div className="flex w-full flex-1 items-center">
        <div
          ref={wheelRef}
          className="relative aspect-square w-full touch-none select-none"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={(event) => {
            if (activePointer.current === event.pointerId) cancelPath();
          }}
          onLostPointerCapture={(event) => {
            if (activePointer.current === event.pointerId) cancelPath();
          }}
          onKeyDown={(event) => {
            if (hintPickingLetter) {
              if (event.key === "Escape") {
                event.preventDefault();
                onCancelLetterHint?.();
              }
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              submitPath();
            } else if (event.key === "Backspace") {
              event.preventDefault();
              updatePath(pathRef.current.slice(0, -1));
            } else if (event.key === "Escape") {
              event.preventDefault();
              cancelPath();
            }
          }}
          aria-label="Letter wheel"
        >
          <div className="absolute inset-[10%] rounded-full bg-[#f7f4ef]" />
          <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="37" fill="none" stroke="#e5dfd5" strokeWidth="0.45" />
            <polyline
              points={selectedPoints.map((point) => `${point.x},${point.y}`).join(" ")}
              fill="none"
              stroke="#8b5cf6"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={path.length > 1 ? 0.8 : 0}
            />
          </svg>
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center" aria-live="polite" aria-atomic="true">
            {path.length ? (
              <span className="flex max-w-[62%] items-center justify-center rounded-full bg-white px-4 py-2 text-center text-lg font-bold leading-tight tracking-[0.12em] text-stone-900 shadow-[0_2px_8px_rgba(28,25,23,0.08)] ring-1 ring-stone-200 sm:text-xl">
                {pathToWord(level, path)}
              </span>
            ) : (
              <span className="text-xs font-medium tracking-wide text-stone-600">Drag or tap</span>
            )}
          </div>
          {positions.map((position) => {
            const nodeId = letterNodeId(position.nodeIndex);
            const letter = level.letters[position.nodeIndex]!;
            const selected = path.includes(nodeId);
            return (
              <button
                key={nodeId}
                type="button"
                data-letter-node-id={nodeId}
                disabled={disabled}
                aria-label={`Letter ${letter}, node ${position.nodeIndex + 1}`}
                aria-pressed={selected}
                onPointerDown={(event) => handlePointerDown(event, nodeId)}
                onClick={() => {
                  if (hintPickingLetter) {
                    onLetterPick?.(letter);
                    return;
                  }
                  if (suppressClick.current) return;
                  addNode(nodeId);
                }}
                className={cn(
                  "absolute z-30 flex touch-none -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border font-bold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200",
                  order.length >= 14
                    ? "text-lg sm:text-2xl"
                    : order.length >= 11
                      ? "text-xl sm:text-2xl"
                      : "text-xl sm:text-3xl",
                  selected
                    ? "border-violet-600 bg-violet-600 text-white shadow-[0_3px_0_#5b21b6]"
                    : "border-stone-200 bg-white text-stone-800 shadow-[0_3px_0_#e7e2da] hover:border-violet-300 hover:bg-violet-50/50 disabled:opacity-60",
                )}
                style={{ left: `${position.x}%`, top: `${position.y}%`, width: nodeSize, height: nodeSize }}
              >
                {level.letters[position.nodeIndex]}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-2 flex w-full gap-2">
        <button
          type="button"
          onClick={shuffleLetters}
          disabled={disabled}
          className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 text-[13px] font-semibold text-stone-700 transition-colors hover:border-violet-200 hover:bg-violet-50/50 hover:text-violet-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 disabled:opacity-50 motion-reduce:transition-none"
        >
          <Shuffle className="h-3.5 w-3.5" /> Shuffle
        </button>
        <button
          type="button"
          onClick={submitPath}
          disabled={disabled || path.length === 0}
          className={cn(
            "h-11 flex-[1.45] rounded-xl px-4 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 motion-reduce:transition-none",
            path.length > 0 && !disabled
              ? "bg-violet-600 text-white shadow-[0_2px_0_#5b21b6] hover:bg-violet-700"
              : "cursor-not-allowed bg-stone-100 text-stone-400 ring-1 ring-inset ring-stone-200",
          )}
        >
          Submit word
        </button>
      </div>
    </div>
  );
}
