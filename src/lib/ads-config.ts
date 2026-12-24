export const ADSENSE_PUBLISHER_ID = "ca-pub-1939625526338391";

export const ADSENSE_SLOT_SIDEBAR =
  process.env.NEXT_PUBLIC_ADSENSE_SLOT_SIDEBAR || null;

export const ADSENSE_SLOT_BANNER =
  process.env.NEXT_PUBLIC_ADSENSE_SLOT_BANNER || null;

export function canServeAds(): boolean {
  return (
    typeof window !== "undefined" &&
    process.env.NODE_ENV === "production" &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1"
  );
}
