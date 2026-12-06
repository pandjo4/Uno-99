"use strict";
/* ==========================================================================
   UNO 99 — client
   Sections: helpers · cards · sound & music · animation engine · effects ·
             game screen (snapshot pipeline) · practice mode · online mode · wiring
   ========================================================================== */
(() => {
  /* ------------------------------------------------------------------ */
  /*  Helpers                                                            */
  /* ------------------------------------------------------------------ */
  const $ = (id) => document.getElementById(id);
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const reduced = () => reducedQuery.matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wait = (ms) => (reduced() ? Promise.resolve() : sleep(ms));
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const hueOf = (str) => { let h = 7; for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
  const initial = (name) => escapeHtml(String(name).trim().slice(0, 1).toUpperCase() || "?");
  const vibrate = (ms) => { try { navigator.vibrate?.(ms); } catch (_e) { /* not supported */ } };
  const store = {
    get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (_e) { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_e) { /* private mode */ } },
  };
  const session = {
    get() { try { return JSON.parse(sessionStorage.getItem("uno99_session") || "null"); } catch (_e) { return null; } },
    set(v) { try { sessionStorage.setItem("uno99_session", JSON.stringify(v)); } catch (_e) { /* ignore */ } },
    clear() { try { sessionStorage.removeItem("uno99_session"); } catch (_e) { /* ignore */ } },
  };

  /* ------------------------------------------------------------------ */
  /*  Cards                                                              */
  /* ------------------------------------------------------------------ */
  const cardDefs = [
    ...Array.from({ length: 11 }, (_, n) => ({ type: "number", value: n, color: "yellow", label: "Number", copies: 4 })),
    { type: "minus10", value: -10, color: "blue", label: "Minus 10", copies: 8 },
    { type: "playAnother", value: 0, color: "green", label: "Play Again", copies: 6 },
    { type: "force2", value: 0, color: "red", label: "Force Two", copies: 6 },
    { type: "black99", value: 99, color: "black", label: "Black 99", copies: 8 },
  ];
  function freshDeck() {
    const d = [];
    let n = 0;
    for (const def of cardDefs) for (let i = 0; i < def.copies; i++) { const { copies, ...c } = def; d.push({ ...c, id: `c${++n}` }); }
    return shuffle(d);
  }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function scoreCard(c, score) {
    if (c.type === "number") return score + c.value;
    if (c.type === "minus10") return Math.max(0, score - 10);
    if (c.type === "black99") return 99;
    return score;
  }
  function matchFour(hand) {
    const counts = new Map();
    for (const c of hand) { const k = `${c.type}:${c.value}`; const n = (counts.get(k) || 0) + 1; counts.set(k, n); if (n >= 4) return true; }
    return false;
  }
  const cardFace = (c) => (c.type === "number" ? String(c.value) : c.type === "minus10" ? "−10" : c.type === "playAnother" ? "↻" : c.type === "force2" ? "2×" : "99");
  const typeName = (c) => (c.type === "number" ? "Number" : c.type === "minus10" ? "Minus 10" : c.type === "playAnother" ? "Play Again" : c.type === "force2" ? "Force Two" : "Black 99");

  function cardEl(c, { tag = "button" } = {}) {
    const d = document.createElement(tag);
    const face = cardFace(c);
    d.className = `playing-card card-${c.color}${c.type !== "number" ? ` special card-${c.type}` : ""}`;
    d.dataset.cardId = c.id;
    d.innerHTML = `<span class="pc-corner tl">${face}</span><b class="pc-val${face.length > 2 ? " long" : ""}">${face}</b><span class="pc-label">${typeName(c)}</span><span class="pc-corner br">${face}</span><i class="pc-shine"></i>`;
    if (tag === "button") { d.type = "button"; d.setAttribute("aria-label", `${typeName(c)} ${face}`); }
    return d;
  }
  const coverHtml = '<span class="pc-cover">99</span>';

  /* ------------------------------------------------------------------ */
  /*  Sound & music                                                      */
  /* ------------------------------------------------------------------ */
  const Sound = (() => {
    const prefs = Object.assign({ music: true, musicVol: 0.4, sfx: true, sfxVol: 0.7 }, store.get("uno99_audio", {}));
    let ctx = null, sfxBus = null, unlocked = false;
    const save = () => store.set("uno99_audio", prefs);

    function ensureCtx() {
      if (ctx) return ctx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        ctx = new AC();
        sfxBus = ctx.createGain();
        sfxBus.gain.value = prefs.sfxVol;
        const comp = ctx.createDynamicsCompressor();
        sfxBus.connect(comp); comp.connect(ctx.destination);
      } catch (_e) { ctx = null; }
      return ctx;
    }
    function tone(freq, dur, { type = "sine", vol = 0.25, slide = 0, delay = 0, attack = 0.005 } = {}) {
      if (!prefs.sfx || !ensureCtx() || ctx.state !== "running") return;
      const t = ctx.currentTime + delay;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(Math.max(20, freq), t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(sfxBus);
      o.start(t); o.stop(t + dur + 0.05);
    }
    function noise(dur, { vol = 0.15, freq = 3000, q = 0.8, delay = 0, sweep = 0 } = {}) {
      if (!prefs.sfx || !ensureCtx() || ctx.state !== "running") return;
      const t = ctx.currentTime + delay;
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource(); src.buffer = buf;
      const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.Q.value = q;
      f.frequency.setValueAtTime(freq, t);
      if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(100, freq + sweep), t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(sfxBus);
      src.start(t);
    }
    const sfx = {
      click: () => tone(620, 0.05, { type: "triangle", vol: 0.12 }),
      tick: () => tone(900, 0.025, { type: "square", vol: 0.04 }),
      deal: (i = 0) => { noise(0.09, { vol: 0.12, freq: 2600, sweep: -900 }); tone(190 + i * 12, 0.06, { type: "triangle", vol: 0.07, delay: 0.03 }); },
      draw: () => noise(0.12, { vol: 0.09, freq: 2200, sweep: -800 }),
      play: (v = 5) => { noise(0.1, { vol: 0.16, freq: 2800, sweep: -1200 }); tone(130, 0.14, { type: "sine", vol: 0.28, slide: -40, delay: 0.05 }); tone(330 * Math.pow(2, clamp(v, 0, 10) / 12), 0.16, { type: "triangle", vol: 0.1, delay: 0.06 }); },
      minus: () => { noise(0.12, { vol: 0.1 }); tone(720, 0.28, { type: "sine", vol: 0.16, slide: -420 }); },
      again: () => [523, 659, 784].forEach((f, i) => tone(f, 0.14, { type: "triangle", vol: 0.14, delay: i * 0.07 })),
      force: () => { tone(110, 0.16, { type: "square", vol: 0.12 }); tone(110, 0.2, { type: "square", vol: 0.14, delay: 0.17 }); },
      black: () => { tone(58, 0.55, { type: "sine", vol: 0.45, slide: -18 }); noise(0.4, { vol: 0.14, freq: 700, sweep: -400 }); },
      turn: () => { tone(660, 0.16, { type: "sine", vol: 0.16 }); tone(990, 0.24, { type: "sine", vol: 0.14, delay: 0.1 }); },
      bust: () => { tone(320, 0.6, { type: "sawtooth", vol: 0.2, slide: -260 }); noise(0.5, { vol: 0.2, freq: 900, sweep: -600 }); tone(70, 0.5, { type: "sine", vol: 0.4, delay: 0.05 }); },
      win: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.32, { type: "triangle", vol: 0.17, delay: i * 0.11 })),
      lose: () => [440, 392, 349, 294].forEach((f, i) => tone(f, 0.38, { type: "triangle", vol: 0.15, delay: i * 0.17 })),
      join: () => { tone(500, 0.1, { type: "sine", vol: 0.12 }); tone(750, 0.14, { type: "sine", vol: 0.12, delay: 0.08 }); },
    };

    /* ----- music playlist ----- */
    const music = { tracks: [], idx: 0, audio: null, playing: false, fadeTimer: null, errors: 0, wantPlay: false, pausedByTab: false };
    const nowEl = () => $("music-now");

    function setNow(text) { const n = nowEl(); if (n) n.textContent = text; }
    function refreshUi() {
      const has = music.tracks.length > 0;
      $("music-on").disabled = !has; $("music-vol").disabled = !has; $("music-next").classList.toggle("hidden", music.tracks.length < 2);
      $("music-on").checked = prefs.music && has; $("music-vol").value = Math.round(prefs.musicVol * 100);
      $("sfx-on").checked = prefs.sfx; $("sfx-vol").value = Math.round(prefs.sfxVol * 100);
      const eq = document.querySelector("#sound-btn .eq");
      const audible = (prefs.music && has && music.playing) || prefs.sfx;
      eq.classList.toggle("playing", prefs.music && has && music.playing);
      eq.classList.toggle("muted", !audible);
      if (!has) setNow("No music yet — add audio files to the music folder (see music/README.md).");
      else if (!prefs.music) setNow("Music is off.");
      else if (music.playing) setNow(`♪ ${music.tracks[music.idx].name}`);
      else setNow("Music starts after your first tap.");
    }
    function fadeTo(target, ms = 700, done) {
      const a = music.audio; if (!a) return;
      clearInterval(music.fadeTimer);
      const start = a.volume, steps = Math.max(1, Math.round(ms / 40)); let i = 0;
      music.fadeTimer = setInterval(() => {
        i++;
        a.volume = clamp(start + (target - start) * (i / steps), 0, 1);
        if (i >= steps) { clearInterval(music.fadeTimer); done?.(); }
      }, 40);
    }
    function loadTrack(i) {
      const t = music.tracks[i]; if (!t) return;
      music.idx = i;
      music.audio.src = t.url;
      music.audio.load();
    }
    async function startMusic() {
      if (!music.tracks.length || !prefs.music || !music.audio || music.starting) return;
      music.starting = true; music.wantPlay = true;
      try {
        if (!music.audio.src) loadTrack(music.idx);
        music.audio.volume = 0;
        await music.audio.play();
        music.playing = true; music.errors = 0;
        fadeTo(prefs.musicVol, 1400);
      } catch (_e) { music.playing = false; /* autoplay blocked: retried on the next tap */ }
      finally { music.starting = false; }
      refreshUi();
    }
    function stopMusic() {
      music.wantPlay = false;
      if (!music.audio || !music.playing) { music.playing = false; refreshUi(); return; }
      fadeTo(0, 500, () => { music.audio.pause(); music.playing = false; refreshUi(); });
    }
    function nextTrack(user) {
      if (!music.tracks.length) return;
      const next = (music.idx + 1) % music.tracks.length;
      loadTrack(next);
      if (music.wantPlay || user) { music.wantPlay = true; startMusic(); }
    }
    async function initMusic() {
      try {
        const res = await fetch("/api/music", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        music.tracks = Array.isArray(data.tracks) ? data.tracks : [];
      } catch (_e) { music.tracks = []; }
      if (music.tracks.length) {
        music.audio = new Audio();
        music.audio.preload = "auto";
        music.audio.loop = music.tracks.length === 1;
        music.idx = music.tracks.length > 1 ? Math.floor(Math.random() * music.tracks.length) : 0;
        music.audio.addEventListener("ended", () => nextTrack(false));
        music.audio.addEventListener("error", () => {
          music.errors++;
          if (music.errors >= music.tracks.length) { music.tracks = []; music.playing = false; refreshUi(); setNow("The music files couldn't be played. Use .mp3, .ogg, .m4a or .wav."); return; }
          nextTrack(false);
        });
      }
      refreshUi();
      if (unlocked) startMusic();
    }

    /* Browsers only allow audio after a gesture. */
    function unlock() {
      unlocked = true;
      ensureCtx();
      if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
      if (prefs.music && !music.playing && !document.hidden) startMusic();
    }
    function bindUi() {
      $("music-on").addEventListener("change", (e) => { prefs.music = e.target.checked; save(); prefs.music ? startMusic() : stopMusic(); refreshUi(); });
      $("music-vol").addEventListener("input", (e) => { prefs.musicVol = e.target.value / 100; save(); if (music.audio && music.playing) { clearInterval(music.fadeTimer); music.audio.volume = prefs.musicVol; } });
      $("music-next").addEventListener("click", () => nextTrack(true));
      $("sfx-on").addEventListener("change", (e) => { prefs.sfx = e.target.checked; save(); refreshUi(); if (prefs.sfx) { unlock(); sfx.click(); } });
      $("sfx-vol").addEventListener("input", (e) => { prefs.sfxVol = e.target.value / 100; save(); if (sfxBus) sfxBus.gain.value = prefs.sfxVol; });
      $("sfx-vol").addEventListener("change", () => sfx.play(5));
      document.addEventListener("visibilitychange", () => {
        if (!music.audio) return;
        if (document.hidden && music.playing) { music.pausedByTab = true; fadeTo(0, 250, () => music.audio.pause()); }
        else if (!document.hidden && music.pausedByTab) { music.pausedByTab = false; if (prefs.music && music.wantPlay) { music.audio.volume = 0; music.audio.play().then(() => fadeTo(prefs.musicVol, 800)).catch(() => {}); } }
      });
    }
    return {
      init() { bindUi(); refreshUi(); initMusic(); },
      unlock,
      play(name, arg) { try { sfx[name]?.(arg); } catch (_e) { /* audio must never break the game */ } },
    };
  })();

  /* ------------------------------------------------------------------ */
  /*  Animation engine                                                   */
  /* ------------------------------------------------------------------ */
  const EASE = "cubic-bezier(.22,.8,.3,1)";
  /* Runs a Web Animation and resolves when it ends (never hangs, even in a hidden tab). */
  function anim(el, keyframes, opts = {}) {
    if (!el || !el.animate || reduced()) return Promise.resolve();
    const total = (opts.duration || 300) + (opts.delay || 0);
    let a;
    try { a = el.animate(keyframes, { fill: "none", easing: EASE, ...opts }); } catch (_e) { return Promise.resolve(); }
    return Promise.race([a.finished.catch(() => {}), sleep(total + 400)]);
  }
  const centerOf = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const layer = () => $("fly-layer");

  /* Flies a face-up (or flipping) card between two points. */
  async function flyCard({ card, width, from, to, startScale = 1, endScale = 1, startRot = 0, endRot = 0, flip = false, duration = 540, delay = 0 }) {
    if (reduced()) return;
    const h = width * 1.42;
    const wrap = document.createElement("div");
    wrap.className = "fly";
    wrap.style.cssText = `width:${width}px;height:${h}px;left:${from.x - width / 2}px;top:${from.y - h / 2}px;opacity:0`;
    const c = cardEl(card, { tag: "div" });
    c.style.setProperty("--cw", `${width}px`);
    let cover = null;
    if (flip) { c.insertAdjacentHTML("beforeend", coverHtml); cover = c.querySelector(".pc-cover"); }
    wrap.appendChild(c);
    layer().appendChild(wrap);
    const dx = to.x - from.x, dy = to.y - from.y;
    const lift = Math.min(90, Math.hypot(dx, dy) * 0.18);
    const mid = (endRot + startRot) / 2;
    const jobs = [anim(wrap, [
      { transform: `translate(0px,0px) rotate(${startRot}deg) scale(${startScale})`, opacity: 1, offset: 0 },
      { transform: `translate(${dx * 0.5}px,${dy * 0.5 - lift}px) rotate(${mid}deg) scale(${(startScale + endScale) / 2 + 0.16})`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx}px,${dy}px) rotate(${endRot}deg) scale(${endScale})`, opacity: 1, offset: 1 },
    ], { duration, delay, fill: "both" })];
    if (flip) {
      jobs.push(anim(c, [{ transform: "scaleX(1)" }, { transform: "scaleX(.04)", offset: 0.36 }, { transform: "scaleX(1)", offset: 0.66 }, { transform: "scaleX(1)" }], { duration, delay }));
      jobs.push(anim(cover, [{ opacity: 1 }, { opacity: 1, offset: 0.36 }, { opacity: 0, offset: 0.37 }, { opacity: 0 }], { duration, delay, fill: "both" }));
    }
    await Promise.all(jobs);
    wrap.remove();
  }
  /* A face-down card sliding between two points. */
  async function flyBack({ from, to, width = 40, duration = 420, delay = 0, rot = 0 }) {
    if (reduced()) return;
    const h = width * 1.42;
    const wrap = document.createElement("div");
    wrap.className = "fly back-fly";
    wrap.style.cssText = `width:${width}px;height:${h}px;left:${from.x - width / 2}px;top:${from.y - h / 2}px;opacity:0`;
    wrap.innerHTML = `<div class="playing-card back-only" style="--cw:${width}px">${coverHtml}</div>`;
    layer().appendChild(wrap);
    await anim(wrap, [
      { transform: "translate(0,0) scale(1) rotate(0deg)", opacity: 1 },
      { transform: `translate(${to.x - from.x}px,${to.y - from.y}px) scale(.55) rotate(${rot}deg)`, opacity: 0.9 },
    ], { duration, delay, fill: "both" });
    wrap.remove();
  }

  /* Keeps a list of keyed DOM nodes in sync, sliding survivors to their new spots (FLIP). */
  function reconcile(container, items, { key, create, update, onExit, flip = true }) {
    const isLive = (n) => n.dataset && n.dataset.key !== undefined && !n.classList.contains("exiting");
    const old = new Map();
    Array.from(container.children).filter(isLive).forEach((el) => old.set(el.dataset.key, el));
    const firsts = new Map();
    if (flip && !reduced()) old.forEach((el, k) => firsts.set(k, el.getBoundingClientRect()));
    const used = new Set(), entered = [];
    items.forEach((item, i) => {
      const k = String(key(item));
      let el = old.get(k);
      if (!el) { el = create(item, i); el.dataset.key = k; entered.push(el); }
      used.add(k);
      update?.(el, item, i);
      const live = Array.from(container.children).filter(isLive);
      if (live[i] !== el) container.insertBefore(el, live[i] || null);
    });
    old.forEach((el, k) => { if (!used.has(k)) { if (onExit) onExit(el); else el.remove(); } });
    if (flip && !reduced()) {
      old.forEach((el, k) => {
        if (!used.has(k)) return;
        const f = firsts.get(k), l = el.getBoundingClientRect();
        const dx = f.left - l.left, dy = f.top - l.top;
        if (Math.abs(dx) + Math.abs(dy) > 1) el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], { duration: 380, easing: EASE });
      });
    }
    return entered;
  }

  /* ----- confetti ----- */
  const Confetti = (() => {
    let particles = [], raf = 0, ctx2 = null;
    const colors = ["#a9e4c5", "#f0c879", "#f07975", "#6fbcdc", "#ffffff", "#f7d66e"];
    function size() { const c = $("fx-canvas"), dpr = Math.min(2, window.devicePixelRatio || 1); c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx2 = c.getContext("2d"); ctx2.setTransform(dpr, 0, 0, dpr, 0, 0); }
    function frame() {
      ctx2.clearRect(0, 0, innerWidth, innerHeight);
      particles = particles.filter((p) => p.life > 0 && p.y < innerHeight + 40);
      for (const p of particles) {
        p.vy += 0.16; p.vx *= 0.992; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life -= 1;
        ctx2.save(); ctx2.translate(p.x, p.y); ctx2.rotate(p.rot); ctx2.globalAlpha = clamp(p.life / 40, 0, 1);
        ctx2.fillStyle = p.color; ctx2.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)) + 1); ctx2.restore();
      }
      if (particles.length) raf = requestAnimationFrame(frame); else { raf = 0; ctx2.clearRect(0, 0, innerWidth, innerHeight); }
    }
    return {
      burst(count = 140) {
        if (reduced()) return;
        size();
        for (let i = 0; i < count; i++) {
          const fromLeft = i % 2 === 0, a = rand(-1.25, -0.4) * (fromLeft ? 1 : -1) + (fromLeft ? 0 : Math.PI), sp = rand(8, 19);
          particles.push({ x: fromLeft ? 0 : innerWidth, y: innerHeight * 0.72, vx: Math.cos(a) * sp * (fromLeft ? 1 : 1), vy: Math.sin(a) * sp, w: rand(6, 11), h: rand(8, 15), rot: rand(0, 6), vr: rand(-0.3, 0.3), color: colors[(Math.random() * colors.length) | 0], life: rand(110, 190) });
        }
        if (!raf) raf = requestAnimationFrame(frame);
      },
    };
  })();

  /* ------------------------------------------------------------------ */
  /*  UI chrome: toast, modal, screens, buttons                          */
  /* ------------------------------------------------------------------ */
  const S = {
    mode: "practice",          // "practice" | "online"
    view: "home",
    socket: null, room: null, meId: null, isHost: false, token: null,
    game: null,                // last snapshot applied
    activeRound: 0, lastSeq: 0, discardId: null, shownScore: 0, prevCurrent: null,
    resultShownFor: null, resuming: false,
    busy: false, busyTimer: null, myFlight: null, epoch: 0,
    queue: [], running: false, idle: [],
  };
  let toastTimer = 0;
  function notify(msg) {
    const t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
  }
  function show(name) {
    S.view = name;
    ["home", "lobby", "game", "rules"].forEach((s) => $(`screen-${s}`).classList.toggle("active", s === name));
    window.scrollTo({ top: 0 });
  }
  let modalKeyHandler = null;
  function closeModal() { $("modal").classList.add("hidden"); if (modalKeyHandler) { document.removeEventListener("keydown", modalKeyHandler); modalKeyHandler = null; } }
  function modal(title, copy, actions, icon = "✦", cls = "") {
    $("modal-title").textContent = title; $("modal-copy").textContent = copy; $("modal-icon").textContent = icon;
    $("modal").querySelector(".modal-card").className = `modal-card ${cls}`;
    const box = $("modal-actions"); box.innerHTML = "";
    actions.forEach((a) => {
      const b = document.createElement("button");
      b.className = `btn ${a.primary ? "btn-primary" : "btn-light"}`; b.textContent = a.label;
      b.addEventListener("click", () => { closeModal(); a.action?.(); });
      box.appendChild(b);
    });
    $("modal").classList.remove("hidden");
    box.querySelector(".btn-primary, .btn")?.focus({ preventScroll: true });
    if (modalKeyHandler) document.removeEventListener("keydown", modalKeyHandler);
    const cancel = actions.find((a) => a.cancel);
    modalKeyHandler = (e) => { if (e.key === "Escape" && cancel) { closeModal(); cancel.action?.(); } };
    document.addEventListener("keydown", modalKeyHandler);
  }
  function setBtnBusy(btn, on) { btn.classList.toggle("loading", on); btn.disabled = on; }
  function setMessage(text) {
    const el = $("game-message");
    if (el.textContent === text) return;
    el.textContent = text; el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap");
  }

  /* ----- practice stats ----- */
  const stats = () => Object.assign({ wins: 0, losses: 0, streak: 0 }, store.get("uno99_stats", {}));
  function paintStats() { const s = stats(); $("wins").textContent = s.wins; $("losses").textContent = s.losses; $("streak").textContent = s.streak > 0 ? `+${s.streak}` : s.streak; }
  function record(won) {
    const s = stats();
    if (won) { s.wins++; s.streak = s.streak >= 0 ? s.streak + 1 : 1; } else { s.losses++; s.streak = s.streak <= 0 ? s.streak - 1 : -1; }
    store.set("uno99_stats", s); paintStats();
  }

  /* ------------------------------------------------------------------ */
  /*  Game screen: score, discard, banners                               */
  /* ------------------------------------------------------------------ */
  let scoreRaf = 0;
  function paintScore(v, final) {
    const n = Math.round(v);
    $("score").textContent = n;
    const ring = $("score-ring");
    ring.style.setProperty("--p", clamp(v, 0, 100).toFixed(2));
    ring.style.setProperty("--hue", String(Math.round(150 - 150 * Math.pow(clamp(v / 100, 0, 1), 1.5))));
    ring.classList.toggle("zero", n <= 0);
    if (final) {
      ring.classList.toggle("danger", n >= 80 && n < 92);
      ring.classList.toggle("critical", n >= 92);
      $("table-area").style.setProperty("--danger", clamp((n - 55) / 45, 0, 1).toFixed(2));
    }
  }
  function setScore(target, { fast = false } = {}) {
    cancelAnimationFrame(scoreRaf);
    const from = S.shownScore, ring = $("score-ring");
    S.shownScore = target;
    if (fast || reduced() || from === target) { paintScore(target, true); return Promise.resolve(); }
    ring.classList.remove("bump"); void ring.offsetWidth; ring.classList.add("bump");
    const dur = clamp(Math.abs(target - from) * 14, 280, 750), t0 = performance.now();
    let lastTick = -1;
    return new Promise((resolve) => {
      const safety = setTimeout(() => { cancelAnimationFrame(scoreRaf); paintScore(target, true); resolve(); }, dur + 500);
      const step = (now) => {
        const k = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - k, 3);
        paintScore(from + (target - from) * e, false);
        const bucket = Math.floor(k * 6);
        if (bucket !== lastTick && k < 1) { lastTick = bucket; Sound.play("tick"); }
        if (k < 1) scoreRaf = requestAnimationFrame(step);
        else { clearTimeout(safety); paintScore(target, true); resolve(); }
      };
      scoreRaf = requestAnimationFrame(step);
    });
  }
  function floatText(text, cls, at) {
    if (reduced()) return;
    const r = $("score-ring").getBoundingClientRect();
    const d = document.createElement("div");
    d.className = `float-text ${cls}`; d.textContent = text;
    d.style.left = `${at?.x ?? r.left + r.width / 2}px`; d.style.top = `${at?.y ?? r.top + r.height / 2}px`;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1200);
  }
  function banner(text, cls, sub) {
    if (reduced()) return;
    const el = document.createElement("div");
    el.className = `banner ${cls}`; el.innerHTML = `${escapeHtml(text)}${sub ? `<small>${escapeHtml(sub)}</small>` : ""}`;
    $("table-area").appendChild(el);
    setTimeout(() => el.remove(), 1500);
  }
  function flash(kind) {
    if (reduced()) return;
    const f = $("felt-flash"); f.className = `felt-flash ${kind || ""}`; void f.offsetWidth; f.classList.add("go");
  }
  function shakeTable() {
    if (reduced()) return;
    const t = $("table-area"); t.classList.remove("shake"); void t.offsetWidth; t.classList.add("shake");
    setTimeout(() => t.classList.remove("shake"), 650);
  }

  function discardTargetRect() { return $("discard-pile").getBoundingClientRect(); }
  function pushDiscard(card, { silent = false } = {}) {
    const pile = $("discard-pile");
    pile.querySelector(".discard-empty")?.remove();
    const m = cardEl(card, { tag: "div" });
    m.classList.add("mini");
    m.style.setProperty("--rot", `${rand(-15, 15).toFixed(1)}deg`);
    m.style.setProperty("--ox", `${rand(-5, 5).toFixed(1)}px`);
    m.style.setProperty("--oy", `${rand(-4, 4).toFixed(1)}px`);
    if (!silent && !reduced()) { m.classList.add("settle"); setTimeout(() => m.classList.remove("settle"), 450); }
    pile.appendChild(m);
    while (pile.querySelectorAll(".mini").length > 5) pile.querySelector(".mini").remove();
    S.discardId = card.id;
  }
  function resetDiscard() {
    $("discard-pile").innerHTML = '<span class="discard-empty">—</span>';
    S.discardId = null;
  }
  function paintDeck(count) {
    $("deck-count").textContent = count ?? "—";
    const st = $("deck-stack"), layers = count > 45 ? 4 : count > 25 ? 3 : count > 10 ? 2 : 1;
    st.classList.remove("l1", "l2", "l3"); if (layers < 4) st.classList.add(`l${layers}`);
    if (count === 0) st.style.opacity = ".3"; else st.style.opacity = "";
  }
  const deckRect = () => $("deck-stack").getBoundingClientRect();

  /* ------------------------------------------------------------------ */
  /*  Game screen: HUD rendering                                         */
  /* ------------------------------------------------------------------ */
  function renderOpponents(g, { animateIn = false } = {}) {
    const others = (g.players || []).filter((p) => p.id !== S.meId);
    reconcile($("opponents"), others, {
      key: (p) => p.id,
      create: (p, i) => {
        const d = document.createElement("div");
        d.className = "opponent" + (animateIn ? " enter" : "");
        d.style.setProperty("--d", `${i * 0.09}s`);
        d.innerHTML = `<span class="avatar" style="--h:${hueOf(p.name)}">${initial(p.name)}</span><div class="opp-info"><b></b><span class="opp-meta"><span class="opp-cards"></span><em class="opp-tag" hidden></em></span></div><span class="opp-pts">0</span><span class="think"><i></i><i></i><i></i></span>`;
        d.querySelector("b").textContent = p.name;
        d._cards = -1;
        return d;
      },
      update: (el, p) => {
        const current = g.status === "playing" && p.id === g.currentPlayerId;
        el.classList.toggle("current", current);
        el.classList.toggle("eliminated", !!p.eliminated);
        el.classList.toggle("offline", p.connected === false);
        const tag = el.querySelector(".opp-tag");
        const forced = g.forceTwoFor === p.id && g.status === "playing";
        tag.hidden = !(p.eliminated || forced || p.connected === false);
        tag.className = `opp-tag ${p.eliminated ? "out" : forced ? "x2" : ""}`;
        tag.textContent = p.eliminated ? "OUT" : forced ? "PLAYS 2" : p.connected === false ? "OFFLINE" : "";
        el.querySelector(".opp-pts").textContent = p.points || 0;
        const count = p.eliminated ? 0 : Math.min(p.handCount, 8);
        if (el._cards !== count) {
          const box = el.querySelector(".opp-cards");
          while (box.children.length > count) box.lastChild.remove();
          while (box.children.length < count) { const i = document.createElement("i"); i.className = "mb"; i.style.setProperty("--d", `${box.children.length * 0.05}s`); box.appendChild(i); }
          el._cards = count;
        }
      },
    });
  }
  function opponentCenter(id) {
    const el = Array.from($("opponents").children).find((c) => c.dataset.key === String(id));
    return el ? centerOf(el.getBoundingClientRect()) : { x: innerWidth / 2, y: $("opponents").getBoundingClientRect().top + 30 };
  }

  let prevStandings = new Map();
  function renderStandings(g) {
    const players = (g.players || []).slice().sort((a, b) => (b.points || 0) - (a.points || 0));
    $("standings-count").textContent = `${players.length} PLAYERS`;
    reconcile($("standings"), players, {
      key: (p) => p.id,
      create: (p) => {
        const d = document.createElement("div");
        d.className = "standing-row";
        d.innerHTML = `<span class="avatar" style="--h:${hueOf(p.name)}">${initial(p.name)}</span><span></span><b>0</b>`;
        return d;
      },
      update: (el, p) => {
        el.classList.toggle("active-player", p.id === S.meId);
        el.classList.toggle("out", !!p.eliminated);
        el.children[1].textContent = p.name + (p.id === g.hostId && S.mode === "online" ? " ★" : "");
        const b = el.children[2], v = p.points || 0;
        if (String(v) !== b.textContent) {
          const had = prevStandings.has(p.id);
          b.textContent = v;
          if (had && v > prevStandings.get(p.id)) { b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); }
        }
      },
    });
    prevStandings = new Map(players.map((p) => [p.id, p.points || 0]));
  }

  const canAct = () => {
    const g = S.game;
    return !!g && g.status === "playing" && g.currentPlayerId === S.meId && !g.you?.eliminated && !S.busy && !S.running && S.queue.length === 0;
  };
  function layoutHand() {
    const cards = Array.from($("my-hand").children).filter((c) => c.dataset.key !== undefined);
    const n = cards.length;
    cards.forEach((el, i) => {
      const off = i - (n - 1) / 2;
      el.style.setProperty("--r", `${(off * 3.6).toFixed(2)}deg`);
      el.style.setProperty("--y", `${(Math.abs(off) * Math.abs(off) * 2.2).toFixed(1)}px`);
      el.style.setProperty("--i", String(i));
      el.style.setProperty("--z", String(i + 1));
    });
  }
  function refreshHandStates() {
    const g = S.game; if (!g) return;
    const mine = g.status === "playing" && g.currentPlayerId === S.meId && !g.you?.eliminated;
    const hand = $("my-hand");
    hand.classList.toggle("waiting", !mine && !g.you?.eliminated);
    hand.classList.toggle("out", !!g.you?.eliminated);
    $("my-area").classList.toggle("my-turn", mine);
    Array.from(hand.children).forEach((el) => {
      if (el.dataset.key === undefined) return;
      const card = el._card;
      const ok = mine && !S.busy;
      el.classList.toggle("playable", ok);
      el.disabled = !ok;
      el.classList.toggle("risky", mine && scoreCard(card, g.score) >= 100);
    });
  }
  function renderHand(g, { dealAnim = false, fast = false } = {}) {
    const hand = $("my-hand");
    const cards = g.you?.hand || [];
    const pending = S.myFlight?.id;
    const entered = reconcile(hand, cards, {
      key: (c) => c.id,
      create: (c) => {
        const el = cardEl(c);
        el._card = c;
        el.addEventListener("click", () => onCardClick(el._card, el));
        el.addEventListener("pointerenter", () => previewScore(el._card, true));
        el.addEventListener("pointerleave", () => previewScore(el._card, false));
        el.addEventListener("focus", () => previewScore(el._card, true));
        el.addEventListener("blur", () => previewScore(el._card, false));
        return el;
      },
      update: (el, c) => { el._card = c; el.classList.toggle("flown", c.id === pending); },
    });
    layoutHand();
    refreshHandStates();
    if (!fast && !reduced() && entered.length) {
      const from = centerOf(deckRect());
      entered.forEach((el, i) => dealIn(el, from, (dealAnim ? i * 0.11 : 0.05 + i * 0.1), dealAnim));
    }
  }
  /* Slides a freshly drawn card from the draw pile into the hand with a little flip. */
  function dealIn(el, from, delaySec, withSound) {
    const r = el.getBoundingClientRect(), c = centerOf(r);
    const dx = from.x - c.x, dy = from.y - c.y;
    const cover = document.createElement("span");
    cover.className = "pc-cover"; cover.textContent = "99";
    el.appendChild(cover);
    const delay = delaySec * 1000, dur = 560;
    if (withSound) setTimeout(() => Sound.play("deal", Number(el.style.getPropertyValue("--i")) || 0), delay);
    else setTimeout(() => Sound.play("draw"), delay);
    el.animate([
      { translate: `${dx}px ${dy}px`, scale: ".45 .45", rotate: "-25deg", opacity: 0 },
      { translate: `${dx * 0.35}px ${dy * 0.35 - 30}px`, scale: ".8 .85", rotate: "-8deg", opacity: 1, offset: 0.55 },
      { translate: "0px 0px", scale: "1 1", rotate: "0deg", opacity: 1 },
    ], { duration: dur, delay, easing: EASE, fill: "backwards" });
    cover.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: dur + 160, delay, fill: "both" }).finished.catch(() => {}).then(() => cover.remove());
    setTimeout(() => cover.remove(), delay + dur + 400);
  }
  function previewScore(card, on) {
    const el = $("score-preview");
    const g = S.game;
    if (!on || !g || !canAct()) { el.classList.remove("show"); return; }
    const after = scoreCard(card, g.score);
    el.textContent = after >= 100 ? `→ ${after}  BUST` : `→ ${after}`;
    el.classList.toggle("bad", after >= 100);
    el.classList.add("show");
  }

  function updateHud(g, { silentTurn = false } = {}) {
    const mine = g.status === "playing" && g.currentPlayerId === S.meId;
    $("round-tag").textContent = `ROUND ${g.round || 1}`;
    paintDeck(g.deckCount);
    const pill = $("turn-pill");
    const prevTxt = pill.textContent;
    let txt, cls = "";
    if (g.status === "finished") { txt = "ROUND COMPLETE"; cls = "done"; }
    else if (g.you?.eliminated) { txt = "YOU'RE OUT — WATCHING"; cls = "other"; }
    else if (mine) { txt = g.actionsRemaining > 1 ? "YOUR TURN — PLAY 2 CARDS" : "YOUR TURN"; cls = "mine"; }
    else { txt = `${(g.currentPlayerName || "OPPONENT").toUpperCase()}'S TURN`; cls = "other"; }
    pill.textContent = txt;
    if (txt !== prevTxt) { pill.className = "turn-pill"; void pill.offsetWidth; }
    pill.className = `turn-pill ${cls}`;
    $("game-room-label").textContent = S.mode === "practice" ? `PRACTICE · ${(S.practice?.difficulty || "medium").toUpperCase()}` : `ROOM ${S.room?.code || ""}`;
    $("my-name").textContent = g.you?.name || "YOU";
    const handN = (g.you?.hand || []).length;
    $("my-hand-count").textContent = `${handN} CARD${handN === 1 ? "" : "S"}`;
    $("action-label").textContent = g.you?.eliminated ? "ELIMINATED" : mine ? "YOUR TURN" : "YOUR HAND";
    $("instant-win").classList.toggle("hidden", !(g.you?.instantWin && g.status === "playing"));
    $("round-status").textContent = g.status === "finished" ? (g.winnerName ? `${g.winnerName} won this round.` : "Round complete.") : mine ? "It's your move." : `${g.currentPlayerName || "Waiting"} is thinking…`;
    $("admin-game-controls").classList.toggle("hidden", !(S.mode === "online" && S.isHost));
    $("reset-scores").disabled = !S.isHost;
    $("new-round").disabled = g.status === "playing";
    if (g.status === "playing") {
      setMessage(g.you?.eliminated ? "You're out this round. Watch how it ends." : mine ? (g.actionsRemaining > 1 ? "Forced! Play two cards this turn." : "Your move. Choose a card.") : `${g.currentPlayerName || "Opponent"} is choosing a card…`);
    }
    if (mine && S.prevCurrent !== S.meId && !silentTurn) { Sound.play("turn"); vibrate(35); }
    S.prevCurrent = g.status === "playing" ? g.currentPlayerId : null;
    document.title = mine && document.hidden ? "● Your turn — UNO 99" : "UNO 99 — Last One Standing";
    renderOpponents(g);
    renderStandings(g);
  }

  /* ------------------------------------------------------------------ */
  /*  Snapshot pipeline: every state change flows through here           */
  /* ------------------------------------------------------------------ */
  function pushSnapshot(g) {
    if (!g) return;
    S.queue.push(g);
    if (!S.running) runQueue();
  }
  async function runQueue() {
    S.running = true;
    try {
      while (S.queue.length) {
        const g = S.queue.shift();
        try { await applySnapshot(g, S.queue.length > 0); }
        catch (err) { console.error("snapshot error", err); try { hardRender(g); } catch (e2) { console.error(e2); } }
      }
    } finally {
      S.running = false;
      refreshHandStates();
      S.idle.splice(0).forEach((r) => r());
    }
  }
  const uiIdle = () => (S.running || S.queue.length ? new Promise((r) => S.idle.push(r)) : Promise.resolve());
  function resetPipeline() { S.epoch++; S.queue.length = 0; S.busy = false; clearTimeout(S.busyTimer); S.myFlight = null; S.game = null; S.activeRound = 0; S.lastSeq = 0; S.prevCurrent = null; S.shownScore = 0; S.resultShownFor = null; prevStandings = new Map(); }

  function hardRender(g) {
    S.game = g;
    updateHud(g, { silentTurn: true });
    setScore(g.score, { fast: true });
    if (g.lastCard && g.lastCard.id !== S.discardId) pushDiscard(g.lastCard, { silent: true });
    renderHand(g, { fast: true });
  }

  async function applySnapshot(g, fast) {
    if (S.mode === "online" && !S.room) return;
    if (S.mode === "practice" && !S.practice) return;
    const ep = S.epoch;
    const isNewRound = g.round > S.activeRound;
    const resumed = S.resuming; S.resuming = false;
    S.game = g;

    if (isNewRound) {
      await initRound(g, fast || resumed, resumed);
    } else if (g.seq > S.lastSeq && g.lastPlay) {
      await animatePlay(g, fast);
    } else if (g.seq < S.lastSeq) {
      S.lastSeq = g.seq;
    }
    if (ep !== S.epoch) return;
    if (S.activeRound === g.round) {
      if (g.lastCard && g.lastCard.id !== S.discardId) pushDiscard(g.lastCard, { silent: true });
      if (S.shownScore !== g.score) await setScore(g.score, { fast });
      if (ep !== S.epoch) return;
      S.busy = false; clearTimeout(S.busyTimer);
      updateHud(g);
      renderHand(g, { fast });
      if (g.status === "finished" && S.view === "game") await finishRound(g, fast);
    } else {
      // We joined between rounds: just keep the lobby fresh.
      S.activeRound = Math.max(S.activeRound, g.round);
    }
  }

  async function initRound(g, fast, resumed) {
    const ep = S.epoch;
    // A round we weren't part of (joined while it was already over): stay in the lobby.
    if (g.status === "finished" && resumed) { S.activeRound = g.round; S.lastSeq = g.seq; return; }
    S.activeRound = g.round; S.lastSeq = g.seq; S.resultShownFor = null;
    closeModal(); resetDiscard(); prevStandings = new Map();
    S.shownScore = -1;
    $("score-ring").classList.remove("danger", "critical");
    $("opponents").innerHTML = ""; $("standings").innerHTML = ""; $("my-hand").innerHTML = "";
    show("game");
    const tag = $("round-tag"); tag.classList.remove("swap"); void tag.offsetWidth; tag.classList.add("swap");
    setScore(g.score, { fast: true });
    S.shownScore = g.score;
    paintDeck(g.deckCount);
    renderOpponents(g, { animateIn: !fast });
    renderStandings(g);
    $("game-message").textContent = "";
    const quick = fast || reduced();
    renderHand(g, { dealAnim: true, fast: quick });
    updateHud(g, { silentTurn: true });
    if (!quick) {
      const n = (g.you?.hand || []).length;
      await wait(n * 110 + 650);
      if (ep !== S.epoch) return;
      if (g.status === "playing") { banner(`ROUND ${g.round}`, "b-green", g.currentPlayerId === S.meId ? "YOU START" : `${(g.currentPlayerName || "").toUpperCase()} STARTS`); await wait(500); }
      if (ep !== S.epoch) return;
    }
    if (g.status === "playing" && g.currentPlayerId === S.meId) { Sound.play("turn"); vibrate(35); }
    S.prevCurrent = g.status === "playing" ? g.currentPlayerId : null;
  }

  async function animatePlay(g, fast) {
    const ep = S.epoch;
    const lp = g.lastPlay;
    S.lastSeq = g.seq;
    const byMe = lp.by === S.meId;
    const card = lp.card;
    const targetBase = centerOf(discardTargetRect());
    const to = { x: targetBase.x + rand(-4, 4), y: targetBase.y + rand(-3, 3) };
    const discW = discardTargetRect().width;

    if (!fast && !reduced()) {
      if (byMe && S.myFlight && S.myFlight.id === card.id) {
        await S.myFlight.promise;
      } else if (!byMe) {
        const from = opponentCenter(lp.by);
        await flyCard({ card, width: discW, from, to, startScale: 0.4, endScale: 1, startRot: rand(-25, 25), endRot: rand(-12, 12), flip: true, duration: 560 });
      } else {
        // A card of mine played without a click (e.g. auto-play while I was offline).
        const hb = centerOf($("my-hand").getBoundingClientRect());
        await flyCard({ card, width: discW * 1.2, from: hb, to, endScale: 0.83, duration: 520 });
      }
    }
    if (ep !== S.epoch) return;
    S.myFlight = null;
    if (S.discardId !== card.id) pushDiscard(card, { silent: fast });
    if (!byMe && !fast) Sound.play("play", card.type === "number" ? card.value : 5);

    // Special card flair
    if (!fast) {
      if (card.type === "minus10") { Sound.play("minus"); flash("blue"); banner("−10", "b-blue", lp.byName ? lp.byName.toUpperCase() : ""); }
      else if (card.type === "playAnother") { Sound.play("again"); banner("PLAY AGAIN", "b-green", `${lp.byName.toUpperCase()} GOES AGAIN`); }
      else if (card.type === "force2") { Sound.play("force"); flash("red"); banner("FORCE TWO", "b-red", "NEXT PLAYER PLAYS 2 CARDS"); vibrate(25); }
      else if (card.type === "black99") { Sound.play("black"); flash("dark"); banner("99!", "b-dark", "SCORE JUMPS TO 99"); vibrate(40); }
    }

    // Score movement
    const delta = lp.scoreAfter - lp.scoreBefore;
    if (!fast && delta !== 0) floatText(`${delta > 0 ? "+" : "−"}${Math.abs(delta)}`, delta > 0 ? "plus" : "minus");
    await setScore(lp.scoreAfter, { fast });
    if (ep !== S.epoch) return;

    if (lp.busted) {
      if (!fast) {
        Sound.play("bust"); vibrate([60, 40, 90]);
        flash("red"); shakeTable();
        $("score-ring").classList.remove("bust"); void $("score-ring").offsetWidth; $("score-ring").classList.add("bust");
        floatText(lp.by === S.meId ? "BUST!" : "BUSTED", "bad");
        banner(lp.by === S.meId ? "YOU BUSTED" : `${lp.byName.toUpperCase()} BUSTED`, "b-bust", `SCORE HIT ${lp.scoreAfter}`);
        await wait(1150);
        if (ep !== S.epoch) return;
      }
      if (g.status === "playing") { await setScore(g.score, { fast }); if (!fast) banner("SCORE RESET", "b-green", "THE ROUND CONTINUES"); }
    }

    // Opponent drew replacement cards
    if (!fast && !byMe && lp.drew > 0 && !lp.busted) {
      const to2 = opponentCenter(lp.by), from2 = centerOf(deckRect());
      for (let i = 0; i < lp.drew; i++) flyBack({ from: from2, to: to2, width: 36, delay: i * 120, rot: rand(-30, 30) });
      $("deck-stack").classList.remove("pulse"); void $("deck-stack").offsetWidth; $("deck-stack").classList.add("pulse");
    }
  }

  async function finishRound(g, fast) {
    const ep = S.epoch;
    const key = `${S.mode}:${g.round}`;
    if (S.resultShownFor === key) return;
    S.resultShownFor = key;
    const iWon = g.winnerId === S.meId;
    setMessage(g.winnerName ? `${g.winnerName} wins the round!` : "Round complete.");
    if (!fast) await wait(750);
    if (ep !== S.epoch || S.view !== "game" || S.resultShownFor !== key) return;
    if (iWon) { Sound.play("win"); Confetti.burst(170); vibrate([40, 30, 40, 30, 120]); } else Sound.play("lose");
    if (S.mode === "practice") {
      record(iWon);
      modal(iWon ? "You win!" : "Bot wins this round", iWon ? "You outlasted the bot. Nice play!" : `${g.reason || "The bot survived this round."} Try another strategy.`, [
        { label: "Play again", primary: true, action: () => startPractice({ carry: true }) },
        { label: "Main menu", action: () => leaveToHome(), cancel: true },
      ], iWon ? "🏆" : "↻", iWon ? "win" : "");
    } else {
      const isHost = S.isHost;
      modal(g.winnerName ? (iWon ? "You win the round!" : `${g.winnerName} wins!`) : "Round complete", `${g.reason || "The round has ended."} Scores have been updated.${isHost ? "" : " Waiting for the host to start the next round."}`, [
        ...(isHost ? [{ label: "Start next round", primary: true, action: () => S.socket?.emit("start-round", {}) }] : []),
        { label: "Room lobby", action: () => { show("lobby"); if (S.room) renderLobby(S.room); }, cancel: !isHost },
        { label: "Leave room", action: () => leaveRoom() },
      ], iWon ? "🏆" : "✦", iWon ? "win" : "");
    }
  }

  /* ----- card click ----- */
  function onCardClick(card, el) {
    if (!canAct()) return;
    S.busy = true;
    refreshHandStates();
    $("score-preview").classList.remove("show");
    clearTimeout(S.busyTimer);
    S.busyTimer = setTimeout(() => { // the server never answered: put the card back
      S.busy = false; S.myFlight = null;
      if (S.game) { renderHand(S.game, { fast: true }); refreshHandStates(); }
    }, 4000);
    Sound.play("play", card.type === "number" ? card.value : 5);
    const r = el.getBoundingClientRect();
    const from = centerOf(r);
    const tr = discardTargetRect(), tc = centerOf(tr);
    const rot = parseFloat(el.style.getPropertyValue("--r")) || 0;
    el.classList.add("flown");
    const promise = flyCard({ card, width: r.width, from, to: { x: tc.x + rand(-4, 4), y: tc.y + rand(-3, 3) }, startRot: rot, endRot: rand(-12, 12), endScale: tr.width / r.width, duration: 480 });
    S.myFlight = { id: card.id, promise };
    if (S.mode === "online") S.socket?.emit("play-card", { cardId: card.id });
    else practicePlay(card.id);
  }

  /* ------------------------------------------------------------------ */
  /*  Practice mode (runs entirely in the browser)                       */
  /* ------------------------------------------------------------------ */
  const practiceTimers = new Set();
  function later(fn, ms) { const t = setTimeout(() => { practiceTimers.delete(t); fn(); }, ms); practiceTimers.add(t); }
  function cancelPractice() { practiceTimers.forEach(clearTimeout); practiceTimers.clear(); S.practice = null; }

  function startPractice({ carry = false } = {}) {
    cancelPractice();
    closeModal();
    const prev = carry ? S.lastPracticeScores : null;
    const difficulty = $("difficulty").value;
    S.mode = "practice"; S.room = null; S.meId = "you"; S.isHost = true;
    resetPipeline();
    const deck = freshDeck();
    const players = [
      { id: "you", name: "You", hand: [], points: prev?.you || 0, eliminated: false },
      { id: "bot", name: "Bot", hand: [], points: prev?.bot || 0, eliminated: false },
    ];
    players.forEach((p) => { for (let i = 0; i < 4; i++) p.hand.push(deck.pop()); });
    S.practice = { round: (prev?.round || 0) + 1, status: "playing", score: 0, deck, discard: [], players, current: Math.random() < 0.5 ? 0 : 1, actions: 1, forceTwo: false, seq: 0, lastPlay: null, winnerId: null, winnerName: "", reason: "", difficulty };
    const p = S.practice;
    if (matchFour(players[0].hand)) finishPractice(players[0], "You were dealt four identical cards.");
    else if (matchFour(players[1].hand)) finishPractice(players[1], "Bot was dealt four identical cards.");
    else { emitPractice(); if (p.current === 1) scheduleBot(1700); }
  }
  function practiceSnapshot() {
    const p = S.practice, cur = p.players[p.current];
    return {
      mode: "practice", round: p.round, status: p.status, score: p.score, seq: p.seq, lastPlay: p.lastPlay, deckCount: p.deck.length,
      lastCard: p.discard[p.discard.length - 1] || null,
      currentPlayerId: p.status === "playing" ? cur.id : null, currentPlayerName: p.status === "playing" ? cur.name : null,
      actionsRemaining: p.status === "playing" ? p.actions : 0,
      forceTwoFor: p.forceTwo ? p.players[1 - p.current].id : null,
      winnerId: p.winnerId, winnerName: p.winnerName, reason: p.reason, hostId: "you",
      you: { id: "you", name: "You", hand: p.players[0].hand.map((c) => ({ ...c })), active: p.status === "playing" && p.current === 0, eliminated: p.players[0].eliminated, instantWin: p.status === "playing" && matchFour(p.players[0].hand) },
      players: p.players.map((x) => ({ id: x.id, name: x.name, points: x.points, handCount: x.hand.length, eliminated: x.eliminated, connected: true })),
    };
  }
  function emitPractice() {
    const p = S.practice; if (!p) return;
    S.lastPracticeScores = { you: p.players[0].points, bot: p.players[1].points, round: p.round };
    pushSnapshot(practiceSnapshot());
  }
  function drawPractice(p) {
    if (!p.deck.length && p.discard.length > 1) { const top = p.discard.pop(); p.deck = shuffle(p.discard.splice(0)); p.discard = [top]; }
    return p.deck.pop() || null;
  }
  function refillPractice(p, player) { while (player.hand.length < 4) { const c = drawPractice(p); if (!c) break; player.hand.push(c); } }
  function practicePlay(cardId) {
    const p = S.practice;
    if (!p || p.status !== "playing" || p.current !== 0) return;
    const card = p.players[0].hand.find((c) => c.id === cardId);
    if (card) resolvePractice(0, card);
  }
  function resolvePractice(who, card) {
    const p = S.practice;
    if (!p || p.status !== "playing") return;
    const player = p.players[who];
    const idx = player.hand.findIndex((c) => c.id === card.id);
    if (idx < 0) return;
    player.hand.splice(idx, 1);
    p.discard.push(card);
    const before = p.score, after = scoreCard(card, before);
    p.seq++;
    const lp = { seq: p.seq, by: player.id, byName: player.name, card: { ...card }, scoreBefore: before, scoreAfter: after, busted: after >= 100, drew: 0 };
    p.lastPlay = lp; p.score = after;
    if (after >= 100) {
      player.eliminated = true;
      const other = p.players[1 - who];
      other.points += 1;
      finishPractice(other, `${player.name === "You" ? "You pushed" : "Bot pushed"} the score to ${after} and ${player.name === "You" ? "were" : "was"} eliminated.`);
      return;
    }
    const hb = player.hand.length;
    refillPractice(p, player);
    lp.drew = player.hand.length - hb;
    if (matchFour(player.hand)) { finishPractice(player, `${player.name === "You" ? "You collected" : "Bot collected"} four identical cards.`); return; }
    if (card.type === "force2") p.forceTwo = true;
    if (card.type !== "playAnother") p.actions--;
    if (p.actions > 0) { emitPractice(); if (who === 1) scheduleBot(900); return; }
    p.actions = p.forceTwo ? 2 : 1; p.forceTwo = false; p.current = 1 - who;
    emitPractice();
    if (p.current === 1) scheduleBot(1000);
  }
  function finishPractice(winner, reason) {
    const p = S.practice;
    p.status = "finished"; p.winnerId = winner.id; p.winnerName = winner.id === "you" ? "You" : "Bot"; p.reason = reason;
    winner.points += 2;
    emitPractice();
  }
  function scheduleBot(base) {
    const game = S.practice;
    later(async () => {
      await uiIdle();
      if (S.practice !== game || !game || game.status !== "playing" || game.current !== 1) return;
      botMove();
    }, base + rand(0, 500) + (game?.difficulty === "easy" ? 200 : 0));
  }
  function botMove() {
    const p = S.practice, hand = p.players[1].hand, d = p.difficulty;
    const pool = [...p.deck, ...p.players[0].hand]; // everything the bot cannot see
    const bustShare = (s) => (pool.length ? pool.filter((c) => scoreCard(c, s) >= 100).length / pool.length : 0);
    const scored = hand.map((c) => {
      const s = scoreCard(c, p.score);
      let v = s >= 100 ? -10000 : 0;
      if (s < 100) {
        v += p.actions === 1 ? s * 1.3 : -Math.abs(s - 48) * 0.6;
        if (c.type === "minus10") v += p.score > 65 ? 30 : p.score > 35 ? 10 : -5;
        if (c.type === "force2") v += p.score > 60 ? 20 : 8;
        if (c.type === "playAnother") v += d === "easy" ? 4 : 13;
        if (c.type === "black99") v += hand.filter((x) => x.type === "black99").length >= 3 ? -50 : 10;
        if (d === "hard" || d === "ultra") {
          // Prefer leaving a score the human is likely unable to answer safely.
          v += Math.pow(bustShare(s), 4) * (d === "ultra" ? 140 : 80);
          if (c.type === "number" && s > 88 && p.actions === 1) v += 10;
        }
        if (d === "ultra") v += Math.random() * 1.5;
      }
      return { c, v };
    }).sort((a, b) => b.v - a.v);
    let pick;
    if (d === "easy" && Math.random() < 0.35) pick = hand[Math.floor(Math.random() * hand.length)];
    else if (d === "medium" && Math.random() < 0.16) pick = scored[Math.min(1, scored.length - 1)].c;
    else pick = scored[0]?.c || hand[0];
    if (pick) resolvePractice(1, pick);
  }

  /* ------------------------------------------------------------------ */
  /*  Online mode                                                        */
  /* ------------------------------------------------------------------ */
  let wakeTimer = 0;
  function setConn(label, ok = true) { $("connection-label").textContent = label; $("online-dot").classList.toggle("off", !ok); }
  function connect() {
    if (S.socket) return S.socket;
    if (typeof io !== "function") { notify("Multiplayer isn't available right now (can't load the connection library)."); throw new Error("socket.io missing"); }
    const socket = io({ reconnectionDelay: 700, reconnectionDelayMax: 4000 });
    S.socket = socket;
    setConn("Connecting…", false);
    clearTimeout(wakeTimer);
    wakeTimer = setTimeout(() => { if (!socket.connected) { setConn("Waking the server…", false); notify("Waking up the server — free hosting can take up to a minute."); } }, 5000);
    let firstConnect = true;
    socket.on("connect", () => {
      clearTimeout(wakeTimer); setConn("Connected"); $("conn-banner").classList.add("hidden");
      const ses = session.get();
      if (!firstConnect && ses && S.room && S.meId) resumeSession(ses);
      firstConnect = false;
    });
    socket.on("disconnect", () => { setConn("Reconnecting…", false); if (S.room) { $("conn-banner-text").textContent = "Connection lost — reconnecting…"; $("conn-banner").classList.remove("hidden"); } });
    socket.on("connect_error", () => setConn("Can't reach the server", false));
    socket.on("room-update", (data) => {
      if (!S.room || data.id !== S.room.id) return;
      const was = S.room.players.length;
      S.room = data; S.isHost = data.hostId === S.meId;
      renderLobby(data);
      if (data.players.length > was && S.view !== "home") Sound.play("join");
    });
    socket.on("game-update", (g) => { if (S.mode === "online" && S.room && S.meId) pushSnapshot(g); });
    socket.on("notice", (m) => notify(m));
    socket.on("room-error", (m) => notify(m));
    socket.on("kicked", () => { dropRoom("You were removed from the room."); });
    socket.on("replaced", () => { dropRoom("This room was opened in another tab."); });
    return socket;
  }
  function emitAck(event, payload, timeout = 70000) {
    return new Promise((resolve) => {
      let socket;
      try { socket = connect(); } catch (_e) { resolve({ error: "Multiplayer isn't available right now." }); return; }
      let done = false;
      const t = setTimeout(() => {
        if (done) return; done = true;
        socket.removeAllListeners(); socket.disconnect(); S.socket = null; setConn("Ready to play");
        resolve({ error: "The server didn't respond. Check your connection and try again." });
      }, timeout);
      socket.emit(event, payload, (res) => { if (done) return; done = true; clearTimeout(t); resolve(res || {}); });
    });
  }
  function validName() {
    const input = $("player-name");
    const name = input.value.replace(/\s+/g, " ").trim();
    if (name.length < 2) {
      input.classList.remove("invalid"); void input.offsetWidth; input.classList.add("invalid"); input.focus();
      notify("Enter a name with at least 2 characters."); return null;
    }
    input.classList.remove("invalid");
    store.set("uno99_name", name);
    return name;
  }
  function enterRoom(data, { resumed = false } = {}) {
    cancelPractice();
    resetPipeline();
    S.mode = "online"; S.room = data; S.meId = data.playerId; S.isHost = data.hostId === S.meId;
    // Resuming into a round in progress re-enters it; otherwise we wait for the next round to start.
    S.activeRound = resumed && data.status === "playing" ? data.round - 1 : data.round;
    S.resuming = resumed;
    S.lastSeq = data.game?.seq || 0;
    if (data.token) { S.token = data.token; session.set({ roomId: data.id, token: data.token }); }
    show("lobby"); renderLobby(data);
    if (resumed && data.game) pushSnapshot(data.game);
  }
  async function resumeSession(ses) {
    const res = await emitAck("resume", { roomId: ses.roomId, token: ses.token }, 15000);
    if (res.error) { dropRoom(res.error === "ROOM_GONE" ? "Your room is no longer available." : res.error); return; }
    $("conn-banner").classList.add("hidden");
    const keepToken = ses.token;
    S.token = keepToken;
    S.room = res; S.meId = res.playerId; S.isHost = res.hostId === S.meId;
    if (S.view === "home") enterRoom(res, { resumed: true });
  }
  function dropRoom(message) {
    session.clear(); S.room = null; S.token = null; S.mode = "practice";
    resetPipeline(); closeModal(); $("conn-banner").classList.add("hidden");
    show("home"); if (message) notify(message);
  }
  function leaveRoom() {
    if (S.room) S.socket?.emit("leave-room", {});
    dropRoom();
  }
  function leaveToHome() {
    if (S.mode === "online") leaveRoom();
    else { cancelPractice(); resetPipeline(); closeModal(); show("home"); }
  }

  function renderLobby(r) {
    $("lobby-room-title").innerHTML = `Room <em>${escapeHtml(r.code)}</em>`;
    $("lobby-code").textContent = r.code;
    $("player-count").textContent = `${r.players.length}/8`;
    $("host-label").textContent = S.isHost ? "YOU ARE THE HOST" : "GUEST";
    $("lobby-admin").classList.toggle("hidden", !S.isHost);
    $("start-round").textContent = r.status === "finished" ? "Start next round" : "Start game";
    $("start-round").disabled = !S.isHost || r.players.length < 2 || r.status === "playing";
    reconcile($("lobby-players"), r.players, {
      key: (p) => p.id,
      create: (p, i) => {
        const row = document.createElement("div");
        row.className = "player-row enter"; row.style.setProperty("--d", `${i * 0.06}s`);
        row.innerHTML = `<span class="avatar" style="--h:${hueOf(p.name)}">${initial(p.name)}</span><b></b><small></small>`;
        row.querySelector("b").textContent = p.name;
        return row;
      },
      update: (row, p) => {
        row.classList.toggle("offline", p.connected === false);
        row.classList.toggle("me", p.id === S.meId);
        row.querySelector("small").textContent = `${p.connected === false ? "RECONNECTING · " : ""}${p.id === r.hostId ? "HOST · " : ""}${p.points || 0} PTS`;
        let kick = row.querySelector(".kick");
        const canKick = S.isHost && p.id !== S.meId;
        if (canKick && !kick) {
          kick = document.createElement("button"); kick.className = "text-button kick"; kick.textContent = "Remove";
          kick.addEventListener("click", () => S.socket?.emit("kick-player", { targetId: p.id }));
          row.appendChild(kick);
        } else if (!canKick && kick) kick.remove();
        if (kick) { const id = p.id; kick.onclick = () => S.socket?.emit("kick-player", { targetId: id }); }
      },
    });
    const msg = $("lobby-message");
    msg.classList.toggle("dots", r.players.length < 2);
    msg.textContent = r.status === "playing" ? "A round is in progress." : r.players.length < 2 ? "Waiting for at least one more player" : S.isHost ? "Everyone is in. Start the game when you're ready." : "Everyone is in. Waiting for the host to start.";
  }

  /* ------------------------------------------------------------------ */
  /*  Wiring                                                             */
  /* ------------------------------------------------------------------ */
  function buildBackground() {
    const fx = $("bg-fx");
    fx.innerHTML = '<i class="bg-blob b1"></i><i class="bg-blob b2"></i><i class="bg-blob b3"></i>';
    for (let i = 0; i < 9; i++) {
      const c = document.createElement("i");
      c.className = "bg-card";
      c.style.cssText = `left:${(i * 11.5 + rand(0, 6)).toFixed(1)}%;--dur:${rand(24, 40).toFixed(1)}s;--delay:${(-rand(0, 30)).toFixed(1)}s;--dx:${rand(-80, 80).toFixed(0)}px;--r0:${rand(-35, 35).toFixed(0)}deg;--r1:${rand(-120, 120).toFixed(0)}deg`;
      fx.appendChild(c);
    }
  }
  function buildHeroFan() {
    const demo = [
      { type: "minus10", value: -10, color: "blue" }, { type: "number", value: 7, color: "yellow" }, { type: "black99", value: 99, color: "black" },
      { type: "force2", value: 0, color: "red" }, { type: "playAnother", value: 0, color: "green" },
    ];
    const box = $("hero-fan"); box.innerHTML = "";
    demo.forEach((c, i) => {
      const el = cardEl({ ...c, id: `hero${i}` }, { tag: "div" });
      const off = i - 2;
      el.style.setProperty("--r", `${off * 9}deg`); el.style.setProperty("--y", `${Math.abs(off) * Math.abs(off) * 5}px`); el.style.setProperty("--d", `${i * 0.35}s`);
      box.appendChild(el);
    });
  }
  function bindTilt() {
    if (!window.matchMedia("(hover:hover)").matches) return;
    document.querySelectorAll("[data-tilt]").forEach((p) => {
      p.addEventListener("pointermove", (e) => {
        if (reduced()) return;
        const r = p.getBoundingClientRect();
        p.style.setProperty("--ry", `${(((e.clientX - r.left) / r.width) - 0.5) * 5}deg`);
        p.style.setProperty("--rx", `${-(((e.clientY - r.top) / r.height) - 0.5) * 5}deg`);
      });
      p.addEventListener("pointerleave", () => { p.style.setProperty("--rx", "0deg"); p.style.setProperty("--ry", "0deg"); });
    });
  }

  function bindUi() {
    // first gesture unlocks audio; every button gets a click sound + ripple
    document.addEventListener("pointerdown", (e) => {
      Sound.unlock();
      const b = e.target.closest?.(".btn");
      if (b && !b.disabled && !reduced()) {
        const r = b.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2;
        const rip = document.createElement("span");
        rip.className = "ripple"; rip.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
        b.appendChild(rip); setTimeout(() => rip.remove(), 650);
      }
    }, { passive: true });
    document.addEventListener("keydown", () => Sound.unlock(), { once: true });
    document.addEventListener("click", (e) => { if (e.target.closest?.(".btn, .text-button, .icon-btn")) Sound.play("click"); });

    // sound popover
    const btn = $("sound-btn"), panel = $("sound-panel");
    btn.addEventListener("click", (e) => { e.stopPropagation(); const open = panel.classList.toggle("hidden") === false; btn.setAttribute("aria-expanded", String(open)); });
    document.addEventListener("click", (e) => { if (!panel.classList.contains("hidden") && !e.target.closest(".sound-wrap")) { panel.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); } });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.classList.contains("hidden")) { panel.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); btn.focus(); } });

    // keyboard: 1–4 plays the card in that position
    document.addEventListener("keydown", (e) => {
      if (S.view !== "game" || !$("modal").classList.contains("hidden") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "")) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 8) { const el = Array.from($("my-hand").children).filter((c) => c.dataset.key !== undefined)[n - 1]; if (el && canAct()) el._card && onCardClick(el._card, el); }
    });

    // name field
    $("player-name").value = store.get("uno99_name", "") || "";
    $("player-name").addEventListener("input", (e) => e.target.classList.remove("invalid"));
    $("room-code").addEventListener("input", (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); e.target.classList.remove("invalid"); });
    $("room-code").addEventListener("keydown", (e) => { if (e.key === "Enter") $("join-room").click(); });
    $("player-name").addEventListener("keydown", (e) => { if (e.key === "Enter") ($("room-code").value ? $("join-room") : $("create-room")).click(); });

    $("create-room").addEventListener("click", async () => {
      const name = validName(); if (!name) return;
      const b = $("create-room"); setBtnBusy(b, true);
      const res = await emitAck("create-room", { name });
      setBtnBusy(b, false);
      if (res.error) notify(res.error); else enterRoom(res);
    });
    $("join-room").addEventListener("click", async () => {
      const name = validName(); if (!name) return;
      const input = $("room-code"), code = input.value.trim().toUpperCase();
      if (code.length < 4) { input.classList.remove("invalid"); void input.offsetWidth; input.classList.add("invalid"); input.focus(); notify("Enter the room code first."); return; }
      const b = $("join-room"); setBtnBusy(b, true);
      const res = await emitAck("join-room", { name, code });
      setBtnBusy(b, false);
      if (res.error) notify(res.error); else enterRoom(res);
    });
    $("copy-invite").addEventListener("click", async () => {
      const url = `${location.origin}${location.pathname}?room=${S.room?.code || ""}`;
      try { await navigator.clipboard.writeText(url); notify("Invite link copied!"); } catch (_e) { window.prompt("Copy this invite link:", url); }
    });
    $("start-round").addEventListener("click", () => S.socket?.emit("start-round", {}));
    $("lobby-reset-scores").addEventListener("click", () => askConfirm("Reset scoreboard?", "Every player's room score goes back to zero.", "Reset", () => S.socket?.emit("reset-scores", {})));
    $("reset-scores").addEventListener("click", () => askConfirm("Reset scoreboard?", "Every player's room score goes back to zero.", "Reset", () => S.socket?.emit("reset-scores", {})));
    $("new-round").addEventListener("click", () => S.socket?.emit("start-round", {}));
    $("leave-lobby").addEventListener("click", () => leaveRoom());
    $("game-back").addEventListener("click", () => {
      const inRound = S.mode === "online" && S.game?.status === "playing" && !S.game?.you?.eliminated;
      if (inRound) askConfirm("Leave this round?", "You'll be eliminated and the other players keep going.", "Leave", () => leaveRoom());
      else leaveToHome();
    });
    $("start-practice").addEventListener("click", () => { S.lastPracticeScores = null; startPractice(); });
    $("show-rules").addEventListener("click", () => show("rules"));
    $("rules-back").addEventListener("click", () => show(S.room ? "lobby" : "home"));
    $("logo-home").addEventListener("click", (e) => { e.preventDefault(); if (S.view === "home") return; leaveToHome(); });
    $("instant-win").addEventListener("click", () => {
      if (S.mode === "online") S.socket?.emit("claim-four-kind", {});
      else if (S.practice?.current === 0 && matchFour(S.practice.players[0].hand)) finishPractice(S.practice.players[0], "You collected four identical cards.");
    });
    window.addEventListener("resize", () => { if (S.view === "game") layoutHand(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) document.title = "UNO 99 — Last One Standing"; });
  }
  function askConfirm(title, copy, okLabel, onOk) {
    modal(title, copy, [{ label: okLabel, primary: true, action: onOk }, { label: "Cancel", cancel: true }], "?");
  }

  window.addEventListener("load", () => {
    buildBackground(); buildHeroFan(); bindTilt(); bindUi(); paintStats(); Sound.init();
    const code = new URLSearchParams(location.search).get("room");
    if (code) { $("room-code").value = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6); $("player-name").focus({ preventScroll: true }); notify("Invite code added — enter your name and press Join."); }
    // Came back after a refresh or a dropped connection? Try to take the seat back.
    const ses = session.get();
    if (ses && ses.roomId && ses.token) {
      S.mode = "online"; S.room = { id: ses.roomId, code: "", players: [] };
      emitAck("resume", { roomId: ses.roomId, token: ses.token }, 70000).then((res) => {
        if (res.error) { dropRoom(res.error === "ROOM_GONE" ? "" : res.error); return; }
        S.token = ses.token; enterRoom(res, { resumed: true });
        notify("Welcome back — you're in your room again.");
      });
    }
  });
})();
