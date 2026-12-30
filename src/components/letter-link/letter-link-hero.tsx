export default function LetterLinkHero() {
  return (
    <section className="w-full px-4 py-16 md:py-24">
      <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
        <p className="mb-4 text-sm font-semibold uppercase tracking-[0.32em] text-stone-500">
          Daily Theme + Unlimited Practice
        </p>
        <h1 className="mb-6 text-4xl font-black tracking-tight text-stone-800 md:text-6xl">
          Letter Links: Connect Letters to Complete the Crossword
        </h1>
        <div className="mx-auto mb-8 h-1 w-20 rounded-full bg-amber-300" />
        <p className="max-w-3xl text-lg leading-relaxed text-stone-600 md:text-xl">
          Drag or tap through letters on the wheel to spell hidden words and fill
          every crossing space. One themed puzzle arrives each day, and Easy,
          Medium, and Hard practice boards are always ready when you want more.
          Free to play, right in your browser.
        </p>

        <div className="mt-10 flex flex-wrap justify-center gap-4">
          <a
            href="#game-section"
            className="rounded-full bg-violet-600 px-8 py-3 text-lg font-semibold text-white shadow-sm transition-all hover:bg-violet-700 motion-reduce:transition-none"
          >
            Play Letter Links Now!
          </a>
          <a
            href="#how-to-play"
            className="rounded-full border-2 border-stone-300 bg-white px-8 py-3 text-lg font-semibold text-stone-700 transition-all hover:bg-stone-100 motion-reduce:transition-none"
          >
            Learn How to Play
          </a>
        </div>
      </div>
    </section>
  );
}
