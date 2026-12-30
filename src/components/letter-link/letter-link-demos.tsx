"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Lightbulb, MousePointer2, Pause, Play, RotateCcw, Star, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";

const STAGE_WIDTH = 256;
const STAGE_HEIGHT = 248;

type FrameMeta = {
  duration: number;
  caption: string;
};

type PointerState = {
  x: number;
  y: number;
  down?: boolean;
  hidden?: boolean;
};

const CONTROL_BUTTON_CLASS =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-stone-200 bg-white text-stone-600 transition-colors hover:border-violet-200 hover:text-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300";

function DemoPlayer({
  demoId,
  frames,
  title,
  srSummary,
  renderStage,
}: {
  demoId: string;
  frames: FrameMeta[];
  title: string;
  srSummary: string;
  renderStage: (step: number) => React.ReactNode;
}) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [inView, setInView] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const duration = frames[step]!.duration;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(Boolean(entry?.isIntersecting)),
      { threshold: 0.15 },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) {
      setStep(frames.length - 1);
      setPlaying(false);
    } else {
      setPlaying(true);
    }

    function handleMotionChange(event: MediaQueryListEvent) {
      if (event.matches) {
        setStep(frames.length - 1);
        setPlaying(false);
      }
    }

    media.addEventListener("change", handleMotionChange);
    return () => media.removeEventListener("change", handleMotionChange);
  }, [frames.length]);

  useEffect(() => {
    if (!playing || !inView) return;
    const timer = window.setTimeout(() => {
      setStep((current) => (current + 1) % frames.length);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [playing, inView, step, duration, frames.length]);

  return (
    <div
      ref={containerRef}
      data-demo-card={demoId}
      data-step-index={step}
      data-step-count={frames.length}
      className="flex flex-col rounded-3xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5"
    >
      <h3 className="mb-2 text-center text-base font-semibold text-stone-800">{title}</h3>
      <p className="sr-only">{srSummary}</p>

      <div className="flex w-full justify-center overflow-hidden" aria-hidden="true">
        <div className="relative shrink-0" style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}>
          {renderStage(step)}
        </div>
      </div>

      <div className="mt-1 flex min-h-6 items-center justify-center text-center text-xs font-semibold text-violet-700">
        {frames[step]!.caption}
      </div>

      <div className="mt-2 flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => setPlaying((current) => !current)}
          aria-label={playing ? `Pause ${title}` : `Play ${title}`}
          className={CONTROL_BUTTON_CLASS}
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>

        <div className="flex items-center justify-center" role="group" aria-label={`${title} steps`}>
          {frames.map((frame, index) => (
            <button
              key={`${frame.caption}-${index}`}
              type="button"
              onClick={() => {
                setStep(index);
                setPlaying(false);
              }}
              aria-label={`Show step ${index + 1}: ${frame.caption}`}
              aria-current={step === index ? "step" : undefined}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-1"
            >
              <span
                className={cn(
                  "block h-1.5 rounded-full transition-all motion-reduce:transition-none",
                  step === index ? "w-4 bg-violet-600" : "w-2 bg-stone-300 hover:bg-stone-400",
                )}
              />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setStep(0);
            setPlaying(true);
          }}
          aria-label={`Replay ${title}`}
          className={CONTROL_BUTTON_CLASS}
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

function DemoPointer({ pointer }: { pointer: PointerState }) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute z-30 transition-all duration-300 ease-out motion-reduce:transition-none",
        pointer.hidden ? "opacity-0" : "opacity-100",
      )}
      style={{ left: pointer.x, top: pointer.y }}
    >
      <span
        className={cn(
          "absolute -left-[11px] -top-[11px] block h-7 w-7 rounded-full bg-violet-500/25 transition-transform duration-200 motion-reduce:transition-none",
          pointer.down ? "scale-75 bg-violet-500/35" : "scale-100",
        )}
      />
      <MousePointer2 className="relative block h-5 w-5 fill-white text-stone-800 drop-shadow-sm" />
    </div>
  );
}

function WheelLetters({
  letters,
  path,
  positions,
  cx,
  cy,
  radius,
  size = 32,
  textClass = "text-sm",
  highlightIndex,
}: {
  letters: string[];
  path: number[];
  positions: Array<{ x: number; y: number }>;
  cx: number;
  cy: number;
  radius: number;
  size?: number;
  textClass?: string;
  highlightIndex?: number;
}) {
  const points = path.map((index) => `${positions[index]!.x},${positions[index]!.y}`).join(" ");
  const currentWord = path.map((index) => letters[index]).join("");
  const bgRadius = radius + 15;

  return (
    <>
      <div className="pointer-events-none absolute rounded-full bg-[#f7f4ef]" style={{ left: cx - bgRadius, top: cy - bgRadius, width: bgRadius * 2, height: bgRadius * 2 }} />
      <svg className="pointer-events-none absolute inset-0 z-10" width={STAGE_WIDTH} height={STAGE_HEIGHT} viewBox={`0 0 ${STAGE_WIDTH} ${STAGE_HEIGHT}`}>
        <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#e5dfd5" strokeWidth="1" />
        {path.length > 1 && (
          <polyline
            points={points}
            fill="none"
            stroke="#8b5cf6"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.85"
          />
        )}
      </svg>

      <div className="pointer-events-none absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center" style={{ left: cx, top: cy }}>
        {currentWord && (
          <span className="rounded-full bg-white px-2 py-0.5 text-[12px] font-bold tracking-wider text-stone-900 shadow-sm ring-1 ring-stone-200">
            {currentWord}
          </span>
        )}
      </div>

      {positions.map((pos, index) => {
        const selected = path.includes(index);
        const highlighted = highlightIndex === index;
        return (
          <div
            key={`${index}-${letters[index]}`}
            className={cn(
              "absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border font-bold transition-all duration-200 motion-reduce:transition-none",
              textClass,
              selected
                ? "border-violet-600 bg-violet-600 text-white shadow-[0_2px_0_#5b21b6]"
                : highlighted
                  ? "border-violet-500 bg-violet-50 text-violet-800 ring-4 ring-violet-200"
                  : "border-stone-200 bg-white text-stone-800 shadow-[0_2px_0_#e7e2da]",
            )}
            style={{ left: pos.x, top: pos.y, width: size, height: size }}
          >
            {letters[index]}
          </div>
        );
      })}
    </>
  );
}

function circlePositions(count: number, cx: number, cy: number, radius: number) {
  return Array.from({ length: count }, (_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
    return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
  });
}

function GridCells({
  cells,
  revealedKeys,
  solvedKeys,
  left,
  top,
  cell = 28,
  gap = 4,
  textClass = "text-xs",
}: {
  cells: Array<{ key: string; letter: string }>;
  revealedKeys: string[];
  solvedKeys: string[];
  left: number;
  top: number;
  cell?: number;
  gap?: number;
  textClass?: string;
}) {
  const revealed = new Set(revealedKeys);
  const solved = new Set(solvedKeys);
  const colStep = cell + gap;

  return (
    <>
      {cells.map((item) => {
        const [row, column] = item.key.split(":").map(Number);
        const isSolved = solved.has(item.key);
        const isRevealed = revealed.has(item.key);
        return (
          <div
            key={item.key}
            className={cn(
              "absolute flex items-center justify-center rounded-md border font-bold transition-all duration-300 motion-reduce:transition-none",
              textClass,
              isSolved
                ? "border-emerald-600 bg-emerald-500 text-white shadow-[0_2px_0_#047857]"
                : isRevealed
                  ? "border-amber-300 bg-amber-100 text-amber-900"
                  : "border-[#e5e0d8] bg-[#f6f3ee]",
            )}
            style={{
              left: left + column! * colStep,
              top: top + row! * colStep,
              width: cell,
              height: cell,
            }}
          >
            {(isSolved || isRevealed) ? item.letter : ""}
          </div>
        );
      })}
    </>
  );
}

const CROSS_CELLS = [
  { key: "0:0", letter: "P" },
  { key: "0:1", letter: "L" },
  { key: "0:2", letter: "A" },
  { key: "0:3", letter: "T" },
  { key: "0:4", letter: "E" },
  { key: "1:3", letter: "E" },
  { key: "2:3", letter: "A" },
];

const PLATE_CELLS = CROSS_CELLS.slice(0, 5).map((item) => item.key);

const CONNECT_LETTERS = ["P", "L", "A", "N", "T", "E"];
const CONNECT_POS = circlePositions(6, 128, 146, 52);

function ConnectDemo() {
  const frames: FrameMeta[] = [
    { duration: 900, caption: "Press and drag from P" },
    { duration: 700, caption: "Drag to L — nodes connect" },
    { duration: 700, caption: "Keep connecting to A" },
    { duration: 850, caption: "Oops — picked N" },
    { duration: 1100, caption: "Drag back to A to undo N" },
    { duration: 700, caption: "Connect T instead" },
    { duration: 950, caption: "Release on E to submit" },
    { duration: 2300, caption: "PLATE locks into the board!" },
  ];

  const paths = [
    [0],
    [0, 1],
    [0, 1, 2],
    [0, 1, 2, 3],
    [0, 1, 2],
    [0, 1, 2, 4],
    [0, 1, 2, 4, 5],
    [],
  ];
  const cursorNodes = [0, 1, 2, 3, 2, 4, 5, 5];

  return (
    <DemoPlayer
      demoId="connect"
      frames={frames}
      title="Connect, undo & release"
      srSummary="Demo: drag from P to L to A, accidentally drag to N, drag back to A to undo N, then drag to T and E and release to fill PLATE on the board."
      renderStage={(step) => {
        const submitted = step === 7;
        const path = paths[step]!;
        const cursor = CONNECT_POS[cursorNodes[step]!]!;
        return (
          <>
            <div className="absolute left-1/2 top-1 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-stone-50 px-2.5 py-0.5 text-[10px] font-semibold text-stone-600 ring-1 ring-stone-200">
              {submitted ? (
                <span className="inline-flex items-center gap-1 text-emerald-700"><Check className="h-3 w-3" /> 1/1 found · Complete</span>
              ) : (
                <span>0/1 found</span>
              )}
            </div>

            <GridCells
              cells={["P", "L", "A", "T", "E"].map((letter, index) => ({ key: `0:${index}`, letter }))}
              revealedKeys={submitted ? PLATE_CELLS : []}
              solvedKeys={submitted ? PLATE_CELLS : []}
              left={45}
              top={26}
              cell={30}
              gap={4}
              textClass="text-xs"
            />

            <WheelLetters
              letters={CONNECT_LETTERS}
              path={path}
              positions={CONNECT_POS}
              cx={128}
              cy={146}
              radius={52}
            />

            {!submitted && <DemoPointer pointer={{ x: cursor.x, y: cursor.y, down: true }} />}
          </>
        );
      }}
    />
  );
}

const BONUS_LETTERS = ["T", "E", "A", "P", "L", "N"];
const BONUS_POS = circlePositions(6, 128, 148, 52);

function BonusDemo() {
  const frames: FrameMeta[] = [
    { duration: 700, caption: "Spell a word off the grid" },
    { duration: 700, caption: "Connect T → E → A" },
    { duration: 1400, caption: "TEA counts as a bonus word" },
    { duration: 1100, caption: "Target progress is unchanged" },
    { duration: 700, caption: "Spell the same bonus again…" },
    { duration: 2300, caption: "Bonus words never count twice" },
  ];

  const paths = [[0], [0, 1, 2], [], [], [0, 1, 2], []];

  return (
    <DemoPlayer
      demoId="bonus"
      frames={frames}
      title="Bonus words & no double-counting"
      srSummary="Demo: spelling TEA, which is not a target on the grid, raises the bonus counter from 0 to 1 while target progress stays 0/1. Spelling TEA a second time leaves the bonus count at 1."
      renderStage={(step) => {
        const path = paths[step]!;
        const bonusCount = step >= 2 ? 1 : 0;
        const showBonusToast = step === 2 || step === 3;
        const showDupToast = step === 5;
        const cursor = BONUS_POS[path.at(-1) ?? 0]!;

        return (
          <>
            <div className="absolute left-3 top-1 inline-flex items-center gap-1 rounded-full bg-stone-50 px-2 py-0.5 text-[10px] font-semibold text-stone-600 ring-1 ring-stone-200">
              0/1 target
            </div>
            <div
              className={cn(
                "absolute right-3 top-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold transition-all duration-300 motion-reduce:transition-none",
                step === 2 ? "bg-amber-100 text-amber-900 ring-2 ring-amber-300" : "bg-amber-50 text-amber-900 ring-1 ring-amber-200",
              )}
            >
              <Trophy className="h-3 w-3 text-amber-500" /> {bonusCount} bonus
            </div>

            <GridCells
              cells={["P", "L", "A", "T", "E"].map((letter, index) => ({ key: `0:${index}`, letter }))}
              revealedKeys={[]}
              solvedKeys={[]}
              left={55}
              top={28}
              cell={26}
              gap={4}
              textClass="text-[11px]"
            />

            {(showBonusToast || showDupToast) && (
              <div className="absolute left-1/2 top-[60px] z-20 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-violet-100 px-2.5 py-0.5 text-[10px] font-bold text-violet-800 ring-1 ring-violet-200">
                {showBonusToast ? <><Check className="h-3 w-3" /> +1 bonus · grid unchanged</> : "Already counted · bonus stays 1"}
              </div>
            )}

            <WheelLetters letters={BONUS_LETTERS} path={path} positions={BONUS_POS} cx={128} cy={148} radius={52} />

            {path.length > 0 && <DemoPointer pointer={{ x: cursor.x, y: cursor.y, down: true }} />}
          </>
        );
      }}
    />
  );
}

type TokenStatus = "idle" | "active" | "done";

const CROSS_STEPS: Array<{
  found: number;
  score: number;
  delta: number;
  solved: string[];
  caption: string;
  plate: TokenStatus;
  tea: TokenStatus;
}> = [
  { found: 0, score: 0, delta: 0, solved: [], caption: "Two crossing target words", plate: "idle", tea: "idle" },
  { found: 0, score: 0, delta: 0, solved: [], caption: "Spell PLATE from the wheel", plate: "active", tea: "idle" },
  { found: 1, score: 50, delta: 50, solved: PLATE_CELLS, caption: "5 new spaces = +50 points", plate: "done", tea: "idle" },
  { found: 1, score: 50, delta: 0, solved: PLATE_CELLS, caption: "Spell TEA (crosses at T)", plate: "done", tea: "active" },
  { found: 2, score: 70, delta: 20, solved: CROSS_CELLS.map((c) => c.key), caption: "Only 2 new spaces score (+20)", plate: "done", tea: "done" },
  { found: 2, score: 70, delta: 0, solved: CROSS_CELLS.map((c) => c.key), caption: "All target words found!", plate: "done", tea: "done" },
];

function CrosswordDemo() {
  const frames: FrameMeta[] = CROSS_STEPS.map((item, index) => ({
    duration: index === 5 ? 2300 : index === 0 ? 800 : 1450,
    caption: item.caption,
  }));

  return (
    <DemoPlayer
      demoId="crossword"
      frames={frames}
      title="Crossings, scoring & winning"
      srSummary="Demo: solving PLATE turns 5 new cells green for 50 points. Solving the crossing word TEA reuses the shared T without scoring it again, adding only 20 points for the 2 new cells for a total of 70. Finding all target words completes the puzzle."
      renderStage={(step) => {
        const item = CROSS_STEPS[step]!;
        const complete = step === 5;

        return (
          <>
            <div className="absolute left-4 top-2 inline-flex items-center gap-1 rounded-full bg-stone-50 px-2 py-0.5 text-[10px] font-semibold text-stone-600 ring-1 ring-stone-200">
              {complete ? <span className="inline-flex items-center gap-0.5 text-emerald-700"><Check className="h-3 w-3" /> Complete</span> : `${item.found}/2 found`}
            </div>
            <div className="absolute right-4 top-2 inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700 ring-1 ring-violet-100">
              <Star className="h-3 w-3 fill-violet-400 text-violet-500" /> {item.score}
              {item.delta > 0 && (
                <span className="ml-0.5 rounded bg-emerald-100 px-1 text-[9px] font-bold text-emerald-700">+{item.delta}</span>
              )}
            </div>

            <GridCells
              cells={CROSS_CELLS}
              revealedKeys={item.solved}
              solvedKeys={item.solved}
              left={50}
              top={42}
              cell={28}
              gap={4}
              textClass="text-xs"
            />

            <div className="absolute left-0 right-0 top-[150px] flex items-center justify-center gap-3">
              <WordToken label="PLATE" status={item.plate} />
              <span className="text-[10px] font-bold text-stone-300">+</span>
              <WordToken label="TEA" status={item.tea} />
            </div>

            {complete ? (
              <div className="absolute left-1/2 top-[196px] flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500 px-3 py-1 text-[11px] font-bold text-white shadow-sm">
                <Check className="h-3.5 w-3.5" /> Puzzle complete!
              </div>
            ) : (
              <div className="absolute left-0 right-0 top-[198px] text-center text-[10px] font-medium text-stone-500">
                Find all target words to turn them green
              </div>
            )}
          </>
        );
      }}
    />
  );
}

function WordToken({ label, status }: { label: string; status: TokenStatus }) {
  return (
    <span
      className={cn(
        "inline-flex h-9 items-center gap-1 rounded-xl border px-3 text-xs font-bold tracking-wider transition-all duration-300 motion-reduce:transition-none",
        status === "done"
          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
          : status === "active"
            ? "border-violet-600 bg-violet-600 text-white shadow-sm"
            : "border-stone-200 bg-stone-50 text-stone-500",
      )}
    >
      {label}
      {status === "done" && <Check className="h-3.5 w-3.5" />}
    </span>
  );
}

const HINT_LETTERS = ["P", "L", "A", "T", "E", "N"];
const HINT_WHEEL_CY = 192;
const HINT_WHEEL_RADIUS = 34;
const HINT_POS = circlePositions(6, 128, HINT_WHEEL_CY, HINT_WHEEL_RADIUS);
const HINT_STEPS = [
  { revealed: [] as string[], hintsLeft: 3, letterMode: false, pickLetter: false, caption: "3 free hints per puzzle" },
  { revealed: ["0:1"], hintsLeft: 2, letterMode: false, pickLetter: false, caption: "Hint: 1 random space" },
  { revealed: ["0:1"], hintsLeft: 2, letterMode: true, pickLetter: false, caption: "Pick a letter on the wheel" },
  { revealed: ["0:1", "0:2", "2:3"], hintsLeft: 1, letterMode: false, pickLetter: true, caption: "Reveals all hidden A spaces" },
  { revealed: ["0:1", "0:2", "2:3", "1:3"], hintsLeft: 0, letterMode: false, pickLetter: false, caption: "0 left — buttons switch off" },
  { revealed: ["0:1", "0:2", "2:3", "1:3"], hintsLeft: 0, letterMode: false, pickLetter: false, caption: "Amber ≠ green — spell to win" },
];

function HintsDemo() {
  const frames: FrameMeta[] = HINT_STEPS.map((item, index) => ({
    duration: index === 5 ? 2400 : index === 2 ? 1100 : 1500,
    caption: item.caption,
  }));

  return (
    <DemoPlayer
      demoId="hints"
      frames={frames}
      title="Two hints, one shared 3-hint pool"
      srSummary="Demo: pressing Hint reveals one random space and drops hints from 3 to 2. Pressing Letter then picking A reveals all hidden A spaces and drops hints to 1. A third Hint drops hints to 0 and disables both buttons. Hinted cells turn amber rather than green, and target progress stays 0/2 until words are spelled."
      renderStage={(step) => {
        const item = HINT_STEPS[step]!;
        const exhausted = item.hintsLeft === 0;
        const hintActive = step === 1 || step === 4;

        let pointer: PointerState = { x: 0, y: 0, hidden: true };
        if (step === 1) pointer = { x: 72, y: 115, down: hintActive };
        else if (step === 2) pointer = { x: 184, y: 115, down: true };
        else if (step === 3) pointer = { x: HINT_POS[2]!.x, y: HINT_POS[2]!.y, down: true };
        else if (step === 4) pointer = { x: 72, y: 115, down: true };
        else if (step === 5) pointer = { x: 66, y: 22 };

        return (
          <>
            <div
              className={cn(
                "absolute left-4 top-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold transition-all motion-reduce:transition-none",
                step === 5 ? "bg-amber-100 text-amber-950 ring-2 ring-amber-300" : "bg-stone-50 text-stone-600 ring-1 ring-stone-200",
              )}
            >
              0/2 found
            </div>
            <div
              className={cn(
                "absolute right-4 top-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors motion-reduce:transition-none",
                exhausted ? "bg-stone-100 text-stone-500" : "bg-amber-50 text-amber-900 ring-1 ring-amber-200",
              )}
            >
              <Lightbulb className="h-3 w-3 text-amber-500" /> {item.hintsLeft}/3
            </div>

            <GridCells
              cells={CROSS_CELLS}
              revealedKeys={item.revealed}
              solvedKeys={[]}
              left={72}
              top={28}
              cell={20}
              gap={3}
              textClass="text-[11px]"
            />

            <div
              className={cn(
                "absolute flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold transition-all duration-200 motion-reduce:transition-none",
                exhausted
                  ? "border-stone-200 bg-stone-100 text-stone-400"
                  : "border-amber-200 bg-amber-50 text-amber-950",
                hintActive && !exhausted && "scale-95",
              )}
              style={{ left: 20, top: 102, width: 104, height: 26 }}
            >
              <Lightbulb className="h-3 w-3 text-amber-600" />
              Hint · {item.hintsLeft} left
            </div>

            <div
              className={cn(
                "absolute flex items-center justify-center gap-1 rounded-lg border text-[11px] font-semibold transition-all duration-200 motion-reduce:transition-none",
                exhausted
                  ? "border-stone-200 bg-stone-100 text-stone-400"
                  : item.letterMode
                    ? "border-violet-600 bg-violet-600 text-white"
                    : "border-stone-200 bg-white text-stone-700",
              )}
              style={{ left: 132, top: 102, width: 104, height: 26 }}
            >
              {item.letterMode ? "Cancel" : `Letter · ${item.hintsLeft} left`}
            </div>

            <WheelLetters
              letters={HINT_LETTERS}
              path={[]}
              positions={HINT_POS}
              cx={128}
              cy={HINT_WHEEL_CY}
              radius={HINT_WHEEL_RADIUS}
              size={24}
              textClass="text-[11px]"
              highlightIndex={item.letterMode || item.pickLetter ? 2 : undefined}
            />

            {!pointer.hidden && <DemoPointer pointer={pointer} />}
          </>
        );
      }}
    />
  );
}

export default function LetterLinkDemos() {
  return (
    <section
      id="how-to-play"
      tabIndex={-1}
      aria-labelledby="how-to-demos-heading"
      className="w-full scroll-mt-24 px-4 pb-16 focus:outline-none"
    >
      <div className="mx-auto max-w-4xl">
        <div className="mb-10 text-center">
          <h2 id="how-to-demos-heading" className="text-3xl font-bold text-stone-800">Watch how Letter Links works</h2>
          <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-stone-600">
            Four short looping demos — no reading required.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <ConnectDemo />
          <BonusDemo />
          <CrosswordDemo />
          <HintsDemo />
        </div>
      </div>
    </section>
  );
}
