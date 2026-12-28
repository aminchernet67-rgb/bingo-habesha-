const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const useSsl =
  process.env.NODE_ENV === 'production' ||
  connectionString.includes('railway') ||
  connectionString.includes('rlwy.net');

const pool = new Pool({
  connectionString,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      telegram_id BIGINT UNIQUE,
      username VARCHAR(100),
      balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS games (
      id BIGSERIAL PRIMARY KEY,
      status VARCHAR(20) NOT NULL DEFAULT 'waiting',
      pot_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      winner_user_id BIGINT REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS game_tickets (
      id BIGSERIAL PRIMARY KEY,
      game_id BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_numbers JSONB NOT NULL,
      UNIQUE (game_id, user_id)
    );
  `);
}

module.exports = { pool, initDb };
