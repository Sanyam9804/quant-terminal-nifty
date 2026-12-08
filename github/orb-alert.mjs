// NIFTY ORB 40 alert job for GitHub Actions. Stateless runner + a small state file so each signal is sent once.
//
// Rules are the same as custom/nifty-orb-40.js (it is imported, not copied): range 9:15-9:45 IST,
// lines 40 points above the range high and below the range low, a 1-minute candle CLOSING beyond a
// line = CALL BUY / PUT BUY. Only fully closed candles count.
//
// Env: ALERT_WEBHOOK_URL (Discord / Slack / Telegram sendMessage URL incl. ?chat_id=...), STATE_FILE,
//      DRY_RUN=1 (print, don't send), TEST_MESSAGE=1 (send one test message and stop),
//      LOOKBACK_MIN (ignore signals older than this, default 30), MODE ("First per side each day" | "Every new cross").
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ind = (await import(path.join(here, "..", "custom", "nifty-orb-40.js"))).default;
const HOOK = (process.env.ALERT_WEBHOOK_URL || "").trim();
const DRY = process.env.DRY_RUN === "1";
const STATE_FILE = process.env.STATE_FILE || path.join(here, "sent.json");
const LOOKBACK = Number(process.env.LOOKBACK_MIN || 30) * 60;
const MODE = process.env.MODE || "First per side each day";

async function send(text) {
  console.log("ALERT:", text);
  if (DRY) return;
  if (!/^https:\/\/\S+$/.test(HOOK)) throw new Error("ALERT_WEBHOOK_URL is missing or not an https URL");
  const host = new URL(HOOK).host;
  const body = host.includes("discord") ? { content: text } : { text };
  const r = await fetch(HOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`webhook failed: HTTP ${r.status}`);
}

if (process.env.TEST_MESSAGE === "1") {
  await send("NIFTY ORB 40: test message. Your GitHub alert job can reach this chat.");
  process.exit(0);
}

const ist = (t) => new Date((t + 19800) * 1000).toISOString().slice(0, 16).replace("T", " ") + " IST";
const dayOf = (t) => Math.floor((t + 19800) / 86400);

const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?interval=1m&range=1d", { headers: { "User-Agent": "Mozilla/5.0" } });
if (!r.ok) { console.log(`Yahoo returned HTTP ${r.status}; nothing to do this run.`); process.exit(0); }
const x = (await r.json()).chart?.result?.[0];
if (!x?.timestamp) { console.log("No data from Yahoo; nothing to do this run."); process.exit(0); }
const q = x.indicators.quote[0];
let bars = x.timestamp.map((t, i) => ({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] })).filter((b) => b.close != null);
const now = Math.floor(Date.now() / 1000);
bars = bars.filter((b) => b.time + 60 <= now); // closed candles only
if (!bars.length) { console.log("No closed candles yet."); process.exit(0); }
const today = dayOf(bars.at(-1).time);
if (today !== dayOf(now)) { console.log("Latest candles are not from today (market holiday or closed). Nothing to do."); process.exit(0); }
bars = bars.filter((b) => dayOf(b.time) === today);

const p = { ...Object.fromEntries(ind.inputs.map((i) => [i.key, i.default])), mode: MODE };
const out = ind.calc(bars, p, {});

let state = {};
try { state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch {}
state = Object.fromEntries(Object.entries(state).filter(([k]) => k.startsWith(String(today)) )); // keep today only
const sent = (key) => state[key] === 1;
const mark = (key) => { state[key] = 1; };
let n = 0;

// 1) Once per day, when the range is complete, send the levels.
const lastI = bars.length - 1;
if (!Number.isNaN(out.upper[lastI]) && !sent(`${today}:levels`)) {
  await send(`NIFTY ORB range set (9:15-9:45): high ${out.rangeHigh[lastI].toFixed(2)}, low ${out.rangeLow[lastI].toFixed(2)}.\nCall line ${out.upper[lastI].toFixed(2)} | Put line ${out.lower[lastI].toFixed(2)}. A 1-min candle must CLOSE beyond a line.`);
  mark(`${today}:levels`); n++;
}

// 2) Signals on closed candles.
for (const m of out.markers) {
  const key = `${today}:${m.time}:${m.text}`;
  if (sent(key)) continue;
  if (now - m.time > LOOKBACK) { mark(key); continue; } // too old to be useful: remember it, don't send
  const b = bars.find((c) => c.time === m.time);
  const line = m.text === "CALL BUY" ? out.upper[bars.indexOf(b)] : out.lower[bars.indexOf(b)];
  await send(`NIFTY ${m.text}: 1-min candle ${ist(m.time)} closed at ${b.close.toFixed(2)}, ${m.text === "CALL BUY" ? "above" : "below"} the ${line.toFixed(2)} line.\n(Index points, not option price. Not financial advice.)`);
  mark(key); n++;
}

fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
console.log(`Done. ${n} message(s) sent. Candles: ${bars.length}, newest ${ist(bars.at(-1).time)}.`);
