import * as THREE from './vendor/three.module.min.js';
import { t, getLang, setLang } from './i18n.js';
import { SoundEngine } from './audio.js';
import { TralychNet } from './net.js';
import { TralychRetro2D } from './retro2d.js';

const CONFIG = {
  corridorHalfWidth: 12.2,
  zMin: -24,
  zMax: 19,
  truckX: -4.6,
  truckZ: -3.5,
  cargoBox: { minX: -7.0, maxX: -1.5, minY: 0.15, maxY: 4.8, minZ: -7.8, maxZ: 6.0 },
  escortCooldown: 14,
  maxPitchUp: 1.45,
  maxPitchDown: -1.35,
  weapons: {
    1: { id: 1, mag: 30, fireRate: 0.135, reload: 1.25, dmg: 34, spread: 0.012, splash: 0 },
    2: { id: 2, mag: 8, fireRate: 0.62, reload: 1.75, dmg: 125, spread: 0.004, splash: 4.5 }
  },
  maxWaves: 8
};

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, s) { return a + (b - a) * s; }
function rand(a, b) { return a + Math.random() * (b - a) * 1; }
function safeNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}
function safeInt(val, fallback = 0) {
  return Math.round(safeNum(val, fallback));
}

// ==================== SMOOTH PROCEDURAL GEOMETRY TOOLKIT (C2) ====================
// Exact quarter-round smooth beveled box with analytic spherical corner normals (zero faceted bevels!)
function buildRoundedBoxGeometry(w, h, d, radius = 0.14, seg = 2) {
  const r = clamp(radius, 0.004, Math.min(w, h, d) * 0.48);
  const hx = w * 0.5 - r;
  const hy = h * 0.5 - r;
  const hz = d * 0.5 - r;
  const s = clamp(Math.round(seg), 1, 3);
  const N = s * 2 + 1;
  const core = 0.5 / N;
  const geo = new THREE.BoxGeometry(1, 1, 1, N, N, N);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    q.set(clamp(p.x, -core, core), clamp(p.y, -core, core), clamp(p.z, -core, core));
    n.set(p.x - q.x, p.y - q.y, p.z - q.z);
    const nl = n.length();
    if (nl > 1e-6) n.divideScalar(nl);
    else n.fromBufferAttribute(norm, i).normalize();
    pos.setXYZ(
      i,
      (q.x / core) * hx + n.x * r,
      (q.y / core) * hy + n.y * r,
      (q.z / core) * hz + n.z * r
    );
    norm.setXYZ(i, n.x, n.y, n.z);
  }
  pos.needsUpdate = true;
  norm.needsUpdate = true;
  return geo;
}

// ==================== PROCEDURAL TEXTURES ====================
function makeRoadTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#23262c';
  ctx.fillRect(0, 0, 512, 512);
  // asphalt grain
  for (let i = 0; i < 3600; i++) {
    const g = 26 + Math.floor(Math.random() * 24);
    ctx.fillStyle = `rgb(${g},${g + 1},${g + 4})`;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // heavy tire tracks
  ctx.fillStyle = 'rgba(12,13,16,0.34)';
  ctx.fillRect(135, 0, 42, 512);
  ctx.fillRect(335, 0, 42, 512);
  // side solid lines
  ctx.fillStyle = 'rgba(220,224,232,0.45)';
  ctx.fillRect(44, 0, 8, 512);
  ctx.fillRect(460, 0, 8, 512);
  // dashed center lane markers
  ctx.fillStyle = 'rgba(235,238,245,0.75)';
  for (let y = 24; y < 512; y += 128) {
    ctx.fillRect(251, y, 10, 64);
  }
  // hazard amber-red shoulder stripe edges
  ctx.fillStyle = '#e53935';
  ctx.fillRect(8, 0, 12, 512);
  ctx.fillRect(492, 0, 12, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 8);
  return tex;
}

function makeChevronTexture(bg = '#d8d8d0', stripe = '#e53935') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = stripe;
  for (let i = -128; i < 384; i += 48) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 22, 0);
    ctx.lineTo(i - 22, 128);
    ctx.lineTo(i - 44, 128);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = '#111214';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 250, 122);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTralychBannerTexture(textTop = '>>>ТРАЛЫЧ<<<', textBot = 'НЕГАБАРИТ · ДО 120 ТОНН') {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#14161a';
  ctx.fillRect(0, 0, 512, 160);
  ctx.fillStyle = '#e53935';
  ctx.fillRect(0, 0, 512, 16);
  ctx.fillRect(0, 144, 512, 16);
  ctx.fillStyle = '#f4f4f5';
  ctx.font = 'bold 54px Oswald, Roboto Condensed, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(textTop, 256, 78);
  ctx.fillStyle = '#ff5744';
  ctx.font = 'bold 28px Roboto, sans-serif';
  ctx.fillText(textBot, 256, 126);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRouteSignTexture(line1 = 'М-7 · КАРЬЕР → ОБЪЕКТ', line2 = 'ТРАЛЫЧ 120Т · НЕГАБАРИТ') {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 200;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#123b6d';
  ctx.fillRect(0, 0, 512, 200);
  ctx.strokeStyle = '#f4f4f5';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 184);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 40px Roboto Condensed, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(line1, 256, 82);
  ctx.fillStyle = '#ff5744';
  ctx.fillRect(28, 114, 456, 62);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 32px Oswald, sans-serif';
  ctx.fillText(line2, 256, 156);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,220,180,0.85)');
  g.addColorStop(1, 'rgba(255,100,60,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

function makeLabelSprite(text, accent = '#ff5744') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(17,18,20,0.82)';
  ctx.fillRect(4, 6, 248, 52);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 6, 248, 52);
  ctx.fillStyle = '#f4f4f5';
  ctx.font = 'bold 26px Oswald, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text.slice(0, 16), 128, 41);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(2.8, 0.7, 1);
  return sp;
}

// ==================== MAIN GAME CONTROLLER ====================
class TralychShooterGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.retroCanvas = document.getElementById('retro-canvas');
    this.sound = new SoundEngine();
    this.lang = getLang();
    this.state = 'menu'; // menu | playing | paused | gameover
    this.selectedVersion = '3d'; // '3d' | '2d' (pre-start selector)
    this.activeVersion = '3d';   // '3d' | '2d' (currently running/last run)
    this.runMode = 'solo'; // solo | online
    this.callsign = this._loadCallsign();
    this.roomCode = null;
    this.roomRoster = [];
    this.scoreSubmitted = false;
    this.lastEndOutcome = null;
    this.victoryTimer = 0;
    this._geoCache = new Map();

    // Gameplay state
    this.player = {
      x: -0.4, y: 1.95, z: 15.6,
      yaw: 0.14, pitch: -0.04,
      hp: 100, maxHp: 100,
      armor: 50, maxArmor: 100,
      speed: 8.6,
      sprintMult: 1.48,
      bobPhase: 0
    };
    this.cargo = { hp: 100, maxHp: 100, hitFlash: 0, smokeTimer: 0, repairFlash: 0 };
    this.weaponId = 1;
    this.ammo = { 1: 30, 2: 8 };
    this.reloading = false;
    this.reloadTimer = 0;
    this.fireTimer = 0;
    this.recoil = 0;
    this.muzzleFlashTimer = 0;
    this.overdriveTimer = 0;
    this.escortTimer = 0;
    this.escortActiveVehicle = null;

    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.waveState = 'active'; // active | intermission
    this.waveIntermissionTimer = 0;
    this.enemySpawnQueue = [];
    this.spawnTimer = 0;
    this.totalRunSeconds = 0;
    this.shakeAmount = 0;
    this.damageFlash = 0;
    this.bannerTimer = 0;
    this.hitMarkerTimer = 0;
    this.lastNetSend = 0;

    // Entities
    this.enemies = [];
    this.projectiles = [];
    this.particles = [];
    this.pickups = [];
    this.escortBeams = [];
    this.popups = [];
    this.remotePlayers = new Map(); // id -> { mesh, targetX, targetY, targetZ, targetYaw, weapon, callsign }

    // Input state
    this.keys = new Set();
    this.mouseDown = false;
    this.mouseRightDown = false;
    this.mouseClient = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
    this.pointerLocked = false;
    this.hasLockedOnce = false;
    this.touchMove = { x: 0, y: 0, active: false };
    this.touchFire = false;
    this.touchLookId = null;
    this.touchLookLast = { x: 0, y: 0 };
    this.touchFireAim = { active: false, id: null, lastX: 0, lastY: 0, totalDx: 0, totalDy: 0 };
    this.lastMouse = { x: null, y: null };

    // Old-school 2D Retro Engine (C3)
    this.retro2d = new TralychRetro2D(this.retroCanvas, this.sound, {
      onHudUpdate: (h) => this._updateHudFromRetro(h),
      onBanner: (text, amber, dur) => this.showBanner(text, amber, dur),
      onKillFeed: (text) => this._addKillFeed(text),
      onHitMarker: (crit) => this._flashHitMarker(crit),
      onEndGame: (outcome) => this._endGameFromRetro(outcome)
    });

    // Init networking
    this.net = new TralychNet({
      onStatus: (st, detail, mode) => this._handleNetStatus(st, detail, mode),
      onRoster: (info) => this._handleNetRoster(info),
      onPeerState: (p) => this._handleRemotePlayerState(p),
      onGameEvent: (ev, from) => this._handleRemoteGameEvent(ev, from),
      onPeerNotice: (kind, name) => this._handlePeerNotice(kind, name)
    });

    // Three.js setup
    this.webglReady = false;
    this._initThree();
    this._bindUI();
    this._applyLanguage();
    this._updateMuteButtons();
    this._updateCallsignInputs();
    this._updateVersionSelectorUI();

    // Auto-detect server vs static & ?room=CODE invite param
    this._bootstrapNetwork();
    this._updateBackendChip();

    // Animate loop
    this._lastTime = performance.now();
    this._raf = requestAnimationFrame((ts) => this._loop(ts));

    // Expose live state handle for verification & diagnostics
    window.__TRALYCH_GAME__ = {
      getState: () => this._getDebugState(),
      getDetailedState: () => this._getDetailedDebugState(),
      triangleBudget: () => {
        const flags = ['env','enemy','drone','heavy','buggy','projectile','escort','crane','container','gantry','lamp','mast','sign','cone','barrier','road','lane','truck','excavat','weapon','slab','parked','debris','light'];
        const sum = (o) => { let t = 0; o.traverse(x => { if (x.isMesh) { const g = x.geometry; if (!g) return; const c = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0); t += c / 3; } }); return Math.round(t); };
        if (this.activeVersion === '2d') return { mode: '2d' };
        const counts = {};
        const top = [];
        for (const c of this.scene.children) {
          const s = sum(c);
          const nm = (c.name || c.type || 'anon').toLowerCase();
          let cat = 'other'; for (const f of flags) if (nm.includes(f)) { cat = f; break; }
          counts[cat] = (counts[cat] || 0) + s;
          if (s > 200) top.push({ n: nm.slice(0, 24), s });
        }
        counts['_scene_total'] = sum(this.scene);
        top.sort((a, b) => b.s - a.s);
        counts['_top'] = top.slice(0, 20);
        const envG = this.scene.children.find(c => (c.name || '').includes('env'));
        if (envG) {
          const envTop = [];
          let meshTot = 0, childTot = envG.children.length;
          for (const c of envG.children) { const s = sum(c); meshTot += s; if (s > 50) envTop.push({ t: (c.type || '').slice(0, 6), n: (c.name || '') .slice(0, 22), s, c: c.children ? c.children.length : 0 }); }
          counts['_env'] = envTop.sort((a, b) => b.s - a.s).slice(0, 22);
          counts['_env_child_count'] = childTot;
          counts['_env_mesh_sum'] = meshTot;
          // how many child groups exist and total distinct geometry signatures
          const sig = new Set();
          for (const c of envG.children) c.traverse(x => { if (x.isMesh && x.geometry) sig.add(x.geometry.uuid); });
          counts['_env_distinct_geo'] = sig.size;
        }
        const truckG = this.scene.children.find(c => (c.name || '').includes('truck'));
        if (truckG) {
          const tt = [];
          for (const c of truckG.children) { const s = sum(c); if (s > 500) tt.push({ t: (c.type || '').slice(0, 6), n: (c.name || '').slice(0, 22), s, c: c.children ? c.children.length : 0 }); }
          counts['_truck'] = tt.sort((a, b) => b.s - a.s).slice(0, 18);
        }
        return counts;
      },
      getRetroState: () => this.retro2d.getDebugState(),
      selectVersion: (v) => this.setSelectedVersion(v),
      quitToMenu: () => this.quitToMenu(),
      startSolo: (ver) => this.startGame('solo', ver || this.selectedVersion),
      startRetro2d: () => { this.setSelectedVersion('2d'); this.startGame('solo', '2d'); },
      fireWeapon: () => (this.activeVersion === '2d' ? this.retro2d.fireWeapon() : this._fireWeapon()),
      switchWeapon: (id) => this.setWeapon(id),
      triggerEscort: () => this.triggerEscortStrike(),
      triggerEscortStrike: () => this.triggerEscortStrike(),
      setLanguage: (l) => { setLang(l); this.lang = l; this._applyLanguage(); },
      toggleCRT: () => this.toggleRetroCRT(),
      setAim: (yaw, pitch) => {
        if (this.activeVersion === '2d') {
          this.retro2d.player.angle = Number(yaw) || 0;
        } else {
          this.player.yaw = Number(yaw) || 0;
          if (typeof pitch === 'number') this.player.pitch = clamp(pitch, CONFIG.maxPitchDown, CONFIG.maxPitchUp);
          this.camera.rotation.order = 'YXZ';
          this.camera.rotation.y = this.player.yaw;
          this.camera.rotation.x = this.player.pitch;
          this.camera.updateMatrixWorld();
        }
      },
      spawnCloseEnemy: (type, dx, dz, yOverride) => {
        if (this.activeVersion === '2d') {
          return this.retro2d.spawnCloseEnemyForTest(type, dx ?? 0, dz ?? -26);
        }
        const d = (typeof dz === 'number' && Math.abs(dz) >= 1.2) ? Math.abs(dz) : (Math.abs(Number(dx)) || 2.4);
        const h = (typeof yOverride === 'number') ? yOverride : ((typeof dz === 'number' && dz > 1.2) ? dz : 4.1);
        return this._spawnCloseEnemy3D(type || 'drone', d, h);
      },
      spawnCloseEnemyForTest: (type, dist, height) => {
        if (this.activeVersion === '2d') {
          return this.retro2d.spawnCloseEnemyForTest(type, dist ?? 28, -(height ?? 28));
        }
        return this._spawnCloseEnemy3D(type || 'drone', dist ?? 2.1, height ?? 4.2);
      },
      aimCameraAtLastEnemy: () => {
        const e = this.enemies[this.enemies.length - 1];
        if (!e || e.dead) return null;
        const t = e.type === 'heavy' ? e.y + 2.0 : (e.type === 'buggy' ? e.y + 1.15 : e.y);
        const yaw = Math.atan2(-(e.x - this.player.x), -(e.z - this.player.z));
        const pitch = clamp(Math.atan2(t - this.player.y, Math.hypot(e.x - this.player.x, e.z - this.player.z)), CONFIG.maxPitchDown, CONFIG.maxPitchUp);
        this.recoil = 0;
        this.player.yaw = yaw;
        this.player.pitch = pitch;
        this.camera.position.set(this.player.x, this.player.y, this.player.z);
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y = yaw;
        this.camera.rotation.x = pitch;
        this.camera.updateMatrixWorld(true);
        return { yaw: +yaw.toFixed(3), pitch: +pitch.toFixed(3), ey: +e.y.toFixed(2), dist: +Math.hypot(e.x - this.player.x, e.z - this.player.z).toFixed(2) };
      },
      aimFireCloseEnemy: (type) => {
        // C1 verification hook: aim precisely at the most recently spawned close enemy and fire until it dies
        const e = this.enemies[this.enemies.length - 1];
        if (!e || e.dead) return { kills: this.kills, alive: 0 };
        const t = e.type === 'heavy' ? e.y + 2.0 : (e.type === 'buggy' ? e.y + 1.15 : e.y);
        const yaw = Math.atan2(-(e.x - this.player.x), -(e.z - this.player.z));
        const pitch = clamp(Math.atan2(t - this.player.y, Math.hypot(e.x - this.player.x, e.z - this.player.z)), CONFIG.maxPitchDown, CONFIG.maxPitchUp);
        this.player.yaw = yaw;
        this.player.pitch = pitch;
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y = yaw;
        this.camera.rotation.x = pitch;
        this.camera.updateMatrixWorld();
        let fired = 0;
        for (let i = 0; i < 16 && this.kills < 999; i++) {
          this.fireTimer = 0;
          this._fireWeapon();
          fired++;
          if (e.dead) break;
          if (i % 4 === 3) {
            this._updateEnemies(1 / 24, performance.now() * 0.001);
          }
        }
        return { kills: this.kills, targetHp: Math.round(e.hp), alive: e.dead ? 0 : 1, fired, pitch: +pitch.toFixed(2) };
      },
      spawnTestEnemy: (type, x, z) => {
        if (this.activeVersion === '2d') {
          return this.retro2d.spawnEnemy(type || 'buggy', x ?? 140, z ?? 60);
        }
        return this._spawnEnemy(type || 'buggy', x ?? 0, z ?? -14);
      },
      spawnEnemyForTest: (type, x, z) => {
        if (this.activeVersion === '2d') {
          return this.retro2d.spawnEnemy(type || 'buggy', x ?? 140, z ?? 60);
        }
        return this._spawnEnemy(type || 'buggy', x ?? 0, z ?? -14);
      },
      applyRetroDamageForTest: (target, amt) => {
        if (this.activeVersion !== '2d') return;
        if (target === 'cargo') this.retro2d._damageCargo(Number(amt) || 100);
        else this.retro2d._damagePlayer(Number(amt) || 200);
      },
      setWaveForTest: (n) => {
        if (this.activeVersion === '2d') {
          this.retro2d.enemies = [];
          this.retro2d.bullets = [];
          this.retro2d.enemyBullets = [];
          this.retro2d._startWave(Math.max(1, Math.min(CONFIG.maxWaves, Number(n) || 1)));
          return;
        }
        this._clearEntities();
        this._startWave(Math.max(1, Math.min(CONFIG.maxWaves, Number(n) || 1)));
      },
      setupFinalWaveClearForTest: () => {
        if (this.activeVersion === '2d') {
          this.retro2d.enemies = [];
          this.retro2d.bullets = [];
          this.retro2d.enemyBullets = [];
          this.retro2d.wave = CONFIG.maxWaves;
          this.retro2d.waveState = 'active';
          this.retro2d.spawnQueue = [];
          this.retro2d.spawnTimer = 0;
          this.retro2d.spawnEnemy('buggy', this.retro2d.player.x, Math.max(42, this.retro2d.player.y - 24));
          this.retro2d._aimAtNearestEnemy();
          return;
        }
        this._clearEntities();
        this.wave = CONFIG.maxWaves;
        this.waveState = 'active';
        this.enemySpawnQueue = [];
        this.spawnTimer = 0;
        this._spawnEnemy('buggy', this.player.x, this.player.z - 6.5);
      },
      sampleWebGLPixels: () => {
        if (!this.renderer || !this.scene || !this.camera) return null;
        this.renderer.render(this.scene, this.camera);
        const gl = this.renderer.getContext();
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const samples = [];
        const px = new Uint8Array(4);
        for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]) {
          gl.readPixels(Math.floor(w * fx), Math.floor(h * fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          samples.push(Array.from(px));
        }
        return { width: w, height: h, samples, triangles: this.renderer.info.render.triangles, drawCalls: this.renderer.info.render.calls };
      },
      sample2DPixels: () => this.retro2d.samplePixels()
    };
  }

  _loadCallsign() {
    try {
      return localStorage.getItem('tralich_callsign') || 'ТРАЛЫЧ-01';
    } catch (_) {
      return 'ТРАЛЫЧ-01';
    }
  }

  _saveCallsign(val) {
    const clean = String(val || '').trim().slice(0, 20) || 'ТРАЛЫЧ-01';
    this.callsign = clean;
    try { localStorage.setItem('tralich_callsign', clean); } catch (_) {}
    this._updateCallsignInputs(clean);
    return clean;
  }

  _updateCallsignInputs(val = this.callsign) {
    const a = document.getElementById('input-callsign');
    const b = document.getElementById('go-callsign');
    if (a) a.value = val;
    if (b) b.value = val;
  }

  async _bootstrapNetwork() {
    const mode = await this.net.detectBackend();
    this._updateBackendChip();
    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get('room');
    if (urlRoom) {
      const inp = document.getElementById('input-room-code');
      if (inp) inp.value = urlRoom.toUpperCase();
      // Auto-join cleanly without breaking UI
      const res = await this.net.joinRoom(urlRoom, this.callsign, mode === 'server' ? 'server' : 'p2p');
      if (res.ok) {
        this.showToast(`${t('roomJoined')}: ${res.code}`);
      }
    }
  }

  // ==================== THREE.JS 3D SCENE ====================
  _initThree() {
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance'
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth <= 640 ? 1.0 : 1.25));
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.renderer.shadowMap.enabled = window.innerWidth > 640;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.18;
      this.webglReady = true;
    } catch (err) {
      this.webglReady = false;
      document.getElementById('webgl-fallback')?.classList.add('show');
      return;
    }

    const aspect = window.innerWidth / window.innerHeight;
    this._instDummy = new THREE.Object3D();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c0f14);
    this.scene.fog = new THREE.FogExp2(0x161b24, 0.0115);

    // Smooth industrial dusk-horizon gradient sky dome (replaces flat black sky so smooth silhouettes & lighting pop cleanly!)
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 8;
    skyCanvas.height = 256;
    const sctx = skyCanvas.getContext('2d');
    const sg = sctx.createLinearGradient(0, 0, 0, 256);
    sg.addColorStop(0.0, '#0e131c');
    sg.addColorStop(0.45, '#1e2736');
    sg.addColorStop(0.72, '#3a3436');
    sg.addColorStop(0.88, '#593632');
    sg.addColorStop(1.0, '#1a1d23');
    sctx.fillStyle = sg;
    sctx.fillRect(0, 0, 8, 256);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(118, 20, 12),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    this.scene.add(skyDome);

    this.camera = new THREE.PerspectiveCamera(aspect < 0.8 ? 82 : 66, aspect, 0.1, 240);
    this.camera.position.set(9.5, 4.2, 11.5);
    this.camera.lookAt(0, 2.2, -4);
    this.scene.add(this.camera);

    // Lighting — smooth industrial dusk/night highway with studio reflections & crisp silhouettes
    const hemi = new THREE.HemisphereLight(0xdbe6f5, 0x282e3a, 1.85);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff8ee, 2.35);
    keyLight.position.set(12, 28, 18);
    keyLight.castShadow = window.innerWidth > 640;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.left = -22;
    keyLight.shadow.camera.right = 22;
    keyLight.shadow.camera.top = 22;
    keyLight.shadow.camera.bottom = -22;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const crimsonRim = new THREE.DirectionalLight(0xe53935, 0.52);
    crimsonRim.position.set(-16, 12, -18);
    this.scene.add(crimsonRim);

    const fillBlue = new THREE.DirectionalLight(0x8ab4e6, 1.05);
    fillBlue.position.set(10, 14, 24);
    this.scene.add(fillBlue);

    // Soft studio environment map (PMREM) so rounded/beveled surfaces have silky specular highlights
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0x161b24);
      const topGlow = new THREE.Mesh(
        new THREE.SphereGeometry(18, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xfff4e0, side: THREE.BackSide })
      );
      topGlow.position.set(4, 16, 6);
      envScene.add(topGlow);
      const rimGlow = new THREE.Mesh(
        new THREE.SphereGeometry(12, 14, 10),
        new THREE.MeshBasicMaterial({ color: 0x5275a0, side: THREE.BackSide })
      );
      rimGlow.position.set(-14, 6, -10);
      envScene.add(rimGlow);
      const envRT = pmrem.fromScene(envScene, 0.04);
      this.scene.environment = envRT.texture;
      pmrem.dispose();
    } catch (_) {}

    // Dedicated clean white-gold key light illuminating the 120-ton Тралыч rig & excavator
    this.rigLight = new THREE.PointLight(0xfff1d6, 54, 28, 1.2);
    this.rigLight.position.set(-1.2, 6.4, 4.8);
    this.scene.add(this.rigLight);

    // Shared Smooth PBR Materials (explicit flatShading: false, clean smooth highlights & balanced roughness/metalness)
    this.M = {
      red: new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.28, metalness: 0.34, envMapIntensity: 1.15, flatShading: false }),
      redHi: new THREE.MeshStandardMaterial({ color: 0xff5744, emissive: 0xe53935, emissiveIntensity: 0.62, roughness: 0.22, metalness: 0.22, flatShading: false }),
      redDark: new THREE.MeshStandardMaterial({ color: 0xa82623, roughness: 0.42, metalness: 0.3, flatShading: false }),
      amber: new THREE.MeshStandardMaterial({ color: 0xf5b238, roughness: 0.3, metalness: 0.26, envMapIntensity: 1.1, flatShading: false }),
      amberGlow: new THREE.MeshStandardMaterial({ color: 0xffc45c, emissive: 0xf15a0a, emissiveIntensity: 1.25, roughness: 0.2, flatShading: false }),
      steel: new THREE.MeshStandardMaterial({ color: 0x828c9d, roughness: 0.28, metalness: 0.72, envMapIntensity: 1.28, flatShading: false }),
      steelDark: new THREE.MeshStandardMaterial({ color: 0x2c323e, roughness: 0.48, metalness: 0.45, envMapIntensity: 0.9, flatShading: false }),
      chrome: new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.12, metalness: 0.92, envMapIntensity: 1.5, flatShading: false }),
      dark: new THREE.MeshStandardMaterial({ color: 0x1d2129, roughness: 0.66, metalness: 0.18, flatShading: false }),
      tire: new THREE.MeshStandardMaterial({ color: 0x171a21, roughness: 0.8, metalness: 0.06, flatShading: false }),
      glass: new THREE.MeshStandardMaterial({ color: 0xaad4f0, roughness: 0.08, metalness: 0.78, envMapIntensity: 1.55, flatShading: false }),
      concrete: new THREE.MeshStandardMaterial({ color: 0x464e5a, roughness: 0.8, metalness: 0.06, flatShading: false }),
      lampWarm: new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffcf7a, emissiveIntensity: 2.3, roughness: 0.2, flatShading: false }),
      enemyCore: new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xe53935, emissiveIntensity: 1.65, roughness: 0.18, metalness: 0.2, flatShading: false }),
      enemyArmor: new THREE.MeshStandardMaterial({ color: 0x453b48, roughness: 0.32, metalness: 0.52, envMapIntensity: 1.15, flatShading: false }),
      enemyOrange: new THREE.MeshStandardMaterial({ color: 0xf15a0a, emissive: 0xd94400, emissiveIntensity: 0.78, roughness: 0.26, metalness: 0.3, flatShading: false }),
      cyanGlow: new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 1.25, roughness: 0.2, flatShading: false }),
      greenGlow: new THREE.MeshStandardMaterial({ color: 0x2ecc71, emissive: 0x16a34a, emissiveIntensity: 1.25, roughness: 0.2, flatShading: false })
    };

    this.glowTex = makeGlowTexture();
    this._buildEnvironment();
    this._buildTralychRig();
    this._buildViewmodelWeapons();

    window.addEventListener('resize', () => this._onResize());
  }

  _getCachedGeo(key, builder) {
    let g = this._geoCache.get(key);
    if (!g) {
      g = builder();
      this._geoCache.set(key, g);
    }
    return g;
  }

  _rbox(w, h, d, mat, x = 0, y = 0, z = 0, radius = null, cast = true, seg = 2) {
    const r = radius !== null ? radius : Math.min(0.22, Math.min(w, h, d) * 0.22);
    const key = `rb_${w.toFixed(2)}_${h.toFixed(2)}_${d.toFixed(2)}_${r.toFixed(2)}_${seg}`;
    const geo = this._getCachedGeo(key, () => buildRoundedBoxGeometry(w, h, d, r, seg));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = true;
    return m;
  }

  _box(w, h, d, mat, x = 0, y = 0, z = 0, cast = true) {
    const r = Math.min(0.14, Math.min(w, h, d) * 0.16);
    if (!cast || r < 0.015 || Math.min(w, h, d) < 0.24) {
      const key = `bx_${w.toFixed(2)}_${h.toFixed(2)}_${d.toFixed(2)}`;
      const geo = this._getCachedGeo(key, () => new THREE.BoxGeometry(w, h, d));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = true;
      return m;
    }
    return this._rbox(w, h, d, mat, x, y, z, r, cast, 1);
  }

  _cyl(r, len, mat, seg = 18) {
    return this._cylRT(r, r, len, mat, seg);
  }

  _cylRT(rTop, rBot, len, mat, seg = 18) {
    const key = `cy_${rTop.toFixed(2)}_${rBot.toFixed(2)}_${len.toFixed(2)}_${seg}`;
    const geo = this._getCachedGeo(key, () => new THREE.CylinderGeometry(rTop, rBot, len, seg));
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  }

  _sphere(r, mat, wSeg = 16, hSeg = 12) {
    const key = `sp_${r.toFixed(2)}_${wSeg}_${hSeg}`;
    const geo = this._getCachedGeo(key, () => new THREE.SphereGeometry(r, wSeg, hSeg));
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  }

  _capsule(r, len, mat, capSeg = 4, radSeg = 12) {
    const key = `cp_${r.toFixed(2)}_${len.toFixed(2)}_${capSeg}_${radSeg}`;
    const geo = this._getCachedGeo(key, () => new THREE.CapsuleGeometry(r, len, capSeg, radSeg));
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  }

  _torus(r, tube, mat, radSeg = 6, tubSeg = 16) {
    const key = `tr_${r.toFixed(2)}_${tube.toFixed(2)}_${radSeg}_${tubSeg}`;
    const geo = this._getCachedGeo(key, () => new THREE.TorusGeometry(r, tube, radSeg, tubSeg));
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  }

  _tube(pts, radius, mat, tubSeg = 10, radSeg = 10) {
    const key = `tb_${radius.toFixed(2)}_${tubSeg}_${radSeg}_${pts.flat().map(v => v.toFixed(2)).join(',')}`;
    const geo = this._getCachedGeo(key, () => {
      const curve = new THREE.CatmullRomCurve3(pts.map(([px, py, pz]) => new THREE.Vector3(px, py, pz)));
      return new THREE.TubeGeometry(curve, tubSeg, radius, radSeg, false);
    });
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  }

  _mergeStaticMeshes(group, keepShadow = false, skipSet = null) {
    group.updateMatrixWorld(true);
    const byMat = new Map();
    const toRemove = [];
    const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const visit = (node) => {
      if (node !== group && node.isGroup) return; // preserve child subgroups (wheels, boom, beacons)
      if (node.isMesh && !node.isLight && (!skipSet || !skipSet.has(node)) && node.geometry && node.material && !Array.isArray(node.material)) {
        const mat = node.material;
        const key = mat.uuid + (node.castShadow ? '_S' : '_N');
        let bucket = byMat.get(key);
        if (!bucket) { bucket = { mat, cast: node.castShadow, items: [] }; byMat.set(key, bucket); }
        bucket.items.push(node);
      }
    };
    for (const child of group.children) visit(child);
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    const nMat = new THREE.Matrix3();
    const localMat = new THREE.Matrix4();
    for (const bucket of byMat.values()) {
      if (bucket.items.length < 2) continue;
      let totalVerts = 0;
      for (const mesh of bucket.items) {
        const g = mesh.geometry;
        totalVerts += g.index ? g.index.count : g.attributes.position.count;
      }
      const posArr = new Float32Array(totalVerts * 3);
      const normArr = new Float32Array(totalVerts * 3);
      const uvArr = new Float32Array(totalVerts * 2);
      let offset = 0;
      for (const mesh of bucket.items) {
        localMat.multiplyMatrices(inv, mesh.matrixWorld);
        nMat.getNormalMatrix(localMat);
        const g = mesh.geometry;
        const pAttr = g.attributes.position;
        const nAttr = g.attributes.normal;
        const uAttr = g.attributes.uv;
        const idx = g.index;
        const count = idx ? idx.count : pAttr.count;
        for (let k = 0; k < count; k++) {
          const vi = idx ? idx.getX(k) : k;
          v.fromBufferAttribute(pAttr, vi).applyMatrix4(localMat);
          nAttr ? n.fromBufferAttribute(nAttr, vi).applyMatrix3(nMat).normalize() : n.set(0, 1, 0);
          posArr[offset * 3] = v.x; posArr[offset * 3 + 1] = v.y; posArr[offset * 3 + 2] = v.z;
          normArr[offset * 3] = n.x; normArr[offset * 3 + 1] = n.y; normArr[offset * 3 + 2] = n.z;
          if (uAttr) { uvArr[offset * 2] = uAttr.getX(vi); uvArr[offset * 2 + 1] = uAttr.getY(vi); }
          offset++;
        }
        toRemove.push(mesh);
      }
      const mergedGeo = new THREE.BufferGeometry();
      mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
      mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      const mergedMesh = new THREE.Mesh(mergedGeo, bucket.mat);
      mergedMesh.castShadow = keepShadow && bucket.cast;
      mergedMesh.receiveShadow = true;
      group.add(mergedMesh);
    }
    for (const m of toRemove) group.remove(m);
  }

  _buildEnvironment() {
    const env = new THREE.Group();
    env.name = 'envgroup';
    this.scene.add(env);
    this.envGroup = env;
    this.scrollingProps = [];
    this.gantryBeacons = [];
    this._instScrollGroups = [];

    const groundGeo = this._getCachedGeo('env_ground', () => new THREE.BoxGeometry(240, 0.5, 240));
    const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ color: 0x1a1e26, roughness: 1 }));
    ground.position.set(0, -0.26, -30);
    env.add(ground);

    this.roadTex = makeRoadTexture();
    const roadMat = new THREE.MeshStandardMaterial({ map: this.roadTex, roughness: 0.88, metalness: 0.08 });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(28, 190), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.02, -32);
    road.receiveShadow = true;
    env.add(road);

    // Industrial hazard shoulders & concrete jersey barriers — INSTANCED (5 draw calls total)
    const chevronMat = new THREE.MeshStandardMaterial({ map: makeChevronTexture(), roughness: 0.8 });
    const barrierSlots = [];
    for (const side of [-1, 1]) {
      for (let z = -76; z <= 26; z += 10) barrierSlots.push({ side, z });
    }
    const bCount = barrierSlots.length;
    const barrierGeo = this._getCachedGeo('inst_barrier', () => buildRoundedBoxGeometry(0.9, 1.05, 5.5, 0.12, 1));
    const stripeGeo = this._getCachedGeo('inst_stripe', () => new THREE.BoxGeometry(0.14, 0.72, 4.8));
    const postGeo = this._getCachedGeo('inst_post', () => new THREE.BoxGeometry(0.25, 1.7, 0.25));
    const reflGeo = this._getCachedGeo('inst_refl', () => new THREE.BoxGeometry(0.3, 0.26, 0.3));
    const instBarriers = new THREE.InstancedMesh(barrierGeo, this.M.concrete, bCount);
    const instStripes = new THREE.InstancedMesh(stripeGeo, chevronMat, bCount);
    const instPosts = new THREE.InstancedMesh(postGeo, this.M.steel, bCount);
    const instReflL = new THREE.InstancedMesh(reflGeo, this.M.redHi, bCount / 2);
    const instReflR = new THREE.InstancedMesh(reflGeo, this.M.amberGlow, bCount / 2);
    instBarriers.receiveShadow = true;
    const dummy = this._instDummy;
    dummy.rotation.set(0, 0, 0);
    let idxL = 0, idxR = 0;
    barrierSlots.forEach((slot, i) => {
      dummy.position.set(slot.side * 13.6, 0.52, slot.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      instBarriers.setMatrixAt(i, dummy.matrix);
      dummy.position.set(slot.side * 13.12, 0.58, slot.z);
      dummy.updateMatrix();
      instStripes.setMatrixAt(i, dummy.matrix);
      dummy.position.set(slot.side * 13.8, 0.85, slot.z - 2.5);
      dummy.updateMatrix();
      instPosts.setMatrixAt(i, dummy.matrix);
      dummy.position.set(slot.side * 13.8, 1.78, slot.z - 2.5);
      dummy.updateMatrix();
      if (slot.side === -1) instReflL.setMatrixAt(idxL++, dummy.matrix);
      else instReflR.setMatrixAt(idxR++, dummy.matrix);
    });
    instBarriers.instanceMatrix.needsUpdate = true;
    instStripes.instanceMatrix.needsUpdate = true;
    instPosts.instanceMatrix.needsUpdate = true;
    instReflL.instanceMatrix.needsUpdate = true;
    instReflR.instanceMatrix.needsUpdate = true;
    env.add(instBarriers, instStripes, instPosts, instReflL, instReflR);

    // Escort traffic cones along shoulders — INSTANCED & scrolling (3 draw calls)
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf15a0a, roughness: 0.38, metalness: 0.08, flatShading: false });
    const coneBaseGeo = this._getCachedGeo('cone_base', () => buildRoundedBoxGeometry(0.68, 0.16, 0.68, 0.05, 1));
    const coneTopGeo = this._getCachedGeo('cone_top', () => new THREE.CylinderGeometry(0.05, 0.27, 1.0, 8));
    const coneBandGeo = this._getCachedGeo('cone_band', () => new THREE.CylinderGeometry(0.14, 0.21, 0.24, 8));
    const conePositions = [];
    for (let z = -66; z <= 20; z += 22) {
      for (const side of [-1, 1]) conePositions.push({ x: side * 11.9, z });
    }
    const nCones = conePositions.length;
    const instConeBase = new THREE.InstancedMesh(coneBaseGeo, this.M.dark, nCones);
    const instConeTop = new THREE.InstancedMesh(coneTopGeo, coneMat, nCones);
    const instConeBand = new THREE.InstancedMesh(coneBandGeo, this.M.lampWarm, nCones);
    env.add(instConeBase, instConeTop, instConeBand);
    const coneGrp = {
      items: conePositions,
      speed: 4.2,
      wrapMax: 28,
      wrapSpan: 102,
      sync: (items) => {
        items.forEach((c, i) => {
          dummy.position.set(c.x, 0.08, c.z); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); instConeBase.setMatrixAt(i, dummy.matrix);
          dummy.position.set(c.x, 0.6, c.z); dummy.updateMatrix(); instConeTop.setMatrixAt(i, dummy.matrix);
          dummy.position.set(c.x, 0.66, c.z); dummy.updateMatrix(); instConeBand.setMatrixAt(i, dummy.matrix);
        });
        instConeBase.instanceMatrix.needsUpdate = true;
        instConeTop.instanceMatrix.needsUpdate = true;
        instConeBand.instanceMatrix.needsUpdate = true;
      }
    };
    coneGrp.sync(conePositions);
    this._instScrollGroups.push(coneGrp);

    // Towering Industrial Floodlight Masts — INSTANCED & scrolling (3 draw calls + 1 shared PointLight)
    const mastPoleGeo = this._getCachedGeo('mast_pole', () => new THREE.CylinderGeometry(0.2, 0.3, 11.6, 8));
    const mastArmGeo = this._getCachedGeo('mast_arm', () => buildRoundedBoxGeometry(1.85, 0.42, 0.56, 0.1, 1));
    const mastLampGeo = this._getCachedGeo('mast_lamp', () => buildRoundedBoxGeometry(1.15, 0.42, 0.58, 0.12, 1));
    const mastSlots = [];
    for (let z = -68; z <= 16; z += 28) {
      for (const side of [-1, 1]) mastSlots.push({ side, z });
    }
    const nMasts = mastSlots.length;
    const instMastPole = new THREE.InstancedMesh(mastPoleGeo, this.M.steelDark, nMasts);
    const instMastArm = new THREE.InstancedMesh(mastArmGeo, this.M.steel, nMasts);
    const instMastLamp = new THREE.InstancedMesh(mastLampGeo, this.M.lampWarm, nMasts);
    env.add(instMastPole, instMastArm, instMastLamp);
    const mastGrp = {
      items: mastSlots,
      speed: 4.2,
      wrapMax: 26,
      wrapSpan: 98,
      sync: (items) => {
        items.forEach((ms, i) => {
          dummy.position.set(ms.side * 16.2, 5.8, ms.z); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); instMastPole.setMatrixAt(i, dummy.matrix);
          dummy.position.set(ms.side * 15.5, 11.4, ms.z); dummy.updateMatrix(); instMastArm.setMatrixAt(i, dummy.matrix);
          dummy.position.set(ms.side * 15.02, 11.1, ms.z); dummy.updateMatrix(); instMastLamp.setMatrixAt(i, dummy.matrix);
        });
        instMastPole.instanceMatrix.needsUpdate = true;
        instMastArm.instanceMatrix.needsUpdate = true;
        instMastLamp.instanceMatrix.needsUpdate = true;
      }
    };
    mastGrp.sync(mastSlots);
    this._instScrollGroups.push(mastGrp);
    const roadFloodLight = new THREE.PointLight(0xffd8a4, 20, 42, 1.35);
    roadFloodLight.position.set(-12, 9.8, -4);
    env.add(roadFloodLight);

    // Industrial Shipping Containers on outer flanks — INSTANCED (4 draw calls)
    const contMats = [
      new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.72, metalness: 0.25, flatShading: false }),
      new THREE.MeshStandardMaterial({ color: 0x822220, roughness: 0.68, metalness: 0.22, flatShading: false }),
      new THREE.MeshStandardMaterial({ color: 0x2c3e50, roughness: 0.74, metalness: 0.25, flatShading: false })
    ];
    const tallContGeo = this._getCachedGeo('cont_tall', () => buildRoundedBoxGeometry(3.0, 4.8, 6.2, 0.16, 1));
    const lowContGeo = this._getCachedGeo('cont_low', () => buildRoundedBoxGeometry(3.0, 2.6, 6.2, 0.16, 1));
    const contBuckets = [[], [], []];
    for (let i = 0; i < 9; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const cx = side * (20.5 + (i % 3) * 2.2);
      const cz = -74 + i * 11.2;
      const tall = (i % 3 === 0);
      const h = tall ? 4.8 : 2.6;
      contBuckets[i % 3].push({ x: cx, h, z: cz, tall });
    }
    contBuckets.forEach((items, bi) => {
      const tallItems = items.filter(it => it.tall);
      const lowItems = items.filter(it => !it.tall);
      const list = [];
      if (tallItems.length > 0) {
        const im = new THREE.InstancedMesh(tallContGeo, contMats[bi], tallItems.length);
        env.add(im);
        list.push({ im, sub: tallItems });
      }
      if (lowItems.length > 0) {
        const im = new THREE.InstancedMesh(lowContGeo, contMats[bi], lowItems.length);
        env.add(im);
        list.push({ im, sub: lowItems });
      }
      const cGrp = {
        items,
        speed: 4.2,
        wrapMax: 28,
        wrapSpan: 104,
        sync: () => {
          for (const grp of list) {
            grp.sub.forEach((c, idx) => {
              dummy.position.set(c.x, c.h / 2, c.z);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              grp.im.setMatrixAt(idx, dummy.matrix);
            });
            grp.im.instanceMatrix.needsUpdate = true;
          }
        }
      };
      cGrp.sync();
      this._instScrollGroups.push(cGrp);
    });

    // Massive Industrial Gantry Cranes straddling the highway with ТРАЛЫЧ banners (smooth, lightweight)
    const bannerTex = makeTralychBannerTexture();
    const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.36, metalness: 0.15 });
    const bannerPlaneGeo = this._getCachedGeo('gantry_banner', () => new THREE.PlaneGeometry(12.2, 3.6));
    for (const gz of [-54, -22, 16]) {
      const gantry = new THREE.Group();
      const colL = this._cylRT(0.52, 0.68, 16.6, this.M.steelDark, 10); colL.position.set(-15.8, 8.3, 0);
      const colR = this._cylRT(0.52, 0.68, 16.6, this.M.steelDark, 10); colR.position.set(15.8, 8.3, 0);
      gantry.add(colL, colR);
      gantry.add(this._rbox(33.5, 1.45, 1.45, this.M.steel, 0, 16.0, 0, 0.22, false, 1));
      gantry.add(this._rbox(22, 0.58, 0.95, this.M.amber, 0, 14.4, 0, 0.14, false, 1));
      const sign = new THREE.Mesh(bannerPlaneGeo, bannerMat);
      sign.position.set(0, 13.0, 0.78);
      gantry.add(sign);
      const beaconL = this._sphere(0.42, this.M.redHi, 10, 8); beaconL.position.set(-15.8, 17.15, 0);
      const beaconR = this._sphere(0.42, this.M.redHi, 10, 8); beaconR.position.set(15.8, 17.15, 0);
      gantry.add(beaconL, beaconR);
      this.gantryBeacons.push(beaconL, beaconR);
      gantry.position.set(0, 0, gz);
      env.add(gantry);
      this.scrollingProps.push({ obj: gantry, speed: 4.2 });
    }

    // Russian Highway Route Signs ("М-7 · КАРЬЕР → ОБЪЕКТ · ТРАЛЫЧ 120Т")
    const signTex = makeRouteSignTexture();
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.35 });
    const signPlaneGeo = this._getCachedGeo('route_sign_plane', () => new THREE.PlaneGeometry(5.2, 2.1));
    for (const [sx, sz] of [[-13.8, -18], [13.8, -40], [-13.8, 10]]) {
      const postG = new THREE.Group();
      const pL = this._cyl(0.16, 5.2, this.M.steel, 8); pL.position.set(-1.8, 2.6, 0);
      const pR = this._cyl(0.16, 5.2, this.M.steel, 8); pR.position.set(1.8, 2.6, 0);
      const board = new THREE.Mesh(signPlaneGeo, signMat);
      board.position.set(0, 4.5, 0.16);
      postG.add(pL, pR, board);
      postG.position.set(sx + (sx < 0 ? -3.5 : 3.5), 0, sz);
      env.add(postG);
      this.scrollingProps.push({ obj: postG, speed: 4.2 });
    }

    // Smooth rounded quarry hills — INSTANCED (1 draw call)
    const hillMat = new THREE.MeshStandardMaterial({ color: 0x1e232d, roughness: 0.94, flatShading: false });
    const hillGeo = this._getCachedGeo('quarry_hill', () => new THREE.ConeGeometry(1, 1, 10));
    const nHills = 12;
    const instHills = new THREE.InstancedMesh(hillGeo, hillMat, nHills);
    for (let i = 0; i < nHills; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      dummy.position.set(side * rand(30, 58), rand(4, 9), -82 + i * 9.5);
      dummy.scale.set(rand(12, 22), rand(10, 22), rand(12, 22));
      dummy.updateMatrix();
      instHills.setMatrixAt(i, dummy.matrix);
    }
    instHills.instanceMatrix.needsUpdate = true;
    env.add(instHills);

    // Distant industrial refinery stacks — INSTANCED (2 draw calls)
    const stackGeo = this._getCachedGeo('ref_stack', () => new THREE.CylinderGeometry(0.85, 1.15, 1, 10));
    const instStacks = new THREE.InstancedMesh(stackGeo, this.M.steelDark, 5);
    const beaconGeo = this._getCachedGeo('ref_beacon', () => new THREE.SphereGeometry(0.65, 8, 6));
    const instStackBeacons = new THREE.InstancedMesh(beaconGeo, this.M.redHi, 5);
    for (let i = 0; i < 5; i++) {
      const stX = (i - 2) * 16 + rand(-3, 3);
      const stH = rand(14, 22);
      dummy.position.set(stX, stH / 2, -92);
      dummy.scale.set(1, stH, 1);
      dummy.updateMatrix();
      instStacks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(stX, stH + 0.5, -92);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      instStackBeacons.setMatrixAt(i, dummy.matrix);
    }
    instStacks.instanceMatrix.needsUpdate = true;
    instStackBeacons.instanceMatrix.needsUpdate = true;
    env.add(instStacks, instStackBeacons);
  }

  _buildTralychRig() {
    this.truckGroup = new THREE.Group();
    this.truckGroup.name = 'truckgroup';
    this.truckWheels = [];
    this.truckBeacons = [];
    this.truckBeams = [];
    this.cargoMeshGroup = new THREE.Group();

    // -------- SMOOTH RED ТРАЛЫЧ TRACTOR CAB (facing -Z down highway) --------
    const tractor = new THREE.Group();
    // Smooth rounded crimson cab body (hero silhouette casts shadow)
    tractor.add(this._rbox(2.88, 2.1, 3.1, this.M.red, 0, 2.45, -2.1, 0.32, true, 3));
    // Sleek curved aerodynamic roof fairing
    tractor.add(this._rbox(2.76, 0.86, 2.2, this.M.redDark, 0, 3.74, -1.72, 0.34, false, 2));
    // Smooth panoramic curved windshield + rounded side windows
    tractor.add(this._rbox(2.58, 0.98, 0.34, this.M.glass, 0, 2.8, -3.5, 0.14, false, 1));
    tractor.add(this._rbox(0.24, 0.9, 1.56, this.M.glass, -1.4, 2.78, -2.1, 0.1, false, 1));
    tractor.add(this._rbox(0.24, 0.9, 1.56, this.M.glass, 1.4, 2.78, -2.1, 0.1, false, 1));
    // Rounded crimson mudguards/fenders over wheels
    for (const side of [-1, 1]) {
      tractor.add(this._rbox(0.58, 0.55, 1.95, this.M.redDark, side * 1.44, 1.24, -2.88, 0.22, false, 1));
      tractor.add(this._rbox(0.58, 0.55, 1.95, this.M.redDark, side * 1.44, 1.24, -0.2, 0.22, false, 1));
    }
    // Contoured heavy front bumper & smooth rounded radiator grille
    tractor.add(this._rbox(2.98, 0.68, 0.64, this.M.steelDark, 0, 1.05, -3.66, 0.22, false, 1));
    tractor.add(this._rbox(2.32, 1.04, 0.28, this.M.dark, 0, 1.88, -3.56, 0.12, false, 1));
    // Rounded chassis frame & smooth capsule side fuel tanks
    tractor.add(this._rbox(2.55, 0.72, 4.2, this.M.steelDark, 0, 1.05, -1.2, 0.16, false, 1));
    const tankL = this._capsule(0.36, 1.35, this.M.chrome, 4, 12); tankL.rotation.x = Math.PI / 2; tankL.position.set(-1.46, 1.12, -1.55);
    const tankR = this._capsule(0.36, 1.35, this.M.chrome, 4, 12); tankR.rotation.x = Math.PI / 2; tankR.position.set(1.46, 1.12, -1.55);
    tractor.add(tankL, tankR);
    // Curved chrome exhaust stacks
    for (const side of [-1, 1]) {
      const ex = this._tube([
        [side * 1.26, 1.25, -0.78],
        [side * 1.26, 2.55, -0.78],
        [side * 1.26, 3.65, -0.68]
      ], 0.15, this.M.chrome, 8, 10);
      tractor.add(ex);
    }
    // Smooth recessed rounded headlights with chrome bezels + volumetric beams
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff0cc, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false });
    const beamGeo = this._getCachedGeo('truck_beam_cone', () => new THREE.ConeGeometry(2.6, 15, 10, 1, true));
    for (const side of [-1, 1]) {
      const hlBezel = this._torus(0.22, 0.06, this.M.chrome, 6, 12);
      hlBezel.position.set(side * 1.04, 1.22, -3.86);
      const hlLens = this._sphere(0.22, this.M.lampWarm, 12, 8);
      hlLens.scale.set(1.1, 0.72, 0.55);
      hlLens.position.set(side * 1.04, 1.22, -3.84);
      tractor.add(hlBezel, hlLens);
      const cone = new THREE.Mesh(beamGeo, beamMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.set(side * 1.04, 0.85, -11.2);
      tractor.add(cone);
      this.truckBeams.push(cone);
    }
    // Warm headlight point light
    this.truckHeadlight = new THREE.PointLight(0xffe4b8, 30, 30, 1.35);
    this.truckHeadlight.position.set(0, 1.5, -5.2);
    tractor.add(this.truckHeadlight);

    // Smooth rounded amber roof beacons
    for (const side of [-1, 1]) {
      const base = this._cyl(0.22, 0.12, this.M.steelDark, 12);
      base.position.set(side * 0.96, 4.14, -1.58);
      const dome = this._sphere(0.22, this.M.amberGlow, 12, 8);
      dome.scale.set(1, 1.1, 1);
      dome.position.set(side * 0.96, 4.28, -1.58);
      tractor.add(base, dome);
      this.truckBeacons.push(dome);
    }
    this.beaconLight = new THREE.PointLight(0xf15a0a, 16, 18, 1.35);
    this.beaconLight.position.set(0, 4.35, -1.55);
    tractor.add(this.beaconLight);

    // Тралыч brand banner across roof fairing (rear-facing)
    const cabBannerMat = new THREE.MeshStandardMaterial({
      map: makeTralychBannerTexture('>>>ТРАЛЫЧ<<<', '120 ТОНН · МАРШРУТ РФ'),
      roughness: 0.32, metalness: 0.12
    });
    const cabBanner = new THREE.Mesh(this._getCachedGeo('cab_banner', () => new THREE.PlaneGeometry(2.45, 0.82)), cabBannerMat);
    cabBanner.position.set(0, 3.24, -0.56);
    tractor.add(cabBanner);

    // Smooth rounded wheels with 20-seg tire, contoured sidewall & alloy rims
    const addWheel = (parent, wx, wz, r = 0.66, w = 0.48) => {
      const wGrp = new THREE.Group();
      const tire = this._cylRT(r, r, w, this.M.tire, 20);
      tire.rotation.z = Math.PI / 2;
      const shoulder = this._torus(r * 0.84, r * 0.16, this.M.tire, 6, 16);
      shoulder.rotation.y = Math.PI / 2;
      const rim = this._cyl(r * 0.56, w + 0.05, this.M.chrome, 14);
      rim.rotation.z = Math.PI / 2;
      const hub = this._sphere(r * 0.24, this.M.steel, 10, 8);
      hub.position.x = wx >= 0 ? w * 0.52 : -w * 0.52;
      wGrp.add(tire, shoulder, rim, hub);
      wGrp.position.set(wx, r, wz);
      parent.add(wGrp);
      this.truckWheels.push(wGrp);
    };
    for (const wz of [-2.9, -0.2]) {
      addWheel(tractor, -1.44, wz);
      addWheel(tractor, 1.44, wz);
    }

    // -------- SMOOTH LOWBOY TRAILER + 120-TON EXCAVATOR CARGO --------
    const trailer = new THREE.Group();
    trailer.add(this._rbox(2.3, 0.58, 2.3, this.M.steel, 0, 1.65, 0.65, 0.18, false, 1));
    trailer.add(this._rbox(2.82, 0.38, 8.3, this.M.steelDark, 0, 1.18, 4.6, 0.12, false, 1));
    // Smooth crimson side rails
    trailer.add(this._rbox(0.22, 0.3, 8.1, this.M.red, -1.42, 1.34, 4.6, 0.08, false, 1));
    trailer.add(this._rbox(0.22, 0.3, 8.1, this.M.red, 1.42, 1.34, 4.6, 0.08, false, 1));
    // Rounded rear loading ramps
    const rampL = this._rbox(0.78, 0.22, 2.3, this.M.steel, -0.95, 0.96, 9.42, 0.08, false, 1);
    rampL.rotation.x = 0.28;
    const rampR = this._rbox(0.78, 0.22, 2.3, this.M.steel, 0.95, 0.96, 9.42, 0.08, false, 1);
    rampR.rotation.x = 0.28;
    trailer.add(rampL, rampR);

    const oversizeMat = new THREE.MeshStandardMaterial({
      map: makeChevronTexture('#f4f4f5', '#e53935'),
      roughness: 0.36
    });
    const rearBoard = new THREE.Mesh(this._getCachedGeo('rear_board', () => new THREE.PlaneGeometry(3.12, 0.46)), oversizeMat);
    rearBoard.position.set(0, 0.98, 8.92);
    trailer.add(rearBoard);
    for (const side of [-1, 1]) {
      const tl = this._rbox(0.54, 0.28, 0.22, this.M.redHi, side * 1.26, 1.24, 8.92, 0.1, false, 1);
      trailer.add(tl);
    }
    for (const wz of [6.6, 8.0]) {
      addWheel(trailer, -1.46, wz);
      addWheel(trailer, 1.46, wz);
    }

    // -------- SMOOTH 120-TON HEAVY TRACKED EXCAVATOR CARGO --------
    const excav = new THREE.Group();
    excav.position.set(0, 1.35, 4.9);
    for (const side of [-1, 1]) {
      excav.add(this._rbox(1.02, 1.08, 4.45, this.M.dark, side * 1.24, 0.54, 0, 0.24, false, 1));
      excav.add(this._rbox(0.76, 0.56, 3.9, this.M.steelDark, side * 1.24, 0.56, 0, 0.14, false, 1));
      for (const rz of [-1.4, 0, 1.4]) {
        const roller = this._cyl(0.28, 0.96, this.M.steel, 12);
        roller.rotation.z = Math.PI / 2;
        roller.position.set(side * 1.24, 0.54, rz);
        excav.add(roller);
      }
    }
    excav.add(this._rbox(3.02, 1.68, 3.7, this.M.amber, 0, 1.9, 0.22, 0.32, true, 2));
    excav.add(this._rbox(2.62, 1.22, 1.48, this.M.steelDark, 0, 2.02, 1.98, 0.26, false, 1));
    excav.add(this._rbox(1.48, 1.62, 1.85, this.M.amber, -0.78, 3.34, -0.58, 0.26, false, 2));
    excav.add(this._rbox(1.26, 1.14, 1.48, this.M.glass, -0.78, 3.4, -1.22, 0.2, false, 1));
    const excStripe = new THREE.Mesh(this._getCachedGeo('exc_stripe', () => new THREE.PlaneGeometry(2.68, 0.44)), oversizeMat);
    excStripe.position.set(0, 1.96, 2.74);
    excav.add(excStripe);
    const excBeaconBase = this._cyl(0.2, 0.1, this.M.steelDark, 12);
    excBeaconBase.position.set(-0.78, 4.22, -0.4);
    const excBeacon = this._sphere(0.22, this.M.amberGlow, 12, 8);
    excBeacon.position.set(-0.78, 4.38, -0.4);
    excav.add(excBeaconBase, excBeacon);
    this.truckBeacons.push(excBeacon);

    // Smooth curved articulated excavator boom arm, chrome hydraulic pistons, stick arm & contoured steel bucket
    const boomGrp = new THREE.Group();
    boomGrp.position.set(0.72, 2.55, -1.35);
    const boomCurve = this._tube([
      [0, 0, 0],
      [0.14, 1.25, -0.85],
      [0.22, 2.38, -1.95],
      [0.16, 2.55, -3.05]
    ], 0.34, this.M.amber, 8, 10);
    boomCurve.scale.set(1.15, 1, 0.85);
    boomGrp.add(boomCurve);
    const pistonBody = this._capsule(0.15, 1.4, this.M.steelDark, 4, 10);
    pistonBody.position.set(0.04, 1.05, -1.02);
    pistonBody.rotation.x = 0.72;
    const pistonRod = this._capsule(0.09, 1.3, this.M.chrome, 4, 10);
    pistonRod.position.set(0.12, 1.78, -2.02);
    pistonRod.rotation.x = 0.92;
    boomGrp.add(pistonBody, pistonRod);
    const stickArm = this._tube([
      [0.16, 2.55, -3.05],
      [0.12, 1.72, -3.82],
      [0.06, 0.72, -4.32]
    ], 0.26, this.M.amber, 6, 10);
    stickArm.scale.set(1.1, 1, 0.88);
    boomGrp.add(stickArm);
    for (const [jx, jy, jz] of [[0.16, 2.55, -3.05], [0.06, 0.72, -4.32]]) {
      const joint = this._sphere(0.36, this.M.steelDark, 12, 8);
      joint.position.set(jx, jy, jz);
      boomGrp.add(joint);
    }
    const bucketGrp = new THREE.Group();
    bucketGrp.position.set(0.06, 0.25, -4.45);
    bucketGrp.rotation.x = 0.35;
    const bShell = this._rbox(1.28, 0.96, 1.24, this.M.steel, 0, 0, 0, 0.24, false, 1);
    const bCavity = this._rbox(1.06, 0.72, 1.0, this.M.dark, 0, -0.08, 0.16, 0.18, false, 1);
    bucketGrp.add(bShell, bCavity);
    for (let t = -1; t <= 1; t++) {
      const tooth = this._cylRT(0.06, 0.02, 0.42, this.M.chrome, 8);
      tooth.rotation.x = Math.PI / 2;
      tooth.position.set(t * 0.36, -0.34, -0.66);
      bucketGrp.add(tooth);
    }
    boomGrp.add(bucketGrp);
    excav.add(boomGrp);

    excav.add(this._rbox(3.2, 0.24, 0.34, this.M.red, 0, 1.36, 3.45, 0.1, false, 1));
    excav.add(this._rbox(3.2, 0.24, 0.34, this.M.red, 0, 1.36, 6.1, 0.1, false, 1));
    // Batch static same-material meshes on tractor, trailer, and excavator to cut draw calls dramatically while preserving smooth geometry
    this._mergeStaticMeshes(tractor, true, new Set([...this.truckBeacons, ...this.truckBeams]));
    this._mergeStaticMeshes(trailer, false);
    this._mergeStaticMeshes(excav, true, new Set([excBeacon]));
    this._mergeStaticMeshes(boomGrp, false);
    this._mergeStaticMeshes(bucketGrp, false);
    this.cargoMeshGroup.add(excav);
    trailer.add(this.cargoMeshGroup);

    this.truckGroup.add(tractor, trailer);
    // Subtle Cargo Integrity Beacon Ring around lowboy deck (visible in-game, hidden in menu)
    this.cargoRingMat = new THREE.MeshBasicMaterial({ color: 0x2ecc71, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
    this.cargoRing = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.45, 24), this.cargoRingMat);
    this.cargoRing.rotation.x = -Math.PI / 2;
    this.cargoRing.position.set(0, 0.45, 4.8);
    this.cargoRing.visible = false;
    this.truckGroup.add(this.cargoRing);

    // Position rig cleanly in left-center lane at a clear three-quarter hero angle so BOTH smooth red Тралыч cab AND curved yellow 120t excavator read unmistakably!
    this.truckGroup.position.set(CONFIG.truckX, 0, CONFIG.truckZ);
    this.truckGroup.rotation.y = -0.64;
    this.rigLight.position.set(-1.2, 6.2, 4.6);
    this.scene.add(this.truckGroup);
  }

  _buildViewmodelWeapons() {
    this.weaponRig = new THREE.Group();
    this.camera.add(this.weaponRig);
    this.weaponRig.position.set(0.34, -0.28, -0.58);

    // Weapon 1: Стропальщик / Rivet Carbine — smooth beveled receiver, cylindrical 20-seg barrel, torus muzzle brake, glowing reflex sight
    this.wpnModel1 = new THREE.Group();
    this.wpnModel1.add(this._rbox(0.12, 0.14, 0.64, this.M.steelDark, 0, 0, -0.1, 0.04, false, 2));
    this.wpnModel1.add(this._rbox(0.135, 0.125, 0.34, this.M.red, 0, 0.01, -0.2, 0.045, false, 2));
    const topRail = this._rbox(0.055, 0.06, 0.58, this.M.chrome, 0, 0.035, -0.14, 0.02, false, 1);
    this.wpnModel1.add(topRail);
    const barrel1 = this._cyl(0.026, 0.44, this.M.steel, 20);
    barrel1.rotation.x = Math.PI / 2;
    barrel1.position.set(0, 0.03, -0.56);
    const muzzleBrake1 = this._torus(0.032, 0.012, this.M.chrome, 6, 16);
    muzzleBrake1.position.set(0, 0.03, -0.78);
    const mag1 = this._rbox(0.085, 0.22, 0.11, this.M.dark, 0, -0.15, -0.12, 0.03, false, 1);
    mag1.rotation.x = 0.16;
    const grip1 = this._capsule(0.036, 0.12, this.M.dark, 4, 10);
    grip1.rotation.x = -0.25;
    grip1.position.set(0, -0.13, 0.14);
    const sightFrame = this._torus(0.036, 0.01, this.M.amber, 6, 16);
    sightFrame.position.set(0, 0.11, -0.22);
    const sightDot = this._sphere(0.022, this.M.amberGlow, 10, 8);
    sightDot.position.set(0, 0.11, -0.22);
    this.wpnModel1.add(barrel1, muzzleBrake1, mag1, grip1, sightFrame, sightDot);
    this.muzzle1 = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.32),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0xff6b35, transparent: true, opacity: 0, depthWrite: false })
    );
    this.muzzle1.position.set(0, 0.03, -0.84);
    this.wpnModel1.add(this.muzzle1);

    // Weapon 2: Такелаж 120т / Heavy Slug Cannon — smooth twin heavy 20-seg barrels, rounded amber cowling & glowing cell core
    this.wpnModel2 = new THREE.Group();
    this.wpnModel2.visible = false;
    this.wpnModel2.add(this._rbox(0.23, 0.19, 0.68, this.M.dark, 0, 0, -0.12, 0.055, false, 2));
    this.wpnModel2.add(this._rbox(0.25, 0.13, 0.44, this.M.amber, 0, 0.02, -0.22, 0.05, false, 2));
    for (const side of [-1, 1]) {
      const hb = this._cyl(0.036, 0.64, this.M.steel, 20);
      hb.rotation.x = Math.PI / 2;
      hb.position.set(side * 0.068, 0.02, -0.56);
      const collar = this._torus(0.04, 0.014, this.M.chrome, 6, 16);
      collar.position.set(side * 0.068, 0.02, -0.88);
      this.wpnModel2.add(hb, collar);
    }
    this.wpnModel2.add(this._rbox(0.15, 0.065, 0.24, this.M.redHi, 0, 0.12, -0.22, 0.025, false, 1));
    const cellCore = this._capsule(0.06, 0.14, this.M.red, 4, 10);
    cellCore.rotation.x = Math.PI / 2;
    cellCore.position.set(0, -0.14, -0.22);
    this.wpnModel2.add(cellCore);
    this.muzzle2 = new THREE.Mesh(
      new THREE.PlaneGeometry(0.56, 0.56),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0xffd166, transparent: true, opacity: 0, depthWrite: false })
    );
    this.muzzle2.position.set(0, 0.02, -0.96);
    this.wpnModel2.add(this.muzzle2);

    this._mergeStaticMeshes(this.wpnModel1, false);
    this._mergeStaticMeshes(this.wpnModel2, false);
    this.weaponRig.add(this.wpnModel1, this.wpnModel2);
    this.weaponRig.visible = false;
  }

  // ==================== UI & TRANSLATIONS ====================
  _bindUI() {
    const on = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', (e) => { e.preventDefault(); this.sound.unlock(); this.sound.playUiClick(); fn(e); });
    };

    on('btn-lang-ru', () => this._setLanguage('ru'));
    on('btn-lang-en', () => this._setLanguage('en'));
    on('hud-btn-lang', () => this._setLanguage(this.lang === 'ru' ? 'en' : 'ru'));
    on('pause-btn-lang', () => this._setLanguage(this.lang === 'ru' ? 'en' : 'ru'));
    on('go-btn-lang', () => this._setLanguage(this.lang === 'ru' ? 'en' : 'ru'));

    on('btn-menu-mute', () => this._toggleMute());
    on('hud-btn-mute', () => this._toggleMute());
    on('btn-pause-mute', () => this._toggleMute());
    on('hud-btn-crt', () => this.toggleRetroCRT());
    on('touch-btn-crt', () => this.toggleRetroCRT());
    on('btn-mode-3d', () => this.setSelectedVersion('3d'));
    on('btn-mode-2d', () => this.setSelectedVersion('2d'));
    on('btn-fallback-2d', () => {
      document.getElementById('webgl-fallback')?.classList.remove('show');
      this.setSelectedVersion('2d');
      this.startGame('solo', '2d');
    });

    on('btn-play-solo', () => {
      const cs = this._saveCallsign(document.getElementById('input-callsign')?.value);
      this.net.callsign = cs;
      this.startGame('solo', this.selectedVersion);
    });
    on('btn-start-online', () => {
      const cs = this._saveCallsign(document.getElementById('input-callsign')?.value);
      this.net.callsign = cs;
      if (this.selectedVersion === '2d') {
        this.setSelectedVersion('3d');
        this.showToast(t('onlineRequires3d'));
      }
      this.startGame('online', '3d');
    });

    const ensureOnlineSwitchesTo3D = () => {
      if (this.selectedVersion === '2d') {
        this.setSelectedVersion('3d');
        this.showToast(t('onlineRequires3d'));
      }
    };
    on('btn-create-room', async () => {
      ensureOnlineSwitchesTo3D();
      const cs = this._saveCallsign(document.getElementById('input-callsign')?.value);
      const res = await this.net.createRoom(cs);
      if (!res.ok) this.showToast(t(res.error === 'p2p_timeout' || res.error === 'p2p_unavailable' ? 'roomP2PFallback' : 'roomNotFound'));
    });
    on('btn-join-room', async () => {
      ensureOnlineSwitchesTo3D();
      const code = (document.getElementById('input-room-code')?.value || '').trim();
      const cs = this._saveCallsign(document.getElementById('input-callsign')?.value);
      const res = await this.net.joinRoom(code, cs);
      if (!res.ok) this.showToast(t('roomNotFound'));
    });
    on('btn-copy-invite', async () => {
      const url = this.net.getInviteUrl();
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        this.showToast(t('copied'));
      } catch (_) {
        window.prompt(t('copyInvite'), url);
      }
    });
    on('btn-leave-room', () => this.net.leaveRoom());

    on('btn-open-leaderboard', () => this.openLeaderboardModal());
    on('btn-lb-refresh', () => this.refreshLeaderboardModal());
    on('btn-close-lb', () => document.getElementById('modal-leaderboard')?.classList.add('hidden'));
    on('btn-open-briefing', () => document.getElementById('modal-briefing')?.classList.remove('hidden'));
    on('btn-close-briefing', () => document.getElementById('modal-briefing')?.classList.add('hidden'));

    on('hud-btn-pause', () => this.togglePause());
    on('btn-pause-resume', () => this.resumeGame());
    on('btn-pause-restart', () => this.startGame(this.runMode, this.activeVersion));
    on('btn-pause-quit', () => this.quitToMenu());

    on('btn-go-retry', () => this.startGame(this.runMode, this.activeVersion));
    on('btn-go-menu', () => this.quitToMenu());
    on('btn-go-lb', () => this.openLeaderboardModal());
    on('btn-submit-score', () => this._submitCurrentScore());

    on('wpn-btn-1', () => this.setWeapon(1));
    on('wpn-btn-2', () => this.setWeapon(2));

    // Desktop keyboard & mouse (C1: edge-free upward pitch & drag-aim support!)
    window.addEventListener('keydown', (e) => this._onKeyDown(e));
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      this.retro2d.keys.delete(e.code);
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.state === 'playing') e.preventDefault();
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.state !== 'playing' || this.activeVersion !== '3d') return;
      this.sound.unlock();
      if (e.button === 0) {
        this.mouseDown = true;
        if (!this.pointerLocked && !this._isTouchDevice()) {
          this._tryRequestPointerLock();
        }
      } else if (e.button === 2) {
        this.mouseRightDown = true;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (!e || e.button === undefined || e.button === 0) this.mouseDown = false;
      if (!e || e.button === undefined || e.button === 2) this.mouseRightDown = false;
    });

    window.addEventListener('mousemove', (e) => {
      this.mouseClient.x = e.clientX;
      this.mouseClient.y = e.clientY;
      if (this.state !== 'playing' || this.activeVersion !== '3d' || this._isTouchDevice()) return;
      if (this.pointerLocked) {
        this._applyLookDelta((e.movementX || 0) * 1.25, (e.movementY || 0) * 1.25, 0.0032);
      } else {
        // Graceful mouse-follow & drag-aim fallback when pointer lock is unavailable/blocked (Mac/iPad/Safari)
        if (this.lastMouse.x !== null) {
          const dx = clamp(e.clientX - this.lastMouse.x, -140, 140);
          const dy = clamp(e.clientY - this.lastMouse.y, -140, 140);
          const mult = (this.mouseDown || this.mouseRightDown) ? 1.75 : 1.35;
          this._applyLookDelta(dx * mult, dy * mult, 0.0032);
        }
        this.lastMouse.x = e.clientX;
        this.lastMouse.y = e.clientY;
      }
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (this.pointerLocked) {
        this.hasLockedOnce = true;
        document.getElementById('lock-hint')?.classList.add('hidden');
      }
    });
    document.addEventListener('pointerlockerror', () => {
      this.pointerLocked = false;
    });

    // Mobile Touch Controls
    this._bindTouchControls();
  }

  _bindTouchControls() {
    const joyZone = document.getElementById('touch-joy-zone');
    const joyKnob = document.getElementById('touch-joy-knob');
    let joyId = null;
    let joyCenter = { x: 0, y: 0 };

    if (joyZone && joyKnob) {
      joyZone.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.sound.unlock();
        const touch = e.changedTouches[0];
        joyId = touch.identifier;
        const r = joyZone.getBoundingClientRect();
        joyCenter = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        this._updateJoy(touch.clientX, touch.clientY, joyKnob);
      }, { passive: false });

      joyZone.addEventListener('touchmove', (e) => {
        e.preventDefault();
        for (const touch of e.changedTouches) {
          if (touch.identifier === joyId) {
            this._updateJoy(touch.clientX, touch.clientY, joyKnob);
          }
        }
      }, { passive: false });

      const endJoy = (e) => {
        for (const touch of e.changedTouches) {
          if (touch.identifier === joyId) {
            joyId = null;
            this.touchMove = { x: 0, y: 0, active: false };
            joyKnob.style.transform = 'translate(0px, 0px)';
          }
        }
      };
      joyZone.addEventListener('touchend', endJoy, { passive: false });
      joyZone.addEventListener('touchcancel', endJoy, { passive: false });
    }

    // C1 FIX: Drag anywhere on 3D canvas with { passive: false } + e.preventDefault() so iOS Safari NEVER scrolls/rubber-bands!
    this.canvas.addEventListener('touchstart', (e) => {
      if (this.state !== 'playing' || this.activeVersion !== '3d') return;
      e.preventDefault();
      this.sound.unlock();
      if (this._isTouchDevice()) {
        document.getElementById('touch-controls')?.classList.add('active');
      }
      for (const touch of e.changedTouches) {
        if (this.touchLookId === null) {
          this.touchLookId = touch.identifier;
          this.touchLookLast = { x: touch.clientX, y: touch.clientY };
          break;
        }
      }
    }, { passive: false });

    this.canvas.addEventListener('touchmove', (e) => {
      if (this.state !== 'playing' || this.activeVersion !== '3d') return;
      e.preventDefault();
      for (const touch of e.changedTouches) {
        if (touch.identifier === this.touchLookId) {
          const dx = touch.clientX - this.touchLookLast.x;
          const dy = touch.clientY - this.touchLookLast.y;
          this.touchLookLast = { x: touch.clientX, y: touch.clientY };
          // Responsive touch look with vertical boost so dragging up smoothly reaches +83° (+1.45 rad)
          this._applyLookDelta(dx * 3.0, dy * 3.35, 0.0028);
          break;
        }
      }
    }, { passive: false });

    const endLook = (e) => {
      if (this.state === 'playing') e.preventDefault();
      for (const touch of e.changedTouches) {
        if (touch.identifier === this.touchLookId) this.touchLookId = null;
      }
    };
    this.canvas.addEventListener('touchend', endLook, { passive: false });
    this.canvas.addEventListener('touchcancel', endLook, { passive: false });

    // C1 FIX: Drag-to-aim on the FIRE button too (drag thumb up/sideways while firing!)
    const fireBtn = document.getElementById('touch-btn-fire');
    if (fireBtn) {
      fireBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.sound.unlock();
        const touch = e.changedTouches[0];
        this.touchFire = true;
        if (this.activeVersion === '2d') {
          this.retro2d.touchFire = true;
          if (touch) {
            this.retro2d.touchFireAim = {
              active: true, id: touch.identifier,
              startX: touch.clientX, startY: touch.clientY,
              dx: 0, dy: 0, dragged: false
            };
          }
          this.retro2d.fireWeapon();
        } else {
          if (touch) {
            this.touchFireAim = {
              active: true, id: touch.identifier,
              lastX: touch.clientX, lastY: touch.clientY,
              totalDx: 0, totalDy: 0
            };
          }
          this._fireWeapon();
        }
      }, { passive: false });

      fireBtn.addEventListener('touchmove', (e) => {
        e.preventDefault();
        e.stopPropagation();
        for (const touch of e.changedTouches) {
          if (this.activeVersion === '2d' && this.retro2d.touchFireAim.active && touch.identifier === this.retro2d.touchFireAim.id) {
            const dx = touch.clientX - this.retro2d.touchFireAim.startX;
            const dy = touch.clientY - this.retro2d.touchFireAim.startY;
            this.retro2d.touchFireAim.dx = dx;
            this.retro2d.touchFireAim.dy = dy;
            if (Math.hypot(dx, dy) > 8) {
              this.retro2d.touchFireAim.dragged = true;
              this.retro2d.aimOverride = null;
            }
          } else if (this.activeVersion === '3d' && this.touchFireAim.active && touch.identifier === this.touchFireAim.id) {
            const dx = touch.clientX - this.touchFireAim.lastX;
            const dy = touch.clientY - this.touchFireAim.lastY;
            this.touchFireAim.lastX = touch.clientX;
            this.touchFireAim.lastY = touch.clientY;
            this._applyLookDelta(dx * 3.2, dy * 3.6, 0.0028);
          }
        }
      }, { passive: false });

      const stopFire = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.touchFire = false;
        this.touchFireAim.active = false;
        this.retro2d.touchFire = false;
        this.retro2d.touchFireAim.active = false;
        this.retro2d.touchFireAim.dragged = false;
      };
      fireBtn.addEventListener('touchend', stopFire, { passive: false });
      fireBtn.addEventListener('touchcancel', stopFire, { passive: false });
    }

    document.getElementById('touch-btn-wpn')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.setWeapon(this.weaponId === 1 ? 2 : 1);
    });
    document.getElementById('touch-btn-reload')?.addEventListener('click', (e) => {
      e.preventDefault();
      if (this.activeVersion === '2d') this.retro2d._startReload();
      else this._startReload();
    });
    document.getElementById('touch-btn-escort')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.triggerEscortStrike();
    });
  }

  _updateJoy(cx, cy, knob) {
    const r = knob.parentElement.getBoundingClientRect();
    const centerX = r.left + r.width / 2;
    const centerY = r.top + r.height / 2;
    const maxR = r.width * 0.36;
    let dx = cx - centerX;
    let dy = cy - centerY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) { dx = (dx / dist) * maxR; dy = (dy / dist) * maxR; }
    knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    const jx = clamp(dx / maxR, -1, 1);
    const jy = clamp(dy / maxR, -1, 1);
    this.touchMove.x = jx;
    this.touchMove.y = jy;
    this.touchMove.active = true;
    this.retro2d.touchMove.x = jx;
    this.retro2d.touchMove.y = jy;
    this.retro2d.touchMove.active = true;
  }

  _isTouchDevice() {
    return window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 820;
  }

  _tryRequestPointerLock() {
    try {
      if (this.canvas && this.canvas.requestPointerLock) {
        const p = this.canvas.requestPointerLock();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch (_) {}
  }

  _applyLookDelta(dx, dy, sens = 0.0030) {
    this.player.yaw -= dx * sens;
    this.player.pitch = clamp(this.player.pitch - dy * sens, CONFIG.maxPitchDown, CONFIG.maxPitchUp);
  }

  _onKeyDown(e) {
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    this.keys.add(e.code);
    if (this.activeVersion === '2d' && this.state === 'playing') {
      this.retro2d.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    }
    if (e.code === 'Digit1') this.setWeapon(1);
    else if (e.code === 'Digit2') this.setWeapon(2);
    else if (e.code === 'KeyQ' && this.state === 'playing') this.setWeapon(this.weaponId === 1 ? 2 : 1);
    else if (e.code === 'KeyR' && this.state === 'playing') {
      if (this.activeVersion === '2d') this.retro2d._startReload();
      else this._startReload();
    } else if ((e.code === 'KeyE' || (e.code === 'KeyK' && this.activeVersion === '2d')) && this.state === 'playing') {
      this.triggerEscortStrike();
    } else if (e.code === 'KeyC' && (this.state === 'playing' || this.state === 'paused')) {
      this.toggleRetroCRT();
    } else if (e.code === 'KeyM') this._toggleMute();
    else if ((e.code === 'KeyP' || e.code === 'Escape') && (this.state === 'playing' || this.state === 'paused')) {
      if (e.code === 'KeyP' || this.pointerLocked || this.activeVersion === '2d') {
        this.togglePause();
      }
    }
  }

  _setLanguage(lang) {
    setLang(lang);
    this.lang = lang;
    this.retro2d.lang = lang;
    this._applyLanguage();
  }

  setSelectedVersion(ver) {
    const clean = ver === '2d' ? '2d' : '3d';
    this.selectedVersion = clean;
    if (clean === '2d') {
      document.getElementById('webgl-fallback')?.classList.remove('show');
    }
    this._updateVersionSelectorUI();
  }

  _syncCrtVisibility() {
    // Strictly ONE CRT toggle per viewport, and ONLY in 2D Retro mode (3D WebGL never shows a CRT button!)
    const is2d = this.activeVersion === '2d' || this.selectedVersion === '2d';
    const isTouch = this._isTouchDevice();
    const hudCrt = document.getElementById('hud-btn-crt');
    const touchCrt = document.getElementById('touch-btn-crt');
    if (hudCrt) hudCrt.classList.toggle('hidden', !(is2d && !isTouch));
    if (touchCrt) touchCrt.classList.toggle('hidden', !(is2d && isTouch));
  }

  toggleRetroCRT() {
    const on = this.retro2d.toggleCRT();
    this.showToast(on ? `${t('crtOn')}` : `${t('crtOff')}`);
    this._syncCrtVisibility();
    return on;
  }

  _updateVersionSelectorUI() {
    const is2d = this.selectedVersion === '2d';
    const btn3d = document.getElementById('btn-mode-3d');
    const btn2d = document.getElementById('btn-mode-2d');
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

    if (btn3d) {
      btn3d.classList.toggle('active', !is2d);
      btn3d.setAttribute('aria-pressed', String(!is2d));
    }
    if (btn2d) {
      btn2d.classList.toggle('active', is2d);
      btn2d.setAttribute('aria-pressed', String(is2d));
    }

    setTxt('lbl-mode-select-title', t('modeSelectTitle'));
    setTxt('lbl-mode-3d-title', t('mode3dTitle'));
    setTxt('lbl-mode-3d-sub', t('mode3dSub'));
    setTxt('lbl-mode-2d-title', t('mode2dTitle'));
    setTxt('lbl-mode-2d-sub', t('mode2dSub'));

    setTxt('lbl-game-subtitle', is2d ? t('gameSubtitle2d') : t('gameSubtitle'));
    setTxt('lbl-game-desc', is2d ? t('gameDesc2d') : t('gameDesc'));
    setTxt('lbl-solo-title', is2d ? t('soloCardTitle2d') : t('soloCardTitle'));
    setTxt('lbl-solo-desc', is2d ? t('soloCardDesc2d') : t('soloCardDesc'));
    setTxt('btn-play-solo', is2d ? t('playSolo2d') : t('playSolo'));
    setTxt('solo-card-index', is2d ? '2D' : '01');

    const onlineCard = document.getElementById('online-mode-card');
    if (onlineCard) onlineCard.classList.toggle('dim-hint', is2d);
    this.retro2d._syncCrtButtons();
  }

  _applyLanguage() {
    document.documentElement.lang = this.lang;
    this.retro2d.lang = this.lang;
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setTxt('lbl-brand-sub', t('brandSub'));
    setTxt('lbl-brand-banner', this.lang === 'ru' ? 'СИЛА, КОТОРАЯ ПЕРЕВОЗИТ · МАРШРУТ РФ' : 'STRENGTH THAT HAULS · ROUTE RF');
    setTxt('lbl-game-subtitle', this.selectedVersion === '2d' ? t('gameSubtitle2d') : t('gameSubtitle'));
    setTxt('lbl-game-desc', this.selectedVersion === '2d' ? t('gameDesc2d') : t('gameDesc'));
    setTxt('spec-cap-lbl', this.lang === 'ru' ? 'ПРЕДЕЛ ГРУЗА' : 'MAX CARGO');
    setTxt('spec-route-lbl', this.lang === 'ru' ? 'ТРАССА · КАРЬЕР' : 'ROUTE · QUARRY');
    setTxt('spec-edi-lbl', this.lang === 'ru' ? 'ДОСТАВКА В ОБЪЕКТ' : 'SITE DELIVERY');
    setTxt('lbl-callsign', t('callsign'));
    setTxt('lbl-solo-title', this.selectedVersion === '2d' ? t('soloCardTitle2d') : t('soloCardTitle'));
    setTxt('lbl-solo-desc', this.selectedVersion === '2d' ? t('soloCardDesc2d') : t('soloCardDesc'));
    setTxt('btn-play-solo', this.selectedVersion === '2d' ? t('playSolo2d') : t('playSolo'));
    setTxt('lbl-online-title', t('onlineCardTitle'));
    setTxt('lbl-online-desc', t('onlineCardDesc'));
    setTxt('btn-create-room', t('createRoom'));
    setTxt('btn-join-room', t('joinRoom'));
    setTxt('lbl-room-your-code', t('roomYourCode'));
    setTxt('btn-copy-invite', t('copyInvite'));
    setTxt('btn-leave-room', t('leaveRoom'));
    setTxt('btn-start-online', t('startOnlineMatch'));
    setTxt('btn-open-leaderboard', t('openLeaderboard'));
    setTxt('btn-open-briefing', t('openBriefing'));
    setTxt('lbl-lb-title', t('leaderboardTitle'));
    setTxt('btn-lb-refresh', t('lbRefresh'));
    setTxt('lbl-briefing-title', t('briefingTitle'));
    setTxt('lbl-briefing-services', t('briefingServicesTitle'));
    setTxt('lbl-controls-title', t('controlsTitle'));
    setTxt('srv1-title', t('srv1Title'));
    setTxt('srv1-desc', t('srv1Desc'));
    setTxt('srv2-title', t('srv2Title'));
    setTxt('srv2-desc', t('srv2Desc'));
    setTxt('srv3-title', t('srv3Title'));
    setTxt('srv3-desc', t('srv3Desc'));
    setTxt('srv4-title', t('srv4Title'));
    setTxt('srv4-desc', t('srv4Desc'));
    setTxt('lbl-ctrl-desktop', t('ctrlDesktop'));
    setTxt('lbl-ctrl-mobile', t('ctrlMobile'));

    const fillList = (id, items) => {
      const ul = document.getElementById(id);
      if (!ul) return;
      ul.innerHTML = '';
      for (const s of items) {
        const li = document.createElement('li');
        li.textContent = s;
        ul.appendChild(li);
      }
    };
    fillList('list-ctrl-desktop', t('ctrlDesktopList'));
    fillList('list-ctrl-mobile', t('ctrlMobileList'));

    // HUD labels
    setTxt('hud-lbl-cargo', t('hudCargo'));
    setTxt('hud-lbl-hp', t('hudHealth'));
    setTxt('hud-lbl-armor', t('hudArmor'));
    setTxt('hud-lbl-wave', t('hudWave'));
    setTxt('hud-lbl-score', t('hudScore'));
    setTxt('hud-lbl-kills', t('lbColKills'));
    setTxt('hud-lbl-escort', t('hudEscort'));
    setTxt('hud-overdrive-pill', t('hudOverdriveActive'));
    setTxt('hud-w1-name', t('hudWeapon1'));
    setTxt('hud-w1-sub', t('hudWeapon1Sub'));
    setTxt('hud-w2-name', t('hudWeapon2'));
    setTxt('hud-w2-sub', t('hudWeapon2Sub'));
    setTxt('hud-btn-pause', t('hudPause'));
    setTxt('lock-hint', t('clickToLock'));

    // Pause & Game Over labels
    setTxt('lbl-pause-title', t('pauseTitle'));
    setTxt('btn-pause-resume', t('pauseResume'));
    setTxt('btn-pause-restart', t('pauseRestart'));
    setTxt('btn-pause-quit', t('pauseQuit'));
    setTxt('lbl-stat-score', t('statScore'));
    setTxt('lbl-stat-wave', t('statWave'));
    setTxt('lbl-stat-kills', t('statKills'));
    setTxt('lbl-stat-cargo', t('statCargo'));
    setTxt('btn-submit-score', t('submitScore'));
    setTxt('btn-go-retry', t('retryBtn'));
    setTxt('btn-go-lb', t('goLbBtn'));
    setTxt('btn-go-menu', t('toMenuBtn'));

    const cInp = document.getElementById('input-callsign');
    if (cInp) cInp.placeholder = t('callsignPlaceholder');
    const goInp = document.getElementById('go-callsign');
    if (goInp) goInp.placeholder = t('callsignPlaceholder');
    const rInp = document.getElementById('input-room-code');
    if (rInp) rInp.placeholder = t('roomCodePlaceholder');

    // Touch buttons
    setTxt('touch-btn-escort', this.lang === 'ru' ? 'ПРИКРЫТИЕ' : 'ESCORT');
    setTxt('touch-btn-fire', this.lang === 'ru' ? 'ОГОНЬ' : 'FIRE');

    // Lang buttons active state
    document.getElementById('btn-lang-ru')?.classList.toggle('active', this.lang === 'ru');
    document.getElementById('btn-lang-en')?.classList.toggle('active', this.lang === 'en');
    const nextLbl = this.lang === 'ru' ? 'EN' : 'RU';
    setTxt('hud-btn-lang', nextLbl);
    setTxt('pause-btn-lang', nextLbl);
    setTxt('go-btn-lang', nextLbl);

    // Retranslate dynamic secondary UI (S2 + C3): version selector, mode badges, CRT buttons, mute, online HUD badge, Game Over, open leaderboard
    this._updateVersionSelectorUI();
    this._updateModeBadges();
    this.retro2d._syncCrtButtons();
    this._updateMuteButtons();
    this._updateBackendChip();
    this._updateOnlineHudBadge();
    this._updateRoomStatusText();
    if (this.activeVersion === '2d' && this.retro2d && this.retro2d.active) {
      this.retro2d._emitHud();
    } else {
      this._updateEscortHud();
      this._updateWeaponHud();
      this._updateHud();
    }
    if (this.overdriveTimer > 0) {
      setTxt('hud-overdrive-pill', `${t('hudOverdriveActive')} · ${Math.ceil(this.overdriveTimer)}s`);
    }
    this._renderGameOverLabels();
    const lbModal = document.getElementById('modal-leaderboard');
    if (lbModal && !lbModal.classList.contains('hidden')) {
      this.refreshLeaderboardModal();
    }
  }

  _updateMuteButtons() {
    const icon = this.sound.muted ? '🔇' : '🔊';
    const el1 = document.getElementById('btn-menu-mute');
    const el2 = document.getElementById('hud-btn-mute');
    const el3 = document.getElementById('btn-pause-mute');
    if (el1) el1.textContent = icon;
    if (el2) el2.textContent = icon;
    if (el3) el3.textContent = `${icon} ${t('hudMute')}`;
  }

  _toggleMute() {
    this.sound.toggleMute();
    this._updateMuteButtons();
  }

  _updateBackendChip() {
    const el = document.getElementById('backend-status-chip');
    if (!el) return;
    if (this.net.backendMode === 'server') {
      el.textContent = t('serverDetected');
      el.className = 'status-chip server';
    } else {
      el.textContent = t('staticDetected');
      el.className = 'status-chip static';
    }
  }

  // ==================== ONLINE NETWORKING CALLBACKS ====================
  _handleNetStatus(status, detail) {
    this._updateBackendChip();
    this._updateRoomStatusText(status, detail);
  }

  _updateRoomStatusText(st = this.net.status, detail = this.net.statusDetail) {
    const box = document.getElementById('room-box');
    const line = document.getElementById('room-status-line');
    const codeEl = document.getElementById('room-code-display');
    if (!box || !line) return;

    const activeCode = this.roomCode || this.net.roomCode;
    if (activeCode) {
      this.roomCode = activeCode;
      box.classList.remove('hidden');
      if (codeEl) codeEl.textContent = activeCode;
    } else if (st === 'connecting' || st === 'error') {
      box.classList.remove('hidden');
      if (codeEl) codeEl.textContent = '-----';
    } else {
      box.classList.add('hidden');
    }

    line.className = 'room-status-line';
    if (st === 'connecting') {
      line.textContent = t('roomConnecting');
    } else if (st === 'connected') {
      line.classList.add('ok');
      const transLbl = this.net.transport === 'ws' ? t('roomStatusServer') : t('roomStatusP2P');
      const extra = detail ? ` · ${t(detail)}` : '';
      line.textContent = `${transLbl}${extra}`;
    } else if (st === 'error') {
      line.classList.add('err');
      line.textContent = t(detail || 'roomP2PFallback');
    } else {
      line.textContent = this.net.backendMode === 'server' ? t('roomStatusServer') : t('roomStatusOffline');
    }
  }

  _handleNetRoster(info) {
    this.roomCode = info.code || this.net.roomCode;
    this.roomRoster = info.players || [];
    const codeEl = document.getElementById('room-code-display');
    if (codeEl && this.roomCode) codeEl.textContent = this.roomCode;
    const box = document.getElementById('room-box');
    if (box && this.roomCode) box.classList.remove('hidden');
    const rosterEl = document.getElementById('room-roster');
    if (rosterEl) {
      rosterEl.innerHTML = '';
      if (this.roomRoster.length === 0) {
        const span = document.createElement('span');
        span.className = 'roster-chip';
        span.textContent = t('roomEmpty');
        rosterEl.appendChild(span);
      } else {
        for (const p of this.roomRoster) {
          const chip = document.createElement('span');
          chip.className = 'roster-chip' + (p.id === this.net.playerId ? ' me' : '');
          chip.textContent = `${p.callsign || 'ТРАЛЫЧ-01'}${p.id === this.net.playerId ? ' ★' : ''}`;
          rosterEl.appendChild(chip);
        }
      }
    }
    this._updateOnlineHudBadge();
    // Remove disconnected remote avatars
    const activeIds = new Set(this.roomRoster.map((p) => p.id));
    for (const [id, rp] of this.remotePlayers.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(rp.mesh);
        this.remotePlayers.delete(id);
      }
    }
  }

  _handlePeerNotice(kind, name) {
    this.showToast(`${t(kind === 'join' ? 'roomPeerJoined' : 'roomPeerLeft')}: ${name || ''}`);
  }

  _handleRemotePlayerState(p) {
    if (!this.scene || !p || !p.id || p.id === this.net.playerId) return;
    let rp = this.remotePlayers.get(p.id);
    if (!rp) {
      rp = this._createRemoteAvatarMesh(p.callsign || 'CO-OP');
      this.remotePlayers.set(p.id, rp);
      this.scene.add(rp.mesh);
      this._updateOnlineHudBadge();
    }
    rp.targetX = Number(p.x) || 0;
    rp.targetY = (Number(p.y) || 1.85) - 1.65;
    rp.targetZ = Number(p.z) || 10;
    rp.targetYaw = Number(p.yaw) || 0;
    rp.weapon = p.weapon || 1;
    rp.lastUpdate = performance.now();
  }

  _handleRemoteGameEvent(ev) {
    if (!ev || this.state !== 'playing') return;
    if (ev.kind === 'shot' && typeof ev.x === 'number') {
      this._spawnTracer(new THREE.Vector3(ev.x, ev.y, ev.z), new THREE.Vector3(ev.tx, ev.ty, ev.tz), 0x38bdf8);
    } else if (ev.kind === 'escort') {
      this._launchEscortVisual();
      this.showBanner(t('escortTriggered'), true, 1.8);
    } else if (ev.kind === 'wave_sync' && ev.wave && ev.wave > this.wave) {
      this.showBanner(`${t('hudWave')} ${ev.wave} · CO-OP`, true, 1.8);
    }
  }

  _createRemoteAvatarMesh(callsign) {
    const grp = new THREE.Group();
    // Smooth rounded crimson & cyan Тралыч escort operator silhouette (C2)
    const torso = this._capsule(0.42, 0.58, this.M.red, 4, 10);
    torso.position.set(0, 1.32, 0);
    const helmet = this._sphere(0.4, this.M.steelDark, 12, 8);
    helmet.position.set(0, 2.22, 0);
    const visor = this._rbox(0.72, 0.28, 0.56, this.M.cyanGlow, 0, 2.24, 0.06, 0.1, false, 1);
    const legL = this._capsule(0.16, 0.56, this.M.steelDark, 3, 8); legL.position.set(-0.24, 0.5, 0);
    const legR = this._capsule(0.16, 0.56, this.M.steelDark, 3, 8); legR.position.set(0.24, 0.5, 0);
    const gun = this._rbox(0.18, 0.2, 1.08, this.M.cyanGlow, 0.42, 1.42, -0.54, 0.05, false, 1);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1.05, 18),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    const tag = makeLabelSprite(callsign, '#38bdf8');
    tag.scale.set(2.6, 0.65, 1);
    tag.position.set(0, 3.05, 0);
    grp.add(torso, helmet, visor, legL, legR, gun, ring, tag);
    grp.position.set(2.2, 0, 8.5);
    return { mesh: grp, targetX: 2.2, targetY: 0, targetZ: 8.5, targetYaw: 0, lastUpdate: performance.now() };
  }

  _updateOnlineHudBadge() {
    const el = document.getElementById('hud-online-badge');
    if (!el) return;
    if (this.runMode === 'online' && this.roomCode) {
      el.style.display = 'flex';
      el.textContent = `${t('hudOnline')} ${this.roomCode} · ${this.roomRoster.length} ${t('hudPlayers')}`;
    } else {
      el.style.display = 'none';
    }
  }

  // ==================== LEADERBOARD MODAL ====================
  async openLeaderboardModal() {
    document.getElementById('modal-leaderboard')?.classList.remove('hidden');
    await this.refreshLeaderboardModal();
  }

  async refreshLeaderboardModal() {
    const badge = document.getElementById('lb-source-badge');
    const cont = document.getElementById('lb-content');
    if (!cont) return;
    cont.innerHTML = `<div class="lb-empty">...</div>`;
    const data = await this.net.fetchLeaderboard();
    if (badge) {
      badge.textContent = t(data.labelKey);
      badge.className = 'lb-source-badge' + (data.source === 'server' ? ' server' : '');
    }
    if (!data.entries || data.entries.length === 0) {
      cont.innerHTML = `<div class="lb-empty">${t('lbEmpty')}</div>`;
      return;
    }
    const rows = data.entries.map((e, idx) => {
      const verTag = e.version === '2d'
        ? `<span style="color:#fde68a;font-weight:700;">2D</span> · ${e.mode === 'online' ? 'ONLINE' : 'SOLO'}`
        : `<span style="color:#bae6fd;font-weight:700;">3D</span> · ${e.mode === 'online' ? 'ONLINE' : 'SOLO'}`;
      return `
      <tr>
        <td>${idx + 1}</td>
        <td>${this._esc(e.name)}</td>
        <td><strong>${Number(e.score || 0).toLocaleString()}</strong></td>
        <td>${Number(e.wave || 1)}</td>
        <td>${Number(e.kills || 0)}</td>
        <td>${Number(e.cargoPct ?? 100)}%</td>
        <td>${verTag}</td>
      </tr>
    `;
    }).join('');
    cont.innerHTML = `
      <table class="lb-table">
        <thead>
          <tr>
            <th>${t('lbColRank')}</th>
            <th>${t('lbColCallsign')}</th>
            <th>${t('lbColScore')}</th>
            <th>${t('lbColWave')}</th>
            <th>${t('lbColKills')}</th>
            <th>${t('lbColCargo')}</th>
            <th>${t('lbColMode')}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  _esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  async _submitCurrentScore() {
    if (this.scoreSubmitted) {
      this.showToast(t('scoreAlreadySaved'));
      return;
    }
    const name = this._saveCallsign(document.getElementById('go-callsign')?.value || this.callsign);
    this.net.callsign = name;
    const is2d = this.activeVersion === '2d';
    const cargoPct = is2d
      ? Math.round((this.retro2d.cargo.hp / this.retro2d.cargo.maxHp) * 100)
      : Math.round((this.cargo.hp / this.cargo.maxHp) * 100);
    const res = await this.net.submitScore({
      name,
      score: this.score,
      wave: this.wave,
      kills: this.kills,
      cargoPct,
      mode: is2d ? 'solo' : this.runMode,
      version: is2d ? '2d' : '3d',
      lang: this.lang
    });
    if (res.saved) {
      this.scoreSubmitted = true;
      this.showToast(`${t('scoreSubmitted')} (${t(res.source === 'server' ? 'lbServerLabel' : 'lbLocalLabel')})`);
    }
  }

  // ==================== GAME LIFECYCLE ====================
  startGame(mode = 'solo', version = null) {
    const targetVer = version === '2d' ? '2d' : (version === '3d' ? '3d' : (mode === 'online' ? '3d' : this.selectedVersion));
    this.sound.unlock();
    this.runMode = mode === 'online' && this.net.roomCode && targetVer === '3d' ? 'online' : 'solo';
    this.scoreSubmitted = false;
    this.lastEndOutcome = null;
    this.victoryTimer = 0;

    if (document.pointerLockElement) document.exitPointerLock();

    document.getElementById('menu-screen')?.classList.add('hidden');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    document.getElementById('gameover-overlay')?.classList.add('hidden');
    document.getElementById('hud')?.classList.remove('hidden');
    document.getElementById('hud-online-badge').style.display = 'none';
    document.getElementById('kill-feed')?.replaceChildren();
    for (const pop of this.popups) pop.el.remove();
    this.popups = [];

    if (targetVer === '2d') {
      // Launch Old-School 2D Retro Arcade (C3) — fully reset shared state & clear any leftover 3D entities
      if (this.webglReady) this._clearEntities();
      this.score = 0;
      this.kills = 0;
      this.combo = 0;
      this.comboTimer = 0;
      this.wave = 1;
      this.weaponId = 1;
      this.ammo = { 1: 30, 2: 8 };
      this.reloading = false;
      this.escortTimer = 0;
      this.overdriveTimer = 0;
      this.damageFlash = 0;
      this.shakeAmount = 0;
      this.fireTimer = 0;
      this.scoreSubmitted = false;
      this.lastEndOutcome = null;

      this.activeVersion = '2d';
      document.getElementById('webgl-fallback')?.classList.remove('show');
      this.canvas.classList.add('hidden');
      this.retroCanvas.classList.remove('hidden');
      document.getElementById('crosshair')?.classList.add('hidden');
      document.getElementById('lock-hint')?.classList.add('hidden');
      document.getElementById('hud-overdrive-pill')?.classList.remove('active');
      this._syncCrtVisibility();
      document.getElementById('touch-controls')?.classList.toggle('active', this._isTouchDevice());

      this.state = 'playing';
      this.retro2d.startRun(this.lang);
      this._updateModeBadges();
      return;
    }

    // Launch 3D WebGL Convoy Shooter (default & Online Rooms)
    if (!this.webglReady) {
      document.getElementById('menu-screen')?.classList.remove('hidden');
      return;
    }
    this.activeVersion = '3d';
    this.retro2d.stopAndHide();
    this.retroCanvas.classList.add('hidden');
    this.canvas.classList.remove('hidden');
    document.getElementById('hud-btn-crt')?.classList.add('hidden');
    document.getElementById('touch-btn-crt')?.classList.add('hidden');
    document.getElementById('hud-overdrive-pill')?.classList.remove('active');

    this._clearEntities();

    this.player.x = -0.4;
    this.player.y = 1.95;
    this.player.z = 15.6;
    this.player.yaw = 0.14;
    this.player.pitch = -0.04;
    this.player.hp = 100;
    this.player.armor = 50;

    this.cargo.hp = 100;
    this.cargo.hitFlash = 0;
    this.cargo.repairFlash = 0;
    if (this.cargoRing) this.cargoRing.visible = true;

    this.weaponId = 1;
    this.ammo = { 1: 30, 2: 8 };
    this.reloading = false;
    this.reloadTimer = 0;
    this.fireTimer = 0;
    this.overdriveTimer = 0;
    this.escortTimer = 0;

    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.totalRunSeconds = 0;
    this.damageFlash = 0;
    this.shakeAmount = 0;
    this.state = 'playing';
    document.getElementById('crosshair')?.classList.remove('hidden');
    document.getElementById('lock-hint')?.classList.toggle('hidden', this._isTouchDevice() || this.hasLockedOnce);
    document.getElementById('touch-controls')?.classList.toggle('active', this._isTouchDevice());

    this.weaponRig.visible = true;
    this._startWave(1);
    this._updateModeBadges();
    this._updateHud();
    this._updateOnlineHudBadge();
    if (!this._isTouchDevice()) this._tryRequestPointerLock();
  }

  togglePause() {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.mouseDown = false;
      this.touchFire = false;
      this.retro2d.keys.clear();
      if (this.activeVersion === '2d') this.retro2d.pause();
      if (document.pointerLockElement) document.exitPointerLock();
      document.getElementById('pause-overlay')?.classList.remove('hidden');
    } else if (this.state === 'paused') {
      this.resumeGame();
    }
  }

  resumeGame() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    document.getElementById('pause-overlay')?.classList.add('hidden');
    if (this.activeVersion === '2d') {
      this.retro2d.resume();
    } else if (!this._isTouchDevice()) {
      this._tryRequestPointerLock();
    }
  }

  quitToMenu() {
    this.state = 'menu';
    this.mouseDown = false;
    this.mouseRightDown = false;
    this.touchFire = false;
    this.touchFireAim.active = false;
    this.retro2d.keys.clear();
    if (document.pointerLockElement) document.exitPointerLock();

    this.retro2d.stopAndHide();
    this.retroCanvas.classList.add('hidden');
    this.canvas.classList.remove('hidden');

    if (this.webglReady) {
      this._clearEntities();
      if (this.weaponRig) this.weaponRig.visible = false;
      if (this.cargoRing) this.cargoRing.visible = false;
    }
    document.getElementById('hud')?.classList.add('hidden');
    document.getElementById('crosshair')?.classList.add('hidden');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    document.getElementById('gameover-overlay')?.classList.add('hidden');
    document.getElementById('touch-controls')?.classList.remove('active');
    document.getElementById('wave-banner')?.classList.remove('show');
    document.getElementById('lock-hint')?.classList.add('hidden');
    document.getElementById('hud-btn-crt')?.classList.add('hidden');
    document.getElementById('touch-btn-crt')?.classList.add('hidden');
    document.getElementById('hud-overdrive-pill')?.classList.remove('active');
    const df = document.getElementById('damage-flash');
    if (df) df.style.opacity = '0';
    document.getElementById('menu-screen')?.classList.remove('hidden');
    this._syncCrtVisibility();
    this._updateVersionSelectorUI();
  }

  _clearEntities() {
    for (const e of this.enemies) this.scene.remove(e.mesh);
    this.enemies = [];
    for (const p of this.projectiles) this.scene.remove(p.mesh);
    this.projectiles = [];
    for (const p of this.particles) this.scene.remove(p.mesh);
    this.particles = [];
    for (const pk of this.pickups) this.scene.remove(pk.mesh);
    this.pickups = [];
    for (const b of this.escortBeams) this.scene.remove(b.mesh);
    this.escortBeams = [];
    if (this.escortActiveVehicle) {
      this.scene.remove(this.escortActiveVehicle.mesh);
      this.escortActiveVehicle = null;
    }
    this.victoryTimer = 0;
    for (const pop of this.popups) pop.el.remove();
    this.popups = [];
    document.getElementById('kill-feed')?.replaceChildren();
  }

  // ==================== WAVES & ENEMIES ====================
  _sectorNameKey(wave) {
    if (wave <= 2) return 'hudSectorLoading';
    if (wave <= 5) return 'hudSectorRoute';
    return 'hudSectorOverdrive';
  }

  _startWave(n) {
    this.wave = n;
    this.waveState = 'active';
    this.enemySpawnQueue = [];
    const buggyCount = Math.min(3 + n * 2, 9);
    const droneCount = Math.min(1 + Math.floor(n * 1.2), 6);
    const heavyCount = n >= 2 ? Math.min(Math.floor(n / 2) + (n % 4 === 0 ? 1 : 0), 3) : 0;

    for (let i = 0; i < buggyCount; i++) this.enemySpawnQueue.push('buggy');
    for (let i = 0; i < droneCount; i++) this.enemySpawnQueue.push('drone');
    for (let i = 0; i < heavyCount; i++) this.enemySpawnQueue.push('heavy');
    // Shuffle spawn order slightly
    this.enemySpawnQueue.sort(() => Math.random() - 0.5);
    this.spawnTimer = 0.45;

    const isBoss = n % 3 === 0 && n >= 3;
    this.sound.playWaveAlert(isBoss);
    if (isBoss) {
      this.showBanner(t('waveBoss'), true, 2.6);
    } else {
      this.showBanner(t('waveStart', { n, sector: t(this._sectorNameKey(n)) }), false, 2.3);
    }

    // Resupply small armor & ammo between waves
    if (n > 1) {
      this.player.armor = Math.min(this.player.maxArmor, this.player.armor + 18);
      this.ammo[1] = CONFIG.weapons[1].mag;
      this.ammo[2] = CONFIG.weapons[2].mag;
    }

    // Drop an initial visible pickup on wave 1 & boss waves
    if (n === 1) {
      this._spawnPickup('overdrive', -6.2, 8);
      this._spawnPickup('repair', 6.2, 6);
    } else if (n % 2 === 0) {
      this._spawnPickup('repair', rand(-6, 6), rand(2, 10));
      this._spawnPickup('medkit', rand(-7, 7), rand(4, 11));
    }
  }

  _spawnEnemy(type, forcedX = null, forcedZ = null) {
    const grp = new THREE.Group();
    let radius = 1.35;
    let hp = 85;
    let speed = 5.2;
    let cargoDps = 5.5;
    let playerDmg = 9;
    let fireRate = 2.35;
    let scoreVal = 120;

    if (type === 'buggy') {
      // Fast Hijack Raider Buggy — sleek smooth rounded body, cockpit, bull-bar & tires
      grp.add(this._rbox(2.15, 0.88, 3.25, this.M.enemyArmor, 0, 0.96, 0, 0.28, false, 2));
      grp.add(this._rbox(1.7, 0.62, 1.48, this.M.redDark, 0, 1.56, 0.22, 0.24, false, 1));
      const ram = this._rbox(2.28, 0.4, 0.42, this.M.redHi, 0, 0.74, 1.62, 0.14, false, 1);
      const cabLight = this._rbox(1.52, 0.3, 0.26, this.M.enemyCore, 0, 1.05, 1.66, 0.1, false, 1);
      grp.add(ram, cabLight);
      const wheelGeo = this._getCachedGeo('buggy_wheel_f', () => new THREE.CylinderGeometry(0.54, 0.54, 0.44, 14));
      const wheelRGeo = this._getCachedGeo('buggy_wheel_r', () => new THREE.CylinderGeometry(0.56, 0.56, 0.46, 14));
      for (const [wg, wx, wy, wz] of [[wheelGeo, -1.2, 0.54, 1.02], [wheelGeo, 1.2, 0.54, 1.02], [wheelRGeo, -1.2, 0.56, -1.06], [wheelRGeo, 1.2, 0.56, -1.06]]) {
        const wm = new THREE.Mesh(wg, this.M.tire);
        wm.rotation.z = Math.PI / 2;
        wm.position.set(wx, wy, wz);
        grp.add(wm);
      }
      const barrel = this._cyl(0.14, 1.35, this.M.steel, 12); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 1.92, 0.56);
      const turretDome = this._sphere(0.32, this.M.steelDark, 12, 8); turretDome.position.set(0, 1.78, 0.1);
      grp.add(barrel, turretDome);
      hp = 75 + this.wave * 14;
      speed = 5.2 + this.wave * 0.35;
      cargoDps = 3.3 + this.wave * 0.85;
      playerDmg = 7.0 + this.wave * 1.2;
      fireRate = 2.6;
      scoreVal = 120;
      radius = 1.55;
    } else if (type === 'drone') {
      // Hovering Industrial Assault Drone — sleek smooth spherical chassis, glowing optic eye & ducted rotors
      const body = this._sphere(0.92, this.M.enemyArmor, 16, 12);
      body.scale.set(1.08, 0.86, 1.08);
      const collar = this._torus(0.88, 0.1, this.M.redHi, 6, 16);
      collar.rotation.x = Math.PI / 2;
      const eye = this._sphere(0.42, this.M.enemyCore, 14, 10);
      eye.position.set(0, 0, 0.72);
      grp.add(body, collar, eye);
      const rotors = [];
      for (const [rx, rz] of [[-1.18, -1.18], [1.18, -1.18], [-1.18, 1.18], [1.18, 1.18]]) {
        const arm = this._capsule(0.1, 0.9, this.M.steel, 3, 8);
        arm.rotation.z = Math.PI / 2;
        arm.rotation.y = Math.atan2(rz, rx);
        arm.position.set(rx * 0.68, 0.1, rz * 0.68);
        const ring = this._torus(0.44, 0.09, this.M.enemyOrange, 5, 12);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(rx, 0.25, rz);
        const hub = this._sphere(0.18, this.M.steelDark, 8, 6);
        hub.position.set(rx, 0.25, rz);
        grp.add(arm, ring, hub);
        rotors.push(ring);
      }
      grp.userData.rotors = rotors;
      hp = 58 + this.wave * 12;
      speed = 4.2 + this.wave * 0.25;
      cargoDps = 2.8 + this.wave * 0.8;
      playerDmg = 6.5 + this.wave * 1.1;
      fireRate = 2.2;
      scoreVal = 160;
      radius = 1.42;
    } else {
      // Heavy Armored Rogue Walker Bot — smooth beveled armor plates, spherical reactor core & twin cannons
      const legL = this._capsule(0.38, 0.95, this.M.steelDark, 4, 10); legL.position.set(-0.98, 0.82, 0);
      const legR = this._capsule(0.38, 0.95, this.M.steelDark, 4, 10); legR.position.set(0.98, 0.82, 0);
      const torso = this._rbox(2.62, 2.28, 1.82, this.M.enemyArmor, 0, 2.68, 0, 0.42, false, 2);
      const shoulderL = this._sphere(0.64, this.M.steelDark, 12, 8); shoulderL.position.set(-1.42, 3.2, 0);
      const shoulderR = this._sphere(0.64, this.M.steelDark, 12, 8); shoulderR.position.set(1.42, 3.2, 0);
      const coreRing = this._torus(0.66, 0.11, this.M.steel, 6, 14); coreRing.position.set(0, 2.75, 0.94);
      const core = this._sphere(0.54, this.M.enemyCore, 14, 10); core.position.set(0, 2.75, 0.96);
      const cannonL = this._capsule(0.24, 1.8, this.M.steel, 4, 10); cannonL.rotation.x = Math.PI / 2; cannonL.position.set(-1.62, 3.16, 0.72);
      const cannonR = this._capsule(0.24, 1.8, this.M.steel, 4, 10); cannonR.rotation.x = Math.PI / 2; cannonR.position.set(1.62, 3.16, 0.72);
      const beacon = this._sphere(0.34, this.M.enemyOrange, 10, 8); beacon.position.set(0, 4.02, 0);
      grp.add(legL, legR, torso, shoulderL, shoulderR, coreRing, core, cannonL, cannonR, beacon);
      hp = 260 + this.wave * 45;
      speed = 2.9 + this.wave * 0.16;
      cargoDps = 7.5 + this.wave * 1.4;
      playerDmg = 10.5 + this.wave * 1.15;
      fireRate = 2.85;
      scoreVal = 350;
      radius = 2.15;
    }

    if (this.runMode === 'online' && this.roomRoster.length > 1) {
      hp = Math.round(hp * (1 + (this.roomRoster.length - 1) * 0.3));
    }

    // Bright hostile glow halo & smooth spherical alert beacon
    const glowOrb = new THREE.Sprite(this._enemyGlowMat || (this._enemyGlowMat = new THREE.SpriteMaterial({ map: this.glowTex, color: 0xff3b30, transparent: true, opacity: 0.72, depthWrite: false })));
    glowOrb.scale.set(2.2, 2.2, 1);
    glowOrb.position.set(0, type === 'heavy' ? 2.7 : (type === 'drone' ? 0.2 : 1.3), 0.4);
    grp.add(glowOrb);
    const alertTop = this._sphere(0.32, this.M.enemyCore, 10, 8);
    alertTop.position.set(0, type === 'heavy' ? 4.72 : (type === 'drone' ? 1.45 : 2.55), 0);
    grp.add(alertTop);
    this._mergeStaticMeshes(grp, false);

    const x = forcedX !== null ? forcedX : (Math.random() < 0.50 ? rand(-7.5, -1.5) : rand(-1.0, 9.5));
    const z = forcedZ !== null ? forcedZ : rand(-46, -34);
    const baseY = type === 'drone' ? rand(3.2, 5.2) : 0;
    grp.position.set(x, baseY, z);
    grp.castShadow = false;
    this.scene.add(grp);

    let attackTarget;
    if (forcedX !== null && forcedZ !== null) {
      const dPlayer = Math.hypot(x - this.player.x, z - this.player.z);
      const dCargo = Math.hypot(x - CONFIG.truckX, z - (CONFIG.truckZ + 2.0));
      if (dPlayer < 8.5 && dPlayer <= dCargo) attackTarget = 'player';
      else if (dCargo < 9.5) attackTarget = 'cargo';
      else attackTarget = Math.random() < 0.50 ? 'cargo' : 'player';
    } else {
      attackTarget = Math.random() < 0.50 ? 'cargo' : 'player';
    }

    this.enemies.push({
      type,
      mesh: grp,
      hp,
      maxHp: hp,
      radius,
      speed,
      cargoDps,
      playerDmg,
      fireRate,
      scoreVal,
      x, y: baseY, z,
      baseY,
      phase: rand(0, Math.PI * 2),
      fireCooldown: rand(1.6, 2.8),
      ramCooldown: 0.6,
      laneOffset: rand(-1.5, 1.5),
      zOffset: rand(-1.8, 1.8),
      attackTarget,
      hitFlash: 0,
      dead: false
    });
  }

  // ==================== COMBAT, WEAPONS & ESCORT STRIKE ====================
  setWeapon(id) {
    if (id !== 1 && id !== 2) return;
    if (this.activeVersion === '2d') {
      if (this.retro2d.weaponId === id && this.state === 'playing') return;
      this.retro2d.setWeapon(id);
      this.weaponId = this.retro2d.weaponId === 2 ? 2 : 1;
      this.retro2d._emitHud();
      this._updateWeaponHud();
      return;
    }
    if (this.weaponId === id && this.state === 'playing') return;
    this.weaponId = id;
    this.reloading = false;
    this.reloadTimer = 0;
    if (this.wpnModel1 && this.wpnModel2) {
      this.wpnModel1.visible = id === 1;
      this.wpnModel2.visible = id === 2;
    }
    this.sound.playWeaponSwitch();
    this._updateWeaponHud();
  }

  _startReload() {
    if (this.state !== 'playing' || this.reloading) return;
    const w = CONFIG.weapons[this.weaponId];
    if (this.ammo[this.weaponId] >= w.mag) return;
    this.reloading = true;
    this.reloadTimer = w.reload;
    this.sound.playReload();
    this._updateWeaponHud();
  }

  _spawnCloseEnemy3D(type = 'drone', dist = 2.4, height = 4.1) {
    const yaw = this.player.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rawDist = Math.abs(Number(dist)) || 2.4;
    const safeDist = type === 'drone' ? clamp(rawDist, 1.8, 5.2) : clamp(rawDist, 2.2, 5.5);
    const ex = clamp(this.player.x + fx * safeDist, -CONFIG.corridorHalfWidth + 0.6, CONFIG.corridorHalfWidth - 0.6);
    const ez = clamp(this.player.z + fz * safeDist, CONFIG.zMin + 0.8, CONFIG.zMax - 0.8);
    this._spawnEnemy(type, ex, ez);
    const e = this.enemies[this.enemies.length - 1];
    if (e) {
      e.attackTarget = 'player';
      e.y = type === 'drone' ? clamp(Number.isFinite(Number(height)) ? Number(height) : 4.1, 1.8, 5.2) : 0;
      e.baseY = e.y;
      e.phase = 0;
      if (type === 'drone') e.mesh.scale.setScalar(0.92);
      e.mesh.position.set(e.x, e.y, e.z);
      e.mesh.updateMatrixWorld(true);
    }
    return e;
  }

  _raycastEnemyCapsule(origin, dir, maxDist = 140) {
    // C1 FIX: Multi-sphere vertical capsule raycast covering full enemy height (low ground buggy to high close drone & tall heavy walker!)
    let hitEnemy = null;
    let hitDist = maxDist;
    const isTouch = this._isTouchDevice();
    const aimAssistDot = isTouch ? 0.905 : 0.955; // generous upward close-range aim assist on touch + subtle magnetism on desktop

    for (const e of this.enemies) {
      if (e.dead) continue;
      const centers = [];
      if (e.type === 'drone') {
        centers.push(new THREE.Vector3(e.x, e.y, e.z));
        centers.push(new THREE.Vector3(e.x, e.y + 0.55, e.z));
        centers.push(new THREE.Vector3(e.x, e.y - 0.45, e.z));
      } else if (e.type === 'heavy') {
        centers.push(new THREE.Vector3(e.x, e.y + 0.8, e.z));
        centers.push(new THREE.Vector3(e.x, e.y + 2.1, e.z));
        centers.push(new THREE.Vector3(e.x, e.y + 3.3, e.z));
      } else {
        centers.push(new THREE.Vector3(e.x, e.y + 0.65, e.z));
        centers.push(new THREE.Vector3(e.x, e.y + 1.55, e.z));
      }

      // Direct swept ray vs vertical capsule spheres (supports point-blank / overhead attackers!)
      for (const c of centers) {
        const toE = c.clone().sub(origin);
        const proj = toE.dot(dir);
        if (proj < -0.25 || proj >= hitDist) continue;
        const clampedProj = Math.max(0, proj);
        const closest = origin.clone().addScaledVector(dir, clampedProj);
        const perp = closest.distanceTo(c);
        if (perp <= e.radius * 1.32) {
          hitDist = clampedProj;
          hitEnemy = { enemy: e, point: closest, crit: perp < e.radius * 0.48 };
        }
      }

      // Close-range & touch magnetism assist so firing up at close attackers lands crisply without frustration!
      if (!hitEnemy || hitEnemy.enemy === e) {
        const midY = e.type === 'heavy' ? e.y + 2.2 : (e.type === 'buggy' ? e.y + 1.15 : e.y);
        const mid = new THREE.Vector3(e.x, midY, e.z);
        const toMid = mid.clone().sub(origin);
        const dist = toMid.length();
        if (dist > 0.05 && dist < Math.min(hitDist, 20)) {
          const dot = toMid.clone().normalize().dot(dir);
          const coneBoost = dist < 4.4 ? (isTouch ? 0.72 : 0.85) : aimAssistDot;
          if (dot >= coneBoost) {
            const proj = Math.max(0, dist * dot);
            if (proj < hitDist) {
              hitDist = proj;
              hitEnemy = { enemy: e, point: mid, crit: dot > 0.992 };
            }
          }
        }
      }
    }
    return { hitEnemy, hitDist };
  }

  _fireWeapon() {
    if (this.state !== 'playing' || this.reloading) return;
    if (this.fireTimer > 0) return;
    const w = CONFIG.weapons[this.weaponId];
    if (this.ammo[this.weaponId] <= 0) {
      this._startReload();
      return;
    }

    const overdrive = this.overdriveTimer > 0;
    this.ammo[this.weaponId]--;
    this.fireTimer = w.fireRate * (overdrive ? 0.56 : 1);
    this.recoil = this.weaponId === 2 ? 0.22 : (overdrive ? 0.08 : 0.065);
    this.muzzleFlashTimer = 0.06;
    this.shakeAmount = Math.min(0.28, this.shakeAmount + (this.weaponId === 2 ? 0.12 : 0.028));

    if (this.weaponId === 1) this.sound.playCarbine(overdrive);
    else this.sound.playSlugCannon();

    // C1 FIX: Fire from camera origin with camera-aligned raycast & camera-local muzzle tracer (works cleanly looking straight UP!)
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    if (w.spread > 0) {
      dir.x += rand(-w.spread, w.spread);
      dir.y += rand(-w.spread, w.spread);
      dir.normalize();
    }

    const { hitEnemy, hitDist } = this._raycastEnemyCapsule(origin, dir, 140);
    const endPt = origin.clone().addScaledVector(dir, hitDist);
    const muzzleOffset = new THREE.Vector3(0.14, -0.14, -0.78).applyQuaternion(this.camera.quaternion);
    this._spawnTracer(origin.clone().add(muzzleOffset), endPt, this.weaponId === 2 ? 0xffb703 : 0xff5744);

    if (this.runMode === 'online' && this.roomCode) {
      this.net.sendGameEvent({
        kind: 'shot',
        x: origin.x, y: origin.y, z: origin.z,
        tx: endPt.x, ty: endPt.y, tz: endPt.z
      });
    }

    const dmg = Math.round(w.dmg * (overdrive ? 1.55 : 1));
    if (hitEnemy) {
      const isCrit = hitEnemy.crit;
      const finalDmg = Math.round(dmg * (isCrit ? 1.5 : 1));
      this._damageEnemy(hitEnemy.enemy, finalDmg, isCrit, false);
      this._spawnSparks(hitEnemy.point, isCrit ? 0xffd166 : 0xff784a, this.weaponId === 2 ? 16 : 9);
      if (w.splash > 0) {
        this._spawnShockwave(hitEnemy.point, 0xff6b35, w.splash);
        for (const other of this.enemies) {
          if (other.dead || other === hitEnemy.enemy) continue;
          const oy = other.type === 'heavy' ? other.y + 2.0 : (other.type === 'buggy' ? other.y + 1.0 : other.y);
          const d = Math.hypot(other.x - hitEnemy.point.x, oy - hitEnemy.point.y, other.z - hitEnemy.point.z);
          if (d <= w.splash) {
            this._damageEnemy(other, Math.round(dmg * 0.55), false, false);
          }
        }
      }
    } else if (this.weaponId === 2) {
      this._spawnShockwave(endPt, 0xf15a0a, 2.4);
    }

    this._updateWeaponHud();
  }

  triggerEscortStrike() {
    if (this.state !== 'playing' || this.escortTimer > 0) return false;
    if (this.activeVersion === '2d') {
      const ok = this.retro2d.triggerEscortStrike();
      this.escortTimer = this.retro2d.escortTimer;
      this.score = this.retro2d.score;
      this.kills = this.retro2d.kills;
      this._updateEscortHud();
      return ok;
    }
    this.escortTimer = CONFIG.escortCooldown;
    this.sound.playEscortStrike();
    this.shakeAmount = 0.45;
    this.showBanner(t('escortTriggered'), true, 2.0);
    this._launchEscortVisual();

    // Blast all active enemies along the highway corridor!
    let escortKills = 0;
    for (const e of this.enemies) {
      if (e.dead) continue;
      this._damageEnemy(e, 320 + this.wave * 25, false, true);
      escortKills++;
    }
    if (escortKills > 0) {
      this.score += escortKills * 75;
      this._spawnFloatingPopup(new THREE.Vector3(0, 3.5, -4), `${t('escortKill')} +${escortKills * 75}`, 'escort');
    }

    if (this.runMode === 'online' && this.roomCode) {
      this.net.sendGameEvent({ kind: 'escort' });
    }

    this._updateEscortHud();
    return true;
  }

  _launchEscortVisual() {
    // Smooth rounded crimson Тралыч Escort Vehicle rocketing down the corridor + smooth blast beam (C2)
    if (this.escortActiveVehicle) this.scene.remove(this.escortActiveVehicle.mesh);
    const rig = new THREE.Group();
    rig.add(this._rbox(2.92, 2.02, 5.4, this.M.red, 0, 1.62, 0, 0.42, false, 2));
    rig.add(this._rbox(2.55, 0.92, 2.05, this.M.glass, 0, 2.22, -1.75, 0.28, false, 1));
    const strobeL = this._sphere(0.3, this.M.redHi, 12, 8); strobeL.position.set(-1.0, 2.86, -0.4);
    const strobeR = this._sphere(0.3, this.M.redHi, 12, 8); strobeR.position.set(1.0, 2.86, -0.4);
    rig.add(strobeL, strobeR);
    const glow = new THREE.PointLight(0xff3b30, 48, 36, 1.4);
    glow.position.set(0, 2.6, 0);
    rig.add(glow);
    rig.position.set(0, 0, 24);
    this.scene.add(rig);
    this.escortActiveVehicle = { mesh: rig, z: 24 };

    // Smooth rounded crimson corridor blast beam
    const beamMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.45, 20, 10, 24),
      new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.68 })
    );
    beamMesh.rotation.x = Math.PI / 2;
    beamMesh.scale.set(22, 4.2, 1);
    beamMesh.position.set(0, 0.9, -18);
    this.scene.add(beamMesh);
    this.escortBeams.push({ mesh: beamMesh, life: 0.75, maxLife: 0.75 });
  }

  _damageEnemy(e, dmg, crit = false, byEscort = false) {
    if (e.dead) return;
    e.hp -= dmg;
    e.hitFlash = 0.12;
    this.hitMarkerTimer = 0.14;
    const hm = document.getElementById('hit-marker');
    if (hm) {
      hm.classList.add('show');
      hm.classList.toggle('crit', crit);
    }
    const ch = document.getElementById('crosshair');
    if (ch) {
      ch.classList.add(crit ? 'crit' : 'hit');
      setTimeout(() => ch.classList.remove('hit', 'crit'), 120);
    }
    if (!byEscort) this.sound.playHit(crit);

    if (e.hp <= 0) {
      e.dead = true;
      this._destroyEnemy(e, crit, byEscort);
    }
  }

  _destroyEnemy(e, crit, byEscort) {
    this.scene.remove(e.mesh);
    this.kills++;
    this.combo++;
    this.comboTimer = 4.5;
    const mult = 1 + Math.min(this.combo - 1, 8) * 0.15;
    const pts = Math.round(e.scoreVal * mult * (crit ? 1.35 : 1));
    this.score += pts;

    this.sound.playExplosion(e.type === 'heavy');
    this._spawnSparks(new THREE.Vector3(e.x, e.y + 1.4, e.z), e.type === 'drone' ? 0xff5744 : 0xf15a0a, e.type === 'heavy' ? 26 : 15);
    this._spawnShockwave(new THREE.Vector3(e.x, e.y + 0.8, e.z), 0xff5744, e.type === 'heavy' ? 5.0 : 2.8);
    this._spawnFloatingPopup(new THREE.Vector3(e.x, e.y + 2.2, e.z), `+${pts}${crit ? '!' : ''}`, crit ? 'crit' : '');
    this._addKillFeed(`${byEscort ? t('escortKill') : this.callsign} ✕ ${t(e.type === 'buggy' ? 'enemyBuggy' : e.type === 'drone' ? 'enemyDrone' : 'enemyHeavy')}`);

    // Chance to drop glowing Тралыч pickups!
    const roll = Math.random();
    if (roll < 0.22) this._spawnPickup('overdrive', e.x, clamp(e.z, -14, 13));
    else if (roll < 0.44) this._spawnPickup('repair', e.x, clamp(e.z, -14, 13));
    else if (roll < 0.62) this._spawnPickup('medkit', e.x, clamp(e.z, -14, 13));
  }

  // ==================== PICKUPS, VFX & DAMAGE ====================
  _spawnPickup(kind, x, z) {
    const grp = new THREE.Group();
    const color = kind === 'overdrive' ? 0xe53935 : (kind === 'repair' ? 0xf15a0a : 0x2ecc71);
    const mat = kind === 'overdrive' ? this.M.redHi : (kind === 'repair' ? this.M.amberGlow : this.M.greenGlow);
    // Smooth beveled glowing capsule core + glowing spherical halo + concentric floor rings (C2)
    const core = this._rbox(0.98, 0.98, 0.98, mat, 0, 0, 0, 0.24, false, 1);
    const halo = this._sphere(0.72, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.24, depthWrite: false }), 10, 8);
    const ring = new THREE.Mesh(
      this._getCachedGeo('pickup_ring', () => new THREE.RingGeometry(0.92, 1.24, 18)),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.82, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.85;
    grp.add(core, halo, ring);
    grp.position.set(clamp(x, -10.5, 10.5), 1.15, clamp(z, -18, 15));
    this.scene.add(grp);
    this.pickups.push({ kind, mesh: grp, cube: core, x: grp.position.x, y: 1.15, z: grp.position.z, life: 24 });
  }

  _collectPickup(pk) {
    this.sound.playPickup(pk.kind);
    if (pk.kind === 'overdrive') {
      this.overdriveTimer = 15;
      this.score += 100;
      this.showBanner(t('overdrivePickup'), true, 1.9);
    } else if (pk.kind === 'repair') {
      this.cargo.hp = Math.min(this.cargo.maxHp, this.cargo.hp + 30);
      this.player.armor = Math.min(this.player.maxArmor, this.player.armor + 25);
      this.cargo.repairFlash = 1.0;
      this.score += 100;
      this._spawnSparks(new THREE.Vector3(0, 3.2, CONFIG.truckZ + 2), 0x2ecc71, 18);
      this.showBanner(t('repairPickup'), true, 1.8);
    } else {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 35);
      this.score += 75;
      this.showBanner(t('medkitPickup'), false, 1.6);
    }
    this._updateHud();
  }

  _damagePlayer(dmg) {
    if (this.state !== 'playing') return;
    let rem = dmg;
    if (this.player.armor > 0) {
      const absorb = Math.min(this.player.armor, rem * 0.65);
      this.player.armor -= absorb;
      rem -= absorb;
    }
    this.player.hp = Math.max(0, this.player.hp - rem);
    this.damageFlash = 0.85;
    this.shakeAmount = Math.min(0.35, this.shakeAmount + 0.16);
    this.sound.playHurt();
    if (this.player.hp <= 0) {
      this._endGame(false, 'player');
    }
  }

  _damageCargo(dmg) {
    if (this.state !== 'playing') return;
    this.cargo.hp = Math.max(0, this.cargo.hp - dmg);
    this.cargo.hitFlash = 0.45;
    this.sound.playCargoHit();
    this._spawnSparks(new THREE.Vector3(CONFIG.truckX + rand(-1.1, 1.1), rand(1.6, 3.6), CONFIG.truckZ + rand(1, 6)), 0xff784a, 8);
    if (this.cargo.hp <= 35 && Math.random() < 0.35) {
      this.showBanner(t('killCargoAlert'), true, 1.3);
    }
    if (this.cargo.hp <= 0) {
      this._endGame(false, 'cargo');
    }
  }

  _renderGameOverLabels() {
    if (!this.lastEndOutcome) return;
    const { victory, reason, rankKey } = this.lastEndOutcome;
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt('lbl-go-title', t(victory ? 'gameOverWin' : 'gameOverLose'));
    setTxt('lbl-go-reason', t(reason === 'cargo' ? 'gameOverCargoLost' : (reason === 'player' ? 'gameOverPlayerLost' : 'gameOverWin')));
    setTxt('lbl-go-rank', t(rankKey));
    setTxt('lbl-go-mode', this.activeVersion === '2d' ? t('modeBadge2d') : t('modeBadge3d'));
    const modeRow = document.getElementById('go-mode-row');
    if (modeRow) modeRow.classList.toggle('retro', this.activeVersion === '2d');
    setTxt('btn-go-lb', t('goLbBtn'));
  }

  _endGameFromRetro(outcome) {
    this.state = 'gameover';
    this.mouseDown = false;
    this.touchFire = false;
    this.retro2d._emitHud();
    this.score = Math.max(0, safeInt(outcome?.score, 0));
    this.wave = Math.max(1, safeInt(outcome?.wave, 1));
    this.kills = Math.max(0, safeInt(outcome?.kills, 0));
    this.lastEndOutcome = {
      victory: Boolean(outcome?.victory),
      reason: outcome?.reason || 'player',
      rankKey: outcome?.rankKey || 'rankC',
      cargoPct: Math.max(0, Math.min(100, safeInt(outcome?.cargoPct, 0)))
    };
    document.getElementById('crosshair')?.classList.add('hidden');
    document.getElementById('touch-controls')?.classList.remove('active');
    document.getElementById('wave-banner')?.classList.remove('show');
    document.getElementById('damage-flash').style.opacity = '0';

    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    this._renderGameOverLabels();
    setTxt('go-score', this.score.toLocaleString());
    setTxt('go-wave', String(this.wave));
    setTxt('go-kills', String(this.kills));
    setTxt('go-cargo', `${this.lastEndOutcome.cargoPct}%`);
    const subBtn = document.getElementById('btn-submit-score');
    if (subBtn) {
      subBtn.disabled = false;
      subBtn.textContent = t('submitScore');
    }
    this._updateCallsignInputs();
    document.getElementById('gameover-overlay')?.classList.remove('hidden');
  }

  _flashHitMarker(crit = false) {
    this.hitMarkerTimer = 0.14;
    const hm = document.getElementById('hit-marker');
    if (hm) {
      hm.classList.add('show');
      hm.classList.toggle('crit', crit);
    }
  }

  _endGame(victory, reason) {
    this.state = 'gameover';
    this.mouseDown = false;
    this.touchFire = false;
    this.victoryTimer = 0;
    if (document.pointerLockElement) document.exitPointerLock();
    document.getElementById('crosshair')?.classList.add('hidden');
    document.getElementById('touch-controls')?.classList.remove('active');
    document.getElementById('lock-hint')?.classList.add('hidden');

    // Compute authentic Тралыч rank
    const cargoPct = Math.round((this.cargo.hp / this.cargo.maxHp) * 100);
    let rankKey = 'rankC';
    if (this.score >= 4500 || (victory && cargoPct >= 75)) rankKey = 'rankS';
    else if (this.score >= 2200 || (victory && cargoPct >= 60)) rankKey = 'rankA';
    else if (this.score >= 900) rankKey = 'rankB';

    this.lastEndOutcome = { victory: Boolean(victory), reason, rankKey, cargoPct };

    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    this._renderGameOverLabels();
    setTxt('go-score', this.score.toLocaleString());
    setTxt('go-wave', String(this.wave));
    setTxt('go-kills', String(this.kills));
    setTxt('go-cargo', `${cargoPct}%`);
    const subBtn = document.getElementById('btn-submit-score');
    if (subBtn) {
      subBtn.disabled = false;
      subBtn.textContent = t('submitScore');
    }
    this._updateCallsignInputs();
    document.getElementById('gameover-overlay')?.classList.remove('hidden');
  }

  _spawnTracer(from, to, color = 0xff5744) {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.particles.push({ mesh: line, life: 0.08, maxLife: 0.08, vel: null });
  }

  _spawnSparks(pos, color, count = 10) {
    const geo = this._getCachedGeo('spark_sphere', () => new THREE.SphereGeometry(0.075, 6, 4));
    const safeCount = Math.min(count, 10);
    for (let i = 0; i < safeCount; i++) {
      if (this.particles.length >= 55) {
        const oldest = this.particles.shift();
        if (oldest && oldest.mesh) this.scene.remove(oldest.mesh);
      }
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, depthWrite: false });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        life: rand(0.22, 0.48),
        maxLife: 0.48,
        vel: new THREE.Vector3(rand(-6, 6), rand(2, 8), rand(-6, 6))
      });
    }
  }

  _spawnShockwave(pos, color, maxScale = 3.0) {
    if (this.particles.length >= 55) {
      const oldest = this.particles.shift();
      if (oldest && oldest.mesh) this.scene.remove(oldest.mesh);
    }
    const geo = this._getCachedGeo('shock_ring', () => new THREE.RingGeometry(0.4, 0.72, 16));
    const ring = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.position.copy(pos);
    ring.rotation.x = -Math.PI / 2;
    this.scene.add(ring);
    this.particles.push({ mesh: ring, life: 0.3, maxLife: 0.3, shockwave: maxScale });
  }

  _spawnFloatingPopup(worldPos, text, cls = '') {
    const el = document.createElement('div');
    el.className = 'float-popup ' + cls;
    el.textContent = text;
    document.getElementById('popups-layer')?.appendChild(el);
    this.popups.push({ el, pos: worldPos.clone(), life: 0.95, maxLife: 0.95 });
  }

  _addKillFeed(text) {
    const feed = document.getElementById('kill-feed');
    if (!feed) return;
    const item = document.createElement('div');
    item.className = 'kill-item';
    item.textContent = text;
    feed.prepend(item);
    while (feed.children.length > 4) feed.lastChild.remove();
    setTimeout(() => item.remove(), 3400);
  }

  showBanner(text, amber = false, dur = 2.2) {
    const el = document.getElementById('wave-banner');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('amber', amber);
    el.classList.add('show');
    this.bannerTimer = dur;
  }

  showToast(text) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  // ==================== MAIN UPDATE & RENDER LOOP ====================
  _loop(now) {
    this._raf = requestAnimationFrame((ts) => this._loop(ts));
    const dt = Math.min(0.05, (now - this._lastTime) / 1000);
    this._lastTime = now;

    const tSec = now * 0.001;

    if (this.activeVersion === '2d') {
      if (this.state === 'playing') {
        this.totalRunSeconds += dt;
        this.retro2d.update(dt, tSec);
        if (this.bannerTimer > 0) {
          this.bannerTimer -= dt;
          if (this.bannerTimer <= 0) document.getElementById('wave-banner')?.classList.remove('show');
        }
        if (this.hitMarkerTimer > 0) {
          this.hitMarkerTimer -= dt;
          if (this.hitMarkerTimer <= 0) document.getElementById('hit-marker')?.classList.remove('show', 'crit');
        }
        this._drawRadar();
      } else if (this.state === 'menu') {
        this.retro2d.drawMenuPreview(tSec);
      }
      return;
    }

    if (!this.webglReady) return;

    // Always animate atmospheric world elements
    this._updateWorldAmbient(dt, tSec);

    if (this.state === 'menu') {
      // Attract-mode camera smoothly showcasing the smooth red Тралыч lowboy + yellow 120t excavator in a clear 3/4 hero view!
      const ang = 0.72 + Math.sin(tSec * 0.22) * 0.30;
      this.camera.position.set(1.6 + Math.sin(ang) * 8.2, 3.4 + Math.sin(tSec * 0.7) * 0.2, CONFIG.truckZ + 5.6 + Math.cos(ang) * 8.6);
      this.camera.lookAt(-4.2, 2.1, CONFIG.truckZ + 1.4);
    } else if (this.state === 'playing') {
      this._updateGameplay(dt, tSec);
    }

    // Always animate remote online avatars if present
    this._updateRemoteAvatars(dt);

    this.renderer.render(this.scene, this.camera);
  }

  _updateWorldAmbient(dt, tSec) {
    // Scroll road texture & roadside industrial props
    const scrollSpeed = this.state === 'paused' ? 0 : 1;
    this.roadTex.offset.y -= dt * 0.24 * scrollSpeed;
    for (const item of this.scrollingProps) {
      item.obj.position.z += item.speed * dt * scrollSpeed;
      if (item.obj.position.z > 28) item.obj.position.z -= 104;
    }
    if (this._instScrollGroups) {
      for (const g of this._instScrollGroups) {
        for (const it of g.items) {
          it.z += g.speed * dt * scrollSpeed;
          if (it.z > g.wrapMax) it.z -= g.wrapSpan;
        }
        g.sync(g.items);
      }
    }
    // Spin heavy-haul truck wheels & pulse amber beacons + cargo ring
    for (const w of this.truckWheels) w.rotation.x -= dt * 7.5 * scrollSpeed;
    const flashFast = this.cargo.hp < 35 ? 15 : 5.5;
    const pulse = 0.5 + 0.5 * Math.sin(tSec * flashFast);
    this.beaconLight.intensity = 10 + pulse * 16;
    this.cargoRing.rotation.z += dt * 1.4;
    const ratio = this.cargo.hp / this.cargo.maxHp;
    if (this.cargo.repairFlash > 0) {
      this.cargoRingMat.color.setHex(0x2ecc71);
      this.cargoRingMat.opacity = 0.95;
      this.cargo.repairFlash -= dt * 1.4;
    } else if (ratio > 0.6) {
      this.cargoRingMat.color.setHex(0x2ecc71);
      this.cargoRingMat.opacity = 0.55 + pulse * 0.2;
    } else if (ratio > 0.3) {
      this.cargoRingMat.color.setHex(0xf15a0a);
      this.cargoRingMat.opacity = 0.7 + pulse * 0.25;
    } else {
      this.cargoRingMat.color.setHex(0xe53935);
      this.cargoRingMat.opacity = 0.8 + pulse * 0.2;
    }
    for (const gb of this.gantryBeacons) {
      gb.scale.setScalar(0.85 + pulse * 0.35);
    }
  }

  _updateGameplay(dt, tSec) {
    this.totalRunSeconds += dt;

    // 1. Movement (WASD / Arrows + Mobile Virtual Joystick)
    let mx = 0;
    let mz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;
    if (this.touchMove.active) {
      mx += this.touchMove.x;
      mz += this.touchMove.y;
    }
    const mag = Math.hypot(mx, mz);
    if (mag > 0.01) {
      const sprint = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) ? this.player.sprintMult : 1;
      const spd = this.player.speed * sprint * dt;
      const nx = (mx / Math.max(1, mag)) * spd;
      const nz = (mz / Math.max(1, mag)) * spd;
      const sinY = Math.sin(this.player.yaw);
      const cosY = Math.cos(this.player.yaw);
      this.player.x += nx * cosY + nz * sinY;
      this.player.z += -nx * sinY + nz * cosY;
      this.player.x = clamp(this.player.x, -CONFIG.corridorHalfWidth, CONFIG.corridorHalfWidth);
      this.player.z = clamp(this.player.z, CONFIG.zMin, CONFIG.zMax);
      // Keep player from clipping inside the truck rig on the left lane
      if (this.player.x > -6.8 && this.player.x < -1.8 && this.player.z > CONFIG.truckZ - 4.5 && this.player.z < CONFIG.truckZ + 9.2) {
        this.player.x = -1.7;
      }
      this.player.bobPhase += dt * (sprint > 1 ? 13 : 9);
    } else {
      this.player.bobPhase = lerp(this.player.bobPhase, 0, dt * 6);
    }

    // 2. C1 FIX: Keyboard upward/downward aim + edge-free vertical pitch when pointer isn't locked
    if (this.keys.has('KeyI') || this.keys.has('PageUp')) {
      this.player.pitch = clamp(this.player.pitch + 1.65 * dt, CONFIG.maxPitchDown, CONFIG.maxPitchUp);
    }
    if (this.keys.has('KeyK') || this.keys.has('PageDown')) {
      this.player.pitch = clamp(this.player.pitch - 1.65 * dt, CONFIG.maxPitchDown, CONFIG.maxPitchUp);
    }
    if (!this.pointerLocked && !this._isTouchDevice()) {
      // Edge-free vertical look on desktop without pointer lock (hover near top/bottom screen edges pitches up/down smoothly!)
      if (this.mouseClient.y >= 0 && this.mouseClient.y < window.innerHeight * 0.16) {
        this.player.pitch = clamp(this.player.pitch + 1.5 * dt, CONFIG.maxPitchDown, CONFIG.maxPitchUp);
      } else if (this.mouseClient.y > window.innerHeight * 0.84 && this.mouseClient.y <= window.innerHeight) {
        this.player.pitch = clamp(this.player.pitch - 1.5 * dt, CONFIG.maxPitchDown, CONFIG.maxPitchUp);
      }
    }

    // Camera transform + subtle headbob + recoil + screen shake
    const bobY = Math.abs(Math.sin(this.player.bobPhase)) * 0.05;
    const shx = (Math.random() - 0.5) * this.shakeAmount;
    const shy = (Math.random() - 0.5) * this.shakeAmount;
    this.camera.position.set(this.player.x + shx, this.player.y + bobY + shy, this.player.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.player.yaw;
    this.camera.rotation.x = clamp(this.player.pitch + this.recoil * 0.22, CONFIG.maxPitchDown, CONFIG.maxPitchUp);

    // 3. Weapon sway, recoil, reload, C1 portrait framing (100% uncropped on iPhone 390x844!) + upward-pitch tuck so weapon NEVER crops off screen or blocks close overhead targets!
    this.recoil = Math.max(0, this.recoil - dt * 0.9);
    const bobX = Math.cos(this.player.bobPhase * 0.5) * 0.014;
    const reloadTilt = this.reloading ? -0.35 * Math.sin((this.reloadTimer / CONFIG.weapons[this.weaponId].reload) * Math.PI) : 0;
    const isPortrait = this.camera.aspect < 0.85;
    const isNarrowPortrait = this.camera.aspect < 0.62;
    if (isNarrowPortrait) {
      this.weaponRig.scale.setScalar(0.68);
    } else if (isPortrait) {
      this.weaponRig.scale.setScalar(0.84);
    } else {
      this.weaponRig.scale.setScalar(1.0);
    }
    const baseWpnX = isNarrowPortrait ? 0.20 : (isPortrait ? 0.26 : 0.34);
    const baseWpnY = isNarrowPortrait ? -0.30 : (isPortrait ? -0.31 : -0.30);
    const baseWpnZ = isNarrowPortrait ? -0.78 : (isPortrait ? -0.74 : -0.58);
    // Smooth upward-pitch tuck so the viewmodel never blocks the crosshair or crops off-screen when aiming up at close overhead attackers!
    const upPitchFactor = clamp((this.player.pitch - 0.18) / 0.65, 0, 1);
    const tuckY = -upPitchFactor * (isNarrowPortrait ? 0.26 : (isPortrait ? 0.22 : 0.16));
    const tuckX = -upPitchFactor * (isNarrowPortrait ? 0.02 : (isPortrait ? 0.05 : 0.02));
    this.weaponRig.position.set(baseWpnX + bobX + tuckX, baseWpnY + tuckY + bobY * 0.5 + reloadTilt * 0.25, baseWpnZ + this.recoil * 0.6);
    this.weaponRig.rotation.set(this.recoil * 0.55 + upPitchFactor * 0.24, reloadTilt * 0.4, reloadTilt * 0.3);

    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= dt;
      const activeMuzzle = this.weaponId === 1 ? this.muzzle1 : this.muzzle2;
      const inactiveMuzzle = this.weaponId === 1 ? this.muzzle2 : this.muzzle1;
      inactiveMuzzle.material.opacity = 0;
      activeMuzzle.material.opacity = this.muzzleFlashTimer > 0 ? (this.overdriveTimer > 0 ? 1 : 0.88) : 0;
      activeMuzzle.rotation.z = Math.random() * Math.PI * 2;
    } else {
      this.muzzle1.material.opacity = 0;
      this.muzzle2.material.opacity = 0;
    }

    if (this.fireTimer > 0) this.fireTimer -= dt;
    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        this.ammo[this.weaponId] = CONFIG.weapons[this.weaponId].mag;
        this._updateWeaponHud();
      }
    }
    if (this.mouseDown || this.touchFire || this.keys.has('Space')) {
      this._fireWeapon();
      document.getElementById('crosshair')?.classList.add('firing');
    } else {
      document.getElementById('crosshair')?.classList.remove('firing');
    }

    // 4. Cooldowns & timers
    if (this.overdriveTimer > 0) {
      this.overdriveTimer = Math.max(0, this.overdriveTimer - dt);
      if (this.overdriveTimer === 0) document.getElementById('hud-overdrive-pill')?.classList.remove('active');
      else document.getElementById('hud-overdrive-pill').textContent = `${t('hudOverdriveActive')} · ${Math.ceil(this.overdriveTimer)}s`;
    }
    if (this.escortTimer > 0) this.escortTimer = Math.max(0, this.escortTimer - dt);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }
    if (this.shakeAmount > 0) this.shakeAmount = Math.max(0, this.shakeAmount - dt * 1.15);
    if (this.damageFlash > 0) {
      this.damageFlash = Math.max(0, this.damageFlash - dt * 2.2);
      const df = document.getElementById('damage-flash');
      if (df) df.style.opacity = String(this.damageFlash);
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) document.getElementById('wave-banner')?.classList.remove('show');
    }
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= dt;
      if (this.hitMarkerTimer <= 0) document.getElementById('hit-marker')?.classList.remove('show', 'crit');
    }

    // 5. Wave spawning & progression (3D & 2D Retro)
    if (this.activeVersion === '2d') {
      if (this.victoryTimer > 0) {
        this.victoryTimer -= dt;
        if (this.victoryTimer <= 0) {
          this._endGameFromRetro({
            victory: true,
            reason: 'win',
            rankKey: this.score >= 4200 ? 'rankS' : 'rankA',
            score: this.score,
            wave: this.wave,
            kills: this.kills,
            cargoPct: Math.round((this.retro2d.cargo.hp / this.retro2d.cargo.maxHp) * 100)
          });
          return;
        }
      }
    } else if (this.victoryTimer > 0) {
      this.victoryTimer -= dt;
      if (this.victoryTimer <= 0) {
        this._endGame(true, 'win');
        return;
      }
    } else if (this.waveState === 'active') {
      if (this.enemySpawnQueue.length > 0) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          const nextType = this.enemySpawnQueue.shift();
          this._spawnEnemy(nextType);
          this.spawnTimer = Math.max(0.45, 1.35 - this.wave * 0.1);
        }
      } else if (this.enemies.length === 0) {
        // Wave cleared!
        this.score += 400;
        this.cargo.hp = Math.min(this.cargo.maxHp, this.cargo.hp + 16);
        this.sound.playWaveClear();
        this.showBanner(t('waveClear'), true, 2.4);
        this.waveState = 'intermission';
        this.waveIntermissionTimer = 3.2;
        if (this.wave >= CONFIG.maxWaves) {
          this.score += Math.round(this.cargo.hp * 25);
          this.victoryTimer = 1.4;
        }
      }
    } else if (this.waveState === 'intermission') {
      this.waveIntermissionTimer -= dt;
      if (this.waveIntermissionTimer <= 0 && this.wave < CONFIG.maxWaves) {
        this._startWave(this.wave + 1);
      }
    }

    // 6. Update enemies
    this._updateEnemies(dt, tSec);

    // 7. Update enemy projectiles
    this._updateProjectiles(dt);

    // 8. Update pickups
    this._updatePickups(dt, tSec);

    // 9. Update escort vehicle & beams
    this._updateEscortVisuals(dt);

    // 10. Update particles & floating 3D popups
    this._updateParticlesAndPopups(dt);

    // 11. Radar + HUD + Network state sync
    this._drawRadar();
    this._updateHud();

    this.lastNetSend += dt;
    if (this.runMode === 'online' && this.roomCode && this.lastNetSend >= 0.08) {
      this.lastNetSend = 0;
      this.net.sendPlayerState({
        x: this.player.x, y: this.player.y, z: this.player.z,
        yaw: this.player.yaw, weapon: this.weaponId,
        hp: this.player.hp, score: this.score, kills: this.kills
      });
    }
  }

  _updateEnemies(dt, tSec) {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead) {
        this.enemies.splice(i, 1);
        continue;
      }
      if (e.hitFlash > 0) e.hitFlash -= dt;
      if (e.ramCooldown > 0) e.ramCooldown = Math.max(0, e.ramCooldown - dt);
      e.phase += dt * 3;

      const targetX = e.attackTarget === 'cargo' ? CONFIG.truckX : this.player.x;
      // C1 FIX: Keep clean close-range horizontal standoff so close attackers stay clearly visible & aimable instead of clipping into camera!
      const minPlayerStandoff = e.attackTarget === 'player' ? (e.type === 'drone' ? 3.4 : (e.type === 'heavy' ? 4.4 : 3.3)) : 0;
      const rawDesiredZ = e.attackTarget === 'cargo'
        ? (CONFIG.truckZ - (e.type === 'buggy' ? 3.4 : 6.8) + (e.zOffset || 0) * 0.45)
        : clamp(this.player.z - (e.type === 'buggy' ? 3.4 : (e.type === 'drone' ? 3.0 : 6.5)) + (e.zOffset || 0) * 0.45, CONFIG.zMin + 1.5, CONFIG.zMax - 2.2);
      const desiredZ = e.attackTarget === 'player' ? Math.min(rawDesiredZ, this.player.z - minPlayerStandoff) : rawDesiredZ;

      // Advance along highway corridor into engagement range (and close in if player moved behind enemy, respecting standoff!)
      if (e.z < desiredZ - 0.5) {
        const nextZ = Math.min(desiredZ, e.z + e.speed * dt);
        if (e.attackTarget !== 'player' || Math.hypot(e.x - this.player.x, nextZ - this.player.z) >= minPlayerStandoff) {
          e.z = nextZ;
        }
      } else if (e.z > desiredZ + 3.0) {
        const nextZ = Math.max(desiredZ, e.z - e.speed * 0.55 * dt);
        if (e.attackTarget !== 'player' || Math.hypot(e.x - this.player.x, nextZ - this.player.z) >= minPlayerStandoff) {
          e.z = nextZ;
        }
      }

      // Lateral steering & strafing toward actual target (truck at x=-4.6 or player, never clipping through camera!)
      if (e.type === 'drone') {
        const strafeCenter = clamp(targetX, -9.5, 9.5);
        const nextX = clamp(lerp(e.x, strafeCenter + Math.sin(e.phase * 0.85) * 3.0, Math.min(1, dt * 1.6)), -10.8, 10.8);
        if (e.attackTarget !== 'player' || Math.hypot(nextX - this.player.x, e.z - this.player.z) >= 2.0) {
          e.x = nextX;
        }
        e.y = e.baseY + Math.sin(tSec * 4.2 + e.phase) * 0.45;
        if (e.mesh.userData.rotors) {
          for (const r of e.mesh.userData.rotors) r.rotation.y += dt * 22;
        }
      } else {
        let steerX;
        if (e.attackTarget === 'cargo') {
          steerX = clamp(CONFIG.truckX + (e.laneOffset || 0) * 0.72, -8.8, -1.6);
        } else {
          const blockedByTruck = (e.x > CONFIG.cargoBox.minX && e.x < CONFIG.cargoBox.maxX) ||
            (Math.abs(this.player.x - CONFIG.truckX) < 3.4 && e.z < CONFIG.cargoBox.maxZ && this.player.z > CONFIG.cargoBox.minZ);
          if (blockedByTruck && this.player.x < -1.2 && e.z < CONFIG.cargoBox.maxZ + 1.0) {
            const flankX = this.player.x >= CONFIG.truckX ? (CONFIG.truckX + 3.8) : (CONFIG.truckX - 3.6);
            steerX = clamp(flankX, -10.2, 10.2);
          } else {
            steerX = clamp(this.player.x + (e.laneOffset || 0) * 0.68, -10.2, 10.2);
          }
        }
        const nextX = lerp(e.x, steerX, Math.min(1, dt * (e.type === 'buggy' ? 1.7 : 1.2)));
        if (e.attackTarget !== 'player' || Math.hypot(nextX - this.player.x, e.z - this.player.z) >= minPlayerStandoff) {
          e.x = nextX;
        }
      }

      e.mesh.position.set(e.x, e.y, e.z);
      const faceX = targetX - e.x;
      const faceZ = (e.attackTarget === 'cargo' ? (CONFIG.truckZ + 2.0) : this.player.z) - e.z;
      e.mesh.rotation.y = Math.atan2(faceX, faceZ);

      // Continuous enemy fire (with NaN safety guard and gentle wave escalation)
      if (!Number.isFinite(e.fireCooldown)) {
        e.fireCooldown = rand(0.5, 1.1);
      }
      e.fireCooldown -= dt;
      if (e.fireCooldown <= 0) {
        const baseRate = Number.isFinite(e.fireRate) ? e.fireRate : 2.0;
        const waveFactor = Math.max(0.62, 1 - (this.wave - 1) * 0.055);
        e.fireCooldown = Math.max(0.65, baseRate * waveFactor * rand(0.85, 1.18));
        this._enemyFire(e);
      }

      // Close-range ram / cargo contact damage (aligned to truck's actual x = -4.6)
      const dxTruck = Math.abs(e.x - CONFIG.truckX);
      const inTruckZ = e.z > CONFIG.truckZ - 4.5 && e.z < CONFIG.truckZ + 9.2;
      if (e.type === 'buggy' && dxTruck < 2.5 && inTruckZ) {
        this._damageCargo(e.cargoDps * 1.15);
        e.hp -= 40;
        if (e.hp <= 0) { e.dead = true; this._destroyEnemy(e, false, false); }
        continue;
      }

      // Close-range buggy ram against player
      if (e.type === 'buggy' && e.ramCooldown <= 0 && Math.hypot(e.x - this.player.x, e.z - this.player.z) < 2.15) {
        e.ramCooldown = 1.15;
        this._damagePlayer((e.playerDmg || 14) + 4);
      }
    }
  }

  _enemyFire(e) {
    const origin = new THREE.Vector3(e.x, e.y + (e.type === 'heavy' ? 2.8 : e.type === 'drone' ? 0 : 1.35), e.z);
    const targetIsCargo = e.attackTarget === 'cargo' ? (this.cargo.hp > 0) : (this.cargo.hp <= 0);
    let target;
    if (targetIsCargo) {
      // Aim directly into the 120t Тралыч truck/lowboy/excavator hull at x = -4.6
      target = new THREE.Vector3(
        CONFIG.truckX + rand(-1.0, 1.0),
        rand(1.3, 3.6),
        CONFIG.truckZ + rand(-1.5, 7.0)
      );
    } else {
      // Aim accurately at player with slight fair spread
      const spread = e.type === 'heavy' ? 0.52 : 0.36;
      target = new THREE.Vector3(
        this.player.x + rand(-spread, spread),
        (this.player.y - 0.25) + rand(-0.22, 0.22),
        this.player.z + rand(-0.32, 0.32)
      );
    }
    const dir = target.clone().sub(origin);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
    dir.normalize();
    const speed = e.type === 'heavy' ? 23 : (e.type === 'drone' ? 27 : 26);
    const color = e.type === 'heavy' ? 0xf15a0a : 0xff2a2a;
    const pGeo = this._getCachedGeo(e.type === 'heavy' ? 'proj_heavy' : 'proj_norm', () => new THREE.SphereGeometry(e.type === 'heavy' ? 0.45 : 0.28, 10, 8));
    const mesh = new THREE.Mesh(pGeo, this.M.enemyCore);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      pos: origin.clone(),
      vel: dir.multiplyScalar(speed),
      dmg: e.playerDmg || (e.type === 'heavy' ? 18 : (e.type === 'drone' ? 11 : 13)),
      cargoDmg: e.cargoDps || 8,
      targetIsCargo,
      life: 4.5
    });
  }

  _segmentHitsSphere(a, b, cx, cy, cz, r) {
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const abLenSq = abx * abx + aby * aby + abz * abz;
    let t = 0;
    if (abLenSq > 1e-8) {
      t = clamp(((cx - a.x) * abx + (cy - a.y) * aby + (cz - a.z) * abz) / abLenSq, 0, 1);
    }
    const px = a.x + abx * t, py = a.y + aby * t, pz = a.z + abz * t;
    const dx = px - cx, dy = py - cy, dz = pz - cz;
    return (dx * dx + dy * dy + dz * dz) <= r * r ? t : null;
  }

  _segmentHitsCargoBox(a, b) {
    const box = CONFIG.cargoBox;
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const z = a.z + (b.z - a.z) * t;
      if (x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY && z >= box.minZ && z <= box.maxZ) {
        return t;
      }
    }
    return null;
  }

  _updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const prevPos = p.pos.clone();
      p.life -= dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      let remove = p.life <= 0;

      if (!remove && this.state === 'playing') {
        const tPlayer = this._segmentHitsSphere(prevPos, p.pos, this.player.x, this.player.y - 0.25, this.player.z, 1.25);
        const tCargo = this._segmentHitsCargoBox(prevPos, p.pos);

        if (p.targetIsCargo) {
          // Cargo-aimed projectile prioritizes hitting the 120t rig/cargo
          if (tCargo !== null) {
            this._damageCargo(p.cargoDmg);
            this._spawnSparks(p.pos, 0xf15a0a, 7);
            remove = true;
          } else if (tPlayer !== null) {
            this._damagePlayer(p.dmg);
            this._spawnSparks(p.pos, 0xff3b30, 6);
            remove = true;
          }
        } else {
          // Player-aimed projectile prioritizes hitting the player
          if (tPlayer !== null) {
            this._damagePlayer(p.dmg);
            this._spawnSparks(p.pos, 0xff3b30, 6);
            remove = true;
          } else if (tCargo !== null) {
            // Shot intercepted by the 120t truck hull
            this._damageCargo(p.cargoDmg * 0.5);
            this._spawnSparks(p.pos, 0xf15a0a, 6);
            remove = true;
          }
        }
      }

      if (remove) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  _updatePickups(dt, tSec) {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.life -= dt;
      pk.cube.rotation.y += dt * 2.4;
      pk.cube.rotation.x += dt * 1.1;
      pk.mesh.position.y = pk.y + Math.sin(tSec * 3.8 + i) * 0.22;
      const d = Math.hypot(this.player.x - pk.x, this.player.z - pk.z);
      if (d < 2.2) {
        this._collectPickup(pk);
        this.scene.remove(pk.mesh);
        this.pickups.splice(i, 1);
      } else if (pk.life <= 0) {
        this.scene.remove(pk.mesh);
        this.pickups.splice(i, 1);
      }
    }
  }

  _updateEscortVisuals(dt) {
    if (this.escortActiveVehicle) {
      this.escortActiveVehicle.z -= dt * 88;
      this.escortActiveVehicle.mesh.position.z = this.escortActiveVehicle.z;
      if (this.escortActiveVehicle.z < -72) {
        this.scene.remove(this.escortActiveVehicle.mesh);
        this.escortActiveVehicle = null;
      }
    }
    for (let i = this.escortBeams.length - 1; i >= 0; i--) {
      const b = this.escortBeams[i];
      b.life -= dt;
      b.mesh.material.opacity = Math.max(0, (b.life / b.maxLife) * 0.72);
      if (b.life <= 0) {
        this.scene.remove(b.mesh);
        this.escortBeams.splice(i, 1);
      }
    }
  }

  _updateParticlesAndPopups(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.vel) {
        p.vel.y -= 18 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
      }
      if (p.shockwave) {
        const s = 1 + (1 - p.life / p.maxLife) * p.shockwave;
        p.mesh.scale.set(s, s, 1);
        p.mesh.material.opacity = Math.max(0, p.life / p.maxLife);
      } else if (p.mesh.material && p.mesh.material.opacity !== undefined) {
        p.mesh.material.opacity = Math.max(0, p.life / p.maxLife);
      }
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    // Project floating hit/score popups to screen space
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      pop.pos.y += dt * 1.6;
      if (pop.life <= 0) {
        pop.el.remove();
        this.popups.splice(i, 1);
        continue;
      }
      const v = pop.pos.clone().project(this.camera);
      if (v.z < 1) {
        const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
        pop.el.style.left = `${sx.toFixed(1)}px`;
        pop.el.style.top = `${sy.toFixed(1)}px`;
        pop.el.style.opacity = String(clamp(pop.life / pop.maxLife, 0, 1));
      } else {
        pop.el.style.opacity = '0';
      }
    }
  }

  _updateRemoteAvatars(dt) {
    for (const rp of this.remotePlayers.values()) {
      rp.mesh.position.x = lerp(rp.mesh.position.x, rp.targetX, Math.min(1, dt * 12));
      rp.mesh.position.y = lerp(rp.mesh.position.y, rp.targetY, Math.min(1, dt * 12));
      rp.mesh.position.z = lerp(rp.mesh.position.z, rp.targetZ, Math.min(1, dt * 12));
      rp.mesh.rotation.y = rp.targetYaw;
    }
  }

  // ==================== RADAR & HUD ====================
  _drawRadar() {
    const c = document.getElementById('radar-canvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    const w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#101216';
    ctx.fillRect(0, 0, w, h);
    // Grid lines
    ctx.strokeStyle = 'rgba(90,96,108,0.8)';
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.beginPath();
    ctx.moveTo(w / 2, 4); ctx.lineTo(w / 2, h - 4);
    ctx.moveTo(4, h / 2); ctx.lineTo(w - 4, h / 2);
    ctx.stroke();

    if (this.activeVersion === '2d' && this.retro2d) {
      const r = this.retro2d;
      const rw = Math.max(1, r.W || 560);
      const rh = Math.max(1, r.H || 340);
      const rx = (x) => clamp((x / rw) * (w - 10) + 5, 5, w - 5);
      const ry = (y) => clamp((y / rh) * (h - 10) + 5, 5, h - 5);

      // Highway strip behind convoy lane
      if (r.truck) {
        ctx.fillStyle = 'rgba(33, 36, 41, 0.9)';
        ctx.fillRect(clamp(rx(r.truck.x) - 6, 5, w - 16), 5, 12, h - 10);
        // 120t Тралыч Rig (amber-crimson block + yellow cargo marker)
        const tx = rx(r.truck.x + (r.truck.w || 38) * 0.5);
        const ty = ry(r.truck.y + (r.truck.h || 82) * 0.5);
        ctx.fillStyle = '#e53935';
        ctx.fillRect(clamp(tx - 4, 5, w - 13), clamp(ty - 7, 5, h - 19), 8, 14);
        ctx.fillStyle = '#f5b041';
        ctx.fillRect(clamp(tx - 2, 5, w - 9), clamp(ty - 4, 5, h - 13), 4, 7);
      }

      // Retro pickups
      for (const pk of (r.pickups || [])) {
        ctx.fillStyle = pk.kind === 'overdrive' ? '#ff5744' : (pk.kind === 'repair' ? '#f5b041' : '#2ecc71');
        ctx.fillRect(clamp(rx(pk.x) - 2, 4, w - 8), clamp(ry(pk.y) - 2, 4, h - 8), 4, 4);
      }

      // Retro enemies (crimson / amber dots)
      for (const e of (r.enemies || [])) {
        ctx.fillStyle = e.type === 'heavy' ? '#ff3b30' : (e.type === 'drone' ? '#ff8a3d' : '#ff5744');
        const sz = e.type === 'heavy' ? 5 : 3.5;
        ctx.fillRect(clamp(rx(e.x) - sz * 0.5, 4, w - 8), clamp(ry(e.y) - sz * 0.5, 4, h - 8), sz, sz);
      }

      // Retro player defender + aim heading tick
      if (r.player) {
        const px = rx(r.player.x);
        const py = ry(r.player.y);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, 3.6, 0, Math.PI * 2);
        ctx.fill();
        const ang = Number.isFinite(r.player.angle) ? r.player.angle : -Math.PI / 2;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(clamp(px + Math.cos(ang) * 7, 4, w - 4), clamp(py + Math.sin(ang) * 7, 4, h - 4));
        ctx.stroke();
      }
      return;
    }

    const mapX = (x) => clamp((x / 14) * (w * 0.42) + w / 2, 5, w - 5);
    const mapZ = (z) => clamp(((z + 26) / 48) * (h - 10) + 5, 5, h - 5);

    // 120t Тралыч Rig (amber-red rectangle on left-center lane x=-4.6)
    ctx.fillStyle = '#f15a0a';
    ctx.fillRect(mapX(-4.6) - 5, mapZ(CONFIG.truckZ - 4), 9, 16);

    // Pickups
    for (const pk of this.pickups) {
      ctx.fillStyle = pk.kind === 'overdrive' ? '#ff5744' : (pk.kind === 'repair' ? '#f5b041' : '#2ecc71');
      ctx.fillRect(mapX(pk.x) - 2, mapZ(pk.z) - 2, 4, 4);
    }

    // Enemies
    ctx.fillStyle = '#ff3b30';
    for (const e of this.enemies) {
      ctx.beginPath();
      ctx.arc(mapX(e.x), mapZ(e.z), e.type === 'heavy' ? 4 : 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Online teammates
    ctx.fillStyle = '#38bdf8';
    for (const rp of this.remotePlayers.values()) {
      ctx.beginPath();
      ctx.arc(mapX(rp.mesh.position.x), mapZ(rp.mesh.position.z), 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(mapX(this.player.x), mapZ(this.player.z), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  _updateHud() {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const cargoMax = Math.max(1, safeNum(this.cargo.maxHp, 100));
    const playerMax = Math.max(1, safeNum(this.player.maxHp, 100));
    const armorMax = Math.max(1, safeNum(this.player.maxArmor, 100));
    const cargoHp = clamp(safeNum(this.cargo.hp, 100), 0, cargoMax);
    const playerHp = clamp(safeNum(this.player.hp, 100), 0, playerMax);
    const armor = clamp(safeNum(this.player.armor, 50), 0, armorMax);
    const wave = safeInt(this.wave, 1);
    const score = Math.max(0, safeInt(this.score, 0));
    const kills = Math.max(0, safeInt(this.kills, 0));
    const pctCargo = clamp((cargoHp / cargoMax) * 100, 0, 100);
    const pctHp = clamp((playerHp / playerMax) * 100, 0, 100);
    const pctArmor = clamp((armor / armorMax) * 100, 0, 100);

    set('hud-cargo-val', `${Math.round(pctCargo)}%`);
    const cargoBar = document.getElementById('hud-cargo-bar');
    if (cargoBar) {
      cargoBar.style.width = `${pctCargo}%`;
      cargoBar.classList.toggle('warn', pctCargo <= 35);
    }
    set('hud-wave-label', `${t('hudWave')} ${wave}`);
    set('hud-sector-label', t(this._sectorNameKey(wave)));
    set('hud-wave-num', String(wave));
    set('hud-score-num', score.toLocaleString());
    set('hud-kills-num', String(kills));
    set('hud-hp-val', String(Number.isFinite(playerHp) ? Math.ceil(playerHp) : 100));
    set('hud-armor-val', String(Number.isFinite(armor) ? Math.ceil(armor) : 50));

    const hpBar = document.getElementById('hud-hp-bar');
    if (hpBar) hpBar.style.width = `${pctHp}%`;
    const armorBar = document.getElementById('hud-armor-bar');
    if (armorBar) armorBar.style.width = `${pctArmor}%`;

    this._updateEscortHud();
  }

  _updateEscortHud() {
    const ready = this.escortTimer <= 0;
    const cd = Math.max(1, safeNum(CONFIG.escortCooldown, 14));
    const tmr = Math.max(0, safeNum(this.escortTimer, 0));
    const box = document.getElementById('hud-escort-box');
    if (box) box.classList.toggle('ready', ready);
    const bar = document.getElementById('hud-escort-bar');
    if (bar) bar.style.width = `${clamp((1 - tmr / cd) * 100, 0, 100)}%`;
    const st = document.getElementById('hud-escort-status');
    if (st) {
      st.textContent = ready ? t('hudEscortReady') : `${t('hudEscortCooldown')} ${Math.ceil(tmr)}s`;
    }
  }

  _updateWeaponHud() {
    const wid = this.weaponId === 2 ? 2 : 1;
    this.weaponId = wid;
    const w = CONFIG.weapons[wid] || CONFIG.weapons[1];
    const cur = document.getElementById('hud-ammo-cur');
    const max = document.getElementById('hud-ammo-max');
    const nm = document.getElementById('hud-weapon-name');
    const ammoCur = safeInt(this.ammo?.[wid], safeInt(w?.mag, 30));
    const ammoMax = safeInt(w?.mag, 30);
    if (cur) cur.textContent = this.reloading ? t('hudReloading') : String(Math.max(0, ammoCur));
    if (max) max.textContent = ` / ${Math.max(1, ammoMax)}`;
    if (nm) nm.textContent = t(wid === 1 ? 'hudWeapon1' : 'hudWeapon2');
    document.getElementById('wpn-btn-1')?.classList.toggle('active', wid === 1);
    document.getElementById('wpn-btn-2')?.classList.toggle('active', wid === 2);
  }

  _updateHudFromRetro(s) {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const snap = s && typeof s === 'object' ? s : {};
    // Never let a bad retro snapshot leak NaN / undefined into the HUD!
    this.score = Math.max(0, safeInt(snap.score, 0));
    this.kills = Math.max(0, safeInt(snap.kills, 0));
    this.wave = Math.max(1, safeInt(snap.wave, 1));
    this.weaponId = snap.weaponId === 2 ? 2 : 1;
    this.reloading = Boolean(snap.reloading);
    this.escortTimer = Math.max(0, safeNum(snap.escortTimer, 0));
    this.overdriveTimer = Math.max(0, safeNum(snap.overdriveTimer, 0));

    const fallbackMag = this.weaponId === 2 ? 8 : 30;
    const ammoBase = safeInt(this.retro2d?.ammo?.[this.weaponId], fallbackMag);
    const ammoCur = Math.max(0, safeInt(snap.ammoCur, ammoBase));
    const ammoMax = Math.max(1, safeInt(snap.ammoMax, fallbackMag));
    this.ammo = { ...(this.ammo || {}), [this.weaponId]: ammoCur };

    const cargoMax = Math.max(1, safeNum(snap.cargoMaxHp, 100));
    const cargoHp = clamp(safeNum(snap.cargoHp, 100), 0, cargoMax);
    const playerMax = Math.max(1, safeNum(snap.playerMaxHp, 100));
    const playerHp = clamp(safeNum(snap.playerHp, 100), 0, playerMax);
    const armorMax = Math.max(1, safeNum(snap.armorMax, 100));
    const armorVal = clamp(safeNum(snap.armor, 50), 0, armorMax);
    const pctCargo = clamp((cargoHp / cargoMax) * 100, 0, 100);
    const pctHp = clamp((playerHp / playerMax) * 100, 0, 100);
    const pctArmor = clamp((armorVal / Math.max(1, armorMax)) * 100, 0, 100);
    this.player.hp = playerHp;
    this.player.armor = armorVal;
    this.cargo.hp = cargoHp;

    set('hud-cargo-val', `${Math.round(pctCargo)}%`);
    const cargoBar = document.getElementById('hud-cargo-bar');
    if (cargoBar) {
      cargoBar.style.width = `${pctCargo}%`;
      cargoBar.classList.toggle('warn', pctCargo <= 35);
    }
    set('hud-wave-label', `${t('hudWave')} ${this.wave}`);
    set('hud-sector-label', t(snap.sectorKey || this._sectorNameKey(this.wave)));
    set('hud-wave-num', String(this.wave));
    set('hud-score-num', this.score.toLocaleString());
    set('hud-kills-num', String(this.kills));
    set('hud-hp-val', String(Math.ceil(playerHp)));
    set('hud-armor-val', String(Math.ceil(armorVal)));
    const hpBar = document.getElementById('hud-hp-bar');
    if (hpBar) hpBar.style.width = `${pctHp}%`;
    const armorBar = document.getElementById('hud-armor-bar');
    if (armorBar) armorBar.style.width = `${pctArmor}%`;

    const escCd = Math.max(1, safeNum(snap.escortCooldown, 18));
    const ready = this.escortTimer <= 0;
    const box = document.getElementById('hud-escort-box');
    if (box) box.classList.toggle('ready', ready);
    const escBar = document.getElementById('hud-escort-bar');
    if (escBar) escBar.style.width = `${clamp((1 - this.escortTimer / escCd) * 100, 0, 100)}%`;
    set('hud-escort-status', ready ? t('hudEscortReady') : `${t('hudEscortCooldown')} ${Math.ceil(this.escortTimer)}s`);

    const cur = document.getElementById('hud-ammo-cur');
    const max = document.getElementById('hud-ammo-max');
    const nm = document.getElementById('hud-weapon-name');
    if (cur) cur.textContent = this.reloading ? t('hudReloading') : String(ammoCur);
    if (max) max.textContent = ` / ${ammoMax}`;
    if (nm) nm.textContent = t(this.weaponId === 1 ? 'hudWeapon1' : 'hudWeapon2');
    document.getElementById('wpn-btn-1')?.classList.toggle('active', this.weaponId === 1);
    document.getElementById('wpn-btn-2')?.classList.toggle('active', this.weaponId === 2);
    const escTouch = document.getElementById('touch-btn-escort');
    if (escTouch) escTouch.classList.toggle('cooldown', !ready);

    // Keep the overdrive pill consistent with the retro snapshot
    const od = document.getElementById('hud-overdrive-pill');
    if (od) {
      if (this.overdriveTimer > 0) {
        od.classList.add('active');
        od.textContent = `${t('hudOverdriveActive')} · ${Math.ceil(this.overdriveTimer)}s`;
      } else {
        od.classList.remove('active');
      }
    }
  }

  _updateModeBadges() {
    const badge = document.getElementById('hud-mode-badge');
    const crtBtn = document.getElementById('hud-btn-crt');
    if (badge) {
      badge.classList.toggle('retro', this.activeVersion === '2d');
      badge.textContent = this.activeVersion === '2d' ? t('modeBadge2d') : t('modeBadge3d');
    }
    if (crtBtn) {
      crtBtn.textContent = this.retro2d.crtEnabled ? t('crtOn') : t('crtOff');
      crtBtn.setAttribute('aria-pressed', String(this.retro2d.crtEnabled));
    }
    this._syncCrtVisibility();
  }

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (this.renderer && this.camera) {
      this.camera.aspect = w / h;
      this.camera.fov = this.camera.aspect < 0.8 ? 82 : 66;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    }
    if (this.retro2d) {
      this.retro2d.resize(w, h);
    }
    if (this.state === 'playing') {
      document.getElementById('touch-controls')?.classList.toggle('active', this._isTouchDevice());
    }
    this._syncCrtVisibility();
  }

  _getDebugState() {
    return {
      state: this.state,
      selectedVersion: this.selectedVersion,
      activeVersion: this.activeVersion,
      runMode: this.runMode,
      lang: this.lang,
      webglReady: this.webglReady,
      backendMode: this.net.backendMode,
      roomCode: this.net.roomCode,
      roomPlayers: this.roomRoster.length,
      remoteAvatars: this.remotePlayers.size,
      wave: this.wave,
      score: this.score,
      kills: this.kills,
      cargoHp: this.activeVersion === '2d' ? Math.round(this.retro2d.cargo.hp) : Math.round(this.cargo.hp),
      playerHp: this.activeVersion === '2d' ? Math.round(this.retro2d.player.hp) : Math.round(this.player.hp),
      armor: this.activeVersion === '2d' ? Math.round(this.retro2d.player.armor) : Math.round(this.player.armor),
      weaponId: this.weaponId,
      ammo: { ...this.ammo },
      overdriveTimer: Number(this.overdriveTimer.toFixed(1)),
      escortReady: this.escortTimer <= 0,
      escortTimer: Number(this.escortTimer.toFixed(1)),
      enemiesCount: this.activeVersion === '2d' ? this.retro2d.enemies.length : this.enemies.length,
      pickupsCount: this.activeVersion === '2d' ? this.retro2d.pickups.length : this.pickups.length,
      playerPos: {
        x: Number(this.player.x.toFixed(2)),
        y: Number(this.player.y.toFixed(2)),
        z: Number(this.player.z.toFixed(2)),
        yaw: Number(this.player.yaw.toFixed(3)),
        pitch: Number(this.player.pitch.toFixed(3))
      },
      drawCalls: this.renderer ? this.renderer.info.render.calls : 0,
      triangles: this.renderer ? this.renderer.info.render.triangles : 0
    };
  }

  _getDetailedDebugState() {
    const base = this._getDebugState();
    return {
      ...base,
      waveState: this.waveState,
      totalRunSeconds: Number(this.totalRunSeconds.toFixed(2)),
      projectilesCount: this.projectiles.length,
      endOutcome: this.lastEndOutcome,
      fireCooldownsFinite: this.enemies.every((e) => Number.isFinite(e.fireCooldown)),
      enemiesSample: this.enemies.slice(0, 8).map((e) => ({
        type: e.type,
        x: Number(e.x.toFixed(2)),
        y: Number(e.y.toFixed(2)),
        z: Number(e.z.toFixed(2)),
        attackTarget: e.attackTarget,
        fireCooldown: Number.isFinite(e.fireCooldown) ? Number(e.fireCooldown.toFixed(2)) : null,
        fireRate: e.fireRate
      }))
    };
  }
}

new TralychShooterGame();
