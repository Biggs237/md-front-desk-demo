// POST /api/capture
// Receives a lead the front desk character collected. DISABLED BY DEFAULT.
// Turn on with LEAD_CAPTURE_ENABLED=true and a delivery target in LEAD_WEBHOOK_URL.
// Nothing is delivered anywhere until both are set. Needs the same demo access code.
const { clientIp, checkCode, state, count, add } = require("./_lib");

const MAX_PER_IP_PER_HOUR = 10;
const FIELDS = { name: 120, business: 160, contact: 160, need: 600, callback_time: 160 };

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (process.env.LEAD_CAPTURE_ENABLED !== "true") return res.status(404).json({ error: "Not found" });
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const ip = clientIp(req);
  const denied = checkCode(req, ip, 8);
  if (denied) return res.status(denied.status).json({ error: denied.error });
  if (count(state.ok, "cap:" + ip) >= MAX_PER_IP_PER_HOUR) return res.status(429).json({ error: "Too many requests" });

  const hook = process.env.LEAD_WEBHOOK_URL;
  if (!hook) return res.status(501).json({ error: "No delivery target is configured" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const lead = {};
  for (const [k, max] of Object.entries(FIELDS)) {
    const v = body[k];
    if (typeof v === "string" && v.trim()) lead[k] = v.trim().slice(0, max);
  }
  for (const k of ["name", "business", "contact", "need"]) {
    if (!lead[k]) return res.status(400).json({ error: `Missing ${k}` });
  }
  lead.source = "md-front-desk-demo";
  lead.received_at = new Date().toISOString();

  try {
    const r = await fetch(hook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(lead),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return res.status(502).json({ error: "Delivery failed" });
  } catch (_) {
    return res.status(502).json({ error: "Delivery failed" });
  }
  add(state.ok, "cap:" + ip);
  return res.status(200).json({ ok: true });
};
