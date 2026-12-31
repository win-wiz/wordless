import { DAILY_ROLLOVER_LABEL, DAILY_TIMEZONE_LABEL } from "@/lib/letter-link/daily-clock";

const FAQ_ITEMS = [
  {
    question: "Is Letter Links free to play?",
    answer:
      "Yes. Both the daily themed puzzle and all Easy, Medium, and Hard practice boards are free to play in your browser with no download required.",
  },
  {
    question: "What is the difference between Daily and Practice?",
    answer:
      `Daily gives everyone the same themed crossword for the current ${DAILY_TIMEZONE_LABEL} date and refreshes at ${DAILY_ROLLOVER_LABEL} (${DAILY_TIMEZONE_LABEL} midnight, automatically adjusting for daylight saving). Practice is unthemed, comes in three difficulties, and picks boards you have not completed yet before repeating any. Use the Daily / Unlimited switcher in the sidebar menu (top-left menu button) to switch between them.`,
  },
  {
    question: "How do the free hints work?",
    answer:
      "Each puzzle gives you 3 free hints shared between the Hint and Letter buttons. Using all 3 never ends the game — you can keep connecting letters until you solve every word. Daily and each practice board track their own hints separately, and starting a new puzzle or a fresh replay gives you all 3 back.",
  },
  {
    question: "Why did some spaces start already revealed?",
    answer:
      "Some Easy and Medium boards, and some daily boards, start with 1 to 2 spaces open to give you a starting point, while others start blank. Pre-opened spaces never use up a hint, and hints never target spaces that are already visible.",
  },
  {
    question: "Do I have to find bonus words to finish a puzzle?",
    answer:
      "No. Only the target words on the crossword count toward completion. Bonus words come from this puzzle’s bonus list and add to your bonus count and completion stats.",
  },
  {
    question: "Can I replay a practice puzzle I already completed?",
    answer:
      "Practice normally moves you to uncompleted boards first. Once you have completed every board in a difficulty, the selector starts fresh replays with a clean board and a fresh set of 3 free hints.",
  },
  {
    question: "Can I play without touching the mouse?",
    answer:
      "Yes. Focus a letter circle and press Space to add it, Enter to submit, Backspace to remove the last letter, and Escape to clear or cancel a letter hint. All buttons and hints are keyboard accessible.",
  },
] as const;

const FAQ_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ_ITEMS.map((item) => ({
    "@type": "Question",
    name: item.question,
    acceptedAnswer: {
      "@type": "Answer",
      text: item.answer,
    },
  })),
};

export default function LetterLinkFAQ() {
  return (
    <section className="w-full px-4 pb-20">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(FAQ_SCHEMA) }}
      />

      <div className="mx-auto max-w-4xl">
        <div className="mb-12 text-center">
          <h2 className="text-3xl font-bold text-stone-800">A few things people usually ask</h2>
          <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
          <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-stone-600">
            Answers about hints, bonus words, modes, and controls after a board or two.
          </p>
        </div>

        <div className="flex flex-col gap-6">
          {FAQ_ITEMS.map((item) => (
            <article
              key={item.question}
              className="rounded-3xl border border-stone-200 bg-white/80 p-6 shadow-sm transition-colors hover:border-stone-300"
            >
              <div className="mb-3 flex items-center">
                <span className="mr-4 flex h-8 w-8 flex-none items-center justify-center rounded-full bg-amber-100 font-semibold text-amber-700">
                  Q
                </span>
                <h3 className="text-lg font-semibold text-stone-800">{item.question}</h3>
              </div>
              <p className="ml-0 text-sm leading-relaxed text-stone-600 sm:ml-12">{item.answer}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
