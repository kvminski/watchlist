import { boundedInteger } from './security-settings.js';
import pg from 'pg';

const { Pool } = pg;

const pool = new Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT),
  database: process.env.POSTGRES_DB,
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  max: boundedInteger('WATCHLIST_DB_POOL_MAX', 8, 1, 50),
  connectionTimeoutMillis: boundedInteger('WATCHLIST_DB_CONNECT_TIMEOUT_MS', 3000, 100, 60000),
  statement_timeout: boundedInteger('WATCHLIST_DB_STATEMENT_TIMEOUT_MS', 15000, 100, 300000),
});

export default pool;