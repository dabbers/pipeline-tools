// Pipeline Share Storage
import { DatabaseSync as Database } from 'node:sqlite';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Store shares in a SQLite database
const DB_PATH = path.join(process.env.PIPELINE_DATA || path.resolve(__dirname, '../data'), 'shares.db');

// Ensure data directory exists
import fs from 'fs';
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(DB_PATH);

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS shares (
    id TEXT PRIMARY KEY,
    pipeline_data TEXT NOT NULL,
    input_type TEXT,
    input_url TEXT,
    input_text TEXT,
    auto_execute INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_accessed_at INTEGER NOT NULL,
    access_count INTEGER DEFAULT 0
  );
  
  CREATE INDEX IF NOT EXISTS idx_shares_last_accessed 
    ON shares(last_accessed_at);
`);

// Generate a short, unique ID
function generateId() {
  // 8 bytes = 16 hex chars, but we'll use base62 for shorter URLs
  const bytes = crypto.randomBytes(6);
  return bytes.toString('base64url').replace(/[-_]/g, '').slice(0, 8);
}

// Create a new share
export function createShare(pipelineData, options = {}) {
  const id = generateId();
  const now = Date.now();
  
  const stmt = db.prepare(`
    INSERT INTO shares (id, pipeline_data, input_type, input_url, input_text, auto_execute, created_at, last_accessed_at, access_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
  `);
  
  stmt.run(
    id,
    typeof pipelineData === 'string' ? pipelineData : JSON.stringify(pipelineData),
    options.inputType || null,
    options.inputUrl || null,
    options.inputText || null,
    options.autoExecute ? 1 : 0,
    now,
    now
  );
  
  return { id };
}

// Get a share by ID (updates last_accessed_at)
export function getShare(id) {
  const now = Date.now();
  
  // Get the share
  const share = db.prepare('SELECT * FROM shares WHERE id = ?').get(id);
  
  if (!share) {
    return null;
  }
  
  // Update last_accessed_at and access_count
  db.prepare(`
    UPDATE shares 
    SET last_accessed_at = ?, access_count = access_count + 1 
    WHERE id = ?
  `).run(now, id);
  
  return {
    id: share.id,
    pipeline: JSON.parse(share.pipeline_data),
    inputType: share.input_type,
    inputUrl: share.input_url,
    inputText: share.input_text,
    autoExecute: share.auto_execute === 1,
    createdAt: share.created_at,
    lastAccessedAt: now,
    accessCount: share.access_count + 1
  };
}

// Delete expired shares (not accessed in over a year)
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export function cleanupExpiredShares() {
  const cutoff = Date.now() - ONE_YEAR_MS;
  
  const result = db.prepare(`
    DELETE FROM shares WHERE last_accessed_at < ?
  `).run(cutoff);
  
  return { deleted: result.changes };
}

// Get stats about shares
export function getShareStats() {
  const stats = db.prepare(`
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN last_accessed_at < ? THEN 1 ELSE 0 END) as expiring_soon,
      SUM(access_count) as total_accesses
    FROM shares
  `).get(Date.now() - (ONE_YEAR_MS - 30 * 24 * 60 * 60 * 1000)); // expiring in 30 days
  
  return stats;
}

// Run cleanup on module load and periodically
cleanupExpiredShares();
setInterval(cleanupExpiredShares, 24 * 60 * 60 * 1000).unref(); // Daily cleanup

export default {
  createShare,
  getShare,
  cleanupExpiredShares,
  getShareStats
};
