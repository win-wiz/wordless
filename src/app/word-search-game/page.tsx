import dynamic from "next/dynamic";

import { WordSearchLoadingSkeleton } from "@/components/word-search-game/word-search-client";
import GameAdLayout from "@/components/ads/game-ad-layout";
import WordSearchFAQ from "@/components/word-search-game/word-search-faq";
import WordSearchHero from "@/components/word-search-game/word-search-hero";
import WordSearchHowToPlay from "@/components/word-search-game/word-search-how-to-play";
import WordSearchOverview from "@/components/word-search-game/word-search-overview";

const DynamicWordSearchClient = dynamic(
  () => import("@/components/word-search-game/word-search-client"),
  {
    ssr: false,
    loading: () => <WordSearchLoadingSkeleton />,
  },
);

export default function WordSearchGamePage() {
  return (
    <div className="flex min-h-dvh w-full flex-col bg-[#f5f0ea]">
      <div className="w-full border-b border-violet-100/70 bg-[#f7f4fa]">
        <GameAdLayout>
          <div
            id="game-section"
            className="mx-auto flex w-full max-w-[1120px] flex-1 scroll-mt-24 flex-col px-4 py-4 sm:px-6 sm:py-8 lg:py-10"
          >
            <DynamicWordSearchClient />
          </div>
        </GameAdLayout>
      </div>

      <WordSearchHero />
      <WordSearchOverview />
      <WordSearchHowToPlay />
      <WordSearchFAQ />
    </div>
  );
}
