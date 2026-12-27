#!/usr/bin/env node
/**
 * ТРАЛЫЧ: НЕГАБАРИТ — Self-Contained Node.js HTTP + WebSocket Server
 * Zero external npm dependencies. Runs cleanly on Node.js 20 / 24 / 26+.
 *
 * Endpoints:
 *   GET  /api/health            -> Server health & active room count
 *   GET  /api/leaderboard       -> Real persistent leaderboard from leaderboard.json
 *   POST /api/leaderboard       -> Validate & atomically persist score to leaderboard.json
 *   GET  /api/rooms             -> List active multiplayer rooms
 *   POST /api/rooms             -> Create multiplayer room (returns 5-char room code)
 *   GET  /api/rooms/:code       -> Read room state
 *   POST /api/rooms/:code/join  -> Join existing room
 *   POST /api/rooms/:code/leave -> Leave room
 *   WS   /ws                    -> Real-time WebSocket multiplayer room sync (RFC 6455)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const LEADERBOARD_FILE = path.join(__dirname, 'leaderboard.json');
const MAX_SCORES = 50;
const MAX_ROOM_PLAYERS = 6;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

// ---------- Persistent Leaderboard (atomic JSON read/write) ----------
function readLeaderboard() {
  try {
    if (!fs.existsSync(LEADERBOARD_FILE)) {
      return { scores: [] };
    }
    const raw = fs.readFileSync(LEADERBOARD_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const scores = Array.isArray(parsed.scores) ? parsed.scores : [];
    return { scores };
  } catch (_) {
    return { scores: [] };
  }
}

function writeLeaderboardAtomic(data) {
  const tmp = `${LEADERBOARD_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, LEADERBOARD_FILE);
}

// ---------- In-memory Multiplayer Rooms ----------
const rooms = new Map(); // code -> { code, hostId, players: Map<id, player>, sockets: Set<ws>, createdAt, updatedAt }

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 30; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
    if (!rooms.has(code)) return code;
  }
  return 'TR' + Date.now().toString(36).slice(-4).toUpperCase();
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    playerCount: room.players.size,
    players: Array.from(room.players.values()).map(({ _sock, ...pub }) => pub),
    createdAt: room.createdAt
  };
}

function broadcastToRoom(room, obj, excludeSocket = null) {
  const raw = JSON.stringify(obj);
  for (const sock of room.sockets) {
    if (sock !== excludeSocket && !sock.destroyed) {
      try { wsSendText(sock, raw); } catch (_) {}
    }
  }
}

function leaveRoomPlayer(code, playerId) {
  const room = rooms.get(code);
  if (!room) return;
  if (playerId && room.players.has(playerId)) {
    room.players.delete(playerId);
    if (room.players.size === 0) {
      rooms.delete(code);
      return;
    }
    if (room.hostId === playerId) {
      room.hostId = room.players.keys().next().value;
    }
    room.updatedAt = Date.now();
    broadcastToRoom(room, { type: 'peer_left', playerId });
    broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
  }
}

// ---------- Minimal RFC 6455 WebSocket Implementation (Zero Dependencies) ----------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsSendFrame(socket, opcode, payloadBuf) {
  if (socket.destroyed) return;
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  socket.write(Buffer.concat([header, payloadBuf]));
}

function wsSendText(socket, text) {
  wsSendFrame(socket, 0x1, Buffer.from(text, 'utf8'));
}

function wsSendPong(socket, payload) {
  wsSendFrame(socket, 0xA, payload);
}

function wsSendClose(socket) {
  try { wsSendFrame(socket, 0x8, Buffer.alloc(0)); } catch (_) {}
}

function parseWsFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let pos = offset + 2;
    if (payloadLen === 126) {
      if (pos + 2 > buf.length) break;
      payloadLen = buf.readUInt16BE(pos);
      pos += 2;
    } else if (payloadLen === 127) {
      if (pos + 8 > buf.length) break;
      payloadLen = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + payloadLen > buf.length) break;
    let mask = null;
    if (masked) {
      mask = buf.subarray(pos, pos + 4);
      pos += 4;
    }
    const payload = Buffer.from(buf.subarray(pos, pos + payloadLen));
    if (masked && mask) {
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    }
    frames.push({ opcode, payload });
    offset = pos + payloadLen;
  }
  return { frames, rest: buf.subarray(offset) };
}

const activeSockets = new Set();

function handleWsUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  socket._wsRoomCode = null;
  socket._wsPlayerId = null;
  activeSockets.add(socket);

  let rx = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    rx = Buffer.concat([rx, chunk]);
    const { frames, rest } = parseWsFrames(rx);
    rx = rest;
    for (const frame of frames) {
      if (frame.opcode === 0x8) {
        wsSendClose(socket);
        socket.end();
        return;
      }
      if (frame.opcode === 0x9) {
        wsSendPong(socket, frame.payload);
        continue;
      }
      if (frame.opcode === 0x1) {
        try {
          const msg = JSON.parse(frame.payload.toString('utf8'));
          handleWsMessage(socket, msg);
        } catch (_) {}
      }
    }
  });

  const cleanup = () => {
    activeSockets.delete(socket);
    if (socket._wsRoomCode) {
      const room = rooms.get(socket._wsRoomCode);
      if (room) {
        room.sockets.delete(socket);
        if (socket._wsPlayerId && room.players.has(socket._wsPlayerId)) {
          const p = room.players.get(socket._wsPlayerId);
          if (p && p._sock === socket) {
            leaveRoomPlayer(room.code, socket._wsPlayerId);
          }
        }
      }
    }
  };
  socket.on('close', cleanup);
  socket.on('end', cleanup);
  socket.on('error', cleanup);
}

function handleWsMessage(socket, msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'join' && msg.code && msg.player && msg.player.id) {
    const code = String(msg.code).toUpperCase();
    let room = rooms.get(code);
    if (!room) {
      room = {
        code,
        hostId: msg.player.id,
        players: new Map(),
        sockets: new Set(),
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      rooms.set(code, room);
    }
    if (room.players.size >= MAX_ROOM_PLAYERS && !room.players.has(msg.player.id)) {
      wsSendText(socket, JSON.stringify({ type: 'error', message: 'room_full' }));
      return;
    }
    socket._wsRoomCode = code;
    socket._wsPlayerId = String(msg.player.id).slice(0, 32);
    room.sockets.add(socket);
    const existing = room.players.get(socket._wsPlayerId) || {};
    room.players.set(socket._wsPlayerId, {
      id: socket._wsPlayerId,
      callsign: String(msg.player.callsign || 'ТРАЛЫЧ-01').trim().slice(0, 24) || 'ТРАЛЫЧ-01',
      x: existing.x || 0,
      y: existing.y || 1.8,
      z: existing.z || 12,
      yaw: existing.yaw || 0,
      weapon: existing.weapon || 1,
      hp: existing.hp ?? 100,
      score: existing.score || 0,
      kills: existing.kills || 0,
      _sock: socket
    });
    room.updatedAt = Date.now();
    broadcastToRoom(room, { type: 'peer_joined', player: { id: socket._wsPlayerId, callsign: room.players.get(socket._wsPlayerId).callsign } }, socket);
    broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
  } else if (msg.type === 'state' && socket._wsRoomCode && msg.player) {
    const room = rooms.get(socket._wsRoomCode);
    if (!room) return;
    const pid = socket._wsPlayerId;
    const existing = room.players.get(pid) || { id: pid, callsign: 'ТРАЛЫЧ-01' };
    const updated = {
      ...existing,
      x: Number(msg.player.x) || 0,
      y: Number(msg.player.y) || 1.8,
      z: Number(msg.player.z) || 12,
      yaw: Number(msg.player.yaw) || 0,
      weapon: Number(msg.player.weapon) || 1,
      hp: Number(msg.player.hp ?? 100),
      score: Number(msg.player.score) || 0,
      kills: Number(msg.player.kills) || 0
    };
    room.players.set(pid, updated);
    room.updatedAt = Date.now();
    const { _sock, ...pub } = updated;
    broadcastToRoom(room, { type: 'peer_state', player: pub }, socket);
  } else if (msg.type === 'game_event' && socket._wsRoomCode && msg.event) {
    const room = rooms.get(socket._wsRoomCode);
    if (!room) return;
    broadcastToRoom(room, { type: 'game_event', from: socket._wsPlayerId, event: msg.event }, socket);
  } else if (msg.type === 'leave' && socket._wsRoomCode) {
    const code = socket._wsRoomCode;
    socket._wsRoomCode = null;
    leaveRoomPlayer(code, socket._wsPlayerId);
    const room = rooms.get(code);
    if (room) room.sockets.delete(socket);
  }
}

// ---------- HTTP Helpers ----------
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 64 * 1024) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sanitizeStr(v, maxLen = 24) {
  return String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, maxLen);
}

function parseRequestUrl(req) {
  let urlObj;
  try {
    const host = (typeof req.headers.host === 'string' && req.headers.host.trim()) ? req.headers.host.trim() : 'localhost';
    urlObj = new URL(req.url || '/', `http://${host}`);
  } catch (_) {
    urlObj = new URL(req.url || '/', 'http://localhost');
  }
  const pathname = decodeURIComponent(urlObj.pathname);
  if (pathname.includes('\0')) {
    throw new URIError('Malformed URI');
  }
  return { urlObj, pathname };
}

// ---------- HTTP Server ----------
async function handleHttpRequest(req, res) {
  let pathname;
  try {
    ({ pathname } = parseRequestUrl(req));
  } catch (_) {
    return sendJson(res, 400, { ok: false, error: 'Malformed URI' });
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  // API routes
  if (pathname === '/api/health' && req.method === 'GET') {
    const lb = readLeaderboard();
    return sendJson(res, 200, {
      ok: true,
      service: 'tralich-shooter',
      serverTime: new Date().toISOString(),
      roomsOnline: rooms.size,
      wsConnections: activeSockets.size,
      leaderboardCount: lb.scores.length
    });
  }

  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    const lb = readLeaderboard();
    const sorted = [...lb.scores].sort((a, b) => (b.score - a.score) || (b.wave - a.wave) || (b.ts - a.ts));
    return sendJson(res, 200, {
      ok: true,
      source: 'server',
      file: 'leaderboard.json',
      scores: sorted.slice(0, 25)
    });
  }

  if (pathname === '/api/leaderboard' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const name = sanitizeStr(body.name || body.callsign, 24);
      const score = Math.floor(Number(body.score));
      const wave = Math.floor(Number(body.wave ?? 1));
      const kills = Math.floor(Number(body.kills ?? 0));
      const cargoPct = Math.floor(Number(body.cargoPct ?? 100));
      const mode = body.mode === 'online' ? 'online' : 'solo';
      const version = (body.version === '2d' || body.version === 'retro2d') ? '2d' : '3d';
      const lang = body.lang === 'en' ? 'en' : 'ru';

      if (!name || !Number.isFinite(score) || score < 0 || score > 9999999) {
        return sendJson(res, 400, { ok: false, error: 'invalid_score_payload' });
      }
      if (!Number.isFinite(wave) || wave < 1 || wave > 999) {
        return sendJson(res, 400, { ok: false, error: 'invalid_wave' });
      }

      const lb = readLeaderboard();
      const entry = {
        id: 'tr_' + Date.now().toString(36) + '_' + crypto.randomBytes(2).toString('hex'),
        name,
        score,
        wave,
        kills: Math.max(0, Math.min(99999, Number.isFinite(kills) ? kills : 0)),
        cargoPct: Math.max(0, Math.min(100, Number.isFinite(cargoPct) ? cargoPct : 0)),
        mode,
        version,
        lang,
        ts: Date.now()
      };
      lb.scores.push(entry);
      lb.scores.sort((a, b) => (b.score - a.score) || (b.wave - a.wave) || (b.ts - a.ts));
      lb.scores = lb.scores.slice(0, MAX_SCORES);
      writeLeaderboardAtomic(lb);

      return sendJson(res, 200, {
        ok: true,
        saved: true,
        entry,
        total: lb.scores.length,
        scores: lb.scores.slice(0, 25)
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err.message || 'bad_request') });
    }
  }

  if (pathname === '/api/rooms' && req.method === 'GET') {
    const list = Array.from(rooms.values()).map(serializeRoom);
    return sendJson(res, 200, { ok: true, rooms: list });
  }

  if (pathname === '/api/rooms' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const playerId = sanitizeStr(body.playerId || ('p_' + crypto.randomBytes(4).toString('hex')), 32);
      const callsign = sanitizeStr(body.callsign || 'ТРАЛЫЧ-01', 24) || 'ТРАЛЫЧ-01';
      const code = genRoomCode();
      const room = {
        code,
        hostId: playerId,
        players: new Map([[playerId, { id: playerId, callsign, x: 0, y: 1.8, z: 12, yaw: 0, weapon: 1, hp: 100, score: 0, kills: 0 }]]),
        sockets: new Set(),
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      rooms.set(code, room);
      return sendJson(res, 200, { ok: true, code, room: serializeRoom(room) });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err.message || 'bad_request') });
    }
  }

  const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{3,8})(?:\/(join|leave))?$/);
  if (roomMatch) {
    const code = roomMatch[1].toUpperCase();
    const action = roomMatch[2] || null;
    const room = rooms.get(code);

    if (!action && req.method === 'GET') {
      if (!room) return sendJson(res, 404, { ok: false, error: 'room_not_found' });
      return sendJson(res, 200, { ok: true, room: serializeRoom(room) });
    }
    if (action === 'join' && req.method === 'POST') {
      if (!room) return sendJson(res, 404, { ok: false, error: 'room_not_found' });
      try {
        const body = await readJsonBody(req);
        const playerId = sanitizeStr(body.playerId || ('p_' + crypto.randomBytes(4).toString('hex')), 32);
        const callsign = sanitizeStr(body.callsign || 'ТРАЛЫЧ-01', 24) || 'ТРАЛЫЧ-01';
        if (room.players.size >= MAX_ROOM_PLAYERS && !room.players.has(playerId)) {
          return sendJson(res, 409, { ok: false, error: 'room_full' });
        }
        const existing = room.players.get(playerId) || {};
        room.players.set(playerId, {
          id: playerId,
          callsign,
          x: existing.x || 0,
          y: existing.y || 1.8,
          z: existing.z || 12,
          yaw: existing.yaw || 0,
          weapon: existing.weapon || 1,
          hp: existing.hp ?? 100,
          score: existing.score || 0,
          kills: existing.kills || 0
        });
        room.updatedAt = Date.now();
        broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
        return sendJson(res, 200, { ok: true, room: serializeRoom(room) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err.message || 'bad_request') });
      }
    }
    if (action === 'leave' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const playerId = sanitizeStr(body.playerId, 32);
        leaveRoomPlayer(code, playerId);
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err.message || 'bad_request') });
      }
    }
  }

  // Block direct serving of internal evidence/handoff/data files if present locally
  if (/^\/(HANDOFF\.md|claims\.json|verify_report\.json|leaderboard\.json|screenshots\/|\.git)/i.test(pathname)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  // Static files from project directory
  let rel = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(__dirname, '.' + rel);
  if (!resolved.startsWith(__dirname + path.sep) && resolved !== __dirname) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (_) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  if (stat.isDirectory()) {
    const idx = path.join(resolved, 'index.html');
    if (fs.existsSync(idx)) {
      const html = fs.readFileSync(idx, 'utf8').replace('</head>', '<meta name="tralich-backend" content="server"></head>');
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  if (ext === '.html') {
    const html = fs.readFileSync(resolved, 'utf8').replace('</head>', '<meta name="tralich-backend" content="server"></head>');
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    res.end(html);
    return;
  }
  const data = fs.readFileSync(resolved);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'public, max-age=60'
  });
  res.end(data);
}

const server = http.createServer((req, res) => {
  Promise.resolve()
    .then(() => handleHttpRequest(req, res))
    .catch(() => {
      if (!res.headersSent) {
        try {
          sendJson(res, 500, { ok: false, error: 'Internal Server Error' });
        } catch (_) {
          try { res.destroy(); } catch (__) {}
        }
      } else if (!res.writableEnded) {
        try { res.end(); } catch (_) {}
      }
    });
});

server.on('upgrade', (req, socket) => {
  try {
    const { pathname } = parseRequestUrl(req);
    if (pathname === '/ws') {
      handleWsUpgrade(req, socket);
    } else {
      socket.destroy();
    }
  } catch (_) {
    try { socket.destroy(); } catch (__) {}
  }
});

// Periodic prune of stale empty rooms (> 2 hours)
const pruneTimer = setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [code, room] of rooms.entries()) {
    if (room.players.size === 0 && room.updatedAt < cutoff) rooms.delete(code);
  }
}, 60 * 1000);
pruneTimer.unref();

function shutdown(signal) {
  clearInterval(pruneTimer);
  for (const sock of activeSockets) {
    try { wsSendClose(sock); sock.destroy(); } catch (_) {}
  }
  activeSockets.clear();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, HOST, () => {
  console.log(`ТРАЛЫЧ: НЕГАБАРИТ server listening at http://${HOST}:${PORT}/`);
});
