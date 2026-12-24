import Link from "next/link";

const HIGHLIGHTS = [
  {
    title: "Three boards every day",
    body: "Choose Easy for a quick round, Medium for a balanced challenge, or Hard for the biggest grid.",
  },
  {
    title: "Classic word-search rules",
    body: "Words can run in all eight directions, including backward. Drag a straight line from the first letter to the last, and the game checks it for you.",
  },
  {
    title: "A reason to come back",
    body: "Hints, streaks, an archive, and unlimited practice give you a reason to play again tomorrow.",
  },
] as const;

const SIDE_NOTES = [
  "No theme to guess. The word list is right there.",
  "No extra twists. Scan, spot, drag, done.",
  "Hints show you where a word starts without solving it for you.",
  "Practice mode is there when you want another board — or five.",
] as const;

const BOARD_CHIPS = [
  { label: "Easy", meta: "10×10" },
  { label: "Medium", meta: "12×12" },
  { label: "Hard", meta: "14×14" },
] as const;

export default function WordSearchHero() {
  return (
    <section className="w-full px-4 py-16 md:py-24">
      <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
        <p className="mb-4 text-sm font-semibold uppercase tracking-[0.32em] text-stone-500">
          A daily word search without the clutter
        </p>
        <h1 className="mb-6 text-4xl font-black tracking-tight text-stone-800 md:text-6xl">
          Pick a board and jump right in.
        </h1>
        <div className="mx-auto mb-8 h-1 w-20 rounded-full bg-amber-300" />
        <div className="max-w-3xl text-stone-600">
          <p className="text-lg leading-relaxed md:text-xl">
            This game keeps the best part of a word search front and center. No
            extra setup, no confusing list of modes, and no guessing what the
            game wants from you. Pick a board and start scanning.
          </p>
          <p className="mt-4 text-base leading-relaxed">
            If you only have a couple of minutes, Easy is ready. If you want a
            bigger challenge, Medium and Hard are right there. And if
            today&apos;s set is not enough, Practice mode keeps you going.
          </p>
        </div>

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          {BOARD_CHIPS.map((chip) => (
            <div
              key={chip.label}
              className="rounded-full border border-stone-200 bg-white/80 px-4 py-2"
            >
              <span className="text-sm font-semibold text-stone-800">
                {chip.label}
              </span>
              <span className="ml-2 text-sm tabular-nums text-stone-500">
                {chip.meta}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-10 flex flex-wrap justify-center gap-4">
          <a
            href="#game-section"
            className="rounded-full bg-stone-800 px-8 py-3 text-lg font-semibold text-white shadow-sm transition-all hover:scale-105 hover:bg-stone-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-stone-300"
          >
            Play now
          </a>
          <a
            href="#how-to-play"
            className="rounded-full border-2 border-stone-300 bg-white px-8 py-3 text-lg font-semibold text-stone-700 transition-all hover:scale-105 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-stone-200"
          >
            How it works
          </a>
          <Link
            href="/word-search-game/archive"
            className="rounded-full bg-amber-100 px-8 py-3 text-lg font-semibold text-amber-900 transition-all hover:scale-105 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-200"
          >
            Open archive
          </Link>
        </div>

        <aside className="mt-12 w-full rounded-3xl border border-stone-200 bg-white/80 p-6 text-left shadow-sm sm:p-8">
          <p className="text-sm font-medium text-stone-500">
            What you&apos;re getting
          </p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight text-stone-800">
            A word search game that is easy to come back to.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-stone-600">
            Word search is best when it feels smooth, readable, and
            low-pressure. This game keeps the focus on the grid instead of
            adding noise.
          </p>
          <ul className="mt-6 grid gap-3 border-t border-stone-200 pt-5 text-sm leading-relaxed text-stone-600 sm:grid-cols-2">
            {SIDE_NOTES.map((point) => (
              <li key={point} className="flex gap-3">
                <span className="mt-2 h-2 w-2 flex-none rounded-full bg-amber-300" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </aside>

        <div className="mt-6 grid w-full gap-4 text-left md:grid-cols-3">
          {HIGHLIGHTS.map((item) => (
            <article
              key={item.title}
              className="rounded-3xl border border-stone-200 bg-white/80 p-6 shadow-sm"
            >
              <h2 className="text-lg font-semibold text-stone-800">
                {item.title}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-stone-600">
                {item.body}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
