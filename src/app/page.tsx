import Games from "@/components/games";
import HeroSection from "@/components/hero-section";
import GameRules from "@/components/game-rules";
import HowToPlay from "@/components/how-to-play";
import FAQSection from "@/components/faq-section";
import GameAdLayout from "@/components/ads/game-ad-layout";
import { WordlessLoadingSkeleton } from "@/components/wordless-loading-skeleton";
import { Suspense } from "react";
import { GAME_MODE_DEFINITIONS } from "@/lib/game-mode-config";
import type { RuntimeGameModeConfig } from "@/server/game-modes";
import { getGameModeConfig } from "@/server/game-modes";
import { createTursoClient } from "@/server/turso";


export default async function HomePage() {
    const fallbackDailyConfig = GAME_MODE_DEFINITIONS.daily as RuntimeGameModeConfig;
    const fallbackUnlimitedConfig = GAME_MODE_DEFINITIONS.unlimited as RuntimeGameModeConfig;
    let initialDailyConfig = fallbackDailyConfig;
    let initialUnlimitedConfig = fallbackUnlimitedConfig;
    let client: ReturnType<typeof createTursoClient> | null = null;

    try {
      client = createTursoClient();
      const [resolvedDailyConfig, resolvedUnlimitedConfig] = await Promise.all([
        getGameModeConfig(client, "daily"),
        getGameModeConfig(client, "unlimited"),
      ]);

      if (resolvedDailyConfig) {
        initialDailyConfig = resolvedDailyConfig;
      }

      if (resolvedUnlimitedConfig) {
        initialUnlimitedConfig = resolvedUnlimitedConfig;
      }
    } catch (error) {
      console.error("Failed to load game mode config for home page:", error);
    } finally {
      client?.close();
    }

    return (
      <div className="min-h-dvh bg-gradient-to-b from-zinc-50 to-white">
        {/* 游戏区域 */}
        <div className="relative w-full bg-gradient-to-b from-violet-50 via-violet-50/50 to-white">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(139,92,246,0.05),transparent)] pointer-events-none"></div>
          <GameAdLayout>
            <div
              id="game-section"
              className="game-section relative w-full scroll-mt-24 py-8 md:scroll-mt-28 md:pt-16 md:pb-32"
            >
              <div className="container mx-auto relative w-full px-4">
                <Suspense
                  fallback={
                    <div className="flex min-h-[600px] flex-col items-center py-8">
                      <WordlessLoadingSkeleton
                        columns={5}
                        gameMode="daily"
                        showKeyboard
                      />
                    </div>
                  }
                >
                  <Games
                    initialDailyConfig={initialDailyConfig}
                    initialUnlimitedConfig={initialUnlimitedConfig}
                  />
                </Suspense>
              </div>
            </div>
          </GameAdLayout>
        </div>

        {/* 英雄区域 */}
        <HeroSection />

        {/* 游戏规则区域 */}
        <div className="w-full max-w-6xl mx-auto px-4 pt-10 mb-16">
          <GameRules />
        </div>

        {/* 游戏说明区域 */}
        <HowToPlay />

        {/* FAQ 部分 */}
        <FAQSection />
      </div>
    )
} 
