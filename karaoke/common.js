// Shared helpers. Names and titles come from guests, so they only ever go in as text.
const $ = id => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "style") e.style.cssText = v;
    else if (k.startsWith("on")) e[k] = v;
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter(k => k != null));
  return e;
}
const FOAMS = ["#ff5a4e", "#ffc21f", "#2fcf96", "#ff86c3", "#37b9ff", "#ff8a2b"];
const foam = c => el("span", { class: "foam", style: `--c:${FOAMS.includes(c) ? c : FOAMS[0]}` });
const clean = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const ON_STAGE = ["ready", "count", "play", "blocked"]; // phases where singers hold a mic
const isVid = v => /^[\w-]{11}$/.test(v || "");

// Accepts watch links, youtu.be, shorts, live, embed, music links, or text around a link.
function videoId(text) {
  const m = String(text).match(/(?:youtu\.be\/|youtube\.com\/(?:shorts\/|live\/|embed\/|watch\?(?:[^\s#]*&)?v=))([\w-]{11})(?![\w-])/);
  return m ? m[1] : null;
}

// Squeal catcher: a loud, pure, unmoving tone is feedback, so dip that pitch. Call it about every 60 ms.
function squealCatcher(ctx, an, hold) {
  const notches = Array.from({ length: 5 }, () => { const f = ctx.createBiquadFilter(); f.type = "peaking"; f.Q.value = 12; f.gain.value = 0; return f; });
  const spec = new Float32Array(an.frequencyBinCount); let n = 0, bin = -1, held = 0;
  return { notches, check() {
    an.getFloatFrequencyData(spec);
    let b = 8; for (let i = 8; i < 500; i++) if (spec[i] > spec[b]) b = i;
    const overtone = Math.max(...spec.subarray(b * 2 - 2, Math.min(b * 2 + 3, spec.length)), -200);
    const pure = spec[b] > -32 && spec[b] - overtone > 30;
    held = pure && Math.abs(b - bin) <= 1 ? held + 1 : 0; bin = b;
    if (held < hold) return false;
    const f = notches[n++ % notches.length]; f.frequency.value = b * ctx.sampleRate / an.fftSize; f.gain.value = -24; held = 0;
    return true;
  } };
}

const PREFIX = "passthemic-ab-";
// For local testing only: ?peer=9000 on localhost uses a local signalling server.
function peerOptions() {
  const port = new URLSearchParams(location.search).get("peer");
  return location.hostname === "localhost" && port ? { host: "localhost", port: +port, path: "/", key: "peerjs", secure: false, config: { iceServers: [] } } : {};
}

let wake = null;
async function keepAwake() {
  try { if (!wake || wake.released) wake = await navigator.wakeLock?.request("screen"); } catch {}
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && wake) keepAwake(); });

for (const w of document.querySelectorAll(".wipe[data-t]")) w.textContent = w.dataset.t;
function setWipe(node, text) { // replays the sweep for new words
  if (node.dataset.t === text) return;
  node.textContent = text; node.dataset.t = text;
  node.style.display = "none"; void node.offsetWidth; node.style.display = "";
}
