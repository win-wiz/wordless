const DIFFICULTY_GUIDE = [
  {
    title: "Easy 10×10",
    meta: "6–8 words",
    body: "Choose this one when you want to get going right away. It still feels like a real board, but it does not overstay its welcome.",
    bestFor:
      "Good for first runs, quick breaks, and keeping your streak alive when you do not have much time.",
  },
  {
    title: "Medium 12×12",
    meta: "8–10 words",
    body: "This is the sweet spot for most people. There is enough space for decoys and reversed words to matter, but not so much that the board turns into a slog.",
    bestFor:
      "Good for regular players who want a satisfying board without jumping straight to the biggest grid.",
  },
  {
    title: "Hard 14×14",
    meta: "12–14 words",
    body: 'This is the slow-burn version. The bigger grid gives words more room to hide, which means more false starts and more "wait, there it is" moments.',
    bestFor:
      "Good for players who enjoy longer scans, careful solves, and a bigger payoff at the finish.",
  },
] as const;

const MODE_GUIDE = [
  {
    title: "Daily mode",
    body: "This is the main mode. Everyone gets the same three boards for that date, so each day has a clear starting point.",
  },
  {
    title: "Practice mode",
    body: "This is for when you want another board. Finished today's set and still want one more? Want to try a different size without affecting your daily run? That is what practice is for.",
  },
  {
    title: "Archive mode",
    body: "The archive lets you revisit older daily puzzles. Missed a day or want another round? Pick a date and play any of that day's boards.",
  },
] as const;

const WHY_IT_WORKS = [
  "You always know what to look for, so the challenge stays visual instead of becoming a theme-guessing game.",
  "The three-board daily set gives you choice without making the page feel busy.",
  "Hints stay useful because they nudge you instead of finishing the job for you.",
  "The archive and daily rhythm make the game feel worth coming back to.",
] as const;

export default function WordSearchOverview() {
  return (
    <section className="w-full px-4 pb-16">
      <div className="mx-auto max-w-4xl">
        <div className="mb-10 text-center">
          <p className="mb-3 text-sm font-semibold text-stone-500">
            Why this game feels easy to play
          </p>
          <h2 className="text-3xl font-bold text-stone-800">
            Because it gets out of your way.
          </h2>
          <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="flex flex-col justify-center rounded-3xl border border-stone-200 bg-white/80 p-6 shadow-sm sm:p-7">
            <div className="space-y-4 text-sm leading-relaxed text-stone-600">
              <p>
                A word search does not need a gimmick to be fun. It just needs
                to feel clean when you start, clear while you are playing, and
                satisfying when you finish. That is the whole idea here.
              </p>
              <p>
                You open the game, choose a board size that matches your mood,
                scan the list, and settle into the rhythm where the grid slowly
                starts making sense. That rhythm is the good part, so the game
                tries not to interrupt it.
              </p>
            </div>
          </div>

          <div className="rounded-3xl border border-stone-200 bg-white/80 p-6 shadow-sm sm:p-7">
            <h3 className="text-xl font-semibold leading-relaxed text-stone-800">
              Why people keep coming back to word search
            </h3>
            <ul className="mt-5 space-y-3 text-sm leading-relaxed text-stone-600">
              {WHY_IT_WORKS.map((item) => (
                <li key={item} className="flex gap-3">
                  <span className="mt-2 h-2 w-2 flex-none rounded-full bg-amber-300" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <p className="mt-5 border-t border-stone-200 pt-5 text-sm leading-relaxed text-stone-600">
              Familiar, but never dull. That is the sweet spot.
            </p>
          </div>
        </div>

        <div className="mt-16">
          <div className="mb-8 text-center">
            <h2 className="text-3xl font-bold text-stone-800">
              Each board has its own pace
            </h2>
            <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
            <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-stone-600">
              They are not just the same puzzle at different sizes. Each one has
              its own pace, whether you want a quick clear or a longer
              challenge.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {DIFFICULTY_GUIDE.map((item) => (
              <article
                key={item.title}
                className="rounded-3xl border border-stone-200 bg-white/80 p-6 shadow-sm"
              >
                <p className="text-sm font-medium text-stone-500">
                  {item.meta}
                </p>
                <h3 className="mt-2 text-xl font-semibold text-stone-800">
                  {item.title}
                </h3>
                <p className="mt-4 text-sm leading-relaxed text-stone-600">
                  {item.body}
                </p>
                <p className="mt-4 border-t border-stone-200 pt-4 text-sm leading-relaxed text-stone-600">
                  {item.bestFor}
                </p>
              </article>
            ))}
          </div>
        </div>

        <div className="mt-16">
          <div className="mb-8 text-center">
            <h2 className="text-3xl font-bold text-stone-800">
              Daily, practice, and archive each serve a different purpose
            </h2>
            <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
            <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-stone-600">
              Use them for today&apos;s run, another board right now, or a
              puzzle you missed earlier. Keeping them separate makes the game
              easier to understand.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {MODE_GUIDE.map((item) => (
              <article
                key={item.title}
                className="rounded-3xl border border-stone-200 bg-white/80 p-6 shadow-sm"
              >
                <h3 className="text-lg font-semibold text-stone-800">
                  {item.title}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-stone-600">
                  {item.body}
                </p>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
