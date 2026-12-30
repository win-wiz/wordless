export const DAILY_TIMEZONE: string = "America/New_York";

export const DAILY_TIMEZONE_LABEL = DAILY_TIMEZONE === "local"
  ? "local time"
  : DAILY_TIMEZONE === "America/New_York"
    ? "Eastern Time (ET)"
    : DAILY_TIMEZONE === "UTC"
      ? "UTC"
      : DAILY_TIMEZONE;

export const DAILY_ROLLOVER_LABEL = DAILY_TIMEZONE === "local"
  ? "midnight local time"
  : DAILY_TIMEZONE === "America/New_York"
    ? "midnight ET"
    : DAILY_TIMEZONE === "UTC"
      ? "00:00 UTC"
      : `midnight ${DAILY_TIMEZONE}`;

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getDateKeyInTimeZone(date: Date = new Date(), timeZone: string = DAILY_TIMEZONE): string {
  if (timeZone === "local") return getLocalDateKey(date);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
}

export function getDailyDateKey(date: Date = new Date()): string {
  return getDateKeyInTimeZone(date, DAILY_TIMEZONE);
}

function timeZoneOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instantMs));
  const values = new Map(parts.map((part) => [part.type, part.value]));
  const utcAsIfLocal = Date.UTC(
    Number(values.get("year")),
    Number(values.get("month")) - 1,
    Number(values.get("day")),
    Number(values.get("hour")),
    Number(values.get("minute")),
    Number(values.get("second")),
  );
  return utcAsIfLocal - Math.floor(instantMs / 1000) * 1000;
}

export function nextMidnightDelayMs(date: Date = new Date(), timeZone: string = DAILY_TIMEZONE): number {
  if (timeZone === "local") {
    const nextLocal = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 50);
    return Math.max(100, nextLocal.getTime() - date.getTime());
  }
  const todayKey = getDateKeyInTimeZone(date, timeZone);
  const [year, month, day] = todayKey.split("-").map(Number);
  const tomorrowKey = new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10);
  const tomorrowMidnightAsUtc = Date.parse(`${tomorrowKey}T00:00:00.000Z`);
  let guess = tomorrowMidnightAsUtc;
  for (let i = 0; i < 4; i += 1) {
    guess = tomorrowMidnightAsUtc - timeZoneOffsetMs(guess, timeZone);
  }
  return Math.max(100, guess - date.getTime() + 50);
}
