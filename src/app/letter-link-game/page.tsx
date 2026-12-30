import type { Metadata } from "next";
import { Suspense } from "react";
import GameAdLayout from "@/components/ads/game-ad-layout";
import LetterLinkGame from "@/components/letter-link/letter-link-game";
import LetterLinkHero from "@/components/letter-link/letter-link-hero";
import LetterLinkDemos from "@/components/letter-link/letter-link-demos";
import LetterLinkRules from "@/components/letter-link/letter-link-rules";
import LetterLinkHowToPlay from "@/components/letter-link/letter-link-how-to-play";
import LetterLinkFAQ from "@/components/letter-link/letter-link-faq";

export const metadata: Metadata = {
  title: "Letter Links - Daily Themed Word Connections & Free Practice",
  description: "Connect letters to complete an original crossword. Play a themed daily puzzle or unlimited unthemed practice with 3 free hints per puzzle, bonus word collecting, and saved progress.",
  keywords: "letter link game, word connect, crossword puzzle, daily word game, word practice, letter wheel",
};

export default function LetterLinkGamePage() {
  return (
    <div className="flex min-h-dvh w-full flex-col bg-[#f5f0ea]">
      <GameAdLayout>
        <div
          id="game-section"
          className="mx-auto flex w-full max-w-6xl flex-1 scroll-mt-24 flex-col px-4 py-4 sm:px-6 sm:py-6 lg:py-6"
        >
          <Suspense fallback={<div className="min-h-[560px] w-full" aria-hidden="true" />}>
            <LetterLinkGame />
          </Suspense>
        </div>
      </GameAdLayout>

      <LetterLinkHero />
      <LetterLinkDemos />
      <LetterLinkRules />
      <LetterLinkHowToPlay />
      <LetterLinkFAQ />
    </div>
  );
}
