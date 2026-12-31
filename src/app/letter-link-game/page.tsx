import type { Metadata } from "next";
import { Suspense } from "react";
import GameAdLayout from "@/components/ads/game-ad-layout";
import LetterLinkGame from "@/components/letter-link/letter-link-game";
import LetterLinkHero from "@/components/letter-link/letter-link-hero";
import LetterLinkDemos from "@/components/letter-link/letter-link-demos";
import LetterLinkRules from "@/components/letter-link/letter-link-rules";
import LetterLinkHowToPlay from "@/components/letter-link/letter-link-how-to-play";
import LetterLinkFAQ from "@/components/letter-link/letter-link-faq";
import { getDailyDateKey } from "@/lib/letter-link/daily-clock";

const PAGE_TITLE = "Letter Links - Daily Themed Word Connections & Free Practice";
const PAGE_DESCRIPTION = "Connect letters to complete an original crossword. Play a themed daily puzzle or unlimited unthemed practice with 3 free hints per puzzle, bonus word collecting, and saved progress.";

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  keywords: "letter link game, word connect, crossword puzzle, daily word game, word practice, letter wheel",
  creator: "Wordless Game Team",
  publisher: "Wordless Game",
  robots: "index, follow",
  alternates: {
    canonical: "/letter-link-game",
  },
  openGraph: {
    title: PAGE_TITLE,
    description: PAGE_DESCRIPTION,
    url: "/letter-link-game",
    siteName: "Wordless Game",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: PAGE_TITLE,
    description: PAGE_DESCRIPTION,
  },
};

const VIDEO_GAME_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "VideoGame",
  name: "Letter Links",
  url: "https://wordless.online/letter-link-game",
  description: PAGE_DESCRIPTION,
  gameGenre: ["Word game", "Crossword puzzle"],
  genre: "Word puzzle",
  playMode: "SinglePlayer",
  applicationCategory: "Game",
  operatingSystem: "Any device with a modern web browser",
  isAccessibleForFree: true,
  inLanguage: "en-US",
  offers: {
    "@type": "Offer",
    price: 0,
    priceCurrency: "USD",
  },
  publisher: {
    "@type": "Organization",
    name: "Wordless Game",
    url: "https://wordless.online",
  },
};

export default function LetterLinkGamePage() {
  return (
    <div className="flex min-h-dvh w-full flex-col bg-[#f5f0ea]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(VIDEO_GAME_SCHEMA) }}
      />
      <GameAdLayout>
        <div
          id="game-section"
          className="mx-auto flex w-full max-w-6xl flex-1 scroll-mt-24 flex-col px-4 py-4 sm:px-6 sm:py-6 lg:py-6"
        >
          <Suspense fallback={<div className="min-h-[560px] w-full" aria-hidden="true" />}>
            <LetterLinkGame initialDateKey={getDailyDateKey()} />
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
