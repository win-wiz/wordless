import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { FREE_HINTS_PER_PUZZLE } from "../src/lib/letter-link/engine.ts";

const levels = JSON.parse(await readFile("src/data/letter-link-levels.json", "utf8"));
const manifest = JSON.parse(await readFile("src/data/letter-link-daily-manifest.json", "utf8"));
function addDays(dateKey, days) {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

const dailyEntry = manifest.entries.find((entry) => {
  const next = manifest.entries.find((candidate) => candidate.date === addDays(entry.date, 1));
  return next &&
    levels.some((level) => level.id === entry.levelId && level.contentVersion === entry.contentVersion) &&
    levels.some((level) => level.id === next.levelId && level.contentVersion === next.contentVersion);
});
const daily = levels.find((level) => level.id === dailyEntry?.levelId && level.contentVersion === dailyEntry?.contentVersion);
const nextDailyEntry = dailyEntry ? manifest.entries.find((entry) => entry.date === addDays(dailyEntry.date, 1)) : undefined;
const nextDaily = nextDailyEntry ? levels.find((level) => level.id === nextDailyEntry.levelId && level.contentVersion === nextDailyEntry.contentVersion) : undefined;
assert.ok(daily && nextDaily, "Manifest must contain two consecutive resolvable daily dates for browser checks");
const mockStartMs = Date.parse(`${dailyEntry.date}T12:00:00.000Z`);
const bonusWord = daily.bonusWords[0];

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const target = await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" }).then((response) => response.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let nextId = 0;
const pending = new Map();
const exceptions = [];
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const request = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) request?.reject(new Error(JSON.stringify(message.error)));
    else request?.resolve(message.result);
  }
  if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails);
  if (message.method === "Fetch.requestPaused") {
    const { requestId, request } = message.params;
    if (request.url.includes("/api/letter-link/practice")) {
      let body = {};
      try { body = JSON.parse(request.postData || "{}"); } catch { body = {}; }
      const difficulty = body.difficulty ?? "easy";
      const excludeId = body.excludeId;
      const recentIds = Array.isArray(body.recentIds) ? body.recentIds : [];
      const completedIds = Array.isArray(body.completedIds) ? body.completedIds : [];
      const latestById = new Map();
      for (const level of levels) {
        if (level.mode !== "practice" || level.difficulty !== difficulty) continue;
        const current = latestById.get(level.id);
        if (!current || level.contentVersion > current.contentVersion) latestById.set(level.id, level);
      }
      const sameDifficulty = [...latestById.values()];
      let pool = sameDifficulty.filter((level) =>
        level.id !== excludeId && !recentIds.includes(level.id) && !completedIds.includes(level.id));
      if (pool.length === 0) pool = sameDifficulty.filter((level) => level.id !== excludeId);
      const picked = pool[0] ?? null;
      void send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }],
        body: Buffer.from(JSON.stringify({ data: picked ? { level: picked } : null })).toString("base64"),
      }).catch(() => {});
    } else {
      void send("Fetch.continueRequest", { requestId }).catch(() => {});
    }
  }
});

function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function switchLetterLinksModeViaSidebar(sidebarLabel, expectedHref) {
  await evaluate(`document.querySelector('button[aria-label="Open navigation menu"]')?.click()`);
  await waitFor(`document.querySelector('[role="dialog"]')?.textContent?.includes('Explore Wordless')`, "sidebar dialog open");
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent?.trim() === ${JSON.stringify(sidebarLabel)})?.click()`);
  await sleep(150);
  await evaluate(`[...document.querySelectorAll('[role="dialog"] a')].find((link) => link.getAttribute('href') === ${JSON.stringify(expectedHref)})?.click()`);
  await sleep(400);
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

async function waitFor(expression, message) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await sleep(100);
  }
  throw new Error(`Timed out: ${message}`);
}

async function navigate() {
  await send("Page.navigate", { url: process.env.LETTER_LINK_BASE_URL ?? "http://127.0.0.1:3000/letter-link-game" });
  await waitFor(`document.readyState === "complete" && document.querySelectorAll("[data-letter-node-id]").length > 0`, "game load");
  await evaluate(`localStorage.removeItem('wordless:letter-links:save:v1')`);
  await send("Page.reload");
  await waitFor(`document.readyState === "complete" && document.querySelectorAll("[data-letter-node-id]").length > 0`, "fresh game load");
  await sleep(300);
}

async function reloadGame() {
  await send("Page.reload");
  await waitFor(`document.readyState === "complete" && document.querySelectorAll("[data-letter-node-id]").length > 0`, "reloaded game");
  await sleep(300);
}

async function centersFor(word) {
  return evaluate(`(() => {
    const buttons = [...document.querySelectorAll('[data-letter-node-id]')];
    const used = new Set();
    return [...${JSON.stringify(word)}].map((letter) => {
      const button = buttons.find((candidate) => !used.has(candidate) && candidate.getAttribute('aria-label')?.startsWith('Letter ' + letter + ','));
      if (!button) throw new Error('No letter node for ' + ${JSON.stringify(word)});
      used.add(button);
      const rect = button.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
  })()`);
}

async function dragMouse(word) {
  const points = await centersFor(word);
  const first = points[0];
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: first.x, y: first.y, button: "left", buttons: 1, clickCount: 1 });
  for (const point of points.slice(1)) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y, button: "left", buttons: 1 });
    await sleep(40);
  }
  const last = points.at(-1);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: last.x, y: last.y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(150);
}

async function dragTouch(word) {
  const points = await centersFor(word);
  const first = points[0];
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: first.x, y: first.y, id: 1 }] });
  for (const point of points.slice(1)) {
    await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: point.x, y: point.y, id: 1 }] });
    await sleep(40);
  }
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(200);
}

async function key(key, code, virtualKey, text) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: virtualKey, text });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: virtualKey });
  await sleep(60);
}

async function keyboardWord(word) {
  for (const letter of word) {
    await evaluate(`(() => {
      const buttons = [...document.querySelectorAll('[data-letter-node-id]')];
      const button = buttons.find((candidate) => candidate.getAttribute('aria-pressed') !== 'true' && candidate.getAttribute('aria-label')?.startsWith('Letter ' + ${JSON.stringify(letter)} + ','));
      if (!button) throw new Error('Missing keyboard letter ' + ${JSON.stringify(letter)});
      button.focus();
    })()`);
    await key(" ", "Space", 32, " ");
  }
  await key("Enter", "Enter", 13);
  await sleep(150);
}

async function remainingHints() {
  return evaluate(`Number(document.querySelector('[data-remaining-hints]')?.getAttribute('data-remaining-hints'))`);
}

async function saveData() {
  return evaluate(`JSON.parse(localStorage.getItem('wordless:letter-links:save:v1'))`);
}

await send("Page.enable");
await send("Runtime.enable");
await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/letter-link/practice*" }] });
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  (() => {
    const NativeDate = Date;
    let currentTime = ${JSON.stringify(mockStartMs)};
    class LetterLinkDate extends NativeDate {
      constructor(...args) {
        super(...(args.length > 0 ? args : [currentTime]));
      }
      static now() {
        return currentTime;
      }
    }
    window.Date = LetterLinkDate;
    window.__advanceLetterLinkTime = (milliseconds) => { currentTime += milliseconds; };
    window.__replacedUrls = [];
    const nativeReplaceState = window.history.replaceState.bind(window.history);
    window.history.replaceState = (state, unused, url) => {
      if (url !== undefined && url !== null) window.__replacedUrls.push(String(url));
      return nativeReplaceState(state, unused, url);
    };
  })();
` });
await navigate();
assert.ok((await evaluate(`document.querySelector('main')?.innerText`)).includes(daily.theme.label));
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Fresh puzzle starts with all free hints");
assert.equal(/coin|wallet/i.test(await evaluate(`document.querySelector('main')?.innerText`)), false, "Game UI has no coin or wallet text");
assert.equal(await evaluate(`[...document.querySelectorAll('[role="gridcell"]')].every((cell) => getComputedStyle(cell).transitionProperty === 'none')`), true, "Reduced motion must disable board transitions");
const visibleLettersInitially = await evaluate(`[...document.querySelectorAll('[role="gridcell"]')].filter((cell) => cell.textContent?.trim()).length`);
assert.equal(visibleLettersInitially, daily.opened?.length ?? 0, "Only pre-opened cells are visible before solving");
await evaluate(`document.querySelector('[aria-label="Letter wheel"]')?.scrollIntoView({ block: 'center' })`);

await evaluate(`(() => {
  const button = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes('Letter ·'));
  button.focus();
  button.click();
})()`);
await sleep(100);
assert.equal(await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')?.getAttribute('aria-pressed')`), "true", "Letter button enters letter-pick mode");
await key("Escape", "Escape", 27);
await sleep(100);
assert.equal(await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Letter ·'))?.getAttribute('aria-pressed')`), "false", "Escape cancels letter-pick mode even while focus is still on the Letter button");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Canceling letter hint with Escape does not spend a hint");

await evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Letter ·'))?.click()`);
await sleep(100);
await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')?.click()`);
await sleep(100);
assert.equal(await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Letter ·'))?.getAttribute('aria-pressed')`), "false", "Cancel button exits letter-pick mode");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Cancel button does not spend a hint");

await dragMouse(bonusWord);
await sleep(150);
let saved = await saveData();
let dailySaved = Object.values(saved.daily)[0];
assert.ok(dailySaved.claimedBonusWords.includes(bonusWord), "Bonus word is recorded without coins");
assert.equal(dailySaved.hintsUsed, 0, "Bonus word does not change hint allowance");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Bonus word leaves free hints unchanged");
await dragMouse(bonusWord);
assert.match(await evaluate(`document.querySelector('[role="status"]')?.textContent`), /already/);
assert.equal(Object.values((await saveData()).daily)[0].claimedBonusWords.length, 1, "Duplicate bonus word is not counted twice");

await evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Hint ·'))?.click()`);
await sleep(200);
assert.equal(await remainingHints(), 2, "Single-cell hint consumes one of the 3 free hints");
assert.ok(Number(await evaluate(`document.querySelector('[title^="Puzzle score"]')?.textContent?.replace(/\\D/g, '')`)) > 0, "Hint scores newly revealed cells");

await evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Letter ·'))?.click()`);
await sleep(100);
const letterPick = await evaluate(`(() => {
  const hiddenKeys = new Set([...document.querySelectorAll('[role="gridcell"]')]
    .filter((cell) => !cell.textContent?.trim())
    .map((cell) => {
      const match = cell.getAttribute('aria-label')?.match(/row (\\d+), column (\\d+)/);
      return Number(match[1]) - 1 + ':' + (Number(match[2]) - 1);
    }));
  const cellsByLetter = {};
  for (const word of ${JSON.stringify(daily.words)}) {
    for (let index = 0; index < word.text.length; index += 1) {
      const row = word.row + (word.direction === 'down' ? index : 0);
      const column = word.column + (word.direction === 'across' ? index : 0);
      if (!hiddenKeys.has(row + ':' + column)) continue;
      cellsByLetter[word.text[index]] = true;
    }
  }
  const letter = Object.keys(cellsByLetter)[0];
  const button = [...document.querySelectorAll('[data-letter-node-id]')].find((candidate) => candidate.getAttribute('aria-label')?.startsWith('Letter ' + letter + ','));
  button.click();
  return letter;
})()`);
await sleep(200);
assert.match(await evaluate(`document.querySelector('[role="status"]')?.textContent`), new RegExp(`^Revealed \\d+ hidden .* for ${letterPick}`), "Letter hint reveals spaces for the picked letter");
assert.equal(await remainingHints(), 1, "Letter hint shares the same free hint pool");

await evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Hint ·'))?.click()`);
await sleep(200);
assert.equal(await remainingHints(), 0, "Third hint exhausts the free allowance");
assert.equal(await evaluate(`[...document.querySelectorAll('button')].filter((b) => b.textContent?.includes('Hint ·') || b.textContent?.includes('Letter ·')).every((b) => b.disabled)`), true, "Both hint buttons disable at 0 remaining hints");

for (const word of daily.words) await dragMouse(word.text);
await waitFor(`document.body.innerText.includes('Today’s connections are complete')`, "daily completion dialog");
const dailySave = await saveData();
assert.equal(dailySave.version, 2, "Save data uses version 2");
assert.equal("coins" in dailySave, false, "No top-level wallet persisted");
const dailyEntryState = Object.values(dailySave.daily)[0];
assert.equal("coins" in dailyEntryState, false, "Per-puzzle state has no coins");
assert.equal(dailyEntryState.hintsUsed, 3, "Daily persisted hint usage");
assert.equal(dailyEntryState.claimedBonusWords.length, 1, "Bonus word persisted alongside completion");
await writeFile(".next/letter-link-desktop.png", Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));

await reloadGame();
assert.match(await evaluate(`document.querySelector('main')?.innerText`), /Complete/);
assert.equal(await remainingHints(), 0, "Used hints stay used after reload");

await evaluate(`(() => {
  const current = JSON.parse(localStorage.getItem('wordless:letter-links:save:v1'));
  const activeDaily = Object.values(current.daily)[0];
  localStorage.setItem('wordless:letter-links:save:v1', JSON.stringify({
    version: 1,
    coins: 888,
    daily: {
      ...current.daily,
      '2026-01-01:en-US:1:untouched-legacy': { ...activeDaily, coins: 77, hintsUsed: 9 },
    },
    practice: {
      'untouched-practice-legacy': { ...activeDaily, completed: false, solvedWordIds: [], coins: 33, hintsUsed: 4 },
    },
    recentPractice: [],
  }));
})()`);
await reloadGame();
assert.match(await evaluate(`document.querySelector('main')?.innerText`), /Complete/, "Legacy v1 save with coins keeps completed progress");
assert.equal(await remainingHints(), 0, "Legacy save preserves hint usage and ignores legacy coins");
const migratedLegacySave = await saveData();
assert.equal("coins" in migratedLegacySave, false, "Legacy save is rewritten without top-level wallet");
assert.equal(Object.values(migratedLegacySave.daily).every((entry) => !("coins" in entry)), true, "All persisted daily entries drop nested legacy coins on mount persist");
assert.equal(Object.values(migratedLegacySave.practice).every((entry) => !("coins" in entry)), true, "All persisted practice entries drop nested legacy coins on mount persist");
assert.equal(migratedLegacySave.daily["2026-01-01:en-US:1:untouched-legacy"]?.hintsUsed, 9, "Historical hintsUsed above 3 is preserved on untouched legacy entries");

await switchLetterLinksModeViaSidebar("Unlimited", "/letter-link-game?mode=unlimited");
await waitFor(`location.search.includes('mode=unlimited') && document.querySelector('main')?.innerText.includes('Free play')`, "sidebar Unlimited switches to practice mode");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Practice puzzle starts with its own full hint allowance");
const initialPracticeId = (await saveData()).recentPractice[0];
await sleep(600);
assert.equal((await saveData()).recentPractice[0], initialPracticeId, "Practice board stays stable and is never swapped after selection");
assert.equal(await evaluate(`document.querySelectorAll('[role="tab"]').length`), 0, "Mode selection lives in the sidebar rather than in-page tabs");
await evaluate(`document.querySelector('button[aria-label="Open navigation menu"]')?.click()`);
await waitFor(`document.querySelector('button[aria-label="Close navigation menu"]') !== null`, "sidebar reopened to verify active mode");
assert.equal(await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent?.trim() === 'Unlimited')?.getAttribute('aria-pressed')`), "true", "Sidebar Unlimited switch reflects URL practice mode");
await evaluate(`document.querySelector('button[aria-label="Close navigation menu"]')?.click()`);
await waitFor(`document.querySelector('button[aria-label="Close navigation menu"]') === null`, "sidebar closed");
await evaluate(`document.querySelector('[aria-label="Letter wheel"]')?.scrollIntoView({ block: 'center' })`);

const practiceId = (await saveData()).recentPractice[0];
const practice = levels.filter((level) => level.id === practiceId && level.mode === "practice").sort((a, b) => b.contentVersion - a.contentVersion)[0];
assert.ok(practice, "Practice level should match the most recently selected practice ID in save");
for (const word of practice.words) await keyboardWord(word.text);
await waitFor(`document.body.innerText.includes('Beautifully connected')`, "keyboard practice completion");
assert.equal((await saveData()).practice[practice.id]?.completed, true, "Keyboard-completed practice is saved as completed");
await evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Next puzzle'))?.click()`);
await sleep(300);
assert.equal(await evaluate(`document.querySelector('[data-letter-node-id]')?.disabled`), false, "Next practice level must never be a completed, disabled board");
assert.equal(await evaluate(`document.activeElement?.hasAttribute('data-letter-node-id')`), true, "Closing completion dialog restores focus to a playable letter button");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Next practice puzzle also has 3 free hints");

await evaluate(`document.querySelector('section#how-to-play')?.scrollIntoView({ block: 'start' })`);
await sleep(300);
assert.equal(await evaluate(`document.querySelectorAll('section#how-to-play').length`), 1, "Single #how-to-play anchor belongs to visual demos section");
assert.equal(await evaluate(`document.querySelectorAll('section#how-to-play [data-demo-card]').length`), 4, "How-to-play section renders 4 visual demo cards");
assert.equal(await evaluate(`[...document.querySelectorAll('section#how-to-play [data-demo-card]')].every((card) => !card.querySelector('button[aria-label^="Pause "]') && Number(card.getAttribute('data-step-index')) === Number(card.getAttribute('data-step-count')) - 1)`), true, "Reduced-motion preference starts all demos paused on final frame");

await evaluate(`(() => {
  const card = document.querySelector('[data-demo-card="hints"]');
  const dot = card.querySelector('button[aria-label^="Show step 4:"]');
  if (!dot) throw new Error("Missing hints demo step 4 button");
  dot.click();
})()`);
assert.equal(await evaluate(`document.querySelector('[data-demo-card="hints"]').getAttribute('data-step-index')`), "3", "Clicking a demo step dot jumps to that frame and pauses");
assert.equal(await evaluate(`Boolean(document.querySelector('[data-demo-card="hints"] button[aria-label^="Pause "]'))`), false, "Step-dot click leaves demo paused");

await evaluate(`(() => {
  const button = document.querySelector('[data-demo-card="hints"] button[aria-label^="Play "]');
  if (!button) throw new Error("Missing Play button on hints demo");
  button.click();
})()`);
await waitFor(`Number(document.querySelector('[data-demo-card="hints"]').getAttribute('data-step-index')) !== 3`, "demo frame advances after pressing Play");
await evaluate(`(() => {
  const button = document.querySelector('[data-demo-card="hints"] button[aria-label^="Pause "]');
  if (!button) throw new Error("Expected hints demo to be playing before pause");
  button.click();
})()`);

await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
await sleep(200);
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await waitFor(`[...document.querySelectorAll('section#how-to-play [data-demo-card]')].every((card) => !card.querySelector('button[aria-label^="Pause "]') && Number(card.getAttribute('data-step-index')) === Number(card.getAttribute('data-step-count')) - 1)`, "live reduced-motion change pauses all demos on final frame");

await evaluate(`document.querySelector('button[aria-label="How to play Letter Links"]')?.click()`);
await waitFor(`document.querySelector('[role="dialog"]')?.textContent?.includes('How to play')`, "help dialog open for demo link");
await evaluate(`(() => {
  const link = [...document.querySelectorAll('[role="dialog"] a')].find((anchor) => anchor.textContent?.includes('Watch demos & guide'));
  if (!link) throw new Error("Missing Watch demos & guide link");
  link.click();
})()`);
await waitFor(`!document.querySelector('[role="dialog"]')?.textContent?.includes('How to play')`, "help dialog closed after demo link click");
await waitFor(`Math.abs(document.getElementById('how-to-play').getBoundingClientRect().top) < 120`, "help dialog demo link scrolls to demos section");
await waitFor(`document.activeElement === document.getElementById('how-to-play')`, "After help-dialog link jump, keyboard focus lands on demos section rather than body");

await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await evaluate(`document.querySelector('[aria-label="Letter wheel"]')?.scrollIntoView({ block: 'center' })`);
await sleep(800);
const wheelButtonsOverlap = await evaluate(`(() => {
  const rects = [...document.querySelectorAll('[data-letter-node-id]')].map((button) => button.getBoundingClientRect());
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i], b = rects[j];
      const distance = Math.hypot((a.left + a.right) / 2 - (b.left + b.right) / 2, (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2);
      if (distance < a.width + 2) return true;
    }
  }
  return false;
})()`);
assert.equal(wheelButtonsOverlap, false, "Letter buttons on mobile wheel do not overlap");
const nextPracticeId = (await saveData()).recentPractice[0];
const nextPractice = levels.filter((level) => level.id === nextPracticeId && level.mode === "practice" && level.id !== practice.id).sort((a, b) => b.contentVersion - a.contentVersion)[0];
assert.ok(nextPractice, "Next practice level should rotate");
const scrollBefore = await evaluate("window.scrollY");
await sleep(500);
const settledScroll = await evaluate("window.scrollY");
await dragTouch(nextPractice.words[0].text);
const scrollAfter = await evaluate("window.scrollY");
assert.equal(await evaluate("window.scrollX"), 0, "Mobile page must not be horizontally scrolled");
assert.equal(scrollAfter, settledScroll, "Touch dragging must not scroll the page");
assert.equal(scrollBefore === scrollAfter || settledScroll === scrollAfter, true, "Touch interaction leaves page position stable");
assert.match(await evaluate(`document.querySelector('[role="status"]')?.textContent`), /connected/);
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Solving target words does not spend free hints");
assert.equal(await evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), true, "Mobile layout must not overflow horizontally");
await writeFile(".next/letter-link-mobile.png", Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
await switchLetterLinksModeViaSidebar("Daily", "/letter-link-game");
await waitFor(`!location.search.includes('mode=') && document.querySelector('main')?.innerText.includes(${JSON.stringify(daily.theme.label)})`, "sidebar Daily returns to daily mode");
assert.equal(await remainingHints(), 0, "Switching back to Daily preserves its used-up hint allowance");
await evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent?.includes('Continue in practice'))?.click()`);
await waitFor(`location.search.includes('mode=unlimited') && document.querySelector('main')?.innerText.includes('Free play')`, "Continue in practice button switches via URL to practice");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Continue in practice keeps independent practice hint allowance");
await switchLetterLinksModeViaSidebar("Daily", "/letter-link-game");
await waitFor(`!location.search.includes('mode=') && document.querySelector('main')?.innerText.includes(${JSON.stringify(daily.theme.label)})`, "sidebar Daily after Continue in practice returns to daily mode");
await evaluate(`window.__advanceLetterLinkTime(86400000); document.dispatchEvent(new Event('visibilitychange'))`);
await waitFor(`document.querySelector('main')?.innerText.includes(${JSON.stringify(nextDaily.theme.label)})`, "UTC daily rollover while the page remains open");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "New UTC daily starts with 3 free hints");

const baseUrl = process.env.LETTER_LINK_BASE_URL ?? "http://127.0.0.1:3000/letter-link-game";
await send("Page.navigate", { url: `${baseUrl}?mode=unlimited` });
await waitFor(`document.readyState === "complete" && location.search.includes('mode=unlimited') && document.querySelector('main')?.innerText.includes('Free play') && document.querySelectorAll('[data-letter-node-id]').length > 0`, "direct ?mode=unlimited load opens practice mode");
await sleep(600);
assert.equal(await evaluate(`location.search.includes('mode=unlimited')`), true, "Direct practice URL stays on unlimited mode after mount");
assert.equal(await evaluate(`(window.__replacedUrls || []).some((url) => !String(url).includes('mode='))`), false, "Direct ?mode=unlimited load never bounces through Daily URL during mount");
assert.equal(await remainingHints(), FREE_HINTS_PER_PUZZLE, "Direct practice URL starts with full free hints");
await send("Page.navigate", { url: `${baseUrl}?mode=practice` });
await waitFor(`document.readyState === "complete" && location.search.includes('mode=unlimited') && document.querySelector('main')?.innerText.includes('Free play')`, "direct ?mode=practice load normalizes to unlimited practice");
await sleep(300);
assert.equal(await evaluate(`(window.__replacedUrls || []).some((url) => !String(url).includes('mode='))`), false, "Direct ?mode=practice load never bounces through Daily URL");
assert.equal(exceptions.length, 0, `Browser exceptions: ${JSON.stringify(exceptions)}`);

console.log(`Browser checks passed: no-coin UI, pre-opened cells, letter-hint Escape + Cancel without spending hints, bonus collection + duplicate guard, 3 shared free hints (single-cell + letter + limit disable), daily completion + reload persistence, legacy v1 save migration (top-level + nested coins stripped, historical hintsUsed kept), independent practice hints, keyboard completion of ${practice.id}, fresh next practice ${nextPractice.id}, visual demos (4 cards, reduced-motion initial + live-change pause on final frame, step-dot jump, play advances via polling, help-dialog link scroll + section focus), mobile non-overlap + touch + layout, UTC rollover to ${nextDaily.id} with fresh hints.`);
await send("Target.disposeTarget", { targetId: target.id }).catch(() => {});
socket.close();
