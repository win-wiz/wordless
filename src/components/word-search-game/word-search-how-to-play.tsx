const STEPS = [
  {
    title: "Choose a difficulty",
    body: "Daily mode gives you Easy, Medium, and Hard. If you are new here, start with Easy. Otherwise, pick the size that sounds fun.",
  },
  {
    title: "Look over the word list first",
    body: "The game tells you exactly what to look for. The challenge is spotting each word among reversals, diagonals, and near-misses.",
  },
  {
    title: "Drag a straight line",
    body: "Start on the first letter, drag to the last, and release. Words can run across, down, diagonally, or backward, but they always stay in a straight line.",
  },
  {
    title: "Use hints late, not early",
    body: "Each board gives you up to three hints. A hint shows the starting square of one missing word, which is most useful once the easy finds are gone.",
  },
  {
    title: "A steady finish beats a frantic one",
    body: "The timer stops when you find the last word. Fast is nice, but steady scanning usually beats random swiping, especially when you are saving hints.",
  },
] as const;

const QUICK_TIPS = [
  "Scan the corners and edges first. Long words often start there.",
  "When a word looks close, check it backward too.",
  "Find the obvious short words early to clear visual clutter.",
  "If you get stuck, save a hint for later instead of using all three at once.",
] as const;

const COMMON_MISTAKES = [
  {
    title: "Looking for a theme that is not there",
    body: "This game does not ask you to guess a category. The full word list is already visible, so the skill is scanning carefully and keeping track of the directions you have checked.",
  },
  {
    title: "Treating every near-match as a dead end",
    body: "If a promising cluster fails in one direction, try it backward or start a few squares earlier. Calm scanning usually works better than frantic swiping.",
  },
  {
    title: "Using hints too early",
    body: "Hints are most useful after the easy finds are gone and only a few stubborn words remain. That starting square can reset your search.",
  },
] as const;

const MODES = [
  {
    title: "Daily challenge",
    body: "Three fixed boards for the current date. Complete any one difficulty to keep your daily streak going.",
  },
  {
    title: "Unlimited practice",
    body: "Random boards with the same rules. Use them to warm up, try a tougher size, or fit in a few extra rounds.",
  },
] as const;

export default function WordSearchHowToPlay() {
  return (
    <section id="how-to-play" className="w-full scroll-mt-24 px-4 pb-16">
      <div className="mx-auto max-w-4xl">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-bold text-stone-800">
            How it works, in plain English
          </h2>
          <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
          <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-stone-600">
            If you have ever done a newspaper word search, you already know the
            basics. This version just feels cleaner, faster, and a little more
            friendly on screen.
          </p>
        </div>

        <div className="mb-8 flex flex-col gap-2 rounded-2xl bg-stone-900 px-5 py-4 text-left shadow-sm sm:flex-row sm:items-center sm:gap-5 sm:px-6">
          <p className="shrink-0 text-sm font-semibold text-white">
            The short version
          </p>
          <p className="text-sm leading-relaxed text-stone-300 sm:border-l sm:border-white/15 sm:pl-5">
            Read the list, find the word, drag one straight line, repeat until
            the board is empty. That is really it.
          </p>
        </div>

        <ol className="grid gap-4 md:grid-cols-2">
          {STEPS.map((step, index) => (
            <li
              key={step.title}
              className="flex items-start gap-4 rounded-3xl border border-stone-200 bg-white/80 px-5 py-5 shadow-sm md:last:col-span-2"
            >
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-amber-100 text-sm font-bold text-amber-700">
                {index + 1}
              </span>
              <div className="pt-1">
                <h3 className="text-base font-semibold text-stone-800">
                  {step.title}
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-stone-600">
                  {step.body}
                </p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-14 grid gap-5 lg:gap-6">
          <article className="flex flex-col rounded-[2rem] border border-stone-200/90 bg-white p-6 shadow-sm sm:p-7">
            <h3 className="text-[1.375rem] font-semibold leading-tight tracking-[-0.015em] text-stone-800">
              A few useful habits
            </h3>
            <ul className="mt-6 space-y-5 text-[0.95rem] leading-7 text-stone-600">
              {QUICK_TIPS.map((tip) => (
                <li key={tip} className="flex gap-3">
                  <span className="mt-[0.65rem] h-2.5 w-2.5 flex-none rounded-full bg-amber-300" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </article>

          <article className="flex flex-col rounded-[2rem] border border-stone-200/90 bg-white p-6 shadow-sm sm:p-7">
            <h3 className="text-[1.375rem] font-semibold leading-tight tracking-[-0.015em] text-stone-800">
              Easy mistakes to make
            </h3>
            <div className="mt-6 flex flex-1 flex-col gap-6">
              {COMMON_MISTAKES.map((item) => (
                <div key={item.title}>
                  <h4 className="text-base font-semibold leading-snug text-stone-800">
                    {item.title}
                  </h4>
                  <p className="mt-2.5 text-[0.95rem] leading-7 text-stone-600">
                    {item.body}
                  </p>
                </div>
              ))}
            </div>
          </article>

          <article className="flex flex-col rounded-[2rem] border border-stone-200/90 bg-white p-6 shadow-sm sm:p-7">
            <h3 className="text-[1.375rem] font-semibold leading-tight tracking-[-0.015em] text-stone-800">
              Daily vs practice
            </h3>
            <div className="mt-6 flex flex-1 flex-col divide-y divide-stone-200/80">
              {MODES.map((mode) => (
                <div key={mode.title} className="py-5 first:pt-0 last:pb-0">
                  <h4 className="text-base font-semibold leading-snug text-stone-800">
                    {mode.title}
                  </h4>
                  <p className="mt-2.5 text-[0.95rem] leading-7 text-stone-600">
                    {mode.body}
                  </p>
                </div>
              ))}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
