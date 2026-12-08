// Render entry point for Quant Terminal.
//
// Quant Terminal only answers to "localhost" and has no login, so it can't be put on the internet
// as is. This file starts the app privately on 127.0.0.1 and puts a password-protected reverse
// proxy in front of it on Render's public port. The app's own code is not changed.
//
// Environment variables (set them in the Render dashboard, never in the repo):
//   QT_PASS         required. The password. The server refuses to start without it.
//   QT_USER         optional. The user name (default: trader).
//   QT_WEBHOOK_URL  optional. Discord / Slack / Telegram URL. Alerts are POSTed there.
//   QT_DATA_DIR     optional. Where saved data lives (point it at a Render disk, e.g. /var/data).
//   PORT            set by Render.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const PUBLIC_PORT = Number(process.env.PORT) || 10000;
const INNER_PORT = 18777;
const INNER = `127.0.0.1:${INNER_PORT}`;
const USER = process.env.QT_USER || "trader";
const PASS = process.env.QT_PASS || "";
const WEBHOOK = (process.env.QT_WEBHOOK_URL || "").trim();
const DATA_DIR = process.env.QT_DATA_DIR || path.join(root, "data");

if (PASS.length < 8) {
  console.error("QT_PASS is missing or shorter than 8 characters. Set it in the Render dashboard (Environment).");
  process.exit(1);
}

// First start on a new disk: seed the NIFTY watchlist and chart settings.
fs.mkdirSync(DATA_DIR, { recursive: true });
const stateFile = path.join(DATA_DIR, "state.json");
if (!fs.existsSync(stateFile)) fs.copyFileSync(path.join(here, "seed-state.json"), stateFile);

// ---- start the app privately ----
const app = spawn(process.execPath, [path.join(root, "server.js")], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, HOST: "127.0.0.1", PORT: String(INNER_PORT), QT_DATA_DIR: DATA_DIR, QT_OPEN: "0" },
});
app.on("exit", (code) => {
  console.error(`Quant Terminal exited (${code}). Exiting so Render restarts it.`);
  process.exit(1);
});
process.on("SIGTERM", () => { app.kill("SIGTERM"); setTimeout(() => process.exit(0), 500); });

// ---- password check (HTTP Basic over Render's HTTPS) ----
const sha = (s) => crypto.createHash("sha256").update(s).digest();
const wantUser = sha(USER), wantPass = sha(PASS);
const fails = new Map(); // ip -> { n, until }

function authorised(req) {
  const m = /^Basic (.+)$/i.exec(req.headers.authorization || "");
  if (!m) return false;
  const [u, ...rest] = Buffer.from(m[1], "base64").toString("utf8").split(":");
  const okU = crypto.timingSafeEqual(sha(u), wantUser);
  const okP = crypto.timingSafeEqual(sha(rest.join(":")), wantPass);
  return okU && okP;
}

const server = http.createServer((req, res) => {
  if (req.url === "/healthz") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("ok"); }

  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const f = fails.get(ip);
  if (f && f.until > Date.now()) { res.writeHead(429, { "retry-after": "60" }); return res.end("Too many attempts. Wait a minute."); }

  if (!authorised(req)) {
    const n = (f?.n || 0) + 1;
    fails.set(ip, { n, until: n >= 5 ? Date.now() + 60_000 : 0 });
    res.writeHead(401, { "www-authenticate": 'Basic realm="Quant Terminal"', "content-type": "text/plain" });
    return res.end("Login required");
  }
  fails.delete(ip);

  // Present the request to the app as if it came from the same computer.
  const headers = { ...req.headers, host: INNER };
  delete headers.authorization;
  delete headers["x-forwarded-for"];
  delete headers["x-forwarded-host"];
  if (headers.origin) headers.origin = `http://${INNER}`;
  const up = http.request({ host: "127.0.0.1", port: INNER_PORT, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("Quant Terminal is starting. Try again in a few seconds."); });
  res.on("close", () => up.destroy());
  req.pipe(up);
});
server.listen(PUBLIC_PORT, "0.0.0.0", () => console.log(`Public (password protected) on port ${PUBLIC_PORT}`));

// ---- once the app is up: make sure the two NIFTY ORB alerts exist, and point them at the webhook ----
const call = (method, p, body) =>
  new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request(
      { host: "127.0.0.1", port: INNER_PORT, method, path: p, headers: { host: INNER, "x-qt": "1", origin: `http://${INNER}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } },
      (x) => { let s = ""; x.on("data", (d) => (s += d)); x.on("end", () => { try { resolve(JSON.parse(s)); } catch { resolve(s); } }); },
    );
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });

async function setup() {
  for (let i = 0; i < 60; i++) {
    try { if ((await call("GET", "/api/health")).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  const list = await call("GET", "/api/alerts");
  const mine = Array.isArray(list) ? list : [];
  for (const side of ["call", "put"]) {
    const label = side === "call" ? "CALL BUY" : "PUT BUY";
    const existing = mine.find((a) => a.indicators?.orb?.id === "custom:nifty-orb-40-alerts" && a.conditions?.[0]?.left === `orb.${side}`);
    if (!existing) {
      await call("POST", "/api/alerts", {
        symbol: "YAHOO:^NSEI", tf: "1m",
        indicators: { orb: { id: "custom:nifty-orb-40-alerts", params: {} } },
        conditions: [{ left: `orb.${side}`, op: ">", right: 0 }],
        trigger: "oncePerBarClose",
        message: `NIFTY ORB: ${label} (1m close beyond 40-pt line)`,
        ...(WEBHOOK ? { webhook: WEBHOOK } : {}),
      });
      console.log(`Created alert: ${label}`);
    } else if (WEBHOOK && existing.webhook !== WEBHOOK) {
      await call("PATCH", `/api/alerts/${existing.id}`, { webhook: WEBHOOK });
      console.log(`Updated webhook on alert: ${label}`);
    }
  }
  if (!WEBHOOK) console.log("No QT_WEBHOOK_URL set: alerts will only show inside the app. Set one to get them on your phone.");
  // Data check from this server: Render's IPs are sometimes blocked by Yahoo.
  try {
    const c = await call("GET", "/api/candles?symbol=YAHOO:%5ENSEI&tf=1m");
    const n = c?.candles?.length || 0;
    console.log(n ? `NIFTY DATA OK: ${n} 1m candles, newest ${new Date(c.candles[n - 1].time * 1000).toISOString()}` : `NIFTY DATA FAILED: ${JSON.stringify(c).slice(0, 200)}`);
  } catch (e) { console.log("NIFTY DATA CHECK ERROR:", e.message); }
}
setup().catch((e) => console.log("setup error:", e.message));

// ---- free plan: ping our own public address every 10 minutes so Render doesn't put us to sleep ----
const self = process.env.RENDER_EXTERNAL_URL;
if (process.env.QT_KEEPALIVE === "1" && self) {
  setInterval(() => fetch(`${self}/healthz`).then((r) => console.log(`keep-alive ${r.status}`)).catch((e) => console.log("keep-alive failed:", e.message)), 10 * 60 * 1000);
}
