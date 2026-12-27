// ТРАЛЫЧ: НЕГАБАРИТ — Old-School 2D Retro Pixel Arcade Engine
// Zero external dependencies, crisp integer pixel-art rendering, full 360° desktop + mobile touch controls.
// Integrates cleanly with the shared Тралыч HUD, SoundEngine, i18n, Pause, Game Over, Victory, and Leaderboard.

import { t } from './i18n.js';

const MAX_WAVES = 8;
const ESCORT_COOLDOWN = 14;
const WEAPONS = {
  1: { id: 1, mag: 30, fireRate: 0.135, reload: 1.15, dmg: 34, speed: 310, splash: 0 },
  2: { id: 2, mag: 8, fireRate: 0.52, reload: 1.45, dmg: 135, speed: 240, splash: 34 }
};

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function rand(a, b) { return a + Math.random() * (b - a); }
function dist2(x1, y1, x2, y2) { const dx = x2 - x1, dy = y2 - y1; return dx * dx + dy * dy; }
function safeNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}
function safeInt(val, fallback = 0) {
  return Math.round(safeNum(val, fallback));
}

export class TralychRetro2D {
  constructor(canvas, sound, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d', { alpha: false }) : null;
    this.sound = sound;
    this.cb = callbacks;

    this.active = false;
    this.state = 'idle'; // idle | playing | paused | gameover
    this.crtEnabled = true;
    this.lang = 'ru';

    // Logical pixel-art buffer dimensions (square pixels on desktop AND iPhone portrait)
    this.W = 560;
    this.H = 340;
    this.cssW = window.innerWidth || 1280;
    this.cssH = window.innerHeight || 800;

    // Highway scroll & retro atmosphere
    this.roadScroll = 0;
    this.gantryY = 40;
    this.stars = [];
    this.coneOffsets = [0, 62, 124, 186, 248, 310];

    // Convoy 120t Тралыч truck + excavator anchor position
    this.truck = { x: 86, y: 240, w: 38, h: 82, hitFlash: 0, repairFlash: 0, wheelPhase: 0 };

    // Player defender (360° turret trooper)
    this.player = {
      x: 220, y: 225, r: 9,
      angle: -Math.PI / 2, // aiming straight UP initially
      hp: 100, maxHp: 100,
      armor: 50, maxArmor: 100,
      speed: 128,
      walkPhase: 0,
      moving: false,
      muzzleFlash: 0
    };
    this.cargo = { hp: 100, maxHp: 100 };

    this.weaponId = 1;
    this.ammo = { 1: 30, 2: 8 };
    this.reloading = false;
    this.reloadTimer = 0;
    this.fireTimer = 0;
    this.overdriveTimer = 0;
    this.escortTimer = 0;
    this.escortVisual = null;

    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.waveState = 'active';
    this.waveIntermissionTimer = 0;
    this.victoryTimer = 0;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.totalRunSeconds = 0;
    this.shake = 0;
    this.damageFlash = 0;
    this.hitMarkerTimer = 0;
    this.hudSyncTimer = 0;

    // Entities
    this.enemies = [];
    this.bullets = [];
    this.enemyBullets = [];
    this.pickups = [];
    this.particles = [];
    this.popups = [];

    // Input
    this.keys = new Set();
    this.mouse = { x: 280, y: 100, down: false, inside: false };
    this.aimOverride = null; // optional programmatic aim point for deterministic tests
    this.touchMove = { x: 0, y: 0, active: false };
    this.touchFire = false;
    this.touchAim = { active: false, x: 0, y: 0, firing: false };
    this.touchFireAim = { active: false, startX: 0, startY: 0, dx: 0, dy: 0, dragged: false };

    this._initStars();
    this._bindCanvasEvents();
  }

  _initStars() {
    this.stars = [];
    for (let i = 0; i < 42; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random(),
        sz: Math.random() < 0.35 ? 2 : 1,
        blink: Math.random() * Math.PI * 2
      });
    }
  }

  _bindCanvasEvents() {
    if (!this.canvas) return;

    const updateMousePos = (clientX, clientY) => {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.mouse.x = clamp(((clientX - rect.left) / rect.width) * this.W, 0, this.W);
      this.mouse.y = clamp(((clientY - rect.top) / rect.height) * this.H, 0, this.H);
      this.mouse.inside = true;
      if (this.state === 'playing') {
        this.aimOverride = null;
        this._aimAtPoint(this.mouse.x, this.mouse.y);
      }
    };

    this.canvas.addEventListener('mousemove', (e) => {
      if (!this.active || this.state !== 'playing') return;
      updateMousePos(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.active || this.state !== 'playing') return;
      this.sound?.unlock();
      if (e.button === 0) {
        updateMousePos(e.clientX, e.clientY);
        this.mouse.down = true;
        this.fireWeapon();
      }
    });

    window.addEventListener('mouseup', () => {
      this.mouse.down = false;
    });

    // Prevent context menu inside 2D playfield so right-drag / long-press never pops menu on iOS/desktop
    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.active) e.preventDefault();
    });

    // Mobile / iPhone / iPad 360° direct touch aiming & auto-fire (strictly non-passive + preventDefault)
    this.canvas.addEventListener('touchstart', (e) => {
      if (!this.active || this.state !== 'playing') return;
      e.preventDefault();
      this.sound?.unlock();
      for (const touch of e.changedTouches) {
        const rect = this.canvas.getBoundingClientRect();
        const tx = clamp(((touch.clientX - rect.left) / rect.width) * this.W, 0, this.W);
        const ty = clamp(((touch.clientY - rect.top) / rect.height) * this.H, 0, this.H);
        if (!this.touchAim.active) {
          this.aimOverride = null;
          this.touchAim = { active: true, id: touch.identifier, x: tx, y: ty, firing: true };
          this._aimAtPoint(tx, ty);
          this.fireWeapon();
          break;
        }
      }
    }, { passive: false });

    this.canvas.addEventListener('touchmove', (e) => {
      if (!this.active || this.state !== 'playing') return;
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      for (const touch of e.changedTouches) {
        if (this.touchAim.active && touch.identifier === this.touchAim.id) {
          const tx = clamp(((touch.clientX - rect.left) / rect.width) * this.W, 0, this.W);
          const ty = clamp(((touch.clientY - rect.top) / rect.height) * this.H, 0, this.H);
          this.aimOverride = null;
          this.touchAim.x = tx;
          this.touchAim.y = ty;
          this._aimAtPoint(tx, ty);
          break;
        }
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (!this.active) return;
      for (const touch of e.changedTouches) {
        if (this.touchAim.active && touch.identifier === this.touchAim.id) {
          this.touchAim.active = false;
          this.touchAim.firing = false;
        }
      }
    };
    this.canvas.addEventListener('touchend', endTouch, { passive: false });
    this.canvas.addEventListener('touchcancel', endTouch, { passive: false });
  }

  setCRT(on) {
    this.crtEnabled = Boolean(on);
    const el = document.getElementById('retro-scanlines');
    if (el) {
      const show = this.active && this.state !== 'idle' && this.crtEnabled;
      el.classList.toggle('hidden', !show);
    }
    this._syncCrtButtons();
    return this.crtEnabled;
  }

  toggleCRT() {
    return this.setCRT(!this.crtEnabled);
  }

  _syncCrtButtons() {
    const hudCrt = document.getElementById('hud-btn-crt');
    const touchCrt = document.getElementById('touch-btn-crt');
    const label = this.crtEnabled ? t('crtOn') : t('crtOff');
    if (hudCrt) {
      hudCrt.textContent = label;
      hudCrt.classList.toggle('active', this.crtEnabled);
    }
    if (touchCrt) {
      touchCrt.textContent = this.crtEnabled ? 'CRT ✓' : 'CRT ✕';
      touchCrt.classList.toggle('active', this.crtEnabled);
    }
  }

  resize(cssW, cssH) {
    this.cssW = cssW || window.innerWidth || 1280;
    this.cssH = cssH || window.innerHeight || 800;
    const isPortrait = this.cssH > this.cssW * 1.04;

    const prevW = this.W;
    const prevH = this.H;
    if (isPortrait) {
      this.W = 248;
      this.H = clamp(Math.round(this.W * (this.cssH / Math.max(1, this.cssW))), 360, 540);
    } else {
      this.H = 336;
      this.W = clamp(Math.round(this.H * (this.cssW / Math.max(1, this.cssH))), 380, 640);
    }

    if (this.canvas) {
      this.canvas.width = this.W;
      this.canvas.height = this.H;
      if (this.ctx) this.ctx.imageSmoothingEnabled = false;
    }

    if (prevW > 0 && prevH > 0 && (prevW !== this.W || prevH !== this.H)) {
      const sx = this.W / prevW;
      const sy = this.H / prevH;
      this.truck.x = clamp(this.truck.x * sx, 36, this.W - 44);
      this.truck.y = clamp(this.truck.y * sy, 74, this.H - 56);
      this.player.x = clamp(this.player.x * sx, 16, this.W - 16);
      this.player.y = clamp(this.player.y * sy, 44, this.H - 28);
    }
    this._layoutConvoyAnchor();
  }

  _layoutConvoyAnchor() {
    const isPortrait = this.H > this.W;
    if (isPortrait) {
      this.truck.x = Math.round(this.W * 0.16);
      this.truck.y = Math.round(this.H * 0.56);
      this.truck.w = 38;
      this.truck.h = 84;
    } else {
      this.truck.x = Math.round(this.W * 0.16);
      this.truck.y = Math.round(this.H * 0.66);
      this.truck.w = 42;
      this.truck.h = 88;
    }
  }

  startRun(lang = 'ru') {
    this.lang = lang;
    this.active = true;
    this.state = 'playing';
    this.resize(window.innerWidth, window.innerHeight);
    this._layoutConvoyAnchor();

    this.roadScroll = 0;
    this.gantryY = 62;
    this.truck.hitFlash = 0;
    this.truck.repairFlash = 0;
    this.truck.wheelPhase = 0;

    const isPortrait = this.H > this.W;
    if (isPortrait) {
      // Place player cleanly in the open central combat zone, clear of the bottom touch controls
      this.player.x = Math.round(this.W * 0.48);
      this.player.y = Math.round(this.H * 0.46);
    } else {
      this.player.x = Math.round(this.W * 0.46);
      this.player.y = Math.round(this.H * 0.68);
    }
    this.player.angle = -Math.PI / 2;
    this.player.hp = 100;
    this.player.armor = 50;
    this.player.walkPhase = 0;
    this.player.moving = false;
    this.player.muzzleFlash = 0;

    this.cargo.hp = 100;
    this.weaponId = 1;
    this.ammo = { 1: 30, 2: 8 };
    this.reloading = false;
    this.reloadTimer = 0;
    this.fireTimer = 0;
    this.overdriveTimer = 0;
    this.escortTimer = 0;
    this.escortVisual = null;

    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.totalRunSeconds = 0;
    this.shake = 0;
    this.damageFlash = 0;
    this.hitMarkerTimer = 0;
    this.victoryTimer = 0;

    this.enemies = [];
    this.bullets = [];
    this.enemyBullets = [];
    this.pickups = [];
    this.particles = [];
    this.popups = [];

    this.keys.clear();
    this.mouse.down = false;
    this.touchMove = { x: 0, y: 0, active: false };
    this.touchFire = false;
    this.touchAim = { active: false, id: null, x: 0, y: 0, firing: false };
    this.touchFireAim = { active: false, id: null, startX: 0, startY: 0, dx: 0, dy: 0, dragged: false };
    this.aimOverride = null;

    // Position mouse aim straight UP from player initially
    this.mouse.x = this.player.x;
    this.mouse.y = Math.max(16, this.player.y - 60);
    this.mouse.inside = false;

    const scan = document.getElementById('retro-scanlines');
    if (scan) scan.classList.toggle('hidden', !this.crtEnabled);

    this._syncCrtButtons();
    this._startWave(1);
    this._emitHud();
    this.render();
  }

  stopAndHide() {
    this.active = false;
    this.state = 'idle';
    this.mouse.down = false;
    this.touchFire = false;
    this.touchAim.active = false;
    this.touchAim.firing = false;
    this.keys.clear();
    this.enemies = [];
    this.bullets = [];
    this.enemyBullets = [];
    this.pickups = [];
    this.particles = [];
    this.popups = [];
    this.escortVisual = null;
    const scan = document.getElementById('retro-scanlines');
    if (scan) scan.classList.add('hidden');
  }

  drawMenuPreview(_tSec = 0) {
    if (!this.ctx || !this.canvas) return;
    this.active = false;
    if (!this.W || !this.H) this.resize(window.innerWidth, window.innerHeight);
    this.render();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.mouse.down = false;
    this.touchFire = false;
    this.touchAim.active = false;
    this.touchAim.firing = false;
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
  }

  _sectorKey(w) {
    if (w <= 2) return 'hudSectorLoading';
    if (w <= 5) return 'hudSectorRoute';
    return 'hudSectorOverdrive';
  }

  _startWave(n) {
    this.wave = n;
    this.waveState = 'active';
    this.spawnQueue = [];

    const buggyCount = Math.min(3 + n * 2, 9);
    const droneCount = Math.min(2 + Math.floor(n * 1.1), 7);
    const heavyCount = n >= 2 ? Math.min(Math.floor(n / 2) + (n % 3 === 0 ? 1 : 0), 3) : 0;

    for (let i = 0; i < buggyCount; i++) this.spawnQueue.push('buggy');
    for (let i = 0; i < droneCount; i++) this.spawnQueue.push('drone');
    for (let i = 0; i < heavyCount; i++) this.spawnQueue.push('heavy');
    this.spawnQueue.sort(() => Math.random() - 0.5);
    this.spawnTimer = 0.45;

    const isBoss = n % 3 === 0 && n >= 3;
    if (isBoss) {
      this.sound?.playWaveAlert?.(true);
      this.cb.onBanner?.(t('waveBoss'), true, 2.4);
    } else {
      this.sound?.playRetroWave?.() || this.sound?.playWaveAlert?.(false);
      this.cb.onBanner?.(t('waveStart', { n, sector: t(this._sectorKey(n)) }), false, 2.1);
    }

    if (n > 1) {
      this.player.armor = Math.min(this.player.maxArmor, this.player.armor + 18);
      this.ammo[1] = WEAPONS[1].mag;
      this.ammo[2] = WEAPONS[2].mag;
      this.reloading = false;
    }

    if (n === 1) {
      this._spawnPickup('overdrive', this.W * 0.5, this.H * 0.56);
      this._spawnPickup('repair', this.W * 0.78, this.H * 0.52);
    } else if (n % 2 === 0) {
      this._spawnPickup('repair', rand(40, this.W - 40), rand(this.H * 0.35, this.H * 0.72));
      this._spawnPickup('medkit', rand(40, this.W - 40), rand(this.H * 0.35, this.H * 0.72));
    }
  }

  spawnEnemy(type = 'buggy', forcedX = null, forcedY = null) {
    let r = 10;
    let hp = 72;
    let speed = 44;
    let fireRate = 2.1;
    let playerDmg = 9;
    let cargoDmg = 4.5;
    let scoreVal = 120;

    if (type === 'buggy') {
      hp = 68 + this.wave * 14;
      speed = 44 + this.wave * 4;
      fireRate = 2.35;
      playerDmg = 7.5 + this.wave * 1.1;
      cargoDmg = 3.6 + this.wave * 0.7;
      scoreVal = 120;
      r = 10;
    } else if (type === 'drone') {
      hp = 54 + this.wave * 11;
      speed = 38 + this.wave * 3;
      fireRate = 1.95;
      playerDmg = 6.5 + this.wave * 0.9;
      cargoDmg = 3.1 + this.wave * 0.65;
      scoreVal = 160;
      r = 9;
    } else {
      hp = 230 + this.wave * 40;
      speed = 26 + this.wave * 2;
      fireRate = 2.55;
      playerDmg = 10.5 + this.wave * 1.2;
      cargoDmg = 6.5 + this.wave * 1.1;
      scoreVal = 350;
      r = 14;
    }

    const x = forcedX !== null ? clamp(forcedX, 14, this.W - 14) : rand(18, this.W - 18);
    const y = forcedY !== null ? clamp(forcedY, 14, this.H - 20) : (Math.random() < 0.75 ? -14 : rand(-10, 16));

    let attackTarget;
    if (forcedX !== null && forcedY !== null) {
      const dP = Math.hypot(x - this.player.x, y - this.player.y);
      const dC = Math.hypot(x - this.truck.x, y - this.truck.y);
      if (dP < 75 && dP <= dC) attackTarget = 'player';
      else if (dC < 85) attackTarget = 'cargo';
      else attackTarget = Math.random() < 0.5 ? 'cargo' : 'player';
    } else {
      attackTarget = Math.random() < 0.5 ? 'cargo' : 'player';
    }

    const e = {
      type, x, y, r,
      hp, maxHp: hp,
      speed, fireRate, playerDmg, cargoDmg, scoreVal,
      attackTarget,
      phase: rand(0, Math.PI * 2),
      fireCooldown: rand(1.1, 2.2),
      ramCooldown: 0.4,
      hitFlash: 0,
      angle: 0,
      dead: false
    };
    this.enemies.push(e);
    return e;
  }

  spawnCloseEnemyForTest(type = 'buggy', dx = 24, dy = -28) {
    const x = clamp(this.player.x + dx, 18, this.W - 18);
    const y = clamp(this.player.y + dy, 36, this.H - 18);
    const e = this.spawnEnemy(type, x, y);
    if (e) {
      e.attackTarget = 'player';
      e.fireCooldown = 0.45;
    }
    return e;
  }

  setWeapon(id) {
    if (id !== 1 && id !== 2) return;
    if (this.weaponId === id && this.state === 'playing') return;
    this.weaponId = id === 2 ? 2 : 1;
    this.reloading = false;
    this.reloadTimer = 0;
    if (!Number.isFinite(this.ammo[1])) this.ammo[1] = WEAPONS[1].mag;
    if (!Number.isFinite(this.ammo[2])) this.ammo[2] = WEAPONS[2].mag;
    this.sound?.playWeaponSwitch?.();
    this._emitHud();
  }

  _startReload() {
    if (this.state !== 'playing' || this.reloading) return;
    const w = WEAPONS[this.weaponId] || WEAPONS[1];
    if (!Number.isFinite(this.ammo[this.weaponId])) this.ammo[this.weaponId] = w.mag;
    if (this.ammo[this.weaponId] >= w.mag) return;
    this.reloading = true;
    this.reloadTimer = safeNum(w.reload, 1.15);
    this.sound?.playReload?.();
    this._emitHud();
  }

  _aimAtPoint(tx, ty) {
    const dx = tx - this.player.x;
    const dy = ty - this.player.y;
    if (dx * dx + dy * dy > 0.25) {
      this.player.angle = Math.atan2(dy, dx);
    }
  }

  _aimAtNearestEnemy() {
    let best = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = dist2(this.player.x, this.player.y, e.x, e.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) {
      this._aimAtPoint(best.x, best.y);
      return true;
    }
    return false;
  }

  fireWeapon() {
    if (this.state !== 'playing' || this.reloading) return false;
    if (this.fireTimer > 0) return false;
    const wid = this.weaponId === 2 ? 2 : 1;
    this.weaponId = wid;
    const w = WEAPONS[wid] || WEAPONS[1];
    if (!Number.isFinite(this.ammo[1])) this.ammo[1] = WEAPONS[1].mag;
    if (!Number.isFinite(this.ammo[2])) this.ammo[2] = WEAPONS[2].mag;
    if (this.ammo[wid] <= 0) {
      this._startReload();
      return false;
    }

    const overdrive = this.overdriveTimer > 0;
    this.ammo[wid]--;
    this.fireTimer = safeNum(w.fireRate, 0.135) * (overdrive ? 0.52 : 1);
    this.player.muzzleFlash = 0.065;
    this.shake = Math.min(5.5, this.shake + (wid === 2 ? 2.4 : 0.8));

    if (wid === 1) this.sound?.playRetroBlaster?.(overdrive);
    else this.sound?.playRetroSlug?.();

    const ang = this.player.angle;
    const muzzleX = this.player.x + Math.cos(ang) * 11;
    const muzzleY = this.player.y + Math.sin(ang) * 11;
    const dmg = Math.max(1, Math.round(safeNum(w.dmg, 34) * (overdrive ? 1.5 : 1)));

    if (wid === 2) {
      this.bullets.push({
        x: muzzleX, y: muzzleY,
        vx: Math.cos(ang) * safeNum(w.speed, 240),
        vy: Math.sin(ang) * safeNum(w.speed, 240),
        r: 4.5, dmg, splash: w.splash, heavy: true, life: 1.6, pierce: 1
      });
    } else {
      const offsets = overdrive ? [-0.16, 0, 0.16] : [0];
      for (const off of offsets) {
        const a = ang + off;
        this.bullets.push({
          x: muzzleX, y: muzzleY,
          vx: Math.cos(a) * safeNum(w.speed, 310),
          vy: Math.sin(a) * safeNum(w.speed, 310),
          r: 2.8, dmg, splash: 0, heavy: false, life: 1.3, pierce: 0
        });
      }
    }

    this._emitHud();
    return true;
  }

  triggerEscortStrike() {
    if (this.state !== 'playing' || this.escortTimer > 0) return false;
    this.escortTimer = ESCORT_COOLDOWN;
    this.shake = 8.5;
    this.sound?.playRetroEscort?.() || this.sound?.playEscortStrike?.();
    this.cb.onBanner?.(t('escortTriggered'), true, 1.9);

    this.escortVisual = { x: this.W * 0.54, y: this.H + 90, speed: 340, blastTimer: 0.28, blasted: false };

    let escortKills = 0;
    for (const e of this.enemies) {
      if (e.dead) continue;
      this._damageEnemy(e, 320 + this.wave * 25, false, true);
      escortKills++;
    }
    this.enemyBullets = [];
    if (escortKills > 0) {
      this.score += escortKills * 75;
      this._addPopup(this.W * 0.54, this.H * 0.35, `${t('escortKill')} +${escortKills * 75}`, '#ff5744');
    }
    this._emitHud();
    return true;
  }

  _enemyFire(e) {
    const targetIsCargo = e.attackTarget === 'cargo' ? (this.cargo.hp > 0) : (this.cargo.hp <= 0);
    let tx, ty;
    if (targetIsCargo) {
      tx = this.truck.x + rand(-12, 12);
      ty = this.truck.y + rand(-22, 22);
    } else {
      tx = this.player.x + rand(-8, 8);
      ty = this.player.y + rand(-8, 8);
    }
    const dx = tx - e.x;
    const dy = ty - e.y;
    const len = Math.hypot(dx, dy) || 1;
    const spd = e.type === 'heavy' ? 104 : (e.type === 'drone' ? 118 : 110);
    this.enemyBullets.push({
      x: e.x, y: e.y,
      vx: (dx / len) * spd,
      vy: (dy / len) * spd,
      r: e.type === 'heavy' ? 4 : 2.8,
      dmg: e.playerDmg,
      cargoDmg: e.cargoDmg,
      targetIsCargo,
      heavy: e.type === 'heavy',
      life: 4.0
    });
  }

  _damageEnemy(e, dmg, crit = false, byEscort = false) {
    if (e.dead) return;
    e.hp -= dmg;
    e.hitFlash = 0.11;
    this.hitMarkerTimer = 0.13;
    this.cb.onHitMarker?.(crit);
    if (!byEscort) this.sound?.playHit?.(crit);

    if (e.hp <= 0) {
      e.dead = true;
      this.kills++;
      this.combo++;
      this.comboTimer = 4.2;
      const mult = 1 + Math.min(this.combo - 1, 8) * 0.15;
      const pts = Math.round(e.scoreVal * mult * (crit ? 1.35 : 1));
      this.score += pts;

      this.sound?.playRetroExplosion?.(e.type === 'heavy') || this.sound?.playExplosion?.(e.type === 'heavy');
      this._spawnPixelExplosion(e.x, e.y, e.type === 'heavy' ? 26 : 15, e.type === 'drone' ? '#ff5744' : '#f5b041');
      this.shake = Math.min(8, this.shake + (e.type === 'heavy' ? 4.5 : 2.1));
      this._addPopup(e.x, e.y - 10, `+${pts}${crit ? '!' : ''}`, crit ? '#ffd166' : '#f4f4f5');
      if (this.combo >= 3 && this.combo % 3 === 0) {
        this._addPopup(e.x, e.y - 22, `${t('hudCombo')} ×${this.combo}`, '#ff5744');
      }
      this.cb.onKillFeed?.(`${byEscort ? t('escortKill') : t('modeBadge2d')} ✕ ${t(e.type === 'buggy' ? 'enemyBuggy' : e.type === 'drone' ? 'enemyDrone' : 'enemyHeavy')}`);

      const roll = Math.random();
      if (roll < 0.22) this._spawnPickup('overdrive', e.x, clamp(e.y, 36, this.H - 32));
      else if (roll < 0.45) this._spawnPickup('repair', e.x, clamp(e.y, 36, this.H - 32));
      else if (roll < 0.64) this._spawnPickup('medkit', e.x, clamp(e.y, 36, this.H - 32));
    }
  }

  _damagePlayer(dmg) {
    if (this.state !== 'playing') return;
    let rem = Math.max(0, safeNum(dmg, 0));
    this.player.armor = Math.max(0, safeNum(this.player.armor, 50));
    this.player.hp = Math.max(0, safeNum(this.player.hp, 100));
    if (this.player.armor > 0) {
      const absorb = Math.min(this.player.armor, rem * 0.65);
      this.player.armor -= absorb;
      rem -= absorb;
    }
    this.player.hp = Math.max(0, this.player.hp - rem);
    this.damageFlash = 0.78;
    this.shake = Math.min(6, this.shake + 2.2);
    this.sound?.playHurt?.();
    this._spawnPixelExplosion(this.player.x, this.player.y, 8, '#ff3b30');
    if (this.player.hp <= 0) {
      this._endRun(false, 'player');
    }
  }

  _damageCargo(dmg) {
    if (this.state !== 'playing') return;
    const d = Math.max(0, safeNum(dmg, 0));
    this.cargo.hp = Math.max(0, Math.min(this.cargo.maxHp || 100, safeNum(this.cargo.hp, 100) - d));
    this.truck.hitFlash = 0.35;
    this.sound?.playCargoHit?.();
    this._spawnPixelExplosion(this.truck.x + rand(-8, 8), this.truck.y + rand(-18, 18), 9, '#f15a0a');
    if (this.cargo.hp <= 35 && Math.random() < 0.35) {
      this.cb.onBanner?.(t('killCargoAlert'), true, 1.2);
    }
    if (this.cargo.hp <= 0) {
      this._endRun(false, 'cargo');
    }
  }

  _spawnPickup(kind, x, y) {
    this.pickups.push({
      kind,
      x: clamp(x, 18, this.W - 18),
      y: clamp(y, 36, this.H - 24),
      phase: rand(0, Math.PI * 2),
      life: 24
    });
  }

  _collectPickup(pk) {
    this.sound?.playRetroPickup?.() || this.sound?.playPickup?.(pk.kind);
    if (pk.kind === 'overdrive') {
      this.overdriveTimer = 15;
      this.score += 100;
      this.cb.onBanner?.(t('overdrivePickup'), true, 1.7);
    } else if (pk.kind === 'repair') {
      this.cargo.hp = Math.min(this.cargo.maxHp, this.cargo.hp + 30);
      this.player.armor = Math.min(this.player.maxArmor, this.player.armor + 25);
      this.truck.repairFlash = 0.8;
      this.score += 100;
      this._spawnPixelExplosion(this.truck.x, this.truck.y, 14, '#2ecc71');
      this.cb.onBanner?.(t('repairPickup'), true, 1.6);
    } else {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 35);
      this.score += 75;
      this._spawnPixelExplosion(this.player.x, this.player.y, 12, '#2ecc71');
      this.cb.onBanner?.(t('medkitPickup'), false, 1.5);
    }
    this._emitHud();
  }

  _spawnPixelExplosion(x, y, count = 14, color = '#f15a0a') {
    const palette = [color, '#ff5744', '#f5b041', '#ffd166', '#f4f4f5'];
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2);
      const spd = rand(28, 118);
      this.particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        sz: Math.random() < 0.4 ? 3 : 2,
        color: palette[i % palette.length],
        life: rand(0.22, 0.55),
        maxLife: 0.55
      });
    }
  }

  _addPopup(x, y, text, color = '#f4f4f5') {
    this.popups.push({ x, y, text, color, life: 0.9, maxLife: 0.9 });
  }

  _endRun(victory, reason) {
    this.state = 'gameover';
    this.mouse.down = false;
    this.touchFire = false;
    this.touchAim.active = false;
    this.touchAim.firing = false;
    this.victoryTimer = 0;

    this.player.armor = Math.max(0, safeNum(this.player.armor, 50));
    this.player.hp = Math.max(0, safeNum(this.player.hp, 100));
    this.cargo.hp = Math.max(0, Math.min(this.cargo.maxHp || 100, safeNum(this.cargo.hp, 100)));
    const cargoPct = Math.round((this.cargo.hp / Math.max(1, this.cargo.maxHp || 100)) * 100);
    let rankKey = 'rankC';
    if (this.score >= 4200 || (victory && cargoPct >= 75)) rankKey = 'rankS';
    else if (this.score >= 2000 || (victory && cargoPct >= 60)) rankKey = 'rankA';
    else if (this.score >= 850) rankKey = 'rankB';

    const outcome = {
      victory: Boolean(victory),
      reason,
      rankKey,
      cargoPct,
      score: Math.max(0, safeInt(this.score, 0)),
      wave: Math.max(1, safeInt(this.wave, 1)),
      kills: Math.max(0, safeInt(this.kills, 0)),
      version: '2d'
    };
    this.lastEndOutcome = outcome;
    this._emitHud();
    this.cb.onEndGame?.(outcome);
  }

  // ==================== MAIN UPDATE & RENDER ====================
  update(dt) {
    if (!this.active) return;
    if (this.state === 'playing') {
      this._updatePlaying(dt);
    }
    if (this.state !== 'idle') {
      this.render();
    }
  }

  _updatePlaying(dt) {
    this.totalRunSeconds += dt;
    this.roadScroll = (this.roadScroll + dt * 68) % 64;
    this.gantryY += dt * 52;
    if (this.gantryY > this.H + 24) this.gantryY = -30;
    for (let i = 0; i < this.coneOffsets.length; i++) {
      this.coneOffsets[i] = (this.coneOffsets[i] + dt * 64) % (this.H + 40);
    }
    this.truck.wheelPhase += dt * 11;
    if (this.truck.hitFlash > 0) this.truck.hitFlash -= dt;
    if (this.truck.repairFlash > 0) this.truck.repairFlash -= dt;

    // 1. Player movement (WASD / Arrows + Touch Virtual Joystick)
    let mx = 0, my = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;
    if (this.touchMove.active) {
      mx += this.touchMove.x;
      my += this.touchMove.y;
    }
    const mag = Math.hypot(mx, my);
    this.player.moving = mag > 0.05;
    if (this.player.moving) {
      const spd = this.player.speed * dt;
      this.player.x = clamp(this.player.x + (mx / Math.max(1, mag)) * spd, 14, this.W - 14);
      this.player.y = clamp(this.player.y + (my / Math.max(1, mag)) * spd, 42, this.H - 18);
      this.player.walkPhase += dt * 12;
    }

    // Keep player cleanly outside the 120t truck hull so sprites never overlap awkwardly
    const halfTW = this.truck.w * 0.55 + 10;
    const halfTH = this.truck.h * 0.55 + 8;
    if (Math.abs(this.player.x - this.truck.x) < halfTW && Math.abs(this.player.y - this.truck.y) < halfTH) {
      this.player.x = clamp(this.truck.x + (this.player.x >= this.truck.x ? halfTW : -halfTW), 14, this.W - 14);
    }

    // 2. Aiming (Full 360° — including straight UP and point-blank!)
    if (this.aimOverride) {
      this._aimAtPoint(this.aimOverride.x, this.aimOverride.y);
    } else if (this.touchFireAim.active && this.touchFireAim.dragged) {
      // Dragging on mobile FIRE button aims freely in any 360° direction
      const ax = this.player.x + this.touchFireAim.dx * 1.4;
      const ay = this.player.y + this.touchFireAim.dy * 1.4;
      this._aimAtPoint(ax, ay);
    } else if (this.touchAim.active) {
      this._aimAtPoint(this.touchAim.x, this.touchAim.y);
    } else if (this.keys.has('Space')) {
      if (!this._aimAtNearestEnemy()) {
        // keep current aim angle
      }
    } else if (this.mouse.inside && !this.touchFire && !this.touchFireAim.active) {
      this._aimAtPoint(this.mouse.x, this.mouse.y);
    } else if (this.touchFire || this.touchFireAim.active) {
      // Smart mobile FIRE tap: aim cleanly toward nearest enemy so one-handed iPhone play is effortless
      this._aimAtNearestEnemy();
    }

    if (this.player.muzzleFlash > 0) this.player.muzzleFlash -= dt;
    if (this.fireTimer > 0) this.fireTimer -= dt;
    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        this.ammo[this.weaponId] = WEAPONS[this.weaponId].mag;
        this._emitHud();
      }
    }

    // Continuous firing
    const wantsFire = this.mouse.down || this.keys.has('Space') || this.touchFire || this.touchAim.firing || this.touchFireAim.active;
    if (wantsFire) {
      this.fireWeapon();
    }

    // 3. Timers
    if (this.overdriveTimer > 0) this.overdriveTimer = Math.max(0, this.overdriveTimer - dt);
    if (this.escortTimer > 0) this.escortTimer = Math.max(0, this.escortTimer - dt);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 18);
    if (this.damageFlash > 0) {
      this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
      const df = document.getElementById('damage-flash');
      if (df) df.style.opacity = String(this.damageFlash);
    }
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= dt;
      if (this.hitMarkerTimer <= 0) {
        document.getElementById('hit-marker')?.classList.remove('show', 'crit');
      }
    }

    // 4. Wave spawning & progression
    if (this.victoryTimer > 0) {
      this.victoryTimer -= dt;
      if (this.victoryTimer <= 0) {
        this._endRun(true, 'win');
        return;
      }
    } else if (this.waveState === 'active') {
      if (this.spawnQueue.length > 0) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          const nextType = this.spawnQueue.shift();
          this.spawnEnemy(nextType);
          this.spawnTimer = Math.max(0.42, 1.25 - this.wave * 0.09);
        }
      } else if (this.enemies.length === 0) {
        this.score += 400;
        this.cargo.hp = Math.min(this.cargo.maxHp, this.cargo.hp + 16);
        this.sound?.playWaveClear?.();
        this.cb.onBanner?.(t('waveClear'), true, 2.2);
        this.waveState = 'intermission';
        this.waveIntermissionTimer = 2.8;
        if (this.wave >= MAX_WAVES) {
          this.score += Math.round(this.cargo.hp * 25);
          this.victoryTimer = 1.2;
        }
      }
    } else if (this.waveState === 'intermission') {
      this.waveIntermissionTimer -= dt;
      if (this.waveIntermissionTimer <= 0 && this.wave < MAX_WAVES) {
        this._startWave(this.wave + 1);
      }
    }

    // 5. Escort vehicle sweep
    if (this.escortVisual) {
      this.escortVisual.y -= this.escortVisual.speed * dt;
      if (!this.escortVisual.blasted) {
        this.escortVisual.blastTimer -= dt;
        if (this.escortVisual.blastTimer <= 0) this.escortVisual.blasted = true;
      }
      if (this.escortVisual.y < -110) this.escortVisual = null;
    }

    // 6. Enemies
    this._updateEnemies(dt);

    // 7. Player bullets
    this._updatePlayerBullets(dt);

    // 8. Enemy bullets
    this._updateEnemyBullets(dt);

    // 9. Pickups
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.life -= dt;
      pk.phase += dt * 4.2;
      const r = Math.hypot(pk.x - this.player.x, pk.y - this.player.y);
      if (r < 18) {
        this._collectPickup(pk);
        this.pickups.splice(i, 1);
      } else if (pk.life <= 0) {
        this.pickups.splice(i, 1);
      }
    }

    // 10. Particles & floating popups
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.max(0, 1 - dt * 4);
      p.vy *= Math.max(0, 1 - dt * 4);
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      pop.y -= dt * 22;
      if (pop.life <= 0) this.popups.splice(i, 1);
    }

    // 11. Periodic HUD sync
    this.hudSyncTimer += dt;
    if (this.hudSyncTimer >= 0.08) {
      this.hudSyncTimer = 0;
      this._emitHud();
    }
  }

  _updateEnemies(dt) {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead) {
        this.enemies.splice(i, 1);
        continue;
      }
      if (e.hitFlash > 0) e.hitFlash -= dt;
      if (e.ramCooldown > 0) e.ramCooldown = Math.max(0, e.ramCooldown - dt);
      e.phase += dt * 3.2;

      const targetX = e.attackTarget === 'cargo' ? this.truck.x : this.player.x;
      const targetY = e.attackTarget === 'cargo' ? this.truck.y : this.player.y;
      const dx = targetX - e.x;
      const dy = targetY - e.y;
      const d = Math.hypot(dx, dy) || 1;
      e.angle = Math.atan2(dy, dx);

      // Advance toward engagement range (keep slight standoff for ranged fire)
      const desiredDist = e.type === 'buggy' ? 32 : (e.type === 'heavy' ? 54 : 62);
      if (d > desiredDist) {
        e.x = clamp(e.x + (dx / d) * e.speed * dt, 12, this.W - 12);
        e.y = clamp(e.y + (dy / d) * e.speed * dt, 12, this.H - 14);
      } else if (e.type === 'drone') {
        // Strafe smoothly around target
        const perpX = -dy / d, perpY = dx / d;
        const dirSign = Math.sin(e.phase) >= 0 ? 1 : -1;
        e.x = clamp(e.x + perpX * dirSign * e.speed * 0.72 * dt, 12, this.W - 12);
        e.y = clamp(e.y + perpY * dirSign * e.speed * 0.72 * dt, 12, this.H - 14);
      }

      // Keep enemies cleanly inside visible arena
      e.x = clamp(e.x, 12, this.W - 12);
      e.y = clamp(e.y, 12, this.H - 14);

      // Continuous enemy fire (finite guard so passive player reliably loses organically!)
      if (!Number.isFinite(e.fireCooldown)) e.fireCooldown = rand(0.4, 1.0);
      e.fireCooldown -= dt;
      if (e.fireCooldown <= 0) {
        const waveFactor = Math.max(0.58, 1 - (this.wave - 1) * 0.055);
        e.fireCooldown = Math.max(0.55, (e.fireRate || 2.0) * waveFactor * rand(0.85, 1.15));
        this._enemyFire(e);
      }

      // Close-range buggy ram damage (aligned to actual truck & player positions!)
      const dTruck = Math.hypot(e.x - this.truck.x, e.y - this.truck.y);
      if (e.type === 'buggy' && dTruck < 30) {
        this._damageCargo(e.cargoDmg * 1.1);
        e.hp -= 38;
        this._spawnPixelExplosion(e.x, e.y, 8, '#f15a0a');
        if (e.hp <= 0) {
          e.dead = true;
          this._damageEnemy(e, 999, false, false);
        }
        continue;
      }
      const dPlayer = Math.hypot(e.x - this.player.x, e.y - this.player.y);
      if (e.type === 'buggy' && e.ramCooldown <= 0 && dPlayer < 19) {
        e.ramCooldown = 1.1;
        this._damagePlayer(e.playerDmg + 4);
      }
    }
  }

  _updatePlayerBullets(dt) {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      const px = b.x, py = b.y;
      b.life -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      let remove = b.life <= 0 || b.x < -10 || b.x > this.W + 10 || b.y < -10 || b.y > this.H + 10;

      if (!remove) {
        // Swept check against enemies so fast retro bullets never tunnel at low FPS
        const segX = b.x - px, segY = b.y - py;
        const segLenSq = segX * segX + segY * segY || 1;
        for (const e of this.enemies) {
          if (e.dead) continue;
          const tProj = clamp(((e.x - px) * segX + (e.y - py) * segY) / segLenSq, 0, 1);
          const cx = px + segX * tProj, cy = py + segY * tProj;
          const hitR = e.r + b.r + 2;
          if (dist2(cx, cy, e.x, e.y) <= hitR * hitR) {
            const crit = Math.random() < 0.18;
            const dmg = Math.round(b.dmg * (crit ? 1.5 : 1));
            this._damageEnemy(e, dmg, crit, false);
            this._spawnPixelExplosion(b.x, b.y, b.heavy ? 12 : 6, b.heavy ? '#ffd166' : '#ff784a');

            if (b.splash > 0) {
              for (const other of this.enemies) {
                if (other.dead || other === e) continue;
                if (Math.hypot(other.x - b.x, other.y - b.y) <= b.splash) {
                  this._damageEnemy(other, Math.round(b.dmg * 0.55), false, false);
                }
              }
            }
            if (b.pierce > 0) {
              b.pierce--;
              b.dmg = Math.round(b.dmg * 0.7);
            } else {
              remove = true;
              break;
            }
          }
        }
      }

      if (remove) this.bullets.splice(i, 1);
    }
  }

  _updateEnemyBullets(dt) {
    for (let i = this.enemyBullets.length - 1; i >= 0; i--) {
      const b = this.enemyBullets[i];
      const px = b.x, py = b.y;
      b.life -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      let remove = b.life <= 0 || b.x < -8 || b.x > this.W + 8 || b.y < -8 || b.y > this.H + 8;

      if (!remove && this.state === 'playing') {
        const segX = b.x - px, segY = b.y - py;
        const segLenSq = segX * segX + segY * segY || 1;

        const tP = clamp(((this.player.x - px) * segX + (this.player.y - py) * segY) / segLenSq, 0, 1);
        const hitP = dist2(px + segX * tP, py + segY * tP, this.player.x, this.player.y) <= (this.player.r + b.r + 3) ** 2;

        const tC = clamp(((this.truck.x - px) * segX + (this.truck.y - py) * segY) / segLenSq, 0, 1);
        const hitC = Math.abs((px + segX * tC) - this.truck.x) <= (this.truck.w * 0.55 + b.r) &&
                     Math.abs((py + segY * tC) - this.truck.y) <= (this.truck.h * 0.55 + b.r);

        if (b.targetIsCargo) {
          if (hitC) { this._damageCargo(b.cargoDmg); remove = true; }
          else if (hitP) { this._damagePlayer(b.dmg); remove = true; }
        } else {
          if (hitP) { this._damagePlayer(b.dmg); remove = true; }
          else if (hitC) { this._damageCargo(b.cargoDmg * 0.5); remove = true; }
        }
      }
      if (remove) this.enemyBullets.splice(i, 1);
    }
  }

  // ==================== HANDCRAFTED PIXEL-ART RENDERER ====================
  render() {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const shakeX = this.shake > 0.2 ? Math.round((Math.random() - 0.5) * this.shake) : 0;
    const shakeY = this.shake > 0.2 ? Math.round((Math.random() - 0.5) * this.shake) : 0;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    this._drawBackdrop(ctx);
    this._drawHighwayGantry(ctx);
    this._drawConvoyTruck(ctx);
    this._drawPickups(ctx);
    this._drawEnemies(ctx);
    this._drawEscortRig(ctx);
    this._drawPlayer(ctx);
    this._drawBullets(ctx);
    this._drawParticles(ctx);
    this._drawPopups(ctx);
    this._drawCrosshair(ctx);

    ctx.restore();
  }

  _drawBackdrop(ctx) {
    const W = this.W, H = this.H;
    const leftShoulder = Math.max(54, Math.round(W * 0.14));
    const rightShoulder = W - leftShoulder;

    // Quarry / night industrial ground
    ctx.fillStyle = '#101216';
    ctx.fillRect(-10, -10, W + 20, H + 20);

    // Subtle twinkling pixel stars on upper flanks
    for (const s of this.stars) {
      const sx = Math.floor(s.x * W);
      const sy = Math.floor(s.y * Math.min(H * 0.32, 90));
      if (sx > leftShoulder && sx < rightShoulder) continue;
      const tw = Math.sin(this.totalRunSeconds * 2.5 + s.blink) > -0.2;
      ctx.fillStyle = tw ? '#f4f4f5' : '#5a606e';
      ctx.fillRect(sx, sy, s.sz, s.sz);
    }

    // Parallax pixel quarry ridge silhouettes on flanks
    ctx.fillStyle = '#191d24';
    for (let y = -32; y < H + 32; y += 16) {
      const offset = Math.floor((this.roadScroll * 0.28) % 16);
      const ry = y + offset;
      const jagL = Math.floor(Math.sin(ry * 0.06) * 8);
      const jagR = Math.floor(Math.cos(ry * 0.05) * 8);
      ctx.fillRect(0, ry, Math.max(8, leftShoulder - 10 + jagL), 16);
      ctx.fillRect(rightShoulder + 10 + jagR, ry, Math.max(8, W - rightShoulder), 16);
    }

    // Side industrial barriers & hazard stripes
    ctx.fillStyle = '#2b3038';
    ctx.fillRect(leftShoulder - 4, -10, 5, H + 20);
    ctx.fillRect(rightShoulder - 1, -10, 5, H + 20);

    // Asphalt highway corridor (a touch brighter so sprites & enemies pop crisply)
    ctx.fillStyle = '#232834';
    ctx.fillRect(leftShoulder, -10, rightShoulder - leftShoulder, H + 20);

    // Subtle asphalt pixel texture & tire tracks
    ctx.fillStyle = '#1a1f2b';
    ctx.fillRect(leftShoulder + 12, -10, 14, H + 20);
    ctx.fillRect(rightShoulder - 26, -10, 14, H + 20);

    // Crimson outer lane trim stripes (authentic Тралыч red)
    ctx.fillStyle = '#e53935';
    ctx.fillRect(leftShoulder + 1, -10, 2, H + 20);
    ctx.fillRect(rightShoulder - 3, -10, 2, H + 20);

    // Scrolling dashed white center lane lines
    ctx.fillStyle = 'rgba(244,244,245,0.62)';
    const roadW = rightShoulder - leftShoulder;
    const lane1 = Math.round(leftShoulder + roadW * 0.36);
    const lane2 = Math.round(leftShoulder + roadW * 0.68);
    for (let y = -64; y < H + 64; y += 32) {
      const dy = Math.floor(y + this.roadScroll);
      ctx.fillRect(lane1, dy, 2, 14);
      ctx.fillRect(lane2, dy, 2, 14);
    }

    // Scrolling amber-white hazard blocks along highway curbs
    for (let y = -32; y < H + 32; y += 20) {
      const dy = Math.floor(y + (this.roadScroll % 20));
      const alt = ((Math.floor((y + this.roadScroll) / 20)) & 1) === 0;
      ctx.fillStyle = alt ? '#f15a0a' : '#d4d7de';
      ctx.fillRect(leftShoulder - 3, dy, 3, 10);
      ctx.fillRect(rightShoulder, dy, 3, 10);
    }

    // Scrolling pixel roadside traffic cones
    for (const cy of this.coneOffsets) {
      const iy = Math.floor(cy) - 16;
      this._drawPixelCone(ctx, leftShoulder - 14, iy);
      this._drawPixelCone(ctx, rightShoulder + 10, iy);
    }
  }

  _drawPixelCone(ctx, x, y) {
    x = Math.round(x); y = Math.round(y);
    ctx.fillStyle = '#111214';
    ctx.fillRect(x - 1, y + 7, 10, 3);
    ctx.fillStyle = '#f15a0a';
    ctx.fillRect(x + 1, y + 2, 6, 5);
    ctx.fillRect(x + 2, y, 4, 3);
    ctx.fillStyle = '#f4f4f5';
    ctx.fillRect(x + 1, y + 4, 6, 2);
  }

  _drawHighwayGantry(ctx) {
    const W = this.W;
    const gy = Math.round(this.gantryY);
    if (gy < -24 || gy > this.H + 20) return;
    const leftShoulder = Math.max(54, Math.round(W * 0.14));
    const rightShoulder = W - leftShoulder;

    // Steel gantry columns
    ctx.fillStyle = '#3b424e';
    ctx.fillRect(leftShoulder - 6, gy - 6, 4, 18);
    ctx.fillRect(rightShoulder + 2, gy - 6, 4, 18);
    ctx.fillStyle = '#525b6b';
    ctx.fillRect(leftShoulder - 8, gy, (rightShoulder - leftShoulder) + 16, 4);

    // Pixel ТРАЛЫЧ overhead banner sign (high-contrast unmistakable branding!)
    const bw = Math.min(116, rightShoulder - leftShoulder - 12);
    const bx = Math.round((W - bw) / 2);
    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(bx, gy - 8, bw, 17);
    ctx.fillStyle = '#e53935';
    ctx.fillRect(bx, gy - 8, bw, 3);
    ctx.fillRect(bx, gy + 6, bw, 3);
    ctx.fillStyle = '#ff5744';
    ctx.fillRect(bx + 3, gy - 8 + 4, bw - 6, 1);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('>>>ТРАЛЫЧ<<<', bx + bw / 2, gy + 3);

    // Amber oversized-cargo sub-sign
    ctx.fillStyle = '#f5b041';
    ctx.fillRect(bx + 6, gy + 9, bw - 12, 4);
    ctx.fillStyle = '#111214';
    ctx.font = 'bold 5px monospace';
    ctx.fillText('120Т', bx + bw / 2, gy + 13);

    // Flashing crimson gantry beacons
    const blink = Math.floor(this.totalRunSeconds * 6) % 2 === 0;
    ctx.fillStyle = blink ? '#ff5744' : '#7f1d1d';
    ctx.fillRect(leftShoulder - 8, gy - 9, 5, 4);
    ctx.fillRect(rightShoulder + 3, gy - 9, 5, 4);
  }

  _drawConvoyTruck(ctx) {
    const x = Math.round(this.truck.x);
    const y = Math.round(this.truck.y);
    const flash = this.truck.hitFlash > 0;
    const repair = this.truck.repairFlash > 0;
    const blink = Math.floor(this.totalRunSeconds * (this.cargo.hp < 35 ? 12 : 5)) % 2 === 0;
    const wheelOff = Math.floor(Math.sin(this.truck.wheelPhase) * 2);

    // Ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x - 18, y - 40, 40, 86);

    // --- 120t LOWBOY TRAILER + YELLOW EXCAVATOR (lower part) ---
    // Wheels on trailer
    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(x - 19, y + 8 + wheelOff, 5, 9);
    ctx.fillRect(x + 15, y + 8 - wheelOff, 5, 9);
    ctx.fillRect(x - 19, y + 26 - wheelOff, 5, 9);
    ctx.fillRect(x + 15, y + 26 + wheelOff, 5, 9);

    // Lowboy steel deck & crimson rails
    ctx.fillStyle = flash ? '#ff8a80' : '#2d323c';
    ctx.fillRect(x - 15, y - 2, 30, 46);
    ctx.fillStyle = repair ? '#2ecc71' : '#e53935';
    ctx.fillRect(x - 15, y - 2, 3, 46);
    ctx.fillRect(x + 12, y - 2, 3, 46);

    // Rear oversize red-white chevron bumper
    for (let i = -14; i < 14; i += 5) {
      ctx.fillStyle = (i & 1) === 0 ? '#f4f4f5' : '#e53935';
      ctx.fillRect(x + i, y + 42, 5, 4);
    }

    // --- YELLOW 120-TON TRACKED EXCAVATOR ON LOWBOY ---
    // Crawler tracks
    ctx.fillStyle = '#111214';
    ctx.fillRect(x - 12, y + 4, 6, 32);
    ctx.fillRect(x + 6, y + 4, 6, 32);
    // Yellow excavator machinery body
    ctx.fillStyle = flash ? '#ffffff' : '#f5b041';
    ctx.fillRect(x - 9, y + 8, 18, 24);
    ctx.fillStyle = flash ? '#ffe0b2' : '#ffd166';
    ctx.fillRect(x - 8, y + 10, 10, 12);
    // Operator cab glass
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x - 7, y + 11, 8, 8);
    // Articulated excavator boom arm + steel bucket
    ctx.fillStyle = '#f15a0a';
    ctx.fillRect(x + 1, y - 8, 5, 18);
    ctx.fillRect(x - 4, y - 14, 10, 6);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(x - 7, y - 16, 11, 5);

    // --- RED ТРАЛЫЧ TRACTOR CAB (upper front) ---
    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(x - 18, y - 34 + wheelOff, 5, 10);
    ctx.fillRect(x + 14, y - 34 - wheelOff, 5, 10);
    ctx.fillRect(x - 18, y - 16 - wheelOff, 5, 10);
    ctx.fillRect(x + 14, y - 16 + wheelOff, 5, 10);

    // Cab hull
    ctx.fillStyle = flash ? '#ff8a80' : '#e53935';
    ctx.fillRect(x - 13, y - 39, 26, 32);
    ctx.fillStyle = '#b02a27';
    ctx.fillRect(x - 11, y - 39, 22, 8);
    // Windshield
    ctx.fillStyle = '#93c5fd';
    ctx.fillRect(x - 10, y - 34, 20, 10);
    ctx.fillStyle = '#dbeafe';
    ctx.fillRect(x - 8, y - 33, 8, 3);
    // Twin headlights
    ctx.fillStyle = '#fff1d0';
    ctx.fillRect(x - 11, y - 41, 5, 3);
    ctx.fillRect(x + 6, y - 41, 5, 3);
    // Amber roof beacons
    ctx.fillStyle = blink ? '#ffd166' : '#f15a0a';
    ctx.fillRect(x - 10, y - 40, 4, 3);
    ctx.fillRect(x + 6, y - 40, 4, 3);
    // Crisp ТРАЛЫЧ brand plate on the red cab
    ctx.fillStyle = '#111214';
    ctx.fillRect(x - 11, y - 21, 22, 9);
    ctx.strokeStyle = '#ff5744';
    ctx.strokeRect(x - 11, y - 21, 22, 9);
    ctx.fillStyle = '#f4f4f5';
    ctx.font = 'bold 6px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('ТРАЛЫЧ', x, y - 14);

    // Floating pixel Cargo HP bar right above truck
    const barW = 38;
    const barX = x - barW / 2;
    const barY = y - 50;
    ctx.fillStyle = '#111214';
    ctx.fillRect(barX - 1, barY - 1, barW + 2, 6);
    const pct = clamp(this.cargo.hp / this.cargo.maxHp, 0, 1);
    ctx.fillStyle = pct > 0.55 ? '#2ecc71' : (pct > 0.3 ? '#f5b041' : '#e53935');
    ctx.fillRect(barX, barY, Math.round(barW * pct), 4);
    ctx.fillStyle = '#f4f4f5';
    ctx.font = 'bold 7px monospace';
    ctx.fillText(`${Math.round(pct * 100)}%`, x, barY - 3);
  }

  _drawPlayer(ctx) {
    const p = this.player;
    const px = Math.round(p.x);
    const py = Math.round(p.y);
    const bob = p.moving ? Math.round(Math.sin(p.walkPhase) * 1.4) : 0;

    // Ground shadow & subtle crimson-cyan defender ring
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(px - 8, py + 4, 16, 6);
    ctx.strokeStyle = 'rgba(255,87,68,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px - 11, py - 11, 22, 22);

    // 360° rotating weapon barrel (drawn first so it emerges cleanly from defender center)
    const ang = p.angle;
    const bx = px + Math.cos(ang) * 6;
    const by = py + Math.sin(ang) * 6;
    const tx = px + Math.cos(ang) * 15;
    const ty = py + Math.sin(ang) * 15;
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.strokeStyle = '#f4f4f5';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    // Muzzle flash pixels!
    if (p.muzzleFlash > 0) {
      ctx.fillStyle = '#fff1a8';
      ctx.fillRect(Math.round(tx) - 3, Math.round(ty) - 3, 6, 6);
      ctx.fillStyle = '#ff5744';
      ctx.fillRect(Math.round(tx + Math.cos(ang) * 4) - 2, Math.round(ty + Math.sin(ang) * 4) - 2, 4, 4);
    }

    // Armored boots
    ctx.fillStyle = '#1f242d';
    ctx.fillRect(px - 7, py + 4 + bob, 5, 5);
    ctx.fillRect(px + 2, py + 4 - bob, 5, 5);

    // Crimson & charcoal armored escort torso
    ctx.fillStyle = '#111214';
    ctx.fillRect(px - 8, py - 8 + bob, 16, 15);
    ctx.fillStyle = '#e53935';
    ctx.fillRect(px - 6, py - 7 + bob, 12, 13);
    ctx.fillStyle = '#ff5744';
    ctx.fillRect(px - 6, py - 7 + bob, 12, 3);

    // Tactical helmet + glowing visor oriented toward aim
    ctx.fillStyle = '#212429';
    ctx.fillRect(px - 5, py - 6 + bob, 10, 8);
    ctx.fillStyle = '#38bdf8';
    const vx = Math.round(px + Math.cos(ang) * 3) - 2;
    const vy = Math.round(py - 2 + Math.sin(ang) * 2) + bob;
    ctx.fillRect(vx, vy, 5, 3);

    // Overdrive glow aura
    if (this.overdriveTimer > 0) {
      ctx.strokeStyle = Math.floor(this.totalRunSeconds * 14) % 2 === 0 ? '#ff5744' : '#f5b041';
      ctx.lineWidth = 2;
      ctx.strokeRect(px - 12, py - 12, 24, 24);
    }
  }

  _drawEnemies(ctx) {
    for (const e of this.enemies) {
      if (e.dead) continue;
      const ex = Math.round(e.x);
      const ey = Math.round(e.y);
      const flash = e.hitFlash > 0;

      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.fillRect(ex - e.r, ey + e.r - 3, e.r * 2, 5);

      if (e.type === 'buggy') {
        // Hijack Raider Buggy pixel sprite
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(e.angle + Math.PI / 2);
        // Wheels
        ctx.fillStyle = '#090a0c';
        ctx.fillRect(-10, -6, 4, 5);
        ctx.fillRect(6, -6, 4, 5);
        ctx.fillRect(-10, 3, 4, 5);
        ctx.fillRect(6, 3, 4, 5);
        // Hull
        ctx.fillStyle = flash ? '#ffffff' : '#2a2228';
        ctx.fillRect(-6, -9, 12, 18);
        ctx.fillStyle = flash ? '#ffd166' : '#b02a27';
        ctx.fillRect(-5, -8, 10, 7);
        // Hostile glowing red hood visor
        ctx.fillStyle = '#ff3b30';
        ctx.fillRect(-4, -8, 8, 3);
        // Turret cannon
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(-1, -14, 3, 7);
        ctx.restore();
      } else if (e.type === 'drone') {
        // Hovering Retro Assault Drone pixel saucer
        const hover = Math.round(Math.sin(e.phase * 2.2) * 2);
        const dy = ey + hover;
        // Spinning amber rotor pods
        const rotorW = Math.floor(e.phase * 8) % 2 === 0 ? 6 : 3;
        ctx.fillStyle = '#f15a0a';
        ctx.fillRect(ex - 11, dy - 4, rotorW, 2);
        ctx.fillRect(ex + 11 - rotorW, dy - 4, rotorW, 2);
        ctx.fillRect(ex - 11, dy + 3, rotorW, 2);
        ctx.fillRect(ex + 11 - rotorW, dy + 3, rotorW, 2);
        // Saucer armored shell
        ctx.fillStyle = flash ? '#ffffff' : '#394150';
        ctx.fillRect(ex - 7, dy - 6, 14, 12);
        ctx.fillStyle = flash ? '#ff8a80' : '#212429';
        ctx.fillRect(ex - 5, dy - 7, 10, 14);
        // Glowing central optical sensor eye
        ctx.fillStyle = '#ff3b30';
        ctx.fillRect(ex - 3, dy - 3, 6, 6);
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(ex - 1, dy - 1, 2, 2);
      } else {
        // Heavy Armored Walker Boss Mech
        const stomp = Math.round(Math.sin(e.phase * 2) * 2);
        // Stomping legs
        ctx.fillStyle = '#181a1f';
        ctx.fillRect(ex - 11, ey + 4 + stomp, 7, 10);
        ctx.fillRect(ex + 4, ey + 4 - stomp, 7, 10);
        // Shoulder pauldrons & twin cannons
        ctx.fillStyle = '#475569';
        ctx.fillRect(ex - 16, ey - 9, 6, 14);
        ctx.fillRect(ex + 10, ey - 9, 6, 14);
        // Heavy armored chest
        ctx.fillStyle = flash ? '#ffffff' : '#2c2429';
        ctx.fillRect(ex - 11, ey - 12, 22, 18);
        // Glowing crimson reactor core
        ctx.fillStyle = '#e53935';
        ctx.fillRect(ex - 5, ey - 7, 10, 8);
        ctx.fillStyle = '#ff5744';
        ctx.fillRect(ex - 3, ey - 5, 6, 4);
        // Top warning beacon
        ctx.fillStyle = Math.floor(this.totalRunSeconds * 10) % 2 === 0 ? '#f5b041' : '#f15a0a';
        ctx.fillRect(ex - 3, ey - 16, 6, 3);

        // Boss HP bar overhead
        const bw = 28;
        const hpPct = clamp(e.hp / e.maxHp, 0, 1);
        ctx.fillStyle = '#111214';
        ctx.fillRect(ex - bw / 2 - 1, ey - 22, bw + 2, 5);
        ctx.fillStyle = '#ff3b30';
        ctx.fillRect(Math.round(ex - bw / 2), ey - 21, Math.round(bw * hpPct), 3);
      }
    }
  }

  _drawEscortRig(ctx) {
    if (!this.escortVisual) return;
    const ev = this.escortVisual;
    const ex = Math.round(ev.x);
    const ey = Math.round(ev.y);
    const blink = Math.floor(this.totalRunSeconds * 20) % 2 === 0;

    // Crimson blast shockwave beam ahead of escort vehicle
    if (!ev.blasted) {
      ctx.fillStyle = 'rgba(255, 87, 68, 0.35)';
      ctx.fillRect(0, ey - 36, this.W, 30);
    }

    // Fiery pixel exhaust plume
    ctx.fillStyle = '#f5b041';
    ctx.fillRect(ex - 12, ey + 36, 24, 20);
    ctx.fillStyle = '#ff5744';
    ctx.fillRect(ex - 7, ey + 36, 14, 28);

    // Massive red Тралыч Escort Truck rocketing up corridor
    ctx.fillStyle = '#111214';
    ctx.fillRect(ex - 22, ey - 36, 44, 74);
    ctx.fillStyle = '#e53935';
    ctx.fillRect(ex - 18, ey - 32, 36, 66);
    ctx.fillStyle = '#ff5744';
    ctx.fillRect(ex - 16, ey - 32, 32, 10);
    // Windshield
    ctx.fillStyle = '#dbeafe';
    ctx.fillRect(ex - 13, ey - 22, 26, 14);
    // Flashing red & amber strobe lightbar
    ctx.fillStyle = blink ? '#fff1a8' : '#ff3b30';
    ctx.fillRect(ex - 14, ey - 35, 10, 4);
    ctx.fillStyle = blink ? '#ff3b30' : '#ffd166';
    ctx.fillRect(ex + 4, ey - 35, 10, 4);
    // Brand label
    ctx.fillStyle = '#111214';
    ctx.fillRect(ex - 16, ey + 10, 32, 13);
    ctx.fillStyle = '#f4f4f5';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('ТРАЛЫЧ', ex, ey + 20);
  }

  _drawPickups(ctx) {
    for (const pk of this.pickups) {
      const bob = Math.round(Math.sin(pk.phase) * 2.5);
      const x = Math.round(pk.x);
      const y = Math.round(pk.y + bob);
      const blink = Math.floor(this.totalRunSeconds * 8) % 2 === 0;
      const color = pk.kind === 'overdrive' ? '#ff5744' : (pk.kind === 'repair' ? '#f5b041' : '#2ecc71');

      // Outer pixel halo
      ctx.fillStyle = color;
      ctx.globalAlpha = blink ? 0.45 : 0.25;
      ctx.fillRect(x - 9, y - 9, 18, 18);
      ctx.globalAlpha = 1;

      // Core box
      ctx.fillStyle = '#111214';
      ctx.fillRect(x - 6, y - 6, 12, 12);
      ctx.fillStyle = color;
      ctx.fillRect(x - 5, y - 5, 10, 10);

      // Symbol inside
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      const sym = pk.kind === 'overdrive' ? 'Н' : (pk.kind === 'repair' ? 'Т' : '+');
      ctx.fillText(sym, x, y + 3);
    }
  }

  _drawBullets(ctx) {
    for (const b of this.bullets) {
      const bx = Math.round(b.x), by = Math.round(b.y);
      if (b.heavy) {
        ctx.fillStyle = '#f15a0a';
        ctx.fillRect(bx - 4, by - 4, 8, 8);
        ctx.fillStyle = '#fff1a8';
        ctx.fillRect(bx - 2, by - 2, 4, 4);
      } else {
        ctx.fillStyle = '#ff5744';
        ctx.fillRect(bx - 2, by - 2, 5, 5);
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(bx - 1, by - 1, 3, 3);
      }
    }
    for (const b of this.enemyBullets) {
      const bx = Math.round(b.x), by = Math.round(b.y);
      if (b.heavy) {
        ctx.fillStyle = '#f15a0a';
        ctx.fillRect(bx - 4, by - 4, 8, 8);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(bx - 2, by - 2, 4, 4);
      } else {
        ctx.fillStyle = '#ff2a2a';
        ctx.fillRect(bx - 2, by - 2, 4, 4);
      }
    }
  }

  _drawParticles(ctx) {
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.sz, p.sz);
    }
    ctx.globalAlpha = 1;
  }

  _drawPopups(ctx) {
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    for (const pop of this.popups) {
      ctx.globalAlpha = clamp(pop.life / pop.maxLife, 0, 1);
      ctx.fillStyle = '#111214';
      ctx.fillText(pop.text, Math.round(pop.x) + 1, Math.round(pop.y) + 1);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, Math.round(pop.x), Math.round(pop.y));
    }
    ctx.globalAlpha = 1;
  }

  _drawCrosshair(ctx) {
    if (this.state !== 'playing') return;
    let cx, cy;
    if (this.aimOverride) {
      cx = this.aimOverride.x; cy = this.aimOverride.y;
    } else if (this.touchAim.active) {
      cx = this.touchAim.x; cy = this.touchAim.y;
    } else if (this.touchFireAim.active && this.touchFireAim.dragged) {
      cx = this.player.x + this.touchFireAim.dx * 1.4;
      cy = this.player.y + this.touchFireAim.dy * 1.4;
    } else if (this.mouse.inside) {
      cx = this.mouse.x; cy = this.mouse.y;
    } else {
      cx = this.player.x + Math.cos(this.player.angle) * 32;
      cy = this.player.y + Math.sin(this.player.angle) * 32;
    }
    cx = Math.round(cx); cy = Math.round(cy);
    const col = this.hitMarkerTimer > 0 ? '#ffd166' : '#f4f4f5';
    ctx.fillStyle = col;
    ctx.fillRect(cx - 7, cy, 5, 1);
    ctx.fillRect(cx + 3, cy, 5, 1);
    ctx.fillRect(cx, cy - 7, 1, 5);
    ctx.fillRect(cx, cy + 3, 1, 5);
    ctx.fillStyle = '#ff5744';
    ctx.fillRect(cx - 1, cy - 1, 2, 2);
  }

  _emitHud() {
    this.player.armor = Math.max(0, safeNum(this.player.armor, 50));
    this.player.hp = Math.max(0, safeNum(this.player.hp, 100));
    this.cargo.hp = Math.max(0, Math.min(this.cargo.maxHp || 100, safeNum(this.cargo.hp, 100)));
    if (!Number.isFinite(this.ammo[1])) this.ammo[1] = WEAPONS[1].mag;
    if (!Number.isFinite(this.ammo[2])) this.ammo[2] = WEAPONS[2].mag;
    const wid = this.weaponId === 2 ? 2 : 1;
    this.weaponId = wid;
    const w = WEAPONS[wid] || WEAPONS[1];
    this.cb.onHudUpdate?.({
      wave: Math.max(1, safeInt(this.wave, 1)),
      sectorKey: this._sectorKey(this.wave) || this._sectorKey(1),
      score: Math.max(0, safeInt(this.score, 0)),
      kills: Math.max(0, safeInt(this.kills, 0)),
      cargoHp: Math.round(this.cargo.hp),
      cargoMaxHp: this.cargo.maxHp || 100,
      playerHp: Math.ceil(this.player.hp),
      playerMaxHp: this.player.maxHp || 100,
      armor: Math.ceil(this.player.armor),
      armorMax: this.player.maxArmor || 100,
      weaponId: wid,
      ammoCur: safeInt(this.ammo[wid], safeInt(w.mag, 30)),
      ammoMax: safeInt(w.mag, 30),
      reloading: this.reloading,
      escortTimer: Math.max(0, safeNum(this.escortTimer, 0)),
      escortCooldown: ESCORT_COOLDOWN,
      overdriveTimer: Math.max(0, safeNum(this.overdriveTimer, 0)),
      version: '2d'
    });
  }

  // ==================== DIAGNOSTIC & VERIFICATION HELPERS ====================
  samplePixels() {
    if (!this.ctx || !this.canvas) return null;
    this.render();
    const w = this.canvas.width, h = this.canvas.height;
    const samples = [];
    for (const [fx, fy] of [[0.25, 0.25], [0.5, 0.5], [0.75, 0.5], [0.25, 0.75], [0.65, 0.35]]) {
      const px = this.ctx.getImageData(Math.floor(w * fx), Math.floor(h * fy), 1, 1).data;
      samples.push([px[0], px[1], px[2], px[3]]);
    }
    // Also measure distinct non-background colors across a coarse grid to verify rich rendering
    const seen = new Set();
    for (let gx = 0; gx < 12; gx++) {
      for (let gy = 0; gy < 8; gy++) {
        const d = this.ctx.getImageData(Math.floor((w * (gx + 0.5)) / 12), Math.floor((h * (gy + 0.5)) / 8), 1, 1).data;
        seen.add(`${d[0] >> 4}_${d[1] >> 4}_${d[2] >> 4}`);
      }
    }
    return { width: w, height: h, samples, distinctColorBuckets: seen.size };
  }

  getDebugState() {
    return {
      active: this.active,
      state: this.state,
      crtEnabled: this.crtEnabled,
      canvasW: this.W,
      canvasH: this.H,
      wave: this.wave,
      waveState: this.waveState,
      score: this.score,
      kills: this.kills,
      cargoHp: Math.round(this.cargo.hp),
      playerHp: Math.round(this.player.hp),
      armor: Math.round(this.player.armor),
      weaponId: this.weaponId,
      ammo: { ...this.ammo },
      escortReady: this.escortTimer <= 0,
      escortTimer: Number(this.escortTimer.toFixed(1)),
      overdriveTimer: Number(this.overdriveTimer.toFixed(1)),
      playerPos: { x: Number(this.player.x.toFixed(1)), y: Number(this.player.y.toFixed(1)), angle: Number(this.player.angle.toFixed(3)) },
      truckPos: { x: Number(this.truck.x.toFixed(1)), y: Number(this.truck.y.toFixed(1)) },
      enemiesCount: this.enemies.length,
      bulletsCount: this.bullets.length,
      enemyBulletsCount: this.enemyBullets.length,
      totalRunSeconds: Number(this.totalRunSeconds.toFixed(2)),
      fireCooldownsFinite: this.enemies.every((e) => Number.isFinite(e.fireCooldown)),
      endOutcome: this.lastEndOutcome || null
    };
  }
}
