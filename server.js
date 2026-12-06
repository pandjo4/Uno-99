"use strict";

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
app.disable("x-powered-by");
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true },
  pingInterval: 25000,
  pingTimeout: 20000,
  maxHttpBufferSize: 1e5, // 100 KB is plenty for this game; blocks oversized payloads
});
const PORT = process.env.PORT || 3000;

/* ------------------------------------------------------------------ */
/*  Settings                                                           */
/* ------------------------------------------------------------------ */
const MAX_PLAYERS = 8;
const MAX_ROOMS = 500;
const RECONNECT_GRACE_MS = Number(process.env.UNO_GRACE_MS) || 45000; // how long a dropped player keeps their seat
const AUTOPLAY_MS = Number(process.env.UNO_AUTOPLAY_MS) || 3500;      // a disconnected player's turn is played for them after this
const BUST_RESET_SCORE = 0; // table score after someone is eliminated and the round goes on
const MUSIC_DIR = path.join(__dirname, "music");
const AUDIO_EXT = new Set([".mp3", ".ogg", ".m4a", ".wav", ".aac", ".opus", ".webm", ".flac"]);

const rooms = new Map(); // roomId -> room
const codes = new Map(); // invite code -> roomId

/* ------------------------------------------------------------------ */
/*  HTTP                                                               */
/* ------------------------------------------------------------------ */
app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/style.css", (_req, res) => res.sendFile(path.join(__dirname, "style.css")));
app.get("/script.js", (_req, res) => res.sendFile(path.join(__dirname, "script.js")));
app.get("/favicon.ico", (_req, res) => res.status(204).end());
app.get("/health", (_req, res) => res.json({ ok: true, service: "uno99", rooms: rooms.size }));

// Background music: every audio file dropped into the /music folder is picked up automatically.
app.get("/api/music", (_req, res) => {
  let files = [];
  try {
    files = fs
      .readdirSync(MUSIC_DIR)
      .filter((f) => !f.startsWith(".") && AUDIO_EXT.has(path.extname(f).toLowerCase()))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch (_e) {
    /* folder missing -> no music */
  }
  res.set("Cache-Control", "no-store");
  res.json({
    tracks: files.map((f) => ({
      name: path.basename(f, path.extname(f)).replace(/[_-]+/g, " ").trim(),
      url: `/music/${encodeURIComponent(f)}`,
    })),
  });
});
app.use("/music", express.static(MUSIC_DIR, { maxAge: "1h", index: false, dotfiles: "ignore" }));

/* ------------------------------------------------------------------ */
/*  Cards                                                              */
/* ------------------------------------------------------------------ */
const DEFS = [
  ...Array.from({ length: 11 }, (_, value) => ({ type: "number", value, color: "yellow", label: "Number", copies: 4 })),
  { type: "minus10", value: -10, color: "blue", label: "Minus 10", copies: 8 },
  { type: "playAnother", value: 0, color: "green", label: "Play Again", copies: 6 },
  { type: "force2", value: 0, color: "red", label: "Force Two", copies: 6 },
  { type: "black99", value: 99, color: "black", label: "Black 99", copies: 8 },
];

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function makeDeck() {
  const deck = [];
  let id = 0;
  for (const def of DEFS) {
    for (let i = 0; i < def.copies; i++) {
      const { copies, ...card } = def;
      deck.push({ ...card, id: `card-${++id}` });
    }
  }
  return shuffle(deck);
}
function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}
function cleanName(raw) {
  return String(raw ?? "")
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202E]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 16);
}
function fourKind(hand) {
  const counts = new Map();
  for (const c of hand) {
    const k = `${c.type}:${c.value}`;
    const n = (counts.get(k) || 0) + 1;
    counts.set(k, n);
    if (n >= 4) return true;
  }
  return false;
}
function scoreCard(card, score) {
  if (card.type === "number") return score + card.value;
  if (card.type === "minus10") return Math.max(0, score - 10);
  if (card.type === "black99") return 99;
  return score;
}

/* ------------------------------------------------------------------ */
/*  Room helpers                                                       */
/* ------------------------------------------------------------------ */
function draw(room) {
  const g = room.game;
  if (!g.deck.length && g.discard.length > 1) {
    const top = g.discard.pop();
    g.deck = shuffle(g.discard.splice(0));
    g.discard = [top];
  }
  return g.deck.pop() || null;
}
function refill(room, player) {
  while (player.hand.length < 4) {
    const c = draw(room);
    if (!c) break;
    player.hand.push(c);
  }
}
function nextActive(room, fromIndex) {
  const n = room.players.length;
  for (let step = 1; step <= n; step++) {
    const i = (((fromIndex + step) % n) + n) % n;
    if (!room.players[i].eliminated) return i;
  }
  return -1;
}
function startTurn(room, index) {
  const g = room.game;
  g.currentIndex = index;
  const p = room.players[index];
  g.actionsRemaining = g.forceTwoFor === p.id ? 2 : 1;
  if (g.forceTwoFor === p.id) g.forceTwoFor = null;
}
function socketOf(p) {
  return p.socketId ? io.sockets.sockets.get(p.socketId) : null;
}
function roomOf(socket) {
  const id = socket.data.roomId;
  return id ? rooms.get(id) || null : null;
}
function playerOf(room, socket) {
  if (!room) return null;
  return room.players.find((p) => p.id === socket.data.playerId && p.socketId === socket.id) || null;
}

function publicRoom(room) {
  return {
    id: room.id,
    code: room.code,
    hostId: room.hostId,
    round: room.round,
    status: room.game?.status || "lobby",
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      points: p.points,
      connected: p.connected,
      eliminated: !!p.eliminated,
      handCount: p.hand?.length || 0,
    })),
  };
}
function gameFor(room, player) {
  const g = room.game;
  const current = g.status === "playing" ? room.players[g.currentIndex] : null;
  return {
    mode: "online",
    round: room.round,
    status: g.status,
    score: g.score,
    seq: g.seq,
    lastPlay: g.lastPlay,
    deckCount: g.deck.length,
    lastCard: g.discard[g.discard.length - 1] || null,
    currentPlayerId: current?.id || null,
    currentPlayerName: current?.name || null,
    actionsRemaining: current ? g.actionsRemaining : 0,
    forceTwoFor: g.forceTwoFor || null,
    winnerId: g.winnerId,
    winnerName: g.winnerName,
    reason: g.reason,
    hostId: room.hostId,
    you: {
      id: player.id,
      name: player.name,
      hand: player.hand || [],
      active: !!current && current.id === player.id,
      eliminated: !!player.eliminated,
      instantWin: !player.eliminated && g.status === "playing" && fourKind(player.hand || []),
    },
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      points: p.points,
      handCount: p.hand?.length || 0,
      eliminated: !!p.eliminated,
      connected: p.connected,
    })),
  };
}
function ackFor(room, player, extra = {}) {
  return { ...publicRoom(room), playerId: player.id, game: room.game ? gameFor(room, player) : null, ...extra };
}
function broadcast(room) {
  const pub = publicRoom(room);
  for (const p of room.players) {
    const s = socketOf(p);
    if (!s) continue;
    s.emit("room-update", pub);
    if (room.game) s.emit("game-update", gameFor(room, p));
  }
  armAutoplay(room);
}

/* A player whose connection dropped does not freeze the table: after a short wait
   the server plays a safe card for them until they return or are removed. */
function armAutoplay(room) {
  clearTimeout(room.autoTimer);
  room.autoTimer = null;
  const g = room.game;
  if (!g || g.status !== "playing") return;
  const current = room.players[g.currentIndex];
  if (!current || current.connected) return;
  room.autoTimer = setTimeout(() => {
    room.autoTimer = null;
    if (!rooms.has(room.id)) return;
    const gg = room.game;
    if (!gg || gg.status !== "playing") return;
    const cur = room.players[gg.currentIndex];
    if (!cur || cur.connected || cur.eliminated) return;
    const safe = cur.hand.filter((c) => scoreCard(c, gg.score) < 100);
    const pool = safe.length ? safe : cur.hand;
    if (!pool.length) return;
    playCard(room, cur, pool[crypto.randomInt(pool.length)].id);
  }, AUTOPLAY_MS);
  room.autoTimer.unref?.();
}

function finishRound(room, winner, reason) {
  const g = room.game;
  if (!g || g.status === "finished") return;
  g.status = "finished";
  g.winnerId = winner?.id || null;
  g.winnerName = winner?.name || "";
  g.reason = reason;
  if (winner) winner.points += 2;
  broadcast(room);
}

function beginRound(room) {
  if (room.players.length < 2) return;
  room.round++;
  const deck = makeDeck();
  room.players.forEach((p) => {
    p.hand = [];
    p.eliminated = false;
    for (let i = 0; i < 4; i++) p.hand.push(deck.pop());
  });
  room.game = {
    status: "playing",
    score: 0,
    seq: 0,
    lastPlay: null,
    deck,
    discard: [],
    currentIndex: crypto.randomInt(room.players.length),
    actionsRemaining: 1,
    forceTwoFor: null,
    winnerId: null,
    winnerName: null,
    reason: "",
  };
  const instant = room.players.find((p) => fourKind(p.hand));
  if (instant) finishRound(room, instant, `${instant.name} was dealt four identical cards.`);
  else broadcast(room);
}

/* Returns true when the card was accepted. */
function playCard(room, p, cardId) {
  const g = room.game;
  if (!g || g.status !== "playing" || p.eliminated) return false;
  if (room.players[g.currentIndex]?.id !== p.id) return false;
  const idx = p.hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return false;

  const [card] = p.hand.splice(idx, 1);
  g.discard.push(card);
  const before = g.score;
  const after = scoreCard(card, before);
  g.seq++;
  const play = { seq: g.seq, by: p.id, byName: p.name, card, scoreBefore: before, scoreAfter: after, busted: after >= 100, drew: 0 };
  g.lastPlay = play;
  g.score = after;

  if (after >= 100) {
    p.eliminated = true;
    const alive = room.players.filter((x) => !x.eliminated);
    alive.forEach((x) => (x.points += 1));
    if (alive.length <= 1) {
      finishRound(room, alive[0], `${p.name} pushed the score to ${after} and was eliminated.`);
      return true;
    }
    // The round continues: the table score starts fresh so the next player is not doomed.
    g.score = BUST_RESET_SCORE;
    g.actionsRemaining = 0;
    const next = nextActive(room, g.currentIndex);
    if (next >= 0) startTurn(room, next);
    broadcast(room);
    return true;
  }

  const handBefore = p.hand.length;
  refill(room, p);
  play.drew = p.hand.length - handBefore;
  if (fourKind(p.hand)) {
    finishRound(room, p, `${p.name} collected four identical cards.`);
    return true;
  }
  if (card.type === "force2") {
    const next = nextActive(room, g.currentIndex);
    if (next >= 0) g.forceTwoFor = room.players[next].id;
  }
  if (card.type !== "playAnother") g.actionsRemaining--;
  if (g.actionsRemaining > 0) {
    broadcast(room);
    return true;
  }
  const next = nextActive(room, g.currentIndex);
  if (next < 0) finishRound(room, p, "No other players remain.");
  else {
    startTurn(room, next);
    broadcast(room);
  }
  return true;
}

function destroyRoom(room) {
  clearTimeout(room.autoTimer);
  room.players.forEach((p) => clearTimeout(p.dropTimer));
  rooms.delete(room.id);
  codes.delete(room.code);
}

function removePlayer(room, player, announce = true) {
  const idx = room.players.findIndex((p) => p.id === player.id);
  if (idx < 0) return;
  clearTimeout(player.dropTimer);
  const g = room.game;
  const playing = g?.status === "playing";
  const wasCurrent = playing && room.players[g.currentIndex]?.id === player.id;
  const wasEliminated = !!player.eliminated;
  room.players.splice(idx, 1);
  if (room.hostId === player.id) {
    room.hostId = (room.players.find((p) => p.connected) || room.players[0])?.id || null;
  }
  if (playing) {
    if (g.forceTwoFor === player.id) g.forceTwoFor = null;
    if (!wasEliminated) room.players.filter((p) => !p.eliminated).forEach((p) => (p.points += 1));
    const alive = room.players.filter((p) => !p.eliminated);
    if (alive.length <= 1) {
      finishRound(room, alive[0], `${player.name} left the game.`);
    } else if (wasCurrent) {
      startTurn(room, nextActive(room, idx - 1));
    } else if (idx < g.currentIndex) {
      g.currentIndex--;
    }
  }
  if (announce) io.to(room.id).emit("notice", `${player.name} left the room.`);
  if (!room.players.length) destroyRoom(room);
  else broadcast(room);
}

function detach(socket) {
  if (socket.data.roomId) socket.leave(socket.data.roomId);
  socket.data.roomId = null;
  socket.data.playerId = null;
}
function leaveCurrent(socket, announce = true) {
  const room = roomOf(socket);
  const p = playerOf(room, socket);
  detach(socket);
  if (room && p) removePlayer(room, p, announce);
}

/* ------------------------------------------------------------------ */
/*  Sockets                                                            */
/* ------------------------------------------------------------------ */
io.on("connection", (socket) => {
  socket.data.roomId = null;
  socket.data.playerId = null;

  // Every handler is wrapped so a malformed payload can never crash the process.
  const on = (event, fn) => {
    socket.on(event, (payload, cb) => {
      if (typeof payload === "function") { cb = payload; payload = {}; }
      if (typeof cb !== "function") cb = () => {};
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) payload = {};
      try {
        fn(payload, cb);
      } catch (err) {
        console.error(`[${event}]`, err);
        try { cb({ error: "Something went wrong. Please try again." }); } catch (_e) { /* ignore */ }
      }
    });
  };
  const fail = (message) => socket.emit("room-error", message);

  const seat = (room, name) => {
    const player = {
      id: crypto.randomBytes(6).toString("hex"),
      token: crypto.randomBytes(16).toString("hex"),
      socketId: socket.id,
      connected: true,
      dropTimer: null,
      name,
      points: 0,
      hand: [],
      eliminated: false,
    };
    room.players.push(player);
    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.playerId = player.id;
    return player;
  };

  on("create-room", ({ name }, cb) => {
    const clean = cleanName(name);
    if (clean.length < 2) return cb({ error: "Choose a name with at least 2 characters." });
    if (rooms.size >= MAX_ROOMS) return cb({ error: "The server is busy right now. Try again in a minute." });
    leaveCurrent(socket);
    let roomCode;
    do { roomCode = makeCode(); } while (codes.has(roomCode));
    const room = { id: crypto.randomUUID(), code: roomCode, hostId: null, players: [], round: 0, game: null, autoTimer: null };
    const player = seat(room, clean);
    room.hostId = player.id;
    rooms.set(room.id, room);
    codes.set(roomCode, room.id);
    cb(ackFor(room, player, { token: player.token }));
  });

  on("join-room", ({ name, code }, cb) => {
    const clean = cleanName(name);
    if (clean.length < 2) return cb({ error: "Choose a name with at least 2 characters." });
    const roomId = codes.get(String(code ?? "").trim().toUpperCase());
    const room = roomId && rooms.get(roomId);
    if (!room) return cb({ error: "That room could not be found." });
    if (room.game?.status === "playing") return cb({ error: "This round has already started. Join after it finishes." });
    if (room.players.length >= MAX_PLAYERS) return cb({ error: "This room is full (8 players)." });
    if (room.players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return cb({ error: "That name is already being used in this room." });
    leaveCurrent(socket);
    const player = seat(room, clean);
    cb(ackFor(room, player, { token: player.token }));
    broadcast(room);
  });

  // Called by the client after a page refresh or a dropped connection.
  on("resume", ({ roomId, token }, cb) => {
    const room = rooms.get(String(roomId ?? ""));
    const player = room && typeof token === "string" ? room.players.find((p) => p.token === token) : null;
    if (!room || !player) return cb({ error: "ROOM_GONE" });
    if (socket.data.roomId && socket.data.roomId !== room.id) leaveCurrent(socket);
    if (player.socketId && player.socketId !== socket.id) {
      const old = socketOf(player);
      if (old) {
        old.leave(room.id);
        old.data.roomId = null;
        old.data.playerId = null;
        old.emit("replaced");
      }
    }
    clearTimeout(player.dropTimer);
    player.socketId = socket.id;
    player.connected = true;
    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.playerId = player.id;
    cb(ackFor(room, player));
    broadcast(room);
  });

  on("start-round", () => {
    const room = roomOf(socket);
    const p = playerOf(room, socket);
    if (!room || !p || room.hostId !== p.id) return fail("Only the host can start a round.");
    if (room.players.length < 2) return fail("You need at least 2 players.");
    if (room.game?.status === "playing") return fail("A round is already in progress.");
    beginRound(room);
  });

  on("play-card", ({ cardId }) => {
    const room = roomOf(socket);
    const p = playerOf(room, socket);
    if (!room || !p) return;
    playCard(room, p, String(cardId ?? ""));
  });

  on("claim-four-kind", () => {
    const room = roomOf(socket);
    const p = playerOf(room, socket);
    if (!room || !p || room.game?.status !== "playing" || p.eliminated || !fourKind(p.hand)) {
      return fail("You need four identical cards in your hand.");
    }
    finishRound(room, p, `${p.name} collected four identical cards.`);
  });

  on("reset-scores", () => {
    const room = roomOf(socket);
    const p = playerOf(room, socket);
    if (!room || !p || room.hostId !== p.id) return fail("Only the host can reset scores.");
    room.players.forEach((x) => (x.points = 0));
    broadcast(room);
    io.to(room.id).emit("notice", "The host reset the room scoreboard.");
  });

  on("kick-player", ({ targetId }) => {
    const room = roomOf(socket);
    const p = playerOf(room, socket);
    if (!room || !p || room.hostId !== p.id || targetId === p.id) return;
    const target = room.players.find((x) => x.id === targetId);
    if (!target) return;
    const ts = socketOf(target);
    if (ts) {
      ts.emit("kicked");
      ts.leave(room.id);
      ts.data.roomId = null;
      ts.data.playerId = null;
    }
    removePlayer(room, target, false);
    if (rooms.has(room.id)) io.to(room.id).emit("notice", `${target.name} was removed by the host.`);
  });

  on("leave-room", () => leaveCurrent(socket));

  socket.on("disconnect", () => {
    const room = roomOf(socket);
    const p = playerOf(room, socket);
    if (!room || !p) return;
    p.connected = false;
    p.socketId = null;
    clearTimeout(p.dropTimer);
    p.dropTimer = setTimeout(() => {
      if (!rooms.has(room.id) || p.connected) return;
      removePlayer(room, p);
    }, RECONNECT_GRACE_MS);
    p.dropTimer.unref?.();
    if (room.hostId === p.id) {
      const other = room.players.find((x) => x.connected && x.id !== p.id);
      if (other) room.hostId = other.id;
    }
    broadcast(room);
  });
});

/* ------------------------------------------------------------------ */
/*  Process                                                            */
/* ------------------------------------------------------------------ */
process.on("uncaughtException", (err) => console.error("uncaughtException", err));
process.on("unhandledRejection", (err) => console.error("unhandledRejection", err));

if (require.main === module) {
  server.listen(PORT, () => console.log(`UNO 99 server listening on ${PORT}`));
  const shutdown = () => {
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, server, io, rooms }; // exported for tests only
