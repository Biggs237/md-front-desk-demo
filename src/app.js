const MAX_SECONDS = 300; // session length cap: 5 minutes

const PERSONAS = {
  casey: {
    name: "Casey",
    greet: "Greet the caller as the Digital Front Desk for Riverside Home Services, mention in one short phrase that this is a demo, and ask how you can help.",
    body: null,
  },
  md: {
    name: "Taylor",
    greet: "Greet the caller as the demo front desk assistant for Mahoney Digital, mention in one short phrase that this is a preview demo, and ask how you can help.",
    body: JSON.stringify({ persona: "md" }),
  },
};
const persona = PERSONAS[document.body.dataset.persona] || PERSONAS.casey;

const $ = (s) => document.querySelector(s);
const video = $("#avatar-video");
const audio = $("#avatar-audio");
const transcript = $("#transcript");
const statusEl = $("#status");
const startBtn = $("#start");
const hangBtn = $("#hang-up");
const codeInput = $("#code");
const stage = $("#stage");

let conversation = null;
let currentLine = null;

function setStatus(text) { statusEl.textContent = text; }

function addLine(who, text) {
  const p = document.createElement("p");
  p.className = "line " + who;
  const b = document.createElement("b");
  b.textContent = who === "agent" ? persona.name : "You";
  p.append(b, document.createTextNode(" " + text));
  transcript.append(p);
  transcript.scrollTop = transcript.scrollHeight;
  return p;
}

function setRunning(running) {
  startBtn.hidden = running;
  hangBtn.hidden = !running;
  codeInput.disabled = running;
  stage.classList.toggle("live", running);
}

async function build() {
  const { createNuanceConversation } = await import("@nuancelabs/js-sdk");
  const c = createNuanceConversation({
    token: async () => {
      const code = codeInput.value.trim();
      const headers = { "x-demo-code": code };
      if (persona.body) headers["Content-Type"] = "application/json";
      const res = await fetch("/api/session", { method: "POST", headers, body: persona.body || undefined });
      if (!res.ok) {
        let msg = "Could not start a conversation.";
        try { msg = (await res.json()).error || msg; } catch (_) {}
        const err = new Error(msg);
        err.userMessage = msg;
        throw err;
      }
      return (await res.json()).token;
    },
    maxSessionSeconds: MAX_SECONDS,
    mediaDevices: { cameraEnabled: false },
  });

  c.onChange((event) => {
    switch (event.type) {
      case "avatar-preparing": setStatus(persona.name + " is getting ready. This can take up to 30 seconds."); break;
      case "join-slow": setStatus("Still connecting. A VPN or privacy setting can block calls."); break;
      case "tracks-changed":
        c.avatar.videoTrack?.attach(video);
        c.avatar.audioTrack?.attach(audio);
        break;
      case "avatar-presented":
        setStatus("Connected. Say hello, or wait for " + persona.name + " to greet you.");
        void c.sendInterfaceEvent({
          type: "response.create",
          response: { instructions: persona.greet },
        });
        break;
      case "session-ended":
        setStatus("Conversation ended. You can start another.");
        addLine("agent", "(Conversation over.)");
        setRunning(false);
        break;
      default: break;
    }
  });

  // Lead capture tool. Only called when the server mints a token with the tool, which
  // happens only when LEAD_CAPTURE_ENABLED=true. Otherwise this never fires.
  c.onToolCall(async (call) => {
    if (call.name !== "capture_lead") {
      await c.sendToolResult(call.callId, { error: { message: "Unknown tool" } });
      return;
    }
    try {
      const res = await fetch("/api/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-demo-code": codeInput.value.trim() },
        body: JSON.stringify(call.arguments || {}),
      });
      if (!res.ok) throw new Error("capture " + res.status);
      await c.sendToolResult(call.callId, { ok: true, message: "Passed along." });
    } catch (_) {
      await c.sendToolResult(call.callId, { error: { message: "Could not pass it along" } });
    }
  });

  c.onInterfaceEvent((event) => {
    if (event.type === "session.output_transcript.delta") {
      if (!currentLine) currentLine = addLine("agent", "");
      currentLine.append(document.createTextNode(String(event.delta)));
      transcript.scrollTop = transcript.scrollHeight;
    } else if (event.type === "session.output_audio.done") {
      currentLine = null;
    } else if (event.type === "session.input_transcript.done" && (event.transcript || event.text)) {
      addLine("you", String(event.transcript || event.text));
    }
  });
  return c;
}

startBtn.addEventListener("click", async () => {
  if (!codeInput.value.trim()) { setStatus("Enter the demo access code first."); codeInput.focus(); return; }
  transcript.textContent = "";
  currentLine = null;
  conversation = await build();
  setRunning(true);
  setStatus("Starting. Allow the microphone when your browser asks.");
  try {
    await conversation.connect();
  } catch (err) {
    setRunning(false);
    setStatus((err && err.userMessage) || (err && err.message) || "Could not start. Check the microphone and try again.");
  }
});

hangBtn.addEventListener("click", async () => {
  try { await conversation?.disconnect(); } catch (_) {}
  setRunning(false);
  setStatus("Conversation ended.");
});
