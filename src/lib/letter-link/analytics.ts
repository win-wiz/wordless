export type LetterLinkEventParams = Record<string, string | number | boolean | undefined>;

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export function trackLetterLinkEvent(action: string, params: LetterLinkEventParams = {}): void {
  if (typeof window === "undefined") return;
  if (typeof window.gtag !== "function") return;
  try {
    const cleanParams: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) cleanParams[key] = value;
    }
    window.gtag("event", action, cleanParams);
  } catch {
    // Analytics must never interrupt gameplay.
  }
}
