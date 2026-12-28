
import express from "express";
import { createServer } from "http";
import { WebSocketServer } from "ws";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { pool, initDb } from "./db.js";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD =
  process.env.ADMIN_PASSWORD || "Bingo2026@ChangeMe";

const players = new Map();

let calledNumbers = [];
let gameStarted = false;
let autoDrawTimer = null;
let lastNumber = null;
let winner = null;

function requireAdmin(req, res, next) {
  if (req.body?.adminPassword !== ADMIN_PASSWORD) {
    return res.status(401).json({
      ok: false,
      error: "የAdmin ይለፍ ቃል ትክክል አይደለም።"
    });
  }
  next();
}

function shuffle(arr) {
  const a = [...arr];

  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }

  return a;
}

function makeCard() {
  const ranges = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75]
  ];

  const columns = ranges.map(([min, max]) =>
    shuffle(
      Array.from(
        { length: max - min + 1 },
        (_, i) => min + i
      )
    ).slice(0, 5)
  );

  return Array.from({ length: 5 }, (_, row) =>
    columns.map(column => column[row])
  );
}

function createPlayer() {
  return {
    id: crypto.randomUUID(),
    cards: Array.from({ length: 4 }, () => makeCard()),
    joinedAt: Date.now()
  };
}

// የBINGO መስመር ማረጋገጫ
function findWinningLine(card) {
  for (let r = 0; r < 5; r++) {
    if (card[r].every(n => calledNumbers.includes(n))) {
      return "አግድም";
    }
  }

  for (let c = 0; c < 5; c++) {
    if (card.every(row => calledNumbers.includes(row[c]))) {
      return "ቁመት";
    }
  }

  if (
    card.every((row, i) =>
      calledNumbers.includes(row[i])
    )
  ) {
    return "ሰያፍ";
  }

  if (
    card.every((row, i) =>
      calledNumbers.includes(row[4 - i])
    )
  ) {
    return "ሰያፍ";
  }

  return null;
}

function publicState() {
  return {
    gameStarted,
    calledNumbers,
    lastNumber,
    playerCount: players.size,
    winner
  };
}

function broadcast() {
  const message = JSON.stringify({
    type: "state",
    state: publicState()
  });

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(message);
    }
  });
}

function stopAutoDraw() {
  if (autoDrawTimer) {
    clearInterval(autoDrawTimer);
    autoDrawTimer = null;
  }
}

// ቁጥር መጥራት
function drawOneNumber() {
  if (!gameStarted || winner || calledNumbers.length >= 75) {
    stopAutoDraw();
    return null;
  }

  const remaining = Array.from(
    { length: 75 },
    (_, i) => i + 1
  ).filter(n => !calledNumbers.includes(n));

  if (!remaining.length) {
    stopAutoDraw();
    return null;
  }

  lastNumber = remaining[
    Math.floor(Math.random() * remaining.length)
  ];

  calledNumbers.push(lastNumber);
  broadcast();

  if (calledNumbers.length >= 75) {
    stopAutoDraw();
  }

  return lastNumber;
}

// ዋና ገጽ
app.get("/", (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="am">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bingo ሐበሻ</title>

<style>
*{box-sizing:border-box}
body{
 margin:0;
 padding:14px;
 background:#101827;
 color:white;
 font-family:Arial,sans-serif;
 text-align:center
}
h1{color:#ffc34d}
.panel{
 background:#1d2b40;
 padding:14px;
 margin:12px auto;
 border-radius:12px;
 max-width:850px
}
button{
 padding:12px;
 margin:5px;
 border:0;
 border-radius:8px;
 background:#e9a523;
 color:#171717;
 font-weight:bold;
 cursor:pointer
}
input{
 padding:12px;
 border-radius:8px;
 border:1px solid #aaa;
 margin:5px;
 max-width:95%
}
#current{font-size:30px;color:#ffd45e}
.number{
 display:inline-block;
 padding:8px;
 margin:3px;
 background:#30445f;
 border-radius:6px
}
.card{
 display:inline-block;
 vertical-align:top;
 background:white;
 color:#111;
 padding:8px;
 margin:6px;
 border-radius:9px
}
table{border-collapse:collapse;margin:auto}
td{
 border:1px solid #aaa;
 padding:9px;
 min-width:34px;
 font-weight:bold
}
.marked{background:#55d47d;color:#111}
#message{color:#ffd45e;font-weight:bold}
#winnerBox{
 color:#55f29b;
 font-size:20px;
 font-weight:bold
}
.small{color:#b9c5d6;font-size:13px}
</style>
</head>

<body>

<h1>🎱 Bingo ሐበሻ</h1>

<div class="panel">
<h3>የጨዋታ ሁኔታ</h3>
<div id="status">ዝግጁ</div>

<p>ተጫዋቾች: <b id="players">0</b></p>

<h2 id="current">የተጠራ ቁጥር: --</h2>

<div id="winnerBox"></div>
</div>

<div class="panel">
<h3>የተጫዋች ክፍል</h3>

<button onclick="joinGame()">4 ካርዶች አግኝ</button>
<button onclick="claimBingo()">🏆 BINGO!</button>

<p id="playerInfo" class="small">
ተጫዋች አልተመዘገበም
</p>

<h3>የእኔ 4 ካርዶች</h3>
<div id="cards"></div>
</div>

<div class="panel">
<h3>🔊 የድምፅ ቅንብር</h3>

<button onclick="enableVoice()">ድምፅ አብራ</button>
<button onclick="testVoice()">ድምፅ ሞክር</button>
<button onclick="toggleVoice()">ድምፅ አቁም / አብራ</button>

<p id="voiceStatus" class="small">
ድምፅ ገና አልተከፈተም።
</p>
</div>

<div class="panel">
<h3>👑 Host / Admin</h3>

<input
 id="adminPassword"
 type="password"
 placeholder="የAdmin ይለፍ ቃል"
>

<br>

<button onclick="adminAction('/start')">ጨዋታ ጀምር</button>
<button onclick="drawNumber()">ቁጥር ጥራ</button>
<button onclick="adminAction('/auto')">ራስ-ሰር ጥሪ</button>
<button onclick="adminAction('/stop')">ጨዋታ አቁም</button>
<button onclick="adminAction('/reset')">ዳግም ጀምር</button>
</div>

<div class="panel">
<h3>የተጠሩ ቁጥሮች</h3>
<div id="called"></div>
</div>

<p id="message"></p>

<script>
let playerId = localStorage.getItem("bingoPlayerId") || "";
let myCards = [];
let called = [];
let voiceEnabled = false;
let lastSpokenNumber = null;

function showMessage(message) {
 document.getElementById("message").textContent =
  message || "";
}

function getAdminPassword() {
 return document.getElementById("adminPassword").value;
}

async function post(url, body = {}) {
 const response = await fetch(url, {
  method: "POST",
  headers: {"Content-Type": "application/json"},
  body: JSON.stringify(body)
 });

 return response.json();
}

// ተጫዋች መመዝገብ
async function joinGame() {
 try {
  const data = await post("/join", {playerId});

  if (!data.ok) {
   return showMessage(data.error);
  }

  playerId = data.playerId;
  localStorage.setItem("bingoPlayerId", playerId);
  myCards = data.cards;

  document.getElementById("playerInfo").textContent =
   "የተጫዋች መለያ: " + playerId.slice(0, 8);

  render();
  showMessage("4 የግል ካርዶች ተሰጥተዋል።");

 } catch(e) {
  showMessage("ከServer ጋር መገናኘት አልተቻለም።");
 }
}

// ቁጥር ጥራ
async function drawNumber() {
 try {
  const data = await post("/draw", {
   adminPassword: getAdminPassword()
  });

  showMessage(
   data.message ||
   data.error ||
   (data.number ? "ቁጥር " + data.number + " ተጠርቷል።" : "")
  );

 } catch(e) {
  showMessage("የServer ስህተት።");
 }
}

// Admin ትዕዛዞች
async function adminAction(url) {
 try {
  const data = await post(url, {
   adminPassword: getAdminPassword()
  });

  showMessage(data.message || data.error || "");

  if (url === "/reset" && data.ok) {
   myCards = [];
   called = [];
   playerId = "";
   lastSpokenNumber = null;

   localStorage.removeItem("bingoPlayerId");

   document.getElementById("playerInfo").textContent =
    "ተጫዋች አልተመዘገበም";

   render();
  }

 } catch(e) {
  showMessage("የServer ስህተት።");
 }
}

// BINGO ጥያቄ
async function claimBingo() {
 if (!playerId) {
  return showMessage("መጀመሪያ 4 ካርዶች ውሰድ።");
 }

 try {
  const data = await post("/claim", {playerId});
  showMessage(data.message);

 } catch(e) {
  showMessage("የBINGO ማረጋገጫ አልተሳካም።");
 }
}

// ድምፅ
function enableVoice() {
 if (!("speechSynthesis" in window)) {
  document.getElementById("voiceStatus").textContent =
   "Browser የድምፅ አገልግሎትን አይደግፍም።";
  return;
 }

 voiceEnabled = true;

 document.getElementById("voiceStatus").textContent =
  "ድምፅ በርቷል።";

 speakText("ቢንጎ ሐበሻ። ድምፅ ተከፍቷል።");
}

function toggleVoice() {
 voiceEnabled = !voiceEnabled;

 if (!voiceEnabled && "speechSynthesis" in window) {
  speechSynthesis.cancel();
 }

 document.getElementById("voiceStatus").textContent =
  voiceEnabled ? "ድምፅ በርቷል።" : "ድምፅ ጠፍቷል።";
}

function speakText(text) {
 if (!voiceEnabled || !("speechSynthesis" in window)) {
  return;
 }

 speechSynthesis.cancel();

 const utterance = new SpeechSynthesisUtterance(text);

 utterance.lang = "am-ET";
 utterance.rate = 0.85;
 utterance.pitch = 1.15;
 utterance.volume = 1;

 const voices = speechSynthesis.getVoices();

 const voice = voices.find(v =>
  v.lang && v.lang.toLowerCase().startsWith("am")
 );

 if (voice) {
  utterance.voice = voice;
 }

 speechSynthesis.speak(utterance);
}

function speakNumber(number) {
 speakText("ቢንጎ። ቁጥር " + number);
}

function testVoice() {
 if (!voiceEnabled) {
  return showMessage("መጀመሪያ ድምፅ አብራ።");
 }

 speakText("ቢንጎ ሐበሻ። ቁጥር ሃያ አንድ።");
}

// ካርዶችን ማሳየት
function render() {
 document.getElementById("called").innerHTML =
  called.map(n =>
   '<span class="number">' + n + '</span>'
  ).join(" ");

 document.getElementById("cards").innerHTML =
  myCards.map((card, index) => {
   let html =
    '<div class="card"><b>ካርድ ' +
    (index + 1) +
    '</b><table>';

   card.forEach(row => {
    html += "<tr>";

    row.forEach(n => {
     html +=
      '<td class="' +
      (called.includes(n) ? "marked" : "") +
      '">' + n + "</td>";
    });

    html += "</tr>";
   });

   return html + "</table></div>";
  }).join("");
}

// Server መረጃ
function updateState(state) {
 called = state.calledNumbers || [];

 document.getElementById("status").textContent =
  state.gameStarted
   ? "ጨዋታው ተጀምሯል"
   : "ዝግጁ / ቆሟል";

 document.getElementById("players").textContent =
  state.playerCount;

 document.getElementById("current").textContent =
  "የተጠራ ቁጥር: " +
  (state.lastNumber || "--");

 const w = state.winner;

 document.getElementById("winnerBox").textContent = w
  ? "🏆 አሸናፊ: " +
    w.playerId.slice(0, 8) +
    " | ካርድ " +
    w.cardNumber +
    " | " +
    w.line
  : "";

 if (
  state.lastNumber !== null &&
  state.lastNumber !== lastSpokenNumber
 ) {
  lastSpokenNumber = state.lastNumber;
  speakNumber(state.lastNumber);
 }

 render();
}

// WebSocket
function connectSocket() {
 const protocol =
  location.protocol === "https:" ? "wss:" : "ws:";

 const socket = new WebSocket(
  protocol + "//" + location.host
 );

 socket.onmessage = event => {
  try {
   const data = JSON.parse(event.data);

   if (data.type === "state") {
    updateState(data.state);
   }
  } catch(e) {}
 };

 socket.onclose = () => {
  setTimeout(connectSocket, 3000);
 };

 socket.onerror = () => socket.close();
}

connectSocket();

if (playerId) {
 joinGame();
}
</script>

</body>
</html>
  `);
});

// ተጫዋች መመዝገብ
app.post("/join", (req, res) => {
 let player = players.get(req.body?.playerId);

 if (!player) {
  if (gameStarted) {
   return res.json({
    ok: false,
    error: "ጨዋታው ተጀምሯል። አዲስ ተጫዋች መቀበል አይቻልም።"
   });
  }

  player = createPlayer();
  players.set(player.id, player);
 }

 res.json({
  ok: true,
  playerId: player.id,
  cards: player.cards
 });

 broadcast();
});

// ጨዋታ መጀመር
app.post("/start", requireAdmin, (req, res) => {
 if (gameStarted) {
  return res.json({
   ok: false,
   message: "ጨዋታው ተጀምሯል።"
  });
 }

 if (players.size === 0) {
  return res.json({
   ok: false,
   message: "ተጫዋች የለም።"
  });
 }

 stopAutoDraw();

 calledNumbers = [];
 lastNumber = null;
 winner = null;
 gameStarted = true;

 broadcast();

 res.json({
  ok: true,
  message: "ጨዋታው ተጀምሯል!"
 });
});

// ቁጥር መጥራት
app.post("/draw", requireAdmin, (req, res) => {
 if (!gameStarted) {
  return res.json({
   ok: false,
   error: "መጀመሪያ ጨዋታውን ጀምር።"
  });
 }

 if (winner) {
  return res.json({
   ok: false,
   error: "አሸናፊ ተገኝቷል።"
  });
 }

 const number = drawOneNumber();

 if (number === null) {
  return res.json({
   ok: false,
   error: "ሁሉም ቁጥሮች ተጠርተዋል።"
  });
 }

 res.json({
  ok: true,
  number
 });
});

// ራስ-ሰር ጥሪ
app.post("/auto", requireAdmin, (req, res) => {
 if (!gameStarted) {
  return res.json({
   ok: false,
   message: "መጀመሪያ ጨዋታውን ጀምር።"
  });
 }

 if (winner) {
  return res.json({
   ok: false,
   message: "አሸናፊ ተገኝቷል።"
  });
 }

 if (autoDrawTimer) {
  return res.json({
   ok: false,
   message: "ራስ-ሰር ጥሪው እየሰራ ነው።"
  });
 }

 autoDrawTimer = setInterval(drawOneNumber, 5000);

 res.json({
  ok: true,
  message: "በየ5 ሰከንዱ ቁጥር ይጠራል።"
 });
});

// ጨዋታ ማቆም
app.post("/stop", requireAdmin, (req, res) => {
 gameStarted = false;
 stopAutoDraw();

 broadcast();

 res.json({
  ok: true,
  message: "ጨዋታው ቆሟል።"
 });
});

// ዳግም ማስጀመር
app.post("/reset", requireAdmin, (req, res) => {
 stopAutoDraw();

 gameStarted = false;
 calledNumbers = [];
 lastNumber = null;
 winner = null;

 players.clear();

 broadcast();

 res.json({
  ok: true,
  message: "ጨዋታው ዳግም ተጀምሯል።"
 });
});

// BINGO ማረጋገጥ
app.post("/claim", (req, res) => {
 const playerId = req.body?.playerId;

 if (
  typeof playerId !== "string" ||
  playerId.length < 10 ||
  playerId.length > 100
 ) {
  return res.json({
   ok: false,
   message: "የተጫዋች መለያ ትክክል አይደለም።"
  });
 }

 const player = players.get(playerId);

 if (!player) {
  return res.json({
   ok: false,
   message: "ተጫዋቹ አልተገኘም።"
  });
 }

 if (!gameStarted) {
  return res.json({
   ok: false,
   message: "ጨዋታው አልተጀመረም።"
  });
 }

 if (winner) {
  return res.json({
   ok: false,
   message: "አሸናፊ አስቀድሞ ተመዝግቧል።"
  });
 }

 let winningCard = -1;
 let winningLine = null;

 for (let i = 0; i < player.cards.length; i++) {
  const line = findWinningLine(player.cards[i]);

  if (line) {
   winningCard = i + 1;
   winningLine = line;
   break;
  }
 }

 if (winningCard === -1) {
  return res.json({
   ok: false,
   message: "እስካሁን BINGO አልሆነም።"
  });
 }

 winner = {
  playerId: player.id,
  cardNumber: winningCard,
  line: winningLine,
  wonAt: Date.now()
 };

 gameStarted = false;
 stopAutoDraw();

 broadcast();

 return res.json({
  ok: true,
  message:
   "🎉 BINGO! አሸናፊ ሆነሃል! ካርድ " +
   winningCard +
   " ተረጋግጧል።"
 });
});

// WebSocket ግንኙነት
wss.on("connection", ws => {
 ws.send(JSON.stringify({
  type: "state",
  state: publicState()
 }));
});
app.get("/api/me", async (req, res) => {
  try {
    const phone = req.header("x-user-phone") || "0912819685";
    return res.json({
      name: "Dev",
      phone,
      playBalance: 5.0,
      mainBalance: 0.0,
    });
  } catch (err) {
    console.error("GET /api/me error:", err);
    return res.status(500).json({ ok: false, error: "Server error" });
  }
});

app.get("/api/game-state", (req, res) => {
  res.json({
    stake: 8.0,
    ticketPrice: 10,
    maxSelect: 4,
    gameStarted: typeof gameStarted !== "undefined" ? gameStarted : false,
    calledNumbers: typeof calledNumbers !== "undefined" ? calledNumbers : [],
    lastNumber: typeof lastNumber !== "undefined" ? lastNumber : null,
  });
});
const reservedCards = new Set();

app.post("/api/reserve", (req, res) => {
  try {
    const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];
    const normalized = cards
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 120);

    if (!normalized.length || normalized.length > 4) {
      return res.status(400).json({ ok: false, error: "Select 1 to 4 valid cards." });
    }

    const conflict = normalized.find((n) => reservedCards.has(n));
    if (conflict) {
      return res.status(409).json({ ok: false, error: `Card ${conflict} is already taken.` });
    }

    normalized.forEach((n) => reservedCards.add(n));

    if (typeof wss !== "undefined") {
      const payload = JSON.stringify({
        type: "reserved",
        cards: Array.from(reservedCards),
      });
      wss.clients.forEach((client) => {
        if (client.readyState === 1) client.send(payload);
      });
    }

    return res.json({ ok: true, reservedCards: Array.from(reservedCards) });
  } catch (err) {
    console.error("POST /api/reserve error:", err);
    return res.status(500).json({ ok: false, error: "Server error" });
  }
});
async function startServer() {
  await initDb();
  const res = await pool.query("SELECT NOW()");
  console.log("Connected to PostgreSQL:", res.rows[0].now);

  server.listen(PORT, "0.0.0.0", () => {
    console.log("Bingo Habesha server running on port", PORT);
  });
}

startServer().catch((err) => {
  console.error("Database startup failed:", err);
  process.exit(1);
});
