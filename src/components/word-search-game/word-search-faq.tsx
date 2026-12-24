import Link from "next/link";

const FAQ_ITEMS = [
  {
    question: "Is this Word Search game free to play?",
    answer:
      "Yes. Daily boards, practice boards, hints, streaks, and the archive all work in your browser. No download or setup required.",
  },
  {
    question: "How many boards do I get each day?",
    answer:
      "Three. Every day you get Easy 10×10, Medium 12×12, and Hard 14×14, so you can choose a quick round, a balanced board, or the biggest challenge.",
  },
  {
    question: "Which directions can words run?",
    answer:
      "Across, down, and diagonally, in either direction. Every word stays in one straight line from its first letter to its last.",
  },
  {
    question: "How do hints work in Word Search?",
    answer:
      "Each board gives you up to three hints. A hint shows the starting square of one missing word, but you still have to find and drag the word yourself.",
  },
  {
    question: "Does practice mode work differently from daily mode?",
    answer:
      "The rules are the same. Daily mode is tied to a date and your streak. Practice mode gives you more boards whenever you want them.",
  },
  {
    question: "Can I replay older Word Search boards?",
    answer:
      "Yes. The archive lets you choose an older date and replay any of that day's three boards.",
  },
  {
    question: "What makes a good result?",
    answer:
      "A fast clear with no hints is a strong result, especially on Medium or Hard. But a steady solve on your favorite size is a good run too.",
  },
  {
    question: "Is this a theme-based word game?",
    answer:
      "No. The full word list is visible from the start, so you can focus on scanning and finding words instead of guessing a theme.",
  },
  {
    question: "What is the best way to improve at Word Search?",
    answer:
      "Choose one scanning habit and stick with it. You might go row by row, or start with corners and diagonals. The biggest improvement usually comes from searching less randomly and saving hints for later.",
  },
  {
    question: "Who is this game for?",
    answer:
      "Anyone who enjoys a calm word search. It works for casual players, daily players, and anyone who wants a quick board without extra noise.",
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

export default function WordSearchFAQ() {
  return (
    <section className="w-full px-4 pb-20">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(FAQ_SCHEMA) }}
      />

      <div className="mx-auto max-w-4xl">
        <div className="mb-12 text-center">
          <h2 className="text-3xl font-bold text-stone-800">
            A few things people usually ask
          </h2>
          <div className="mx-auto mt-2 h-1 w-20 rounded-full bg-amber-300" />
          <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-stone-600">
            These are the questions that usually come up after a board or two.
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
                <h3 className="text-lg font-semibold text-stone-800">
                  {item.question}
                </h3>
              </div>
              <p className="ml-0 text-sm leading-relaxed text-stone-600 sm:ml-12">
                {item.answer}
              </p>
            </article>
          ))}
        </div>

        <div className="mt-10 flex flex-col rounded-3xl border border-stone-200 bg-white/80 p-6 shadow-sm md:p-8">
          <div className="min-w-0">
            <h3 className="w-full text-2xl font-bold leading-tight tracking-tight text-stone-800 sm:text-[1.75rem]">
              Missed a day? The archive has you covered.
            </h3>
            <p className="mt-4 w-full text-sm leading-relaxed text-stone-600 sm:text-base">
              Replay an older date, play any of its three boards, or keep
              playing after you finish today&apos;s set.
            </p>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/word-search-game/archive"
              className="whitespace-nowrap rounded-full bg-stone-800 px-6 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-stone-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-stone-300"
            >
              Open archive
            </Link>
            <a
              href="#game-section"
              className="whitespace-nowrap rounded-full border-2 border-stone-300 bg-white px-6 py-3 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-stone-200"
            >
              Back to today&apos;s board
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
