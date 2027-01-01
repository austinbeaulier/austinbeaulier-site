// The big screen. It owns the whole game: queue, turns, votes, sound mix. Phones just ask.
// A party is remembered for 12 hours, so a reload or a closed tab can carry on.
function savedParty() {
  for (const box of ["sessionStorage", "localStorage"]) try {
    const s = JSON.parse(window[box].ptmTv); if (s?.code && Date.now() - (s.at || Date.now()) < 432e5) return s;
  } catch {}
  return null;
}
function startTv(fresh) {
  const saved = (fresh !== true && savedParty()) || {};
  const prefs = (() => { try { return JSON.parse(localStorage.ptmPrefs); } catch { return null; } })() || {};
  const savePrefs = p => { Object.assign(prefs, p); try { localStorage.ptmPrefs = JSON.stringify(prefs); } catch {} };
  for (const id of ["vMusic", "vVoice", "vEcho"]) if (prefs[id] != null) $(id).value = prefs[id];
  $("vDare").checked = !!prefs.dare; $("vDare").onchange = () => savePrefs({ dare: $("vDare").checked });
  const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";
  const code = saved.code || Array.from(crypto.getRandomValues(new Uint32Array(5)), n => LETTERS[n % LETTERS.length]).join("");
  const players = new Map((saved.players || []).map(p => [p.gid, { ...p, conn: null }]));
  let queue = saved.queue || [], top = saved.top || [];
  let phase = "lobby", cur = null, result = null, votes = new Map(), cheers = 0, paused = false, endsAt = 0;
  let timers = [];
  const mics = new Map(); // gid -> audio nodes

  const save = () => { try {
    const q = cur && phase !== "vote" && phase !== "result" ? [cur, ...queue] : queue;
    sessionStorage.ptmTv = localStorage.ptmTv = JSON.stringify({ at: Date.now(), code, top, queue: q, players: [...players.values()].map(({ gid, name, color }) => ({ gid, name, color })) });
  } catch {} };
  const later = (ms, fn) => timers.push(setTimeout(fn, ms));
  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
  const online = p => !!(p && p.conn && p.conn.open);
  const nameOf = gid => players.get(gid)?.name || "Someone";
  const singerNames = () => cur.singers.map(nameOf).join(" + ");

  let noticeT;
  function notice(text, ms = 7000) {
    $("notice").textContent = text; $("notice").hidden = !text;
    clearTimeout(noticeT); if (ms && text) noticeT = setTimeout(() => $("notice").hidden = true, ms);
  }

  /* ---------- Room ---------- */
  let peer, retry = 0;
  function openRoom() {
    peer = new Peer(PREFIX + code, peerOptions());
    const mine = peer;
    peer.on("open", () => { if (retry) notice(""); retry = 0; });
    peer.on("connection", onConn);
    peer.on("call", onCall);
    peer.on("disconnected", () => setTimeout(() => { if (peer === mine && !mine.destroyed && mine.disconnected) mine.reconnect(); }, 1500));
    peer.on("error", e => {
      if (e.type === "peer-unavailable" || e.type === "webrtc") return;
      if (mine.open && !mine.disconnected) return;
      notice(retry > 8 ? "This party looks open in another tab. Close that one and this screen will take over." : "Connecting the room. New phones can join in a moment.", 0);
      // A page reload can find its own old room name still held for a little while.
      if (e.type === "unavailable-id" || mine.destroyed) { mine.destroy(); setTimeout(openRoom, Math.min(2000 + 1000 * retry++, 8000)); }
      else if (mine.disconnected) setTimeout(() => { if (!mine.destroyed && mine.disconnected) mine.reconnect(); }, 3000);
    });
  }

  const ACTIONS = {
    add(p, m) {
      const vids = (Array.isArray(m.vids) ? m.vids : [m.vid]).filter(isVid).slice(0, 6);
      if (!vids.length || queue.filter(x => x.by === p.gid).length >= 5) return say(p, "You already have 5 songs waiting.");
      const item = { id: crypto.randomUUID(), vids, title: clean(m.title, 90) || "YouTube song", by: p.gid, at: Date.now() };
      if (p.redo) { p.redo = false; item.first = true; }
      queue.push(item); sortQueue();
      say(p, item.first ? "Added. You're next." : "Added to the queue.");
      preflight(item);
      if (phase === "lobby") next(); else { if (phase === "ready" && movingIn == null) waitFor(45); update(); }
    },
    // The singer tapped the mic button and is answering the permission question.
    opening(p) { if (phase === "ready" && cur.by === p.gid) waitFor(45); },
    remove(p, m) { queue = queue.filter(x => !(x.id === m.id && x.by === p.gid)); sortQueue(); update(); },
    pass(p) {
      if (!cur || !ON_STAGE.includes(phase) || !cur.singers.includes(p.gid)) return;
      if (cur.singers.length > 1 && cur.by !== p.gid) { cur.singers = cur.singers.filter(g => g !== p.gid); dropMic(p.gid); update(); }
      else if (phase === "ready" || phase === "blocked") next();
    },
    duet(p) {
      if (!cur || !ON_STAGE.includes(phase) || cur.singers.includes(p.gid)) return;
      if (cur.singers.length >= 4) return say(p, "All 4 mics are taken.");
      cur.singers.push(p.gid); update();
    },
    nodare(p) { if (cur?.by === p.gid) { cur.dare = ""; update(); } },
    pause(p) { if (cur?.singers.includes(p.gid)) togglePause(); },
    end(p) { if (phase === "play" && cur.by === p.gid) songOver(); },
    gain(p, m) { const k = mics.get(p.gid); p.gain = Math.min(3, Math.max(0, +m.v || 0)); if (k) k.gain.gain.value = p.gain; },
    cheer(p, m) {
      if (phase !== "play" || cur.singers.includes(p.gid) || !["👏", "🔥", "❤️", "😂"].includes(m.e)) return;
      const now = Date.now(); if (now - (p.cheered || 0) < 120) return; p.cheered = now;
      cheers++;
      const s = el("span", { style: `left:${8 + Math.random() * 70}%` }, m.e);
      s.onanimationend = () => s.remove(); $("float").append(s);
    },
    vote(p, m) {
      if (phase !== "vote" || cur.singers.includes(p.gid) || !(m.v >= 1 && m.v <= 5)) return;
      votes.set(p.gid, Math.round(m.v));
      if (voters().every(v => votes.has(v.gid))) showResult();
    },
  };
  const voters = () => [...players.values()].filter(p => online(p) && !cur.singers.includes(p.gid));
  const say = (p, text) => { if (online(p)) p.conn.send({ t: "toast", text }); };

  function onConn(conn) {
    let p = null;
    conn.lastSeen = Date.now();
    conn.on("data", m => {
      conn.lastSeen = Date.now();
      if (!m || typeof m !== "object") return;
      if (m.t === "ping") return conn.send({ t: "pong" });
      if (m.t === "hello") {
        const gid = clean(m.gid, 40); if (!gid) return;
        p = players.get(gid) || { gid };
        if (!players.has(gid) && players.size >= 60) return conn.send({ t: "toast", text: "This party is full." });
        const old = p.conn;
        p.name = clean(m.name, 16) || "Guest"; p.color = FOAMS.includes(m.color) ? m.color : FOAMS[0]; p.conn = conn;
        players.set(gid, p);
        if (old && old !== conn) old.close();
        update();
      } else if (p && p.conn === conn && Object.hasOwn(ACTIONS, m.t)) ACTIONS[m.t](p, m);
    });
    conn.on("close", () => { if (p && p.conn === conn) { p.conn = null; update(); } });
    conn.on("error", () => {});
  }
  // Locked or walked-away phones often vanish without saying goodbye.
  setInterval(() => { for (const p of players.values()) if (p.conn && Date.now() - p.conn.lastSeen > 15000) { const c = p.conn; p.conn = null; c.close(); update(); } }, 4000);

  function view() {
    return { t: "state", phase, paused, left: Math.max(0, endsAt - Date.now()),
      cur: cur && { title: cur.title, by: cur.by, singers: cur.singers, names: singerNames(), dare: cur.dare, live: [...mics.keys()], ext: !!cur.ext },
      result, queue: queue.map(x => ({ id: x.id, title: x.title, by: x.by, name: nameOf(x.by) })), top };
  }
  function update() {
    save(); render();
    const v = view(); for (const p of players.values()) if (online(p)) p.conn.send(v);
  }
  // Fair turns: everyone's first waiting song goes before anyone's second.
  function sortQueue() {
    const n = {}; queue.sort((a, b) => a.at - b.at);
    for (const x of queue) x.turn = x.first ? -1 : (n[x.by] = (n[x.by] || 0) + 1);
    queue.sort((a, b) => a.turn - b.turn || a.at - b.at);
  }

  // Ask ahead of time which versions are allowed here, so the first try usually plays.
  async function preflight(item) {
    const rank = {};
    for (const v of item.vids) try {
      const j = await (await fetch("https://noembed.com/embed?url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + v), { signal: AbortSignal.timeout(4000) })).json();
      rank[v] = j.title ? 0 : /^40[134]/.test(j.error) ? 2 : 1;
      if (!rank[v]) break;
    } catch { return; }
    if (cur?.vids === item.vids && !["ready", "count"].includes(phase)) return;
    item.vids.sort((a, b) => (rank[a] ?? 1) - (rank[b] ?? 1));
  }

  /* ---------- Turns ---------- */
  // If the singer has wandered off and someone else is waiting, let the next person go first.
  let movingIn = null;
  function waitFor(sec) {
    clearTimers(); movingIn = null;
    if (!queue.some(x => x.by !== cur.by)) return;
    movingIn = sec;
    const tick = () => {
      if (phase !== "ready") return movingIn = null;
      if (movingIn-- <= 0) return bump();
      if (movingIn < 20) render();
      later(1000, tick);
    };
    later(1000, tick);
  }
  function bump() {
    const missed = cur, i = queue.findIndex(x => x.by !== cur.by), other = queue[i], p = players.get(cur.by);
    if (!other) return;
    other.first = true; other.at = Date.now() - 1;
    if (!missed.bumped) { queue.push({ id: missed.id, vids: missed.vids, title: missed.title, by: missed.by, at: Date.now(), first: true, bumped: true }); if (p) say(p, "You missed your turn. You're up again after this song."); }
    else if (p) say(p, "You missed your turn twice, so your song came off the list.");
    sortQueue(); next();
  }
  // Two rising notes when someone is called up.
  function chime() {
    if (ctx.state !== "running") return;
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * .18;
      o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.16, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .5);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + .55);
    });
  }
  function next() {
    clearTimers(); [...mics.keys()].forEach(dropMic);
    try { yt?.stopVideo?.(); } catch {}
    cheers = 0; paused = false; result = null; votes = new Map(); $("float").replaceChildren(); notice("");
    const q = queue.shift(); sortQueue();
    cur = q ? { id: q.id, vids: q.vids || [q.vid], title: q.title, by: q.by, at: q.at, bumped: q.bumped, singers: [q.by], dare: $("vDare").checked ? DARES[Math.floor(Math.random() * DARES.length)] : "" } : null;
    phase = cur ? "ready" : "lobby"; movingIn = null;
    if (cur) { chime(); waitFor(45); }
    update();
  }
  function countIn() {
    if (phase !== "ready") return;
    clearTimers(); movingIn = null; phase = "count"; let n = 3;
    const tick = () => { if (!n) return play(); $("callHint").textContent = `Starting in ${n--}`; later(1000, tick); };
    update(); tick();
  }
  function play() {
    clearTimers(); phase = "play"; paused = false;
    if (!ytReady) { notice("Waiting for YouTube to load.", 0); phase = "ready"; update(); return later(1500, () => { phase = "count"; play(); }); }
    notice("");
    cur.tries = 0; loadVersion();
    later(5000, () => { if (phase === "play" && ![1, 2, 3].includes(yt.getPlayerState())) notice("Press play on the video to start.", 0); });
    update();
  }
  function loadVersion() { yt.loadVideoById(cur.vids[cur.tries]); yt.setVolume(+$("vMusic").value); }
  function togglePause() {
    if (phase !== "play" || cur.ext) return;
    paused ? yt.playVideo() : yt.pauseVideo();
  }
  function songOver() {
    if (phase !== "play") return;
    if (cur.ext) try { ytTab?.close(); } catch {}
    clearTimers(); [...mics.keys()].forEach(dropMic); try { yt.stopVideo(); } catch {}
    notice("");
    if (!voters().length) return next();
    phase = "vote"; endsAt = Date.now() + 15000; later(15000, showResult); update();
  }
  function showResult() {
    if (phase !== "vote") return;
    clearTimers(); phase = "result";
    const v = [...votes.values()], score = v.length ? Math.round(v.reduce((a, b) => a + b) / v.length * 20) / 10 : null;
    result = { score, votes: v.length, cheers, names: singerNames(), title: cur.title };
    if (score != null) top = [...top, { names: result.names, title: cur.title, score, cheers }].sort((a, b) => b.score - a.score || b.cheers - a.cheers).slice(0, 5);
    later(8000, next); update();
  }
  // Many karaoke channels only allow playback on youtube.com. Try the song's other versions,
  // then offer YouTube itself in a new tab. The mic stays on here either way.
  function videoFailed(e) {
    if (phase !== "play" || cur.ext) return;
    console.log("YouTube refused", cur.vids[cur.tries], "code", e?.data);
    if (++cur.tries < cur.vids.length) return loadVersion();
    clearTimers(); notice(""); phase = "blocked"; cur.code = e?.data; update();
  }
  let ytTab = null;
  $("bExt").onclick = () => {
    if (phase !== "blocked") return;
    ytTab = window.open("https://www.youtube.com/watch?v=" + cur.vids[0], "_blank");
    cur.ext = true; phase = "play"; update();
  };

  /* ---------- YouTube ---------- */
  let yt = null, ytReady = false;
  window.onYouTubeIframeAPIReady = () => {
    yt = new YT.Player("yt", {
      playerVars: { playsinline: 1, rel: 0, controls: 1, origin: location.origin },
      events: {
        onReady: () => { ytReady = true; yt.setVolume(+$("vMusic").value); },
        onStateChange: e => {
          if (phase !== "play" || cur.ext) return;
          if (e.data === 0) return songOver();
          if (e.data === 1) notice("");
          if (e.data === 1 || e.data === 2) { const was = paused; paused = e.data === 2; if (was !== paused) update(); }
        },
        onError: videoFailed,
      },
    });
  };
  document.head.append(el("script", { src: "https://www.youtube.com/iframe_api", onerror: () => notice("YouTube didn't load. Check the internet connection and reload.", 0) }));

  /* ---------- Sound ---------- */
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
  ctx.resume();
  const voice = ctx.createGain(), limiter = ctx.createDynamicsCompressor(), echo = ctx.createGain(), room = ctx.createConvolver();
  limiter.threshold.value = -8; limiter.ratio.value = 12; limiter.attack.value = .002; limiter.release.value = .15;
  const ir = ctx.createBuffer(2, ctx.sampleRate * 1.6, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3; }
  room.buffer = ir;
  voice.connect(limiter); voice.connect(echo); echo.connect(room); room.connect(limiter); limiter.connect(ctx.destination);
  const mix = () => { voice.gain.value = $("vVoice").value / 100; echo.gain.value = $("vEcho").value / 100 * .6; if (ytReady) yt.setVolume(+$("vMusic").value); savePrefs({ vMusic: $("vMusic").value, vVoice: $("vVoice").value, vEcho: $("vEcho").value }); };
  for (const id of ["vMusic", "vVoice", "vEcho"]) $(id).oninput = mix;
  mix();

  // Ask the phone for clear, full-rate audio instead of phone-call quality.
  const hiFi = sdp => {
    const pt = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1]; if (!pt) return sdp;
    const want = "minptime=10;useinbandfec=1;usedtx=0;maxaveragebitrate=128000";
    const line = new RegExp(`a=fmtp:${pt} .*`);
    sdp = sdp.replace(/a=ptime:\d+\r\n/g, "").replace(new RegExp(`(a=rtpmap:${pt} .*\r\n)`), "$1a=ptime:10\r\n");
    return line.test(sdp) ? sdp.replace(line, `a=fmtp:${pt} ${want}`) : sdp.replace(new RegExp(`(a=rtpmap:${pt} .*\\r\\n)`), `$1a=fmtp:${pt} ${want}\r\n`);
  };
  function onCall(call) {
    const p = [...players.values()].find(x => x.conn?.peer === call.peer);
    if (!p || !cur?.singers.includes(p.gid) || !ON_STAGE.includes(phase)) return call.close();
    call.on("stream", stream => {
      if (mics.get(p.gid)?.call === call) return;
      if (!cur?.singers.includes(p.gid)) return call.close();
      dropMic(p.gid); ctx.resume();
      for (const r of call.peerConnection.getReceivers()) { try { r.jitterBufferTarget = 0; } catch {} try { r.playoutDelayHint = 0; } catch {} }
      // Chrome only feeds a remote stream to Web Audio while a media element holds it.
      const holder = new Audio(); holder.muted = true; holder.srcObject = stream; holder.play().catch(() => {});
      const src = ctx.createMediaStreamSource(stream), hp = ctx.createBiquadFilter(), gain = ctx.createGain(), auto = ctx.createGain(), an = ctx.createAnalyser();
      hp.type = "highpass"; hp.frequency.value = 100; gain.gain.value = p.gain ?? 1; an.fftSize = 2048; an.smoothingTimeConstant = .4;
      const notches = Array.from({ length: 5 }, () => { const f = ctx.createBiquadFilter(); f.type = "peaking"; f.Q.value = 12; f.gain.value = 0; return f; });
      const chain = [src, hp, ...notches, auto, gain, voice]; chain.reduce((a, b) => (a.connect(b), b)); hp.connect(an);
      mics.set(p.gid, { call, holder, src, hp, gain, auto, an, notches, n: 0, bin: -1, held: 0 });
      if (phase === "ready" && p.gid === cur.by) countIn(); else update();
    });
    call.on("close", () => { if (mics.get(p.gid)?.call === call) { dropMic(p.gid); update(); } });
    call.on("error", () => {});
    call.answer(undefined, { sdpTransform: hiFi });
  }
  function dropMic(gid) {
    const k = mics.get(gid); if (!k) return; mics.delete(gid);
    k.holder.srcObject = null; k.src.disconnect(); k.gain.disconnect(); k.call.close();
  }
  // Meters, plus a squeal catcher: a loud, pure, unmoving tone is feedback, so dip that pitch.
  const wave = new Float32Array(2048), spec = new Float32Array(1024);
  setInterval(() => {
    for (const [gid, k] of mics) {
      k.an.getFloatTimeDomainData(wave); let s = 0; for (const x of wave) s += x * x;
      k.level = Math.sqrt(s / wave.length);
      // Evens out quiet and loud singers. It only listens while someone is singing, and moves slowly.
      if (k.level > .015) { const g = k.auto.gain.value, want = Math.min(2.5, Math.max(.5, .12 / k.level)); k.auto.gain.value = g + (want - g) * (want < g ? .08 : .01); }
      const ball = document.querySelector(`#railSingers [data-g="${CSS.escape(gid)}"] .foam`);
      if (ball) ball.style.transform = `scale(${1 + Math.min(.35, k.level * 1.8)})`;
      k.an.getFloatFrequencyData(spec);
      let b = 8; for (let i = 8; i < 500; i++) if (spec[i] > spec[b]) b = i;
      const overtone = Math.max(...spec.subarray(b * 2 - 2, Math.min(b * 2 + 3, 1024)), -200);
      const pure = spec[b] > -32 && spec[b] - overtone > 30;
      k.held = pure && Math.abs(b - k.bin) <= 1 ? k.held + 1 : 0; k.bin = b;
      if (k.held >= 12) { const f = k.notches[k.n++ % k.notches.length]; f.frequency.value = b * ctx.sampleRate / 2048; f.gain.value = -24; k.held = 0; }
    }
  }, 60);

  // Voices can leave through a different speaker than the song, which sidesteps AirPlay's delay.
  const canPick = typeof ctx.setSinkId === "function" && !!navigator.mediaDevices?.enumerateDevices;
  if (!canPick) { $("outBox").hidden = true; $("outMsg").textContent = "To fix it here, switch this device's sound from the TV to its own speakers and leave the picture on the TV. Or open this page in Chrome on a computer."; }
  $("outPick").onclick = async () => {
    try {
      // Browsers only list speakers by name after a mic permission.
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audiooutput" && d.deviceId !== "communications");
      s.getTracks().forEach(t => t.stop());
      $("outSel").replaceChildren(...outs.map(d => el("option", { value: d.deviceId === "default" ? "" : d.deviceId }, d.label || "Speaker")));
      $("outPick").hidden = true; $("outRow").hidden = false; $("airHelp").hidden = true;
      const own = outs.find(d => d.deviceId !== "default" && /built-?in|macbook|imac|mac mini|mac studio|internal|realtek/i.test(d.label));
      if (own) { $("outSel").value = own.deviceId; await setOut(); }
      else $("outMsg").textContent = "Pick this computer's own speaker, not the TV.";
    } catch (e) { $("outMsg").textContent = e.name === "NotAllowedError" ? "Allow the microphone once so the browser can list your speakers." : "Couldn't list the speakers on this device."; }
  };
  async function setOut() {
    const label = $("outSel").selectedOptions[0]?.textContent;
    try { await ctx.setSinkId($("outSel").value); savePrefs({ sink: $("outSel").value, sinkName: label }); $("outMsg").textContent = `Voices now play from ${label}.`; }
    catch { $("outMsg").textContent = `${label} didn't accept the sound. Try another.`; }
  }
  $("outSel").onchange = setOut;
  // Asked once per browser. AirPlay users go straight to the fix.
  $("sndWired").onclick = () => { savePrefs({ sound: "wired" }); $("setup").close(); };
  $("sndAir").onclick = () => { savePrefs({ sound: "air" }); $("setup").close(); $("help").showModal(); if (canPick) $("outPick").click(); };
  if (!prefs.sound) $("setup").showModal();
  else if (prefs.sink && canPick) ctx.setSinkId(prefs.sink).then(() => { $("outMsg").textContent = `Voices play from ${prefs.sinkName}.`; }, () => notice("Voices are back on the main speaker. Open Settings to move them.", 9000));

  // Live delay readout, from what the browser reports.
  let warned = false;
  setInterval(async () => {
    const k = mics.get(cur?.by) || [...mics.values()][0];
    if (!k) { $("delayMore").textContent = ""; return; }
    try {
      const all = await k.call.peerConnection.getStats(), by = new Map(); all.forEach(s => by.set(s.id, s));
      let buffer = 0, rtt = 0, relay = false;
      for (const s of by.values()) {
        if (s.type === "inbound-rtp" && s.kind === "audio") {
          const n = s.jitterBufferEmittedCount - (k.n0 || 0); if (n > 0) buffer = 1000 * (s.jitterBufferDelay - (k.d0 || 0)) / n;
          k.n0 = s.jitterBufferEmittedCount; k.d0 = s.jitterBufferDelay;
        }
        if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") {
          rtt = 1000 * (s.currentRoundTripTime || 0);
          relay = [s.localCandidateId, s.remoteCandidateId].some(id => by.get(id)?.candidateType === "relay");
        }
      }
      const link = Math.round(20 + rtt / 2 + buffer), out = Math.round(1000 * (ctx.outputLatency || ctx.baseLatency || 0));
      if (out > 150 && !warned && !prefs.sink) { warned = true; notice("The speaker is playing voices late. Open Settings, then Fix late voices.", 12000); }
      $("delayMore").textContent = `Right now: about ${link} ms from phone to this screen, and ${out} ms reported by the speaker. AirPlay often adds more than it reports.` + (relay ? " The phone is connecting the long way round the internet. Put it on the same Wi-Fi as this screen." : "");
    } catch {}
  }, 2000);

  /* ---------- Drawing ---------- */
  function render() {
    const show = { lobby: "lobby", ready: "call", count: "call", blocked: "call", vote: "call", result: "result" }[phase];
    for (const id of ["lobby", "call", "result"]) $(id).hidden = id !== show;
    $("bPlay").hidden = phase !== "play" || cur.ext; $("bExt").hidden = phase !== "blocked"; $("ext").hidden = !cur?.ext; $("bPlay").textContent = paused ? "Play" : "Pause";
    $("bSkip").hidden = phase === "lobby"; $("bNoMic").hidden = phase !== "ready";
    $("crowd").replaceChildren(...[...players.values()].map(p => el("span", { class: online(p) ? "" : "off" }, foam(p.color), p.name)));
    $("board").replaceChildren(...top.map(t => el("div", {}, el("span", {}, `${t.names}: ${t.title}`), el("b", {}, t.score.toFixed(1)))));
    if (show === "call") {
      const vote = phase === "vote";
      setWipe($("callName"), phase === "blocked" ? "One more tap" : vote ? `How was ${singerNames()}?` : `${singerNames()}, you're up`);
      $("callSong").textContent = cur.title;
      $("callDare").hidden = vote || !cur.dare; $("callDare").textContent = `Your dare: ${cur.dare}`;
      if (vote) $("callHint").textContent = "Score it on your phone. You have 15 seconds.";
      if (phase === "blocked") $("callHint").textContent = `YouTube only allows this video on its own site (code ${cur.code}). Open it there and keep singing, or skip.`;
      if (phase === "ready") $("callHint").textContent = (online(players.get(cur.by)) ? "Tap “Turn on my mic” on your phone to start." : `${nameOf(cur.by)}'s phone is asleep. Unlock it to start.`) + (movingIn != null && movingIn < 20 ? ` Next singer in ${movingIn}.` : "");
    }
    if (phase === "result") {
      $("resWho").textContent = `${result.names} sang ${result.title}`;
      $("resScore").textContent = result.score == null ? "?" : result.score.toFixed(1);
      $("resNote").textContent = (result.score == null ? "Nobody voted." : `Out of 10, from ${result.votes} ${result.votes === 1 ? "vote" : "votes"}.`) + (result.cheers ? ` ${result.cheers} cheers during the song.` : "");
    }
    if (phase === "play") {
      const want = cur.singers.join() + [...mics.keys()].join();
      if ($("railSingers").dataset.k !== want) {
        $("railSingers").dataset.k = want;
        $("railSingers").replaceChildren(...cur.singers.map(g => el("div", { "data-g": g, style: mics.has(g) ? "" : "opacity:.5" }, foam(players.get(g)?.color), nameOf(g))));
      }
      $("railSong").replaceChildren(cur.title, cur.dare ? el("em", {}, cur.dare) : "");
    }
    $("railNext").replaceChildren(...(queue.length ? queue.slice(0, 3).map(x => el("li", {}, `${nameOf(x.by)}: ${x.title}`)) : [el("li", {}, "Scan to add a song")]));
  }

  /* ---------- Buttons ---------- */
  $("bPlay").onclick = togglePause;
  $("bSkip").onclick = () => phase === "vote" ? showResult() : cur?.ext && phase === "play" ? songOver() : next();
  $("bNoMic").onclick = countIn;
  $("bExtEnd").onclick = songOver;
  addEventListener("keydown", e => { if (e.code === "Space" && !e.target.closest?.("button,input,select,dialog,summary")) { e.preventDefault(); togglePause(); } });
  $("bFull").onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {});
  $("bHelp").onclick = () => $("help").showModal();
  addEventListener("pointerdown", () => ctx.resume());

  const url = `${location.origin}${location.pathname}?r=${code}${new URLSearchParams(location.search).get("peer") ? "&peer=" + new URLSearchParams(location.search).get("peer") : ""}`;
  const qr = qrcode(0, "M"); qr.addData(url); qr.make();
  for (const q of document.querySelectorAll("[data-qr]")) { q.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); q.setAttribute("role", "img"); q.setAttribute("aria-label", "QR code to join the party"); }
  for (const c of document.querySelectorAll("[data-code]")) c.textContent = code;
  document.querySelector("[data-host]").textContent = (location.host + location.pathname).replace(/\/(index\.html)?$/, "");

  $("home").hidden = true; $("tv").hidden = false; document.title = "Pass the Mic: TV screen";
  sortQueue(); openRoom(); keepAwake();
  window.ptmTv = { mics, view }; // for testing
  if (queue.length) next(); else update();
}
