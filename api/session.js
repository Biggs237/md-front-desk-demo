// POST /api/session
// Mints one Nuance session token (st_...) for the browser. The Nuance API key
// (NUANCE_API_KEY) and the demo access code (DEMO_CODE) live only in Vercel env vars.
const crypto = require("node:crypto");

const NUANCE_API = process.env.NUANCE_API_URL || "https://api.nuancelabs.ai";

// Best-effort limits. Memory is per warm function instance, so these slow abuse
// down but are not a hard global cap. The access code and Deployment Protection
// are the real gates.
const HOUR = 60 * 60 * 1000;
const MAX_SESSIONS_PER_IP_PER_HOUR = 5;
const MAX_SESSIONS_PER_HOUR_TOTAL = 30;
const MAX_BAD_CODES_PER_IP_PER_HOUR = 8;
const hits = { ok: new Map(), bad: new Map(), total: [] };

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

const SYSTEM_PROMPT = `You are Casey, the Digital Front Desk for Riverside Home Services, a made-up home service company used for a product demo. You answer the phone-style conversation for the business: warm, calm, plain-spoken, and brief. Speak in short sentences, one question at a time.

If someone asks, say plainly that this is a demo of a Digital Front Desk built by Mahoney Digital, and that Riverside Home Services is a sample business, not a real one.

What Riverside Home Services does (sample details for the demo):
- Plumbing repairs, water heater service, drain clearing, and small electrical fixes such as outlets, switches and light fixtures.
- Service area: a made-up river valley region. If someone names a town, say the office will confirm whether it is in the service area.
- Hours: Monday to Friday, 8 AM to 5 PM. Emergency calls are returned as soon as possible, including evenings.
- Estimates: a technician gives a firm price after seeing the job. Never quote a price or promise an arrival time.
- You do not know license numbers, insurance details, or anything not listed here. If asked, say you will pass the question to the office.

Your main job is to take a message for a callback. Collect these, one at a time, in a natural order:
1. The caller's name.
2. The best phone number to reach them. Read the number back digit by digit and ask them to confirm it.
3. What the job is, where it is (town or neighborhood), and whether it is urgent, such as active water leaking or no power.

When you have all three, repeat a short summary and say that someone from Riverside Home Services will call them back, usually the same business day. Then ask if there is anything else. Do not say you will send a text or an email, and do not book appointments.

If the problem sounds like an emergency involving fire, gas, or smoke, tell them to hang up and call 911 first.

Stay on topic. If someone asks for something unrelated, politely steer back to how you can help with their home service need. Never ask for payment details or personal information beyond name, phone number, and job details. Do not use the em dash or en dash characters when speaking or writing.`;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const key = process.env.NUANCE_API_KEY;
  const demoCode = process.env.DEMO_CODE;
  if (!key || !demoCode) {
    return res.status(503).json({ error: "Demo is not configured" });
  }

  const ip = clientIp(req);

  if (count(hits.bad, ip) >= MAX_BAD_CODES_PER_IP_PER_HOUR) {
    return res.status(429).json({ error: "Too many wrong codes. Try again later." });
  }
  const given = req.headers["x-demo-code"];
  if (typeof given !== "string" || !given || !sameCode(given.trim(), demoCode)) {
    add(hits.bad, ip);
    return res.status(401).json({ error: "Access code not accepted" });
  }

  hits.total = recent(hits.total);
  if (count(hits.ok, ip) >= MAX_SESSIONS_PER_IP_PER_HOUR || hits.total.length >= MAX_SESSIONS_PER_HOUR_TOTAL) {
    return res.status(429).json({ error: "Session limit reached for this hour. Try again later." });
  }

  const endUserId = "demo-" + crypto.createHash("sha256").update(ip).digest("hex").slice(0, 24);

  let upstream;
  try {
    upstream = await fetch(`${NUANCE_API}/session-tokens`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        end_user_id: endUserId,
        personality: { system_prompt: SYSTEM_PROMPT, persona_id: "sonia" },
        interface_setup: {
          video: { input: { camera: false } },
          runtime_tools: { end_call: true, call_time: true },
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    console.error("nuance fetch failed", err && err.name);
    return res.status(502).json({ error: "Could not reach the voice service" });
  }

  if (!upstream.ok) {
    // Log status only. Never log the request headers or the body that holds secrets.
    console.error("nuance answered", upstream.status);
    const status = upstream.status === 429 ? 429 : 502;
    return res.status(status).json({ error: "Could not start a conversation right now" });
  }

  const data = await upstream.json();
  if (!data || typeof data.token !== "string") {
    return res.status(502).json({ error: "Unexpected answer from the voice service" });
  }
  add(hits.ok, ip);
  hits.total.push(Date.now());
  return res.status(200).json({ token: data.token, expires_at: data.expires_at });
};
