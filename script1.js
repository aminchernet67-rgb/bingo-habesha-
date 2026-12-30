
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
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "https://hoppscotch.io");
  res.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, x-webhook-secret");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});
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

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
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
app.post("/api/reserve", async (req, res) => {
  const CARD_PRICE_ETB = 10;
  const playerId = req.body?.playerId || req.user?.id;
  const cards = Array.isArray(req.body?.cards) ? req.body.cards : [];

  const uniqueCards = [...new Set(cards.map((n) => Number(n)))].filter(
    (n) => Number.isInteger(n) && n >= 1 && n <= 120
  );

  if (!playerId) {
    return res.status(401).json({ ok: false, error: "የተጫዋች መለያ ያስፈልጋል።" });
  }

  if (!uniqueCards.length || uniqueCards.length > 4 || uniqueCards.length !== cards.length) {
    return res.status(400).json({ ok: false, error: "Select 1 to 4 unique valid cards." });
  }

  const totalCost = uniqueCards.length * CARD_PRICE_ETB;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const walletRes = await client.query(
      `UPDATE wallets
          SET balance = balance - $1
        WHERE user_id = $2
          AND balance >= $1
      RETURNING balance`,
      [totalCost, playerId]
    );

    if (walletRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        ok: false,
        error: `በቂ የPLAY WALLET ቀሪ ሂሳብ የለም። የሚያስፈልገው: ${totalCost} ብር።`,
      });
    }

    const inserted = [];
    for (const cardNo of uniqueCards) {
      const ins = await client.query(
        `INSERT INTO reserved_cards (card_number, player_id)
         VALUES ($1, $2)
         ON CONFLICT (card_number) DO NOTHING
         RETURNING card_number`,
        [cardNo, playerId]
      );
      if (ins.rowCount === 1) inserted.push(ins.rows[0].card_number);
    }

    if (inserted.length !== uniqueCards.length) {
      const taken = uniqueCards.filter((c) => !inserted.includes(c));
      await client.query("ROLLBACK");
      return res.status(409).json({
        ok: false,
        error: `Card ${taken.join(", ")} is already taken.`,
        conflicts: taken,
      });
    }

   await client.query(
  `INSERT INTO public.wallet_transactions (player_id, tx_type, amount, wallet_target, status)
   VALUES ($1, 'CREDIT', $2, $3, 'COMPLETED')`,
  [playerId, numericAmount, target.toUpperCase()]
); 
    await client.query("COMMIT");

    const allReservedRes = await pool.query(
      `SELECT card_number FROM reserved_cards ORDER BY card_number ASC`
    );
    const allReserved = allReservedRes.rows.map((r) => r.card_number);

    if (typeof wss !== "undefined") {
      const payload = JSON.stringify({
        type: "reserved",
        cards: allReserved,
        playerId,
      });
      wss.clients.forEach((clientWs) => {
        if (clientWs.readyState === 1) clientWs.send(payload);
      });
    }

    return res.json({
      ok: true,
      reserved: uniqueCards,
      reservedCards: allReserved,
      chargedEtb: totalCost,
      playWalletBalance: Number(walletRes.rows[0].balance),
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (_) {}
    console.error("POST /api/reserve error:", err);
    return res.status(500).json({ ok: false, error: "Server error" });
  } finally {
    client.release();
  }
});
app.post("/api/wallet/deposit/init", async (req, res) => {
  const client = await pool.connect();
  try {
    const playerId = String(req.body.playerId || "").trim();
    const amount = Number(req.body.amount);
    const walletTarget = String(req.body.walletTarget || req.body.target || "PLAY").toUpperCase();
    if (!playerId || !Number.isFinite(amount) || amount <= 0 || !["PLAY", "MAIN"].includes(walletTarget)) {
      return res.status(400).json({ ok: false, error: "Invalid deposit request" });
    }
    await client.query("BEGIN");
    const u = await client.query("SELECT id FROM public.users WHERE telegram_id = $1 FOR UPDATE", [playerId]);
    if (!u.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ ok: false, error: "User not found" }); }
    const reference = `DEP-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const tx = await client.query(
      "INSERT INTO public.wallet_transactions (player_id, tx_type, amount, wallet_target, status, reference) VALUES ($1,'DEPOSIT',$2,$3,'PENDING',$4) RETURNING id, status, reference",
      [u.rows[0].id, amount, walletTarget, reference]
    );
    await client.query("COMMIT");
    return res.status(201).json({ ok: true, reference, transaction: tx.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST /api/wallet/deposit/init error:", err);
    return res.status(500).json({ ok: false, error: "Deposit init failed" });
  } finally { client.release(); }
    });

app.post("/api/wallet/deposit/callback", async (req, res) => {
  const providedSecret =
    req.get("x-webhook-secret") ||
    req.get("X-Webhook-Secret") ||
    req.headers["x-webhook-secret"] ||
    "";
  const expectedSecret = process.env.PAYMENT_WEBHOOK_SECRET || "";

  const a = Buffer.from(String(providedSecret));
  const b = Buffer.from(String(expectedSecret));
  if (!expectedSecret || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ ok: false, error: "Invalid webhook secret" });
  }

  const client = await pool.connect();
  try {
    const reference = String(req.body?.reference || "").trim();
    const status = String(req.body?.status || "SUCCESS").toUpperCase();

    if (!reference) {
      return res.status(400).json({ ok: false, error: "reference is required" });
    }

    await client.query("BEGIN");

    const txRes = await client.query(
      `SELECT id, player_id, amount, wallet_target, status, reference
       FROM public.wallet_transactions
       WHERE reference = $1
       FOR UPDATE`,
      [reference]
    );

    if (txRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Transaction not found" });
    }

    const tx = txRes.rows[0];
    const isMain = String(tx.wallet_target || "").toUpperCase() === "MAIN";
    const balanceCol = isMain ? "main_balance" : "balance";

    if (tx.status === "COMPLETED") {
      const userRes = await client.query(
        "SELECT id, telegram_id, balance, main_balance FROM public.users WHERE id = $1",
        [tx.player_id]
      );
      await client.query("COMMIT");
      const u = userRes.rows[0];
      return res.status(200).json({
        ok: true,
        idempotent: true,
        status: "COMPLETED",
        reference,
        balance: u?.balance,
        mainWalletBalance: u?.main_balance,
      });
    }

    if (status !== "SUCCESS" && status !== "COMPLETED") {
      await client.query(
        "UPDATE public.wallet_transactions SET status = 'FAILED' WHERE id = $1",
        [tx.id]
      );
      await client.query("COMMIT");
      return res.status(200).json({ ok: true, status: "FAILED", reference });
    }

    await client.query(
      "UPDATE public.wallet_transactions SET status = 'COMPLETED' WHERE id = $1",
      [tx.id]
    );

    const balRes = await client.query(
      `UPDATE public.users
       SET ${balanceCol} = COALESCE(${balanceCol}, 0) + $1
       WHERE id = $2
       RETURNING id, telegram_id, balance, main_balance`,
      [tx.amount, tx.player_id]
    );

    await client.query("COMMIT");
    const u = balRes.rows[0];
    return res.status(200).json({
      ok: true,
      idempotent: false,
      status: "COMPLETED",
      reference,
      balance: u?.balance,
      mainWalletBalance: u?.main_balance,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (_) {}
    console.error("POST /api/wallet/deposit/callback error:", err);
    return res.status(500).json({ ok: false, error: "Callback processing failed" });
  } finally {
    client.release();
  }
});

app.post("/api/wallet/deposit/callback", async (req, res) => {
  const { reference, status } = req.body || {};
  const secret = req.headers["x-webhook-secret"];

  if (!process.env.PAYMENT_WEBHOOK_SECRET || secret !== process.env.PAYMENT_WEBHOOK_SECRET) {
    return res.status(401).json({ ok: false, error: "Unauthorized callback" });
  }
  if (!reference) {
    return res.status(400).json({ ok: false, error: "Missing reference" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const txRes = await client.query(
      `SELECT id, player_id, amount, wallet_target, status
       FROM public.wallet_transactions
       WHERE reference = $1
       FOR UPDATE`,
      [reference]
    );

    if (txRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Transaction not found" });
    }

    const tx = txRes.rows[0];
    if (tx.status === "COMPLETED") {
      await client.query("COMMIT");
      return res.status(200).json({ ok: true, idempotent: true, status: "COMPLETED" });
    }

    if (status !== "SUCCESS") {
      await client.query(
        `UPDATE public.wallet_transactions SET status = 'FAILED' WHERE id = $1`,
        [tx.id]
      );
      await client.query("COMMIT");
      return res.status(200).json({ ok: true, status: "FAILED" });
    }

    const col = tx.wallet_target === "MAIN" ? "main_balance" : "balance";
    const walletRes = await client.query(
      `UPDATE public.wallets
       SET ${col} = COALESCE(${col}, 0) + $1
       WHERE player_id = $2
       RETURNING player_id, balance, main_balance`,
      [tx.amount, tx.player_id]
    );

    if (walletRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Wallet not found" });
    }

    await client.query(
      `UPDATE public.wallet_transactions SET status = 'COMPLETED' WHERE id = $1`,
      [tx.id]
    );
    await client.query("COMMIT");

    const w = walletRes.rows[0];
    return res.status(200).json({
      ok: true,
      status: "COMPLETED",
      playWalletBalance: Number(w.balance),
      mainWalletBalance: Number(w.main_balance)
    });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (_) {}
    console.error("POST /api/wallet/deposit/callback error:", err);
    return res.status(500).json({ ok: false, error: "Callback processing failed" });
  } finally {
    client.release();
  }
});
app.post("/api/wallet/withdraw", async (req, res) => {
  const { playerId, amount } = req.body || {};
  const numericAmount = Number(amount);

  if (!playerId || !Number.isFinite(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ ok: false, error: "Invalid withdraw request" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const walletRes = await client.query(
      `UPDATE wallets
       SET main_balance = COALESCE(main_balance, 0) - $1
       WHERE player_id = $2 AND COALESCE(main_balance, 0) >= $1
       RETURNING player_id, balance, main_balance`,
      [numericAmount, playerId]
    );

    if (walletRes.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ ok: false, error: "Insufficient MAIN WALLET balance" });
    }

 await client.query(
  `INSERT INTO public.wallet_transactions (player_id, tx_type, amount, wallet_target, status)
   VALUES ($1, 'WITHDRAW', $2, 'MAIN', 'COMPLETED')`,
  [playerId, numericAmount]
);

  await client.query("COMMIT");
    const w = walletRes.rows[0];
    return res.status(200).json({
      ok: true,
      playWalletBalance: Number(w.balance),
      mainWalletBalance: Number(w.main_balance ?? 0)
    });
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (_) {}
    console.error("POST /api/wallet/withdraw error:", err);
    return res.status(500).json({ ok: false, error: "Withdraw failed" });
  } finally {
    client.release();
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
