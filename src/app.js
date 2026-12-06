const MAX_SECONDS = 300; // session length cap: 5 minutes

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
  b.textContent = who === "agent" ? "Casey" : "You";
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
      const res = await fetch("/api/session", { method: "POST", headers: { "x-demo-code": code } });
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
      case "avatar-preparing": setStatus("Casey is getting ready. This can take up to 30 seconds."); break;
      case "join-slow": setStatus("Still connecting. A VPN or privacy setting can block calls."); break;
      case "tracks-changed":
        c.avatar.videoTrack?.attach(video);
        c.avatar.audioTrack?.attach(audio);
        break;
      case "avatar-presented":
        setStatus("Connected. Say hello, or wait for Casey to greet you.");
        void c.sendInterfaceEvent({
          type: "response.create",
          response: { instructions: "Greet the caller as the Digital Front Desk for Riverside Home Services, mention in one short phrase that this is a demo, and ask how you can help." },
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
