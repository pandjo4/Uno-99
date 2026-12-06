# UNO 99 — AI Practice + Multiplayer

A browser-based UNO 99-style card game with solo AI practice and real-time private rooms.

## Run locally

1. Install Node.js 18 or newer.
2. Open this folder in a terminal.
3. Run `npm install`.
4. Run `npm start`.
5. Open `http://localhost:3000`.

## Deploy to Render

1. Create a new **Web Service** and connect this project’s GitHub repository.
2. Runtime: **Node**.
3. Build command: `npm install`.
4. Start command: `npm start`.
5. Render will provide the `PORT` environment variable automatically.

Do not deploy this as a static site: multiplayer requires the Node server and Socket.IO.

## Game modes

- Practice against Easy, Medium, Hard, and Ultra Hard bots.
- Private rooms for 2–8 players, with a six-character invite code and shareable invite URL.
- Host controls: start the round, remove players from the lobby, start another round, and reset the room scoreboard.
- When a player takes the shared score to 100 or more, they are eliminated.
- Each player still alive when someone is eliminated receives 1 point.
- The last player standing receives an additional 2-point winner bonus.
- Four identical cards in a player's hand trigger an instant win.

## Background music

Put your audio files (`.mp3`, `.ogg`, `.m4a`, `.wav`...) into the **`music/`** folder (see `music/README.md`).
The game finds them automatically, no code changes needed. One file loops; several files play one after another.
Players control music and sound effects with the ♪ button in the top bar. Sound effects are generated in the browser, so they need no files.

## Rules notes

- After a player is eliminated and the round continues, the table score restarts at 0 (before, it stayed at 100+ and doomed the next player). To change it, edit `BUST_RESET_SCORE` in `server.js`.
- A player who loses connection (or refreshes the page) keeps their seat for 45 seconds and is put back into the game; meanwhile the server plays a safe card for them on their turn.

## Notes

- The multiplayer game state is authoritative on the server; clients cannot choose their own score, turn, or hand.
- Room data is held in server memory. Restarting/redeploying the service clears active rooms and their scores. This version does not use a database.
- Use a Render Web Service with WebSocket support (Socket.IO uses WebSockets with fallback transport).
