const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true }, pingInterval: 25000, pingTimeout: 20000 });
const PORT = process.env.PORT || 3000;
app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/style.css", (_req, res) => res.sendFile(path.join(__dirname, "style.css")));
app.get("/script.js", (_req, res) => res.sendFile(path.join(__dirname, "script.js")));
app.get("/health", (_req, res) => res.json({ ok: true, service: "uno99" }));

const rooms = new Map();
const DEFS = [
  ...Array.from({ length: 11 }, (_, value) => ({ type: "number", value, color: "yellow", label: "Number", copies: 4 })),
  { type: "minus10", value: -10, color: "blue", label: "Minus 10", copies: 8 },
  { type: "playAnother", value: 0, color: "green", label: "Play Again", copies: 6 },
  { type: "force2", value: 0, color: "red", label: "Force Two", copies: 6 },
  { type: "black99", value: 99, color: "black", label: "Black 99", copies: 8 },
];
function makeDeck() {
  const deck = []; let id = 0;
  for (const def of DEFS) for (let i = 0; i < def.copies; i++) deck.push({ ...def, id: `card-${++id}` });
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck;
}
function code() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = ""; for (let i = 0; i < 6; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}
function roomBySocket(socket) { const id = socket.data.roomId; return id ? rooms.get(id) : null; }
function findPlayer(room, socketId) { return room?.players.find(p => p.id === socketId); }
function fourKind(hand) {
  const counts = new Map();
  for (const c of hand) { const k = `${c.type}:${c.value}`; counts.set(k, (counts.get(k) || 0) + 1); if (counts.get(k) >= 4) return true; }
  return false;
}
function scoreCard(card, score) {
  if (card.type === "number") return score + card.value;
  if (card.type === "minus10") return Math.max(0, score - 10);
  if (card.type === "black99") return 99;
  return score;
}
function draw(room) {
  if (!room.game.deck.length && room.game.discard.length > 1) {
    const top = room.game.discard.pop();
    room.game.deck = room.game.discard.splice(0);
    room.game.discard = [top];
    for (let i = room.game.deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [room.game.deck[i], room.game.deck[j]] = [room.game.deck[j], room.game.deck[i]]; }
  }
  return room.game.deck.pop() || null;
}
function refill(room, player) { while (player.hand.length < 4) { const c = draw(room); if (!c) break; player.hand.push(c); } }
function nextActive(room, fromIndex) {
  for (let step = 1; step <= room.players.length; step++) {
    const i = (fromIndex + step) % room.players.length;
    if (!room.players[i].eliminated) return i;
  }
  return -1;
}
function startTurn(room, index) {
  room.game.currentIndex = index;
  const p = room.players[index];
  room.game.actionsRemaining = room.game.forceTwoFor === p.id ? 2 : 1;
  if (room.game.forceTwoFor === p.id) room.game.forceTwoFor = null;
}
function finishRound(room, winner, reason) {
  const g = room.game;
  if (g.status === "finished") return;
  g.status = "finished"; g.winnerId = winner?.id || null; g.winnerName = winner?.name || ""; g.reason = reason;
  if (winner) winner.points += 2;
  broadcast(room);
}
function publicRoom(room) {
  return { id: room.id, code: room.code, hostId: room.hostId, round: room.round, status: room.game?.status || "lobby",
    players: room.players.map(p => ({ id: p.id, name: p.name, points: p.points, ready: true, eliminated: !!p.eliminated, handCount: p.hand?.length || 0 })) };
}
function gameFor(room, player) {
  const g = room.game;
  return {
    mode: "online", round: room.round, status: g.status, score: g.score, deckCount: g.deck.length,
    lastCard: g.discard[g.discard.length - 1] || null,
    currentPlayerId: g.status === "playing" ? room.players[g.currentIndex]?.id : null,
    currentPlayerName: g.status === "playing" ? room.players[g.currentIndex]?.name : null,
    winnerId: g.winnerId, winnerName: g.winnerName, reason: g.reason, hostId: room.hostId,
    you: { name: player.name, hand: player.hand || [], active: g.status === "playing" && room.players[g.currentIndex]?.id === player.id,
      eliminated: !!player.eliminated, instantWin: !player.eliminated && fourKind(player.hand || []) },
    players: room.players.map(p => ({ id: p.id, name: p.name, points: p.points, handCount: p.hand?.length || 0, eliminated: !!p.eliminated }))
  };
}
function broadcast(room) {
  for (const p of room.players) {
    const s = io.sockets.sockets.get(p.id);
    if (s) {
      s.emit("room-update", publicRoom(room));
      if (room.game) s.emit("game-update", gameFor(room, p));
    }
  }
}
function beginRound(room) {
  if (room.players.length < 2) return;
  room.round++;
  const deck = makeDeck();
  room.players.forEach(p => { p.hand = []; p.eliminated = false; for (let i = 0; i < 4; i++) p.hand.push(deck.pop()); });
  room.game = { status: "playing", score: 0, deck, discard: [], currentIndex: crypto.randomInt(room.players.length), actionsRemaining: 1, forceTwoFor: null, winnerId: null, winnerName: null, reason: "" };
  const instant = room.players.find(p => fourKind(p.hand));
  if (instant) finishRound(room, instant, `${instant.name} was dealt four identical cards.`);
  else broadcast(room);
}
function removePlayer(room, player, announce = true) {
  const idx = room.players.findIndex(p => p.id === player.id);
  if (idx < 0) return;
  const wasCurrent = room.game?.status === "playing" && room.players[room.game.currentIndex]?.id === player.id;
  room.players.splice(idx, 1);
  if (room.hostId === player.id) room.hostId = room.players[0]?.id || null;
  if (room.game?.status === "playing") {
    player.eliminated = true;
    room.players.filter(p => !p.eliminated).forEach(p => p.points += 1);
    if (room.players.filter(p => !p.eliminated).length <= 1) {
      finishRound(room, room.players.find(p => !p.eliminated), `${player.name} left the game.`);
    } else if (wasCurrent) {
      const next = Math.min(idx, room.players.length - 1);
      startTurn(room, nextActive(room, next - 1));
    } else if (idx < room.game.currentIndex) room.game.currentIndex--;
  }
  if (announce) io.to(room.id).emit("notice", `${player.name} left the room.`);
  if (!room.players.length) rooms.delete(room.id); else broadcast(room);
}
io.on("connection", socket => {
  socket.on("create-room", ({ name }, cb = () => {}) => {
    const clean = String(name || "").trim().slice(0, 16);
    if (clean.length < 2) return cb({ error: "Choose a name with at least 2 characters." });
    let roomCode; do { roomCode = code(); } while ([...rooms.values()].some(r => r.code === roomCode));
    const id = crypto.randomUUID();
    const room = { id, code: roomCode, hostId: socket.id, players: [{ id: socket.id, name: clean, points: 0, hand: [], eliminated: false }], round: 0, game: null };
    rooms.set(id, room); socket.join(id); socket.data.roomId = id;
    cb({ ...publicRoom(room), playerId: socket.id });
  });
  socket.on("join-room", ({ name, code: roomCode }, cb = () => {}) => {
    const clean = String(name || "").trim().slice(0, 16);
    const room = [...rooms.values()].find(r => r.code === String(roomCode || "").toUpperCase());
    if (clean.length < 2) return cb({ error: "Choose a name with at least 2 characters." });
    if (!room) return cb({ error: "That room could not be found." });
    if (room.game?.status === "playing") return cb({ error: "This round has already started. Join after it finishes." });
    if (room.players.length >= 8) return cb({ error: "This room is full (8 players)." });
    if (room.players.some(p => p.name.toLowerCase() === clean.toLowerCase())) return cb({ error: "That name is already being used in this room." });
    room.players.push({ id: socket.id, name: clean, points: 0, hand: [], eliminated: false });
    socket.join(room.id); socket.data.roomId = room.id;
    cb({ ...publicRoom(room), playerId: socket.id }); broadcast(room);
  });
  socket.on("start-round", ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.hostId !== socket.id) return socket.emit("room-error", "Only the host can start a round.");
    if (room.players.length < 2) return socket.emit("room-error", "You need at least 2 players.");
    if (room.game?.status === "playing") return socket.emit("room-error", "A round is already in progress.");
    beginRound(room);
  });
  socket.on("play-card", ({ roomId, cardId }) => {
    const room = rooms.get(roomId), p = room && findPlayer(room, socket.id), g = room?.game;
    if (!p || !g || g.status !== "playing" || room.players[g.currentIndex]?.id !== socket.id || p.eliminated) return;
    const idx = p.hand.findIndex(c => c.id === cardId);
    if (idx < 0) return;
    const [card] = p.hand.splice(idx, 1);
    g.discard.push(card); g.score = scoreCard(card, g.score);
    if (g.score >= 100) {
      p.eliminated = true;
      room.players.filter(x => !x.eliminated).forEach(x => x.points += 1);
      const alive = room.players.filter(x => !x.eliminated);
      if (alive.length <= 1) { finishRound(room, alive[0], `${p.name} pushed the score to ${g.score} and was eliminated.`); return; }
      g.actionsRemaining = 0;
      const next = nextActive(room, g.currentIndex);
      if (next >= 0) startTurn(room, next);
      broadcast(room); return;
    }
    refill(room, p);
    if (fourKind(p.hand)) { finishRound(room, p, `${p.name} collected four identical cards.`); return; }
    if (card.type === "force2") {
      const next = nextActive(room, g.currentIndex);
      if (next >= 0) g.forceTwoFor = room.players[next].id;
    }
    if (card.type !== "playAnother") g.actionsRemaining--;
    if (g.actionsRemaining > 0) {
      broadcast(room); return;
    }
    const next = nextActive(room, g.currentIndex);
    if (next < 0) finishRound(room, p, "No other players remain.");
    else startTurn(room, next);
    broadcast(room);
  });
  socket.on("claim-four-kind", ({ roomId }) => {
    const room = rooms.get(roomId), p = room && findPlayer(room, socket.id);
    if (!p || room.game?.status !== "playing" || !fourKind(p.hand)) return socket.emit("room-error", "You need four identical cards in your hand.");
    finishRound(room, p, `${p.name} collected four identical cards.`);
  });
  socket.on("reset-scores", ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room || room.hostId !== socket.id) return socket.emit("room-error", "Only the host can reset scores.");
    room.players.forEach(p => p.points = 0); broadcast(room); io.to(room.id).emit("notice", "The host reset the room scoreboard.");
  });
  socket.on("kick-player", ({ roomId, targetId }) => {
    const room = rooms.get(roomId);
    if (!room || room.hostId !== socket.id || targetId === socket.id) return;
    const target = findPlayer(room, targetId); if (!target) return;
    const targetSocket = io.sockets.sockets.get(targetId);
    if (targetSocket) { targetSocket.emit("kicked"); targetSocket.leave(room.id); targetSocket.data.roomId = null; }
    removePlayer(room, target, false);
  });
  socket.on("leave-room", ({ roomId }) => {
    const room = rooms.get(roomId), p = room && findPlayer(room, socket.id);
    if (!room || !p) return;
    socket.leave(room.id); socket.data.roomId = null; removePlayer(room, p);
  });
  socket.on("disconnect", () => {
    const room = roomBySocket(socket), p = room && findPlayer(room, socket.id);
    if (room && p) removePlayer(room, p);
  });
});
server.listen(PORT, () => console.log(`UNO 99 server listening on ${PORT}`));
