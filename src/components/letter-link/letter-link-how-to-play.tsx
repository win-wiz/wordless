import { DAILY_ROLLOVER_LABEL, DAILY_TIMEZONE_LABEL } from "@/lib/letter-link/daily-clock";
const STEPS = [
  {
    title: "Trace or tap letters",
    body: "Drag through letters on the wheel and release to submit, or tap letters one by one and press Submit word. Tap Shuffle to rearrange the wheel when you are stuck on letter order.",
  },
  {
    title: "Watch the crossword fill in",
    body: "Target words lock into their spaces and reveal shared crossing letters. Some boards start with 1 or 2 spaces already open to give you a foothold, while others (including most Hard boards) start blank.",
  },
  {
    title: "Collect bonus words on the side",
    body: "Words from this puzzle’s bonus list count toward your bonus total on the completion screen. They are never required to finish the puzzle, and repeats only count once.",
  },
  {
    title: "Use your three free hints",
    body: "Each puzzle includes 3 free hints shared by both buttons. Hint reveals one random hidden space; Letter reveals every hidden space for the letter you pick next. Once your 3 hints are used up, the rest is up to you.",
  },
] as const;

const MODES = [
  {
    title: "Daily challenge",
    body: `A themed crossword for the ${DAILY_TIMEZONE_LABEL} date, resetting at ${DAILY_ROLLOVER_LABEL} (${DAILY_TIMEZONE_LABEL} midnight, DST-aware). Switch with the Daily / Unlimited toggle in the sidebar menu; progress is saved by date and version.`,
  },
  {
    title: "Unlimited practice",
    body: "Unthemed puzzles at Easy, Medium, or Hard. Open the sidebar menu and choose Unlimited to switch to practice; selection skips completed boards until the whole difficulty is finished, then starts fresh replays, and resumes your in-progress board when you return.",
  },
] as const;

const KEYBOARD_SHORTCUTS = [
  { key: "Space", action: "Select the focused letter" },
  { key: "Enter", action: "Submit the current word" },
  { key: "Backspace", action: "Remove the last letter" },
  { key: "Escape", action: "Clear the word or cancel letter hint" },
] as const;

export default function LetterLinkHowToPlay() {
  return (
    <section id="how-to-play-guide" tabIndex={-1} className="w-full scroll-mt-24 px-4 pb-16 focus:outline-none">
      <div className="mx-auto max-w-4xl">
        <div className="mb-12 text-center">
          <h2 className="text-3xl font-bold text-stone-800">How to play Letter Links</h2>
          <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
          <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-stone-600">
            Simple connections, clear rules, and no timer. Here is everything you need for your first board.
          </p>
        </div>

        <ol className="grid gap-4 sm:grid-cols-2">
          {STEPS.map((step, index) => (
            <li
              key={step.title}
              className="rounded-3xl border border-stone-200 bg-white p-6 shadow-[0_8px_24px_rgba(76,29,110,0.04)]"
            >
              <span className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-violet-100 text-sm font-bold text-violet-700">
                {index + 1}
              </span>
              <h3 className="mb-2 text-lg font-semibold text-stone-800">{step.title}</h3>
              <p className="text-sm leading-6 text-stone-600">{step.body}</p>
            </li>
          ))}
        </ol>

        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {MODES.map((item) => (
            <div
              key={item.title}
              className="rounded-3xl border border-violet-100 bg-white/80 p-6"
            >
              <h3 className="mb-2 text-lg font-semibold text-stone-800">{item.title}</h3>
              <p className="text-sm leading-6 text-stone-600">{item.body}</p>
            </div>
          ))}
        </div>

        <div className="mt-8 rounded-3xl border border-stone-200 bg-white p-6">
          <h3 className="mb-4 text-lg font-semibold text-stone-800">Keyboard controls</h3>
          <dl className="grid gap-3 sm:grid-cols-2">
            {KEYBOARD_SHORTCUTS.map((item) => (
              <div key={item.key} className="flex items-center justify-between gap-3 rounded-2xl bg-stone-50 px-4 py-3">
                <dt className="text-sm font-semibold text-stone-700">
                  <kbd className="rounded-lg border border-stone-200 bg-white px-2 py-1 font-sans text-xs text-violet-700">
                    {item.key}
                  </kbd>
                </dt>
                <dd className="text-right text-sm text-stone-600">{item.action}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
