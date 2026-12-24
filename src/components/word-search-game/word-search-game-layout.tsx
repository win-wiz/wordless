import type { ReactNode } from "react";

type WordSearchBoardLayoutProps = {
  timer: ReactNode;
  wordList: ReactNode;
  grid: ReactNode;
  actions: ReactNode;
};

export default function WordSearchBoardLayout({
  timer,
  wordList,
  grid,
  actions,
}: WordSearchBoardLayoutProps) {
  return (
    <div className="grid w-full grid-cols-1 items-center gap-3 sm:gap-5 lg:grid-cols-[minmax(180px,220px)_minmax(0,560px)_minmax(180px,200px)] lg:justify-center lg:gap-6">
      <div className="order-2 flex w-full min-w-0 justify-center lg:order-none lg:col-start-2 lg:row-start-1">
        {grid}
      </div>
      <div className="order-3 w-full min-w-0 lg:order-none lg:col-start-1 lg:row-start-1 lg:self-stretch">
        {wordList}
      </div>
      <div className="contents lg:col-start-3 lg:row-start-1 lg:flex lg:flex-col lg:gap-4 lg:self-start">
        <div className="order-1 w-full min-w-0 lg:order-none">{timer}</div>
        <div className="order-4 w-full min-w-0 lg:order-none">{actions}</div>
      </div>
    </div>
  );
}
