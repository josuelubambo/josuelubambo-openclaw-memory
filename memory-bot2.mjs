#!/usr/bin/env node
/**
 * memory-bot2.mjs — Lightweight local filesystem conversational memory HTTP service.
 * Zero external dependencies (Node.js built-ins only: node:fs, node:path, node:http).
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

// ============================================================================
// CONFIG
// ============================================================================

const HOST = process.env.MEMORY_HOST || '127.0.0.1';
const PORT = Number(process.env.MEMORY_PORT || 7872);

const MEMORY_DIR = process.env.MEMORY_DIR || path.join(
  process.env.OPENCLAW_HOME || path.join(process.env.HOME || process.cwd(), '.openclaw-memory'),
  'memory'
);

const MAX_TURNS       = Number(process.env.MEMORY_MAX_TURNS || 12);
const MAX_MSG_LEN     = Number(process.env.MEMORY_MAX_MSG_LEN || 1500);
const MAX_FILE_SIZE   = Number(process.env.MEMORY_MAX_FILE_SIZE || 500_000);
const BACKUP_COOLDOWN = Number(process.env.MEMORY_COOLDOWN_MS || 60_000);

const lastBackup = {};

fs.mkdirSync(MEMORY_DIR, { recursive: true });

console.log('[memory-bot2] Local filesystem memory service initialized');
console.log('[memory-bot2] Storage dir: ' + MEMORY_DIR);

// ============================================================================
// UTILITIES
// ============================================================================

function sanitizeUserId(userId) {
  return String(userId)
    .replace(/[^0-9a-zA-Z_-]/g, '')
    .slice(0, 100);
}

function filterMessage(text) {
  return String(text)
    .replace(/<thought>[\s\S]*?<\/thought>/g, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/g, '')
    .replace(/\*\*Raisonnement[\s\S]*?(?=\n\n|$)/gi, '')
    .replace(/\*\*Jugement[\s\S]*?(?=\n\n|$)/gi, '')
    .replace(/\*\*Plan[\s\S]*?(?=\n\n|$)/gi, '')
    .slice(0, MAX_MSG_LEN)
    .trim() || '(no response)';
}

// ============================================================================
// LOCAL FILESYSTEM OPERATIONS
// ============================================================================

function memoryPath(userId) {
  const safeId = sanitizeUserId(userId);
  if (!safeId) {
    throw new Error('Invalid userId');
  }
  return path.join(MEMORY_DIR, safeId + '.json');
}

function loadFromDisk(userId) {
  const file = memoryPath(userId);
  try {
    if (!fs.existsSync(file)) return [];
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return data.messages || [];
  } catch (e) {
    console.error('[memory-bot2] Load error ' + sanitizeUserId(userId) + ': ' + e.message);
    return [];
  }
}

function saveToDisk(userId, messages) {
  const safeId = sanitizeUserId(userId);
  const file = memoryPath(userId);

  // Trim to MAX_TURNS
  const trimmed = messages.slice(-MAX_TURNS).map(msg => ({
    ts:   msg.ts,
    user: String(msg.user).slice(0, MAX_MSG_LEN),
    bot:  filterMessage(msg.bot)
  }));

  const data = {
    userId: safeId,
    messages: trimmed,
    updatedAt: new Date().toISOString(),
    count: trimmed.length
  };

  const content = JSON.stringify(data, null, 2);
  const size = Buffer.byteLength(content, 'utf8');

  // Hard limit -> emergency truncate to 5 turns
  if (size > MAX_FILE_SIZE) {
    console.error(`[memory-bot2] Emergency truncate ${safeId} (${(size / 1024).toFixed(1)}KB)`);
    data.messages = trimmed.slice(-5);
    data.count = data.messages.length;
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
    return;
  }

  // Write cooldown to limit disk churn
  const now = Date.now();
  const lastTime = lastBackup[safeId] || 0;
  if (now - lastTime < BACKUP_COOLDOWN) {
    const remaining = ((BACKUP_COOLDOWN - (now - lastTime)) / 1000).toFixed(0);
    console.log(`[memory-bot2] Cooldown ${safeId} (${remaining}s)`);
    return;
  }
  lastBackup[safeId] = now;

  fs.writeFileSync(file, content, 'utf-8');
  console.log(`[memory-bot2] Saved ${safeId}.json (${(size / 1024).toFixed(1)}KB, ${trimmed.length} turns)`);
}

// ============================================================================
// MEMORY API
// ============================================================================

function addTurn(userId, userMsg, botMsg) {
  const messages = loadFromDisk(userId);
  messages.push({
    ts:   new Date().toISOString(),
    user: String(userMsg).slice(0, MAX_MSG_LEN),
    bot:  filterMessage(botMsg)
  });
  saveToDisk(userId, messages);
  console.log(`[memory-bot2] Turn saved ${sanitizeUserId(userId)} (${messages.length} total)`);
}

function getContext(userId) {
  const recent = loadFromDisk(userId).slice(-10);
  if (!recent.length) return '';
  return recent
    .map(m => `User: ${m.user}\nBot: ${m.bot}`)
    .join('\n---\n');
}

function getStats() {
  try {
    const files = fs.readdirSync(MEMORY_DIR).filter(f => f.endsWith('.json'));
    return files.map(f => {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(MEMORY_DIR, f), 'utf-8'));
        return { userId: d.userId, count: d.count, updatedAt: d.updatedAt };
      } catch {
        return { file: f };
      }
    });
  } catch {
    return [];
  }
}

// ============================================================================
// HTTP SERVER
// ============================================================================

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'GET' && url.pathname === '/memory/health') {
    res.end(JSON.stringify({ ok: true, storage: 'local-fs', dir: MEMORY_DIR }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/memory/stats') {
    res.end(JSON.stringify({ ok: true, users: getStats() }));
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/memory/context/')) {
    const rawUserId = url.pathname.split('/').pop();
    const safeId = sanitizeUserId(rawUserId);
    if (!safeId) {
      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Invalid userId' }));
      return;
    }
    const context = getContext(safeId);
    res.end(JSON.stringify({ ok: true, userId: safeId, context, empty: !context }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/memory/add') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { userId, userMsg, botMsg } = JSON.parse(body);
        if (!userId || !sanitizeUserId(userId) || !userMsg || !botMsg) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Missing or invalid fields: userId, userMsg, botMsg' }));
          return;
        }
        addTurn(userId, userMsg, botMsg);
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.statusCode = 400;
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ ok: false, error: 'not found' }));
});

server.listen(PORT, HOST, () => {
  console.log(`[memory-bot2] Listening on http://${HOST}:${PORT}`);
  console.log(`[memory-bot2] Limits: ${MAX_TURNS} turns, ${Math.round(MAX_FILE_SIZE / 1024)}KB max, ${Math.round(BACKUP_COOLDOWN / 1000)}s cooldown`);
});

process.on('SIGTERM', () => {
  console.log('[memory-bot2] Shutting down...');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000);
});
process.on('SIGINT', () => { server.close(() => process.exit(0)); });
