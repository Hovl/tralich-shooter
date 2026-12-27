// TRALYCH Online Networking & Shared Leaderboard Module
// Supports BOTH:
// 1. Server-backed mode (auto-detected via /api/health when served by server.mjs):
//    - Persistent shared leaderboard via GET/POST /api/leaderboard (leaderboard.json)
//    - Real-time multiplayer rooms via WebSocket /ws + REST /api/rooms
// 2. Static / GitHub Pages mode:
//    - Clearly labeled browser-local leaderboard fallback (localStorage) — NEVER fake scores
//    - Real P2P WebRTC multiplayer rooms via locally vendored PeerJS (public signaling)

const LOCAL_LB_KEY = 'tralich_local_leaderboard_v1';

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function genPlayerId() {
  return 'p_' + Math.random().toString(36).slice(2, 10);
}

export class TralychNet {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.backendMode = 'checking'; // 'server' | 'static'
    this.backendInfo = null;

    this.playerId = genPlayerId();
    this.callsign = 'ТРАЛЫЧ-01';
    this.roomCode = null;
    this.roomHostId = null;
    this.roomPlayers = new Map(); // id -> { id, callsign, x, y, z, yaw, weapon, hp, score, kills, lastSeen }
    this.transport = null; // 'ws' | 'p2p' | null
    this.ws = null;
    this.peer = null;
    this.peerConns = new Map(); // peerId -> DataConnection
    this.isHost = false;
    this.status = 'idle'; // idle | connecting | connected | error
    this.statusDetail = '';
    this._heartbeatTimer = null;
  }

  async detectBackend() {
    try {
      const meta = document.querySelector('meta[name="tralich-backend"]');
      if (meta && meta.getAttribute('content') === 'server') {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 1800);
        const res = await fetch('./api/health', { signal: ctrl.signal, cache: 'no-store' });
        clearTimeout(tid);
        if (res.ok) {
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const data = await res.json();
            if (data && data.ok && data.service === 'tralich-shooter') {
              this.backendMode = 'server';
              this.backendInfo = data;
              this._emitStatus('idle', 'server_detected');
              return 'server';
            }
          }
        }
      }
    } catch (_) {}
    this.backendMode = 'static';
    this.backendInfo = null;
    this._emitStatus('idle', 'static_detected');
    return 'static';
  }

  _emitStatus(status, detail = '') {
    this.status = status;
    this.statusDetail = detail;
    if (this.cb.onStatus) this.cb.onStatus(status, detail, this.backendMode);
  }

  _emitRoster() {
    const list = Array.from(this.roomPlayers.values());
    if (this.cb.onRoster) {
      this.cb.onRoster({
        code: this.roomCode,
        hostId: this.roomHostId,
        isHost: this.isHost,
        transport: this.transport,
        players: list
      });
    }
  }

  getInviteUrl() {
    if (!this.roomCode) return '';
    const u = new URL(window.location.href);
    u.searchParams.set('room', this.roomCode);
    return u.toString();
  }

  // ==================== LEADERBOARD ====================
  async fetchLeaderboard() {
    if (this.backendMode === 'server') {
      try {
        const res = await fetch('./api/leaderboard', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          return {
            source: 'server',
            labelKey: 'lbServerLabel',
            entries: Array.isArray(data.scores) ? data.scores : []
          };
        }
      } catch (_) {}
    }
    // Honest browser-local fallback — NEVER fabricate fake entries
    let entries = [];
    try {
      const raw = localStorage.getItem(LOCAL_LB_KEY);
      if (raw) entries = JSON.parse(raw);
    } catch (_) {
      entries = [];
    }
    if (!Array.isArray(entries)) entries = [];
    entries.sort((a, b) => (b.score - a.score) || (b.wave - a.wave) || (b.ts - a.ts));
    return {
      source: 'local',
      labelKey: 'lbLocalLabel',
      entries: entries.slice(0, 25)
    };
  }

  async submitScore(payload) {
    const clean = {
      name: String(payload.name || this.callsign || 'ТРАЛЫЧ-01').trim().slice(0, 24) || 'ТРАЛЫЧ-01',
      score: Math.max(0, Math.min(9999999, Math.floor(Number(payload.score) || 0))),
      wave: Math.max(1, Math.min(999, Math.floor(Number(payload.wave) || 1))),
      kills: Math.max(0, Math.min(99999, Math.floor(Number(payload.kills) || 0))),
      cargoPct: Math.max(0, Math.min(100, Math.floor(Number(payload.cargoPct) || 0))),
      mode: payload.mode === 'online' ? 'online' : 'solo',
      version: (payload.version === '2d' || payload.version === 'retro2d') ? '2d' : '3d',
      lang: payload.lang === 'en' ? 'en' : 'ru',
      ts: Date.now()
    };

    if (this.backendMode === 'server') {
      try {
        const res = await fetch('./api/leaderboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(clean)
        });
        if (res.ok) {
          const data = await res.json();
          return {
            saved: true,
            source: 'server',
            entry: data.entry || clean,
            entries: Array.isArray(data.scores) ? data.scores : []
          };
        }
      } catch (_) {}
    }

    // Local browser storage fallback
    let entries = [];
    try {
      const raw = localStorage.getItem(LOCAL_LB_KEY);
      if (raw) entries = JSON.parse(raw);
    } catch (_) {
      entries = [];
    }
    if (!Array.isArray(entries)) entries = [];
    const entry = { ...clean, id: 'loc_' + Date.now().toString(36) };
    entries.push(entry);
    entries.sort((a, b) => (b.score - a.score) || (b.wave - a.wave) || (b.ts - a.ts));
    entries = entries.slice(0, 25);
    try { localStorage.setItem(LOCAL_LB_KEY, JSON.stringify(entries)); } catch (_) {}
    return {
      saved: true,
      source: 'local',
      entry,
      entries
    };
  }

  // ==================== MULTIPLAYER ROOMS ====================
  async createRoom(callsign, preferredTransport = 'auto') {
    await this.leaveRoom();
    this.callsign = (callsign || 'ТРАЛЫЧ-01').trim().slice(0, 24) || 'ТРАЛЫЧ-01';
    const useServer = preferredTransport === 'server' || (preferredTransport === 'auto' && this.backendMode === 'server');
    if (useServer) {
      return this._createServerRoom();
    }
    return this._createP2PRoom();
  }

  async joinRoom(code, callsign, preferredTransport = 'auto') {
    const cleanCode = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (cleanCode.length < 3) {
      return { ok: false, error: 'invalid_code' };
    }
    await this.leaveRoom();
    this.callsign = (callsign || 'ТРАЛЫЧ-01').trim().slice(0, 24) || 'ТРАЛЫЧ-01';
    const useServer = preferredTransport === 'server' || (preferredTransport === 'auto' && this.backendMode === 'server');
    if (useServer) {
      return this._joinServerRoom(cleanCode);
    }
    return this._joinP2PRoom(cleanCode);
  }

  async leaveRoom() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this.transport === 'ws') {
      try {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'leave', code: this.roomCode, playerId: this.playerId }));
        }
      } catch (_) {}
      try { if (this.ws) this.ws.close(); } catch (_) {}
      this.ws = null;
      if (this.roomCode && this.backendMode === 'server') {
        fetch(`./api/rooms/${encodeURIComponent(this.roomCode)}/leave`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: this.playerId })
        }).catch(() => {});
      }
    } else if (this.transport === 'p2p') {
      for (const conn of this.peerConns.values()) {
        try { conn.close(); } catch (_) {}
      }
      this.peerConns.clear();
      try { if (this.peer) this.peer.destroy(); } catch (_) {}
      this.peer = null;
    }
    this.roomCode = null;
    this.roomHostId = null;
    this.roomPlayers.clear();
    this.transport = null;
    this.isHost = false;
    this._emitStatus('idle', this.backendMode === 'server' ? 'server_detected' : 'static_detected');
    this._emitRoster();
  }

  // ---------- Server WebSocket + REST rooms ----------
  async _createServerRoom() {
    this._emitStatus('connecting', 'ws');
    try {
      const res = await fetch('./api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: this.playerId,
          callsign: this.callsign
        })
      });
      if (!res.ok) throw new Error('room_create_failed');
      const data = await res.json();
      this.roomCode = data.code;
      this.roomHostId = data.room.hostId;
      this.isHost = true;
      this.transport = 'ws';
      this._syncRoomPlayersFromServer(data.room.players);
      await this._openWebSocket();
      this._emitStatus('connected', 'roomCreated');
      this._emitRoster();
      return { ok: true, code: this.roomCode, transport: 'ws' };
    } catch (err) {
      this._emitStatus('error', String(err.message || err));
      return { ok: false, error: 'server_room_failed' };
    }
  }

  async _joinServerRoom(code) {
    this._emitStatus('connecting', 'ws');
    try {
      const res = await fetch(`./api/rooms/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: this.playerId,
          callsign: this.callsign
        })
      });
      if (!res.ok) {
        this._emitStatus('error', 'roomNotFound');
        return { ok: false, error: 'room_not_found' };
      }
      const data = await res.json();
      this.roomCode = data.room.code;
      this.roomHostId = data.room.hostId;
      this.isHost = data.room.hostId === this.playerId;
      this.transport = 'ws';
      this._syncRoomPlayersFromServer(data.room.players);
      await this._openWebSocket();
      this._emitStatus('connected', 'roomJoined');
      this._emitRoster();
      return { ok: true, code: this.roomCode, transport: 'ws' };
    } catch (err) {
      this._emitStatus('error', String(err.message || err));
      return { ok: false, error: 'server_join_failed' };
    }
  }

  _syncRoomPlayersFromServer(playersArr) {
    if (!Array.isArray(playersArr)) return;
    const keep = new Set();
    for (const p of playersArr) {
      keep.add(p.id);
      const prev = this.roomPlayers.get(p.id) || {};
      this.roomPlayers.set(p.id, { ...prev, ...p, lastSeen: Date.now() });
    }
    for (const id of Array.from(this.roomPlayers.keys())) {
      if (!keep.has(id)) this.roomPlayers.delete(id);
    }
  }

  _openWebSocket() {
    return new Promise((resolve) => {
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${proto}//${window.location.host}/ws`;
        const ws = new WebSocket(wsUrl);
        this.ws = ws;
        let settled = false;
        const done = () => { if (!settled) { settled = true; resolve(); } };
        const timeout = setTimeout(done, 2000);

        ws.onopen = () => {
          clearTimeout(timeout);
          ws.send(JSON.stringify({
            type: 'join',
            code: this.roomCode,
            player: { id: this.playerId, callsign: this.callsign }
          }));
          done();
        };

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'room_state' && msg.room) {
              this.roomHostId = msg.room.hostId;
              this.isHost = msg.room.hostId === this.playerId;
              this._syncRoomPlayersFromServer(msg.room.players);
              this._emitRoster();
            } else if (msg.type === 'peer_state' && msg.player) {
              if (msg.player.id === this.playerId) return;
              const prev = this.roomPlayers.get(msg.player.id) || {};
              this.roomPlayers.set(msg.player.id, { ...prev, ...msg.player, lastSeen: Date.now() });
              if (this.cb.onPeerState) this.cb.onPeerState(msg.player);
            } else if (msg.type === 'game_event' && msg.event) {
              if (msg.from === this.playerId) return;
              if (this.cb.onGameEvent) this.cb.onGameEvent(msg.event, msg.from);
            } else if (msg.type === 'peer_joined' && msg.player) {
              if (this.cb.onPeerNotice) this.cb.onPeerNotice('join', msg.player.callsign);
            } else if (msg.type === 'peer_left' && msg.playerId) {
              const p = this.roomPlayers.get(msg.playerId);
              if (p && this.cb.onPeerNotice) this.cb.onPeerNotice('leave', p.callsign);
              this.roomPlayers.delete(msg.playerId);
              this._emitRoster();
            }
          } catch (_) {}
        };

        ws.onerror = () => { clearTimeout(timeout); done(); };
        ws.onclose = () => {
          clearTimeout(timeout);
          if (this.transport === 'ws' && this.roomCode) {
            this._emitStatus('error', 'room_disconnected');
          }
          done();
        };
      } catch (_) {
        resolve();
      }
    });
  }

  // ---------- P2P WebRTC rooms via locally vendored PeerJS ----------
  _loadPeerJS() {
    return new Promise((resolve, reject) => {
      if (window.Peer) return resolve(window.Peer);
      const s = document.createElement('script');
      s.src = './vendor/peerjs.min.js';
      s.async = true;
      s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('peerjs_missing')));
      s.onerror = () => reject(new Error('peerjs_load_failed'));
      document.head.appendChild(s);
    });
  }

  async _createP2PRoom() {
    this._emitStatus('connecting', 'roomConnecting');
    const code = genRoomCode();
    try {
      const PeerCtor = await this._loadPeerJS();
      const peerId = 'tralich-shooter-' + code.toLowerCase();
      const peer = new PeerCtor(peerId, { debug: 0 });
      this.peer = peer;
      this.roomCode = code;
      this.roomHostId = this.playerId;
      this.isHost = true;
      this.transport = 'p2p';
      this.roomPlayers.set(this.playerId, { id: this.playerId, callsign: this.callsign });

      return await new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            this._cleanupFailedP2P();
            this._emitStatus('error', 'roomP2PFallback');
            resolve({ ok: false, error: 'p2p_timeout' });
          }
        }, 8000);

        peer.on('open', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this._emitStatus('connected', 'roomCreated');
            this._emitRoster();
            resolve({ ok: true, code, transport: 'p2p' });
          }
        });

        peer.on('connection', (conn) => {
          this._setupP2PConnection(conn);
        });

        peer.on('error', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this._cleanupFailedP2P();
            this._emitStatus('error', 'roomP2PFallback');
            resolve({ ok: false, error: 'p2p_unavailable' });
          }
        });
      });
    } catch (_) {
      this._cleanupFailedP2P();
      this._emitStatus('error', 'roomP2PFallback');
      return { ok: false, error: 'p2p_load_failed' };
    }
  }

  async _joinP2PRoom(code) {
    this._emitStatus('connecting', 'roomConnecting');
    try {
      const PeerCtor = await this._loadPeerJS();
      const peer = new PeerCtor(undefined, { debug: 0 });
      this.peer = peer;
      this.roomCode = code;
      this.isHost = false;
      this.transport = 'p2p';
      this.roomHostId = 'host';
      this.roomPlayers.set(this.playerId, { id: this.playerId, callsign: this.callsign });

      return await new Promise((resolve) => {
        let settled = false;
        const fail = (reason) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this._cleanupFailedP2P();
          this._emitStatus('error', reason);
          resolve({ ok: false, error: reason });
        };
        const timer = setTimeout(() => fail('roomNotFound'), 8000);

        peer.on('open', () => {
          const hostPeerId = 'tralich-shooter-' + code.toLowerCase();
          const conn = peer.connect(hostPeerId, { reliable: false });
          this._setupP2PConnection(conn, () => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              this._emitStatus('connected', 'roomJoined');
              this._emitRoster();
              resolve({ ok: true, code, transport: 'p2p' });
            }
          });
        });

        peer.on('error', () => fail('roomNotFound'));
      });
    } catch (_) {
      this._cleanupFailedP2P();
      this._emitStatus('error', 'roomP2PFallback');
      return { ok: false, error: 'p2p_load_failed' };
    }
  }

  _cleanupFailedP2P() {
    try { if (this.peer) this.peer.destroy(); } catch (_) {}
    this.peer = null;
    this.peerConns.clear();
    this.roomCode = null;
    this.transport = null;
    this.isHost = false;
    this.roomPlayers.clear();
  }

  _setupP2PConnection(conn, onOpenCb) {
    this.peerConns.set(conn.peer, conn);
    conn.on('open', () => {
      conn.send(JSON.stringify({
        type: 'hello',
        player: { id: this.playerId, callsign: this.callsign },
        hostId: this.roomHostId
      }));
      if (onOpenCb) onOpenCb();
    });
    conn.on('data', (raw) => {
      try {
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        this._handleP2PMessage(conn, msg);
      } catch (_) {}
    });
    conn.on('close', () => {
      this.peerConns.delete(conn.peer);
      for (const [id, p] of this.roomPlayers.entries()) {
        if (p._peerKey === conn.peer) {
          this.roomPlayers.delete(id);
          if (this.cb.onPeerNotice) this.cb.onPeerNotice('leave', p.callsign);
        }
      }
      this._emitRoster();
    });
    conn.on('error', () => {
      this.peerConns.delete(conn.peer);
    });
  }

  _handleP2PMessage(conn, msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'hello' && msg.player) {
      this.roomPlayers.set(msg.player.id, {
        ...msg.player,
        _peerKey: conn.peer,
        lastSeen: Date.now()
      });
      if (msg.hostId) this.roomHostId = msg.hostId;
      if (this.cb.onPeerNotice && msg.player.id !== this.playerId) {
        this.cb.onPeerNotice('join', msg.player.callsign);
      }
      if (this.isHost) {
        // Send full roster to new peer & broadcast updated roster to all
        const rosterMsg = JSON.stringify({
          type: 'roster',
          hostId: this.playerId,
          players: Array.from(this.roomPlayers.values()).map(({ _peerKey, ...rest }) => rest)
        });
        for (const c of this.peerConns.values()) {
          try { if (c.open) c.send(rosterMsg); } catch (_) {}
        }
      }
      this._emitRoster();
    } else if (msg.type === 'roster' && Array.isArray(msg.players)) {
      if (msg.hostId) this.roomHostId = msg.hostId;
      this.roomPlayers.clear();
      for (const p of msg.players) {
        this.roomPlayers.set(p.id, { ...p, lastSeen: Date.now() });
      }
      this._emitRoster();
    } else if (msg.type === 'state' && msg.player) {
      if (msg.player.id === this.playerId) return;
      const prev = this.roomPlayers.get(msg.player.id) || {};
      this.roomPlayers.set(msg.player.id, { ...prev, ...msg.player, lastSeen: Date.now() });
      if (this.cb.onPeerState) this.cb.onPeerState(msg.player);
      if (this.isHost) {
        // Relay to other peers
        const payload = JSON.stringify(msg);
        for (const [pk, c] of this.peerConns.entries()) {
          if (pk !== conn.peer && c.open) {
            try { c.send(payload); } catch (_) {}
          }
        }
      }
    } else if (msg.type === 'event' && msg.event) {
      if (msg.from === this.playerId) return;
      if (this.cb.onGameEvent) this.cb.onGameEvent(msg.event, msg.from);
      if (this.isHost) {
        const payload = JSON.stringify(msg);
        for (const [pk, c] of this.peerConns.entries()) {
          if (pk !== conn.peer && c.open) {
            try { c.send(payload); } catch (_) {}
          }
        }
      }
    }
  }

  // ==================== IN-GAME SYNC ====================
  sendPlayerState(state) {
    if (!this.roomCode || !this.transport) return;
    const player = {
      id: this.playerId,
      callsign: this.callsign,
      x: Number((state.x || 0).toFixed(2)),
      y: Number((state.y || 0).toFixed(2)),
      z: Number((state.z || 0).toFixed(2)),
      yaw: Number((state.yaw || 0).toFixed(3)),
      weapon: state.weapon || 1,
      hp: Math.floor(state.hp ?? 100),
      score: Math.floor(state.score || 0),
      kills: Math.floor(state.kills || 0)
    };
    if (this.transport === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify({ type: 'state', code: this.roomCode, player })); } catch (_) {}
    } else if (this.transport === 'p2p') {
      const raw = JSON.stringify({ type: 'state', player });
      for (const c of this.peerConns.values()) {
        try { if (c.open) c.send(raw); } catch (_) {}
      }
    }
  }

  sendGameEvent(event) {
    if (!this.roomCode || !this.transport) return;
    const payload = { type: 'event', from: this.playerId, event };
    if (this.transport === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify({ type: 'game_event', code: this.roomCode, from: this.playerId, event })); } catch (_) {}
    } else if (this.transport === 'p2p') {
      const raw = JSON.stringify(payload);
      for (const c of this.peerConns.values()) {
        try { if (c.open) c.send(raw); } catch (_) {}
      }
    }
  }
}
