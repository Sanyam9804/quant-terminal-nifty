// Run by GitHub Actions: pulls the last ~5 sessions of NIFTY 1-minute candles into data.json.
import fs from "node:fs";
const out = new Map();
const now = Math.floor(Date.now() / 1000);
for (const [a, b] of [[now - 7 * 86400, now], [now - 14 * 86400, now - 6 * 86400]]) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?interval=1m&period1=${a}&period2=${b}`, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) { console.log("Yahoo HTTP", r.status); continue; }
  const x = (await r.json()).chart?.result?.[0];
  if (!x?.timestamp) continue;
  const q = x.indicators.quote[0];
  x.timestamp.forEach((t, i) => { if (q.close[i] != null) out.set(t, [t, q.open[i], q.high[i], q.low[i], q.close[i]]); });
}
const bars = [...out.values()].sort((a, b) => a[0] - b[0]);
if (!bars.length) { console.error("No data fetched"); process.exit(1); }
// keep the last 10 sessions
const day = (t) => Math.floor((t + 19800) / 86400);
const days = [...new Set(bars.map((b) => day(b[0])))].slice(-10);
const keep = bars.filter((b) => days.includes(day(b[0])));
fs.writeFileSync(new URL("./data.json", import.meta.url), JSON.stringify({ updated: now, symbol: "NIFTY 50 (^NSEI)", source: "Yahoo Finance", bars: keep }));
console.log(`wrote ${keep.length} bars, ${days.length} sessions, newest ${new Date(keep.at(-1)[0] * 1000).toISOString()}`);
