// A guest's phone: join, pick songs, cheer, vote, and be the microphone.
function startPhone(code) {
  const store = { get(k) { try { return localStorage["ptm-" + k]; } catch {} }, set(k, v) { try { localStorage["ptm-" + k] = v; } catch {} } };
  const gid = store.get("gid") || crypto.randomUUID(); store.set("gid", gid);
  let name = store.get("name") || "", color = store.get("color") || FOAMS[Math.floor(Math.random() * FOAMS.length)];
  let peer = null, conn = null, state = null, joined = false, lastPong = 0, myVote = 0, wasVote = false;
  $("home").hidden = true; $("phone").hidden = false;

  let toastT;
  function toast(text) { $("toast").textContent = text; $("toast").hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $("toast").hidden = true, 4500); }
  const send = m => { if (conn?.open) { conn.send(m); return true; } toast("Not connected to the TV yet. Try again in a second."); return false; };

  /* ---------- Join ---------- */
  $("nameIn").value = name;
  $("foams").replaceChildren(...FOAMS.map((c, i) => el("button", { type: "button", "aria-label": ["Red", "Yellow", "Green", "Pink", "Blue", "Orange"][i], "aria-pressed": c === color, "data-c": c,
    onclick: () => { color = c; for (const b of $("foams").children) b.setAttribute("aria-pressed", b.dataset.c === c); } }, foam(c))));
  $("nameForm").onsubmit = e => {
    e.preventDefault(); name = clean($("nameIn").value, 16); if (!name) return;
    store.set("name", name); store.set("color", color); store.set("room", code);
    $("meName").textContent = name; $("meBall").style.setProperty("--c", color); $("micFoam").style.setProperty("--c", color);
    $("pJoin").hidden = true; $("pMain").hidden = false; joined = true; scrollTo(0, 0);
    keepAwake(); connect(); render();
  };

  /* ---------- Connection, which heals itself after a lock or app switch ---------- */
  let connecting = 0, tries = 0;
  function connect() {
    if (Date.now() - connecting < 9000) return;
    connecting = Date.now(); tries++; closeMic(); status();
    conn?.close(); conn = null; peer?.destroy();
    const p = peer = new Peer(peerOptions());
    p.on("open", () => {
      const c = p.connect(PREFIX + code, { reliable: true, serialization: "json" });
      c.on("open", () => { if (peer !== p) return; conn = c; connecting = 0; tries = 0; lastPong = Date.now(); c.send({ t: "hello", gid, name, color }); status(); });
      c.on("data", m => { lastPong = Date.now(); if (m.t === "state") { state = m; render(); } else if (m.t === "toast") toast(clean(m.text, 200)); });
      c.on("close", () => { if (conn === c) { conn = null; closeMic(); status(); render(); } });
    });
    p.on("error", e => { if (peer === p && !conn) { connecting = Math.min(connecting, Date.now() - 6500); if (e.type === "peer-unavailable") status("No party with that code. Is the TV on?"); } });
  }
  function status(text) {
    $("link").textContent = text || (conn?.open ? `Party ${code}` : tries > 3 ? "Can't reach the TV. Try its Wi-Fi." : "Connecting");
  }
  setInterval(() => {
    if (!joined || document.hidden) return;
    if (conn?.open && Date.now() - lastPong < 12000) conn.send({ t: "ping" });
    else { if (conn) { conn.close(); conn = null; connecting = 0; } connect(); }
  }, 3000);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !joined) return;
    lastPong = Math.max(lastPong, Date.now() - 8000); // give it a moment, then rebuild
    if (conn?.open) conn.send({ t: "ping" }); else { connecting = 0; connect(); }
    const t = stream?.getAudioTracks()[0]; if (t && (t.muted || t.readyState === "ended")) openMic();
  });

  /* ---------- Songs ---------- */
  const key = s => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, "");
  function addSong(vids, title) { if (send({ t: "add", vid: [].concat(vids)[0], vids: [].concat(vids), title })) { $("q").value = ""; $("pasteIn").value = ""; pasteLabel(); listSongs(); scrollTo(0, 0); } }
  const songRow = (vid, title, sub, img) => el("li", {}, img ? el("img", { src: img, alt: "", loading: "lazy" }) : null, el("div", {}, el("b", {}, title), sub),
    el("button", { class: "btn yellow", "aria-label": `Sing ${title}`, onclick: () => addSong(vid, sub && !img ? `${title} by ${sub}` : title) }, "Sing"));
  // YouTube allows 100 searches a day for free, so search runs on a tap or the Search key, never while typing.
  // Playlists: one tap fills the list below. Typing searches every song instead. "All songs" has an empty list.
  const lists = [...PLAYLISTS, ["All songs", []]]; let canSearch = false, pick = 0;
  const picks = lists.map(([name], i) => el("button", { class: "pick", onclick: () => { pick = i; $("q").value = ""; listSongs(); } }, name));
  $("picks").append(...picks);
  fetch("/api/karaoke-search").then(r => { canSearch = r.status === 400; listSongs(); }, () => {}); // 400: ready, just no words yet
  function listSongs() {
    const raw = $("q").value.trim(), words = key(raw).split(" ").filter(Boolean);
    const names = lists[pick][1];
    const hits = raw || !names.length ? SONGS.filter(([t, a]) => words.every(w => key(t + " " + a).includes(w))).sort((x, y) => key(x[0]).localeCompare(key(y[0]))) : names.map(n => SONGS.find(s => s[0] === n));
    picks.forEach((b, i) => b.setAttribute("aria-pressed", !raw && i === pick));
    $("songs").replaceChildren(...hits.map(([t, a, ...v]) => songRow(v, t, a)));
    if (!hits.length) $("songs").replaceChildren(el("li", {}, canSearch ? "Not in our list. Look on YouTube:" : "Not in our list. Get it from YouTube below."));
    $("ytRes").replaceChildren();
    $("ytOpen").href = "https://www.youtube.com/results?search_query=" + encodeURIComponent((raw ? raw + " " : "") + "karaoke");
    $("ytOpen").textContent = raw ? `Find “${raw.slice(0, 24)}” on YouTube` : "Search YouTube";
    $("ytGo").hidden = !canSearch || raw.length < 2; $("ytGo").textContent = `Search YouTube for “${raw.slice(0, 24)}”`;
    $("ytPaste").hidden = canSearch; $("ytFind").hidden = canSearch && raw.length < 2;
    if (videoId(raw)) { $("q").value = ""; $("pasteIn").value = raw; listSongs(); return $("pasteForm").requestSubmit(); }
  }
  async function search() {
    const raw = $("q").value.trim(); if (!canSearch || raw.length < 2) return;
    $("q").blur(); $("ytGo").hidden = true; $("ytRes").textContent = "Searching YouTube";
    try {
      const r = await fetch("/api/karaoke-search?q=" + encodeURIComponent(raw.toLowerCase()));
      if (!r.ok) throw r.status;
      const { items } = await r.json(); if ($("q").value.trim() !== raw) return;
      $("ytRes").replaceChildren(el("ul", { class: "songs" }, ...items.filter(x => isVid(x.id)).map(x => songRow(x.id, clean(x.title, 90), clean(x.channel, 60), `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`))));
      if (!items.length) $("ytRes").textContent = "YouTube found nothing for that. Try the song and artist.";
      $("ytRes").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch { // usually today's free searches are used up, so fall back to pasting a link
      canSearch = false; listSongs(); toast("YouTube search isn't available right now. Use the steps below instead.");
    }
  }
  $("ytGo").onclick = search;
  $("q").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); search(); } };
  $("q").oninput = listSongs;
  const pasteLabel = () => $("pasteGo").textContent = $("pasteIn").value ? "Add" : "Paste";
  $("pasteIn").oninput = pasteLabel;
  $("pasteForm").onsubmit = async e => {
    e.preventDefault();
    if (!$("pasteIn").value) { try { $("pasteIn").value = await navigator.clipboard.readText(); } catch { $("pasteIn").focus(); } pasteLabel(); if (!$("pasteIn").value) return; }
    const vid = videoId($("pasteIn").value); if (!vid) { $("pasteIn").value = ""; pasteLabel(); }
    if (!vid) return toast("That isn't a YouTube video link. In YouTube, tap Share, then Copy link.");
    let title = $("q").value.trim();
    try { const j = await (await fetch("https://noembed.com/embed?url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + vid), { signal: AbortSignal.timeout(2500) })).json(); if (j.title) title = j.title; else if (/^40[13]/.test(j.error)) return toast("YouTube only allows that video on its own site. Pick another version."); } catch {}
    addSong(vid, title || "YouTube song");
  };

  /* ---------- Microphone ---------- */
  let stream = null, call = null, actx = null, an = null, muted = false, opening = false;
  let wantMic = false, reopenT = null; // after a dropped connection the mic comes back by itself
  // "My phone": the voice goes straight from this phone's mic to its own speaker, with no trip to the TV, and the
  // TV turns its copy down to zero. The TV still gets the sound, because it starts and ends turns by it.
  let ownPick = null, own = null; // ownPick: this singer's choice. Until they choose, the TV's setting counts.
  const wantOwn = () => ownPick ?? !!state?.own;
  const volume = () => ($("micVol").value / 50) ** 2 * 1.5;
  $("micVol").value = store.get("vol") ?? 50;
  $("micVol").oninput = () => { store.set("vol", $("micVol").value); if (own) own.gain.gain.value = volume(); };
  function routeVoice() {
    const on = !!stream && wantOwn();
    if (stream && conn?.open) conn.send({ t: "gain", v: on ? 0 : 1 });
    if (on === !!own) return;
    if (!on) { clearInterval(own.timer); own.chain.forEach(x => x.disconnect()); own = null; return; }
    // iPhones may send the sound to the quiet earpiece while the mic is on. This asks for the loudspeaker.
    try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch {}
    const src = actx.createMediaStreamSource(stream), hp = actx.createBiquadFilter(), ear = actx.createAnalyser(), gain = actx.createGain(), soft = actx.createWaveShaper();
    hp.type = "highpass"; hp.frequency.value = 150; ear.fftSize = 2048; ear.smoothingTimeConstant = .4; gain.gain.value = volume();
    soft.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 1.5)); // rounds off peaks, adds no delay
    const squeal = squealCatcher(actx, ear, 4), chain = [src, hp, ...squeal.notches, gain, soft, actx.destination];
    chain.reduce((a, b) => (a.connect(b), b)); hp.connect(ear); actx.resume();
    own = { gain, chain: chain.slice(0, -1), timer: setInterval(() => {
      if (!squeal.check()) return;
      $("micVol").value = Math.max(10, $("micVol").value - 5); gain.gain.value = volume(); // mic and speaker sit close together
    }, 60) };
  }
  const pickOut = v => () => { ownPick = v; routeVoice(); render(); };
  $("outTv").onclick = pickOut(false); $("outOwn").onclick = pickOut(true);
  async function openMic() {
    if (opening) return; opening = true; $("micGo").disabled = true; $("micMsg").textContent = "Tap Allow if your phone asks"; if (conn?.open) conn.send({ t: "opening" });
    try {
      closeMic();
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("none");
      // Made during the tap, which iPhones require. Call processing off: it mangles singing.
      actx ||= new (window.AudioContext || window.webkitAudioContext)(); actx.resume();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      if (!conn?.open || !peer) throw new Error("link");
      muted = false; const c = call = peer.call(PREFIX + code, stream);
      c.on("close", () => { if (call === c) { closeMic(); render(); } });
      an = actx.createAnalyser(); an.fftSize = 1024; actx.createMediaStreamSource(stream).connect(an); meter(); routeVoice();
      wantMic = true; keepAwake();
      setTimeout(() => { if (call === c && !state?.cur?.live.includes(gid)) { wantMic = false; closeMic(); render(); $("micMsg").textContent = "The TV didn't get your mic. Join the same Wi-Fi as the TV and try again."; } }, 12000);
      render();
    } catch (e) {
      wantMic = false; closeMic(); render();
      $("micMsg").textContent = e.name === "NotAllowedError" ? "Your browser blocked the mic. On iPhone, tap the page menu in the address bar, then Website Settings, and set Microphone to Allow."
        : e.message === "link" ? "Lost the TV for a second. Try again." : "No mic available here. Open this page in Safari or Chrome.";
    } finally { opening = false; $("micGo").disabled = false; }
  }
  function closeMic() {
    stream?.getTracks().forEach(t => t.stop()); stream = null; an = null; routeVoice();
    const c = call; call = null; c?.close();
  }
  const buf = new Float32Array(1024);
  function meter() {
    if (!an) { $("micFoam").style.transform = ""; return; }
    an.getFloatTimeDomainData(buf); let s = 0; for (const x of buf) s += x * x;
    $("micFoam").style.transform = `scale(${1 + (muted ? 0 : Math.min(.16, Math.sqrt(s / buf.length) * 1.2))})`;
    requestAnimationFrame(meter);
  }
  $("micGo").onclick = openMic;
  $("micMute").onclick = () => { muted = !muted; stream?.getAudioTracks().forEach(t => t.enabled = !muted); render(); };
  $("micPause").onclick = () => send({ t: "pause" });
  // Easy to brush with a cheek mid-song, so these two ask for a second tap.
  function twice(btn, ask, go) {
    let t = null;
    btn.onclick = () => { if (t) { clearTimeout(t); t = null; btn.dataset.ask = ""; go(); return render(); } btn.dataset.ask = btn.textContent = ask; t = setTimeout(() => { t = null; btn.dataset.ask = ""; render(); }, 2500); };
  }
  twice($("micEnd"), "Tap again to end", () => send({ t: "end" }));
  twice($("micPass"), "Tap again to skip", () => send({ t: "pass" }));
  $("micDare").onclick = () => state?.cur?.by === gid && send({ t: "nodare" });

  /* ---------- Cheering and votes ---------- */
  $("cheer").replaceChildren(...[["👏", "Clap"], ["🔥", "Fire"], ["❤️", "Love"], ["😂", "Laugh"]].map(([e, l]) => el("button", { "aria-label": l, onclick: () => send({ t: "cheer", e }) }, e)));

  /* ---------- Drawing ---------- */
  function render() {
    status(); const s = state; if (!joined || !s) { $("now").textContent = "Finding the TV"; return; }
    const c = s.cur, onStage = c && ON_STAGE.includes(s.phase), me = onStage && c.singers.includes(gid);
    const live = !!stream && me && c.live.includes(gid);
    if (!me) { wantMic = false; if (stream) closeMic(); }
    clearTimeout(reopenT);
    if (me && wantMic && !stream && conn?.open) reopenT = setTimeout(() => { if (wantMic && !stream && conn?.open && !document.hidden) openMic(); }, 1200);
    document.title = me ? "You're up! Pass the Mic" : "Pass the Mic";
    if (me && $("pMic").hidden) { navigator.vibrate?.([200, 100, 200]); $("micMsg").textContent = ""; document.activeElement?.blur(); }
    $("pMic").hidden = !me; $("pMic").classList.toggle("live", live && !muted);
    if (stream && wantOwn() !== !!own) routeVoice();
    if (me) {
      $("outTv").setAttribute("aria-pressed", !wantOwn()); $("outOwn").setAttribute("aria-pressed", wantOwn()); $("micVolRow").hidden = !live || !own;
      $("micSong").textContent = c.title; $("micDare").hidden = !c.dare; $("micDare").textContent = c.by === gid ? `Dare: ${c.dare} (tap to drop it)` : `Dare: ${c.dare}`;
      $("micGo").hidden = !!stream; $("micCtl").hidden = !live;
      if (live) $("micMsg").textContent = muted ? "You're muted." : s.phase === "blocked" ? "Someone needs to press the yellow button on the big screen." : s.phase === "play" ? own ? "You're live. Turn your phone's volume all the way up." : "You're live. Sing into the bottom of your phone." : "Mic is on. Watch the TV.";
      else if (stream) $("micMsg").textContent = "Connecting to the TV";
      $("micMute").textContent = muted ? "Unmute" : "Mute";
      $("micPause").hidden = s.phase !== "play" || c.ext; $("micPause").textContent = s.paused ? "Resume song" : "Pause song";
      $("micEnd").hidden = s.phase !== "play" || c.by !== gid;
      $("micPass").hidden = c.by === gid && !["ready", "blocked"].includes(s.phase); $("micPass").textContent = $("micPass").dataset.ask || (c.by === gid ? "Skip my turn" : "Leave the duet"); $("micEnd").textContent = $("micEnd").dataset.ask || "End song";
    }
    if (s.phase === "vote" && !wasVote) myVote = 0; wasVote = s.phase === "vote";
    const now = $("now"), mine = s.queue.findIndex(x => x.by === gid);
    if (s.phase === "vote" && !c.singers.includes(gid)) now.replaceChildren(el("h2", {}, `How was ${c.names}?`), el("p", {}, "1 is brave, 5 is a star."),
      el("div", { class: "stars" }, ...[1, 2, 3, 4, 5].map(v => el("button", { "aria-pressed": v === myVote, onclick: () => { if (send({ t: "vote", v })) { myVote = v; render(); } } }, String(v)))));
    else if (s.phase === "vote") now.replaceChildren(el("h2", {}, "The room is scoring you"), el("p", {}, "Look at the TV."));
    else if (s.phase === "result") now.replaceChildren(el("h2", {}, s.result.score == null ? "No votes" : `${s.result.score.toFixed(1)} out of 10`), el("p", {}, `${s.result.names} sang ${s.result.title}`));
    else if (onStage) now.replaceChildren(el("h2", {}, `${c.names} ${c.singers.length > 1 ? "are" : "is"} ${s.phase === "play" ? "singing" : "up"}`), el("p", {}, c.title),
      c.singers.length < 4 ? el("button", { class: "btn white", onclick: () => send({ t: "duet" }) }, "Sing with them") : null);
    else now.replaceChildren(el("h2", {}, "The stage is empty"), el("p", {}, "Pick a song and you're on."));
    if (mine >= 0 && s.phase !== "vote") { const x = s.queue[mine];
      now.append(el("div", { class: "mine" }, el("span", {}, `${mine === 0 ? "You're next" : `${mine} ${mine === 1 ? "song" : "songs"} before you`}: ${x.title}`), el("button", { class: "btn white", "aria-label": `Remove ${x.title}`, onclick: () => send({ t: "remove", id: x.id }) }, "Remove"))); }
    $("cheer").hidden = s.phase !== "play" || me;
    $("pQueue").replaceChildren(...(s.queue.length ? s.queue.map(x => el("li", {}, el("div", {}, el("b", {}, x.title), x.name), x.by === gid ? el("button", { class: "btn white", "aria-label": `Remove ${x.title}`, onclick: () => send({ t: "remove", id: x.id }) }, "Remove") : null)) : [el("li", {}, "No songs waiting.")]));
    $("pTopH").hidden = !s.top.length;
    $("pTop").replaceChildren(...s.top.map(t => el("li", {}, el("div", {}, el("b", {}, t.names), t.title), el("b", {}, t.score.toFixed(1)))));
  }
  listSongs();
  if (name && store.get("room") === code) $("nameForm").requestSubmit(); // came back after a reload
  window.ptmPhone = { state: () => state, own: () => own }; // for testing
}
