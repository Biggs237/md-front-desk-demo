// Shared helpers for the API functions. Files starting with _ are not deployed as routes.
const crypto = require("node:crypto");

const HOUR = 60 * 60 * 1000;

// Best-effort, in-memory (per warm function instance) rate limit state.
const state = { ok: new Map(), bad: new Map(), total: [] };

function recent(list) {
  const cutoff = Date.now() - HOUR;
  return list.filter((t) => t > cutoff);
}
function count(map, key) {
  const list = recent(map.get(key) || []);
  map.set(key, list);
  return list.length;
}
function add(map, key) {
  const list = map.get(key) || [];
  list.push(Date.now());
  map.set(key, list);
}

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd) return fwd.split(",")[0].trim();
  return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "unknown";
}

function sameCode(given, expected) {
  const a = crypto.createHash("sha256").update(String(given)).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

// Returns null when the request may continue, or { status, error } to send back.
function checkCode(req, ip, maxBad) {
  const demoCode = process.env.DEMO_CODE;
  if (!demoCode) return { status: 503, error: "Demo is not configured" };
  if (count(state.bad, ip) >= maxBad) return { status: 429, error: "Too many wrong codes. Try again later." };
  const given = req.headers["x-demo-code"];
  if (typeof given !== "string" || !given || !sameCode(given.trim(), demoCode)) {
    add(state.bad, ip);
    return { status: 401, error: "Access code not accepted" };
  }
  return null;
}

module.exports = { state, recent, count, add, clientIp, sameCode, checkCode };
