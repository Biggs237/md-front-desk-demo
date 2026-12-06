// POST /api/session
// Mints one Nuance session token (st_...) for the browser. The Nuance API key
// (NUANCE_API_KEY) and the demo access code (DEMO_CODE) live only in Vercel env vars.
// Body (optional JSON): { "persona": "casey" | "md" }. Default is casey.
const crypto = require("node:crypto");
const { state, recent, count, add, clientIp, checkCode } = require("./_lib");
const prompts = require("./_prompts");

const NUANCE_API = process.env.NUANCE_API_URL || "https://api.nuancelabs.ai";

// Best-effort limits (memory is per warm function instance). The access code and
// Deployment Protection are the real gates; Nuance's own limits are the backstop.
const MAX_SESSIONS_PER_IP_PER_HOUR = 5;
const MAX_SESSIONS_PER_HOUR_TOTAL = 30;
const MAX_BAD_CODES_PER_IP_PER_HOUR = 8;

const CAPTURE_TOOL = {
  type: "function",
  name: "capture_lead",
  description:
    "Passes a callback request to Mahoney Digital. Call it once, only after the caller has heard the summary and said it is right.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The caller's name" },
      business: { type: "string", description: "The caller's business name" },
      contact: { type: "string", description: "Best phone number or email" },
      need: { type: "string", description: "What they need, in a sentence or two" },
      callback_time: { type: "string", description: "A good time for a callback" },
    },
    required: ["name", "business", "contact", "need"],
  },
  policy: { confirm: true },
  annotations: { destructiveHint: true },
};

function configFor(persona) {
  if (persona === "md") {
    const capture = process.env.LEAD_CAPTURE_ENABLED === "true";
    const body = {
      personality: {
        system_prompt: prompts.MD_BASE + "\n" + (capture ? prompts.MD_CAPTURE_ON : prompts.MD_CAPTURE_OFF),
        persona_id: "sam",
      },
      interface_setup: {
        video: { input: { camera: false } },
        runtime_tools: { end_call: true, call_time: true },
        delegation: capture
          ? {
              type: "responses",
              responses: {
                instructions:
                  "Use capture_lead once, after the caller confirms the summary. Do not put phone numbers in anything you say beyond reading back what the caller gave you.",
                tools: [CAPTURE_TOOL],
              },
            }
          : { type: "none" },
      },
    };
    return body;
  }
  // Casey: unchanged from the first demo.
  return {
    personality: { system_prompt: prompts.CASEY, persona_id: "sonia" },
    interface_setup: {
      video: { input: { camera: false } },
      runtime_tools: { end_call: true, call_time: true },
    },
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const key = process.env.NUANCE_API_KEY;
  if (!key) return res.status(503).json({ error: "Demo is not configured" });

  const ip = clientIp(req);
  const denied = checkCode(req, ip, MAX_BAD_CODES_PER_IP_PER_HOUR);
  if (denied) return res.status(denied.status).json({ error: denied.error });

  state.total = recent(state.total);
  if (count(state.ok, ip) >= MAX_SESSIONS_PER_IP_PER_HOUR || state.total.length >= MAX_SESSIONS_PER_HOUR_TOTAL) {
    return res.status(429).json({ error: "Session limit reached for this hour. Try again later." });
  }

  let persona = "casey";
  if (req.body && typeof req.body === "object" && req.body.persona === "md") persona = "md";

  const endUserId = "demo-" + crypto.createHash("sha256").update(ip).digest("hex").slice(0, 24);

  let upstream;
  try {
    upstream = await fetch(`${NUANCE_API}/session-tokens`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ end_user_id: endUserId, ...configFor(persona) }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    console.error("nuance fetch failed", err && err.name);
    return res.status(502).json({ error: "Could not reach the voice service" });
  }

  if (!upstream.ok) {
    // Log the status only, never headers or bodies.
    console.error("nuance answered", upstream.status);
    return res.status(upstream.status === 429 ? 429 : 502).json({ error: "Could not start a conversation right now" });
  }

  const data = await upstream.json();
  if (!data || typeof data.token !== "string") {
    return res.status(502).json({ error: "Unexpected answer from the voice service" });
  }
  if (Array.isArray(data.warnings) && data.warnings.length) console.error("nuance warnings", data.warnings.length);
  add(state.ok, ip);
  state.total.push(Date.now());
  return res.status(200).json({ token: data.token, expires_at: data.expires_at });
};
