export const LETTER_LINK_SHARE_URL = "https://wordless.online/letter-link-game";

export function buildLetterLinkShareText(input: {
  dateKey: string;
  targetCount: number;
  hintsUsed: number;
  bonusCount: number;
  gameUrl?: string;
}): string {
  const targetCount = Math.max(0, Math.floor(input.targetCount));
  const hintsUsed = Math.max(0, Math.floor(input.hintsUsed));
  const bonusCount = Math.max(0, Math.floor(input.bonusCount));
  const hintLabel = hintsUsed === 1 ? "hint" : "hints";
  return [
    `Letter Links · ${input.dateKey}`,
    `${"🟩".repeat(Math.min(targetCount, 20))} ${targetCount}/${targetCount} words`,
    `💡 ${hintsUsed} ${hintLabel} · ✨ ${bonusCount} bonus`,
    input.gameUrl ?? LETTER_LINK_SHARE_URL,
  ].join("\n");
}
