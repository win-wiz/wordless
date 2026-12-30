import { buildBoard } from "@/lib/letter-link/engine";
import type { GameState, LetterLinkLevel } from "@/types/letter-link";
import { cn } from "@/lib/utils";

type CrosswordBoardProps = {
  level: LetterLinkLevel;
  state: GameState;
};

export function CrosswordBoard({ level, state }: CrosswordBoardProps) {
  const cells = buildBoard(level);
  const cellMap = new Map(cells.map((cell) => [`${cell.row}:${cell.column}`, cell]));
  const revealed = new Set(state.revealedCellKeys);
  const solved = new Set(state.solvedWordIds);
  const maxGridWidth = Math.max(
    240,
    Math.min(level.columns * 52, Math.round((level.columns / level.rows) * 540)),
  );

  return (
    <div className="flex w-full min-w-0 flex-1 items-center justify-start">
      <div
        className={cn(
          "grid w-full",
          level.columns >= 12 ? "gap-[3px] sm:gap-1.5" : "gap-1 sm:gap-1.5",
        )}
        style={{
          maxWidth: `${maxGridWidth}px`,
          gridTemplateColumns: `repeat(${level.columns}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${level.rows}, minmax(0, 1fr))`,
        }}
        role="grid"
        aria-label="Crossword grid"
      >
        {Array.from({ length: level.rows * level.columns }, (_, index) => {
          const row = Math.floor(index / level.columns);
          const column = index % level.columns;
          const key = `${row}:${column}`;
          const cell = cellMap.get(key);
          if (!cell) return <div key={key} aria-hidden="true" />;

          const isSolved = cell.wordIds.some((id) => solved.has(id));
          const isRevealed = isSolved || revealed.has(key);
          return (
            <div
              key={key}
              role="gridcell"
              aria-label={isRevealed
                ? `${cell.letter}, row ${row + 1}, column ${column + 1}`
                : `Hidden letter, row ${row + 1}, column ${column + 1}`}
              className={cn(
                "flex aspect-square items-center justify-center border font-bold transition-colors duration-300 motion-reduce:transition-none",
                level.columns >= 12
                  ? "rounded-[5px] text-[10px] sm:text-sm"
                  : level.columns >= 10
                    ? "rounded-md text-xs sm:text-base"
                    : "rounded-md text-lg sm:text-xl",
                isSolved
                  ? "border-emerald-600 bg-emerald-500 text-white shadow-[0_2px_0_#047857]"
                  : isRevealed
                    ? "border-amber-300 bg-amber-100 text-amber-900 shadow-none"
                    : "border-[#e5e0d8] bg-[#f6f3ee] text-stone-800 shadow-none",
              )}
            >
              {isRevealed ? cell.letter : ""}
            </div>
          );
        })}
      </div>
    </div>
  );
}
