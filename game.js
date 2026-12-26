import * as THREE from './vendor/three.module.min.js';
import { t, getLang, setLang } from './i18n.js';
import { SoundEngine } from './audio.js';
import { TralychNet } from './net.js';

const CONFIG = {
  corridorHalfWidth: 12.2,
  zMin: -24,
  zMax: 19,
  truckX: -4.6,
  truckZ: -3.5,
  cargoBox: { minX: -7.0, maxX: -1.5, minY: 0.15, maxY: 4.8, minZ: -7.8, maxZ: 6.0 },
  escortCooldown: 14,
  weapons: {
    1: { id: 1, mag: 30, fireRate: 0.135, reload: 1.25, dmg: 34, spread: 0.012, splash: 0 },
    2: { id: 2, mag: 8, fireRate: 0.62, reload: 1.75, dmg: 125, spread: 0.004, splash: 4.5 }
  },
  maxWaves: 8
};

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, s) { return a + (b - a) * s; }
function rand(a, b) { return a + Math.random() * (b - a); }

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
    this.sound = new SoundEngine();
    this.lang = getLang();
    this.state = 'menu'; // menu | playing | paused | gameover
    this.runMode = 'solo'; // solo | online
    this.callsign = this._loadCallsign();
    this.roomCode = null;
    this.roomRoster = [];
    this.scoreSubmitted = false;
    this.lastEndOutcome = null;
    this.victoryTimer = 0;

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
    this.pointerLocked = false;
    this.hasLockedOnce = false;
    this.touchMove = { x: 0, y: 0, active: false };
    this.touchFire = false;
    this.touchLookId = null;
    this.touchLookLast = { x: 0, y: 0 };
    this.lastMouse = { x: null, y: null };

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
      startSolo: () => this.startGame('solo'),
      fireWeapon: () => this._fireWeapon(),
      switchWeapon: (id) => this.setWeapon(id),
      triggerEscort: () => this.triggerEscortStrike(),
      setLanguage: (l) => { setLang(l); this.lang = l; this._applyLanguage(); },
      spawnTestEnemy: (type, x, z) => this._spawnEnemy(type || 'buggy', x ?? 0, z ?? -14),
      setWaveForTest: (n) => { this._clearEntities(); this._startWave(Math.max(1, Math.min(CONFIG.maxWaves, Number(n) || 1))); },
      setupFinalWaveClearForTest: () => {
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
      }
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
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.18;
      this.webglReady = true;
    } catch (err) {
      this.webglReady = false;
      document.getElementById('webgl-fallback')?.classList.add('show');
      return;
    }

    const aspect = window.innerWidth / window.innerHeight;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c0f14);
    this.scene.fog = new THREE.FogExp2(0x10141c, 0.0138);

    this.camera = new THREE.PerspectiveCamera(aspect < 0.8 ? 82 : 66, aspect, 0.1, 240);
    this.camera.position.set(9.5, 4.2, 11.5);
    this.camera.lookAt(0, 2.2, -4);
    this.scene.add(this.camera);

    // Lighting — dramatic dark industrial night highway with crisp visibility & cinematic rig illumination
    const hemi = new THREE.HemisphereLight(0xd2e0f2, 0x232834, 1.55);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6ea, 2.25);
    keyLight.position.set(12, 28, 18);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -28;
    keyLight.shadow.camera.right = 28;
    keyLight.shadow.camera.top = 28;
    keyLight.shadow.camera.bottom = -28;
    this.scene.add(keyLight);

    const crimsonRim = new THREE.DirectionalLight(0xe53935, 0.42);
    crimsonRim.position.set(-16, 12, -18);
    this.scene.add(crimsonRim);

    const fillBlue = new THREE.DirectionalLight(0x7ba6d6, 0.9);
    fillBlue.position.set(10, 12, 24);
    this.scene.add(fillBlue);

    // Dedicated clean white-gold key light illuminating the 120-ton Тралыч rig & excavator
    this.rigLight = new THREE.PointLight(0xfff1d6, 42, 26, 1.25);
    this.rigLight.position.set(-1, 6.2, 4.5);
    this.scene.add(this.rigLight);

    // Shared Materials
    this.M = {
      red: new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.42, metalness: 0.28 }),
      redHi: new THREE.MeshStandardMaterial({ color: 0xff5744, emissive: 0xe53935, emissiveIntensity: 0.55, roughness: 0.35 }),
      redDark: new THREE.MeshStandardMaterial({ color: 0xa82623, roughness: 0.55, metalness: 0.22 }),
      amber: new THREE.MeshStandardMaterial({ color: 0xe89d28, roughness: 0.5, metalness: 0.2 }),
      amberGlow: new THREE.MeshStandardMaterial({ color: 0xf5b041, emissive: 0xf15a0a, emissiveIntensity: 1.1 }),
      steel: new THREE.MeshStandardMaterial({ color: 0x4f5662, roughness: 0.45, metalness: 0.65 }),
      steelDark: new THREE.MeshStandardMaterial({ color: 0x252830, roughness: 0.78, metalness: 0.35 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x181a1f, roughness: 0.88 }),
      tire: new THREE.MeshStandardMaterial({ color: 0x141519, roughness: 0.95 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x9ec0dc, roughness: 0.18, metalness: 0.65 }),
      concrete: new THREE.MeshStandardMaterial({ color: 0x3b4049, roughness: 0.9 }),
      lampWarm: new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffcf7a, emissiveIntensity: 2.2 }),
      enemyCore: new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xe53935, emissiveIntensity: 1.6, roughness: 0.25 }),
      enemyArmor: new THREE.MeshStandardMaterial({ color: 0x2b2429, roughness: 0.55, metalness: 0.5 }),
      enemyOrange: new THREE.MeshStandardMaterial({ color: 0xf15a0a, emissive: 0xd94400, emissiveIntensity: 0.65, roughness: 0.4 }),
      cyanGlow: new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 1.2 }),
      greenGlow: new THREE.MeshStandardMaterial({ color: 0x2ecc71, emissive: 0x16a34a, emissiveIntensity: 1.2 })
    };

    this.glowTex = makeGlowTexture();
    this._buildEnvironment();
    this._buildTralychRig();
    this._buildViewmodelWeapons();

    window.addEventListener('resize', () => this._onResize());
  }

  _box(w, h, d, mat, x = 0, y = 0, z = 0, cast = true) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = true;
    return m;
  }

  _cyl(r, len, mat, seg = 14) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  _buildEnvironment() {
    const env = new THREE.Group();
    this.scene.add(env);
    this.envGroup = env;
    this.scrollingProps = [];
    this.gantryBeacons = [];

    // Ground quarry floor
    const ground = this._box(240, 1, 240, new THREE.MeshStandardMaterial({ color: 0x1a1e26, roughness: 1 }), 0, -0.5, -30, false);
    env.add(ground);

    // Main heavy-haul highway asphalt
    this.roadTex = makeRoadTexture();
    const roadMat = new THREE.MeshStandardMaterial({ map: this.roadTex, roughness: 0.88, metalness: 0.08 });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(28, 190), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.02, -32);
    road.receiveShadow = true;
    env.add(road);

    // Industrial hazard shoulders & concrete jersey barriers
    const chevronMat = new THREE.MeshStandardMaterial({ map: makeChevronTexture(), roughness: 0.8 });
    for (const side of [-1, 1]) {
      for (let z = -76; z <= 26; z += 6) {
        const barrier = this._box(0.9, 1.05, 5.5, this.M.concrete, side * 13.6, 0.52, z, false);
        const stripe = this._box(0.14, 0.72, 4.8, chevronMat, side * 13.12, 0.58, z, false);
        const post = this._box(0.25, 1.7, 0.25, this.M.steel, side * 13.8, 0.85, z - 2.5, false);
        const reflector = this._box(0.3, 0.26, 0.3, side === -1 ? this.M.redHi : this.M.amberGlow, side * 13.8, 1.78, z - 2.5, false);
        env.add(barrier, stripe, post, reflector);
      }
    }

    // Escort traffic cones along shoulders
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf15a0a, roughness: 0.5 });
    for (let z = -66; z <= 20; z += 12) {
      for (const side of [-1, 1]) {
        const cone = new THREE.Group();
        cone.add(this._box(0.65, 0.14, 0.65, this.M.dark, 0, 0.07, 0, false));
        const top = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.95, 8), coneMat);
        top.position.y = 0.58;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.24, 8), this.M.lampWarm);
        band.position.y = 0.66;
        cone.add(top, band);
        cone.position.set(side * 11.9, 0, z);
        env.add(cone);
        this.scrollingProps.push({ obj: cone, speed: 4.2 });
      }
    }

    // Towering Industrial Floodlight Masts
    for (let z = -70; z <= 15; z += 22) {
      for (const side of [-1, 1]) {
        const mast = new THREE.Group();
        mast.add(this._box(0.45, 11.5, 0.45, this.M.steelDark, 0, 5.75, 0, false));
        mast.add(this._box(1.8, 0.4, 0.5, this.M.steel, -side * 0.7, 11.4, 0, false));
        const lamp = this._box(1.1, 0.38, 0.55, this.M.lampWarm, -side * 1.15, 11.1, 0, false);
        mast.add(lamp);
        if (z > -35 && z < 18) {
          const pt = new THREE.PointLight(0xffd8a4, 28, 34, 1.5);
          pt.position.set(-side * 1.2, 10.4, 0);
          mast.add(pt);
        }
        mast.position.set(side * 16.2, 0, z);
        env.add(mast);
        this.scrollingProps.push({ obj: mast, speed: 4.2 });
      }
    }

    // Industrial Shipping Containers on outer flanks
    const contMats = [
      new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: 0x7a1f1d, roughness: 0.78 }),
      new THREE.MeshStandardMaterial({ color: 0x2c3e50, roughness: 0.82 })
    ];
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const cx = side * (20.5 + (i % 3) * 2.2);
      const cz = -74 + i * 10.5;
      const h = (i % 3 === 0) ? 4.8 : 2.6;
      const cont = this._box(3.0, h, 6.2, contMats[i % contMats.length], cx, h / 2, cz, false);
      env.add(cont);
      this.scrollingProps.push({ obj: cont, speed: 4.2 });
    }

    // Massive Industrial Gantry Cranes straddling the highway with ТРАЛЫЧ banners (high steel trusses so they frame sky cleanly)
    const bannerTex = makeTralychBannerTexture();
    const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.5 });
    for (const gz of [-54, -22, 16]) {
      const gantry = new THREE.Group();
      gantry.add(this._box(1.2, 16.5, 1.2, this.M.steelDark, -15.8, 8.25, 0, false));
      gantry.add(this._box(1.2, 16.5, 1.2, this.M.steelDark, 15.8, 8.25, 0, false));
      gantry.add(this._box(33.5, 1.4, 1.4, this.M.steel, 0, 16.0, 0, false));
      gantry.add(this._box(22, 0.55, 0.9, this.M.amber, 0, 14.4, 0, false));
      const sign = new THREE.Mesh(new THREE.BoxGeometry(12.2, 3.6, 0.42), bannerMat);
      sign.position.set(0, 13.0, 0.65);
      gantry.add(sign);
      const beaconL = this._box(0.65, 0.65, 0.65, this.M.redHi, -15.8, 17.1, 0, false);
      const beaconR = this._box(0.65, 0.65, 0.65, this.M.redHi, 15.8, 17.1, 0, false);
      gantry.add(beaconL, beaconR);
      this.gantryBeacons.push(beaconL, beaconR);
      gantry.position.set(0, 0, gz);
      env.add(gantry);
      this.scrollingProps.push({ obj: gantry, speed: 4.2 });
    }

    // Russian Highway Route Signs ("М-7 · КАРЬЕР → ОБЪЕКТ · ТРАЛЫЧ 120Т")
    const signTex = makeRouteSignTexture();
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 });
    for (const [sx, sz] of [[-13.8, -18], [13.8, -40], [-13.8, 10]]) {
      const postG = new THREE.Group();
      postG.add(this._box(0.35, 5.2, 0.35, this.M.steel, -1.8, 2.6, 0, false));
      postG.add(this._box(0.35, 5.2, 0.35, this.M.steel, 1.8, 2.6, 0, false));
      const board = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.1, 0.25), signMat);
      board.position.set(0, 4.5, 0);
      postG.add(board);
      postG.position.set(sx + (sx < 0 ? -3.5 : 3.5), 0, sz);
      env.add(postG);
      this.scrollingProps.push({ obj: postG, speed: 4.2 });
    }

    // Quarry jagged dark hills & refinery towers on horizon
    const hillMat = new THREE.MeshStandardMaterial({ color: 0x1b2029, roughness: 1 });
    for (let i = 0; i < 16; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const hill = new THREE.Mesh(
        new THREE.ConeGeometry(rand(11, 22), rand(10, 24), 6),
        hillMat
      );
      hill.position.set(side * rand(29, 58), rand(4, 9), -82 + i * 7.5);
      env.add(hill);
    }

    // Distant industrial refinery stacks with blinking crimson beacons
    for (let i = 0; i < 5; i++) {
      const stX = (i - 2) * 16 + rand(-4, 4);
      const stH = rand(14, 24);
      env.add(this._box(2.6, stH, 2.6, this.M.steelDark, stX, stH / 2, -92, false));
      const tip = this._box(0.9, 0.9, 0.9, this.M.redHi, stX, stH + 0.4, -92, false);
      env.add(tip);
      this.gantryBeacons.push(tip);
    }
  }

  _buildTralychRig() {
    this.truckGroup = new THREE.Group();
    this.truckWheels = [];
    this.truckBeacons = [];
    this.truckBeams = [];
    this.cargoMeshGroup = new THREE.Group();

    // -------- RED ТРАЛЫЧ TRACTOR CAB (facing -Z down highway) --------
    const tractor = new THREE.Group();
    // Main crimson cab body
    tractor.add(this._box(2.85, 2.05, 3.0, this.M.red, 0, 2.45, -2.1));
    // Aerodynamic roof fairing
    tractor.add(this._box(2.75, 0.78, 2.1, this.M.redDark, 0, 3.72, -1.75));
    // Windshield (front) + side windows
    tractor.add(this._box(2.55, 0.92, 0.28, this.M.glass, 0, 2.78, -3.52));
    tractor.add(this._box(0.2, 0.86, 1.5, this.M.glass, -1.42, 2.78, -2.1));
    tractor.add(this._box(0.2, 0.86, 1.5, this.M.glass, 1.42, 2.78, -2.1));
    // Heavy bumper & radiator grille
    tractor.add(this._box(2.95, 0.65, 0.6, this.M.steelDark, 0, 1.05, -3.65));
    tractor.add(this._box(2.3, 1.02, 0.22, this.M.dark, 0, 1.88, -3.58));
    // Side fuel tanks & chassis frame
    tractor.add(this._box(2.55, 0.68, 4.1, this.M.steelDark, 0, 1.05, -1.2));
    tractor.add(this._box(0.65, 0.9, 1.8, this.M.steel, -1.42, 1.15, -1.6));
    tractor.add(this._box(0.65, 0.9, 1.8, this.M.steel, 1.42, 1.15, -1.6));
    // Dual chrome exhaust stacks
    const exhL = this._cyl(0.16, 2.4, this.M.steel, 10); exhL.position.set(-1.24, 2.55, -0.78); tractor.add(exhL);
    const exhR = this._cyl(0.16, 2.4, this.M.steel, 10); exhR.position.set(1.24, 2.55, -0.78); tractor.add(exhR);

    // Headlights + volumetric beams
    for (const side of [-1, 1]) {
      const hl = this._box(0.52, 0.34, 0.16, this.M.lampWarm, side * 1.05, 1.2, -3.88, false);
      tractor.add(hl);
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(2.6, 15, 12, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xfff0cc, transparent: true, opacity: 0.11, side: THREE.DoubleSide, depthWrite: false })
      );
      cone.rotation.x = -Math.PI / 2;
      cone.position.set(side * 1.05, 0.85, -11.2);
      tractor.add(cone);
      this.truckBeams.push(cone);
    }
    // Warm headlight point light
    this.truckHeadlight = new THREE.PointLight(0xffe4b8, 34, 32, 1.4);
    this.truckHeadlight.position.set(0, 1.5, -5.2);
    tractor.add(this.truckHeadlight);

    // Twin amber flashing roof beacons
    for (const side of [-1, 1]) {
      const bc = this._box(0.36, 0.34, 0.36, this.M.amberGlow, side * 0.95, 3.98, -1.6, false);
      tractor.add(bc);
      this.truckBeacons.push(bc);
    }
    this.beaconLight = new THREE.PointLight(0xf15a0a, 16, 16, 1.5);
    this.beaconLight.position.set(0, 4.1, -1.6);
    tractor.add(this.beaconLight);

    // Тралыч brand banner across roof fairing (rear-facing so player & viewer see it!)
    const cabBannerMat = new THREE.MeshStandardMaterial({
      map: makeTralychBannerTexture('>>>ТРАЛЫЧ<<<', '120 ТОНН · МАРШРУТ РФ'),
      roughness: 0.4
    });
    const cabBanner = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.78, 0.12), cabBannerMat);
    cabBanner.position.set(0, 3.22, -0.68);
    tractor.add(cabBanner);

    // Wheels helper
    const addWheel = (parent, wx, wz, r = 0.65, w = 0.46) => {
      const wGrp = new THREE.Group();
      const tire = this._cyl(r, w, this.M.tire, 16);
      tire.rotation.z = Math.PI / 2;
      const hub = this._cyl(r * 0.52, w + 0.04, this.M.steel, 12);
      hub.rotation.z = Math.PI / 2;
      wGrp.add(tire, hub);
      wGrp.position.set(wx, r, wz);
      parent.add(wGrp);
      this.truckWheels.push(wGrp);
    };
    for (const wz of [-2.9, -0.2]) {
      addWheel(tractor, -1.42, wz);
      addWheel(tractor, 1.42, wz);
    }

    // -------- LOWBOY TRAILER + 120-TON HEAVY EXCAVATOR CARGO --------
    const trailer = new THREE.Group();
    // Gooseneck & heavy steel lowboy deck
    trailer.add(this._box(2.25, 0.55, 2.2, this.M.steel, 0, 1.65, 0.65));
    trailer.add(this._box(2.75, 0.34, 8.2, this.M.steelDark, 0, 1.18, 4.6));
    // Red side rail stripe
    trailer.add(this._box(0.18, 0.26, 8.0, this.M.red, -1.4, 1.32, 4.6));
    trailer.add(this._box(0.18, 0.26, 8.0, this.M.red, 1.4, 1.32, 4.6));
    // Rear ramps & red-white oversize "НЕГАБАРИТ" board
    const rampL = this._box(0.72, 0.2, 2.2, this.M.steel, -0.95, 0.96, 9.4);
    rampL.rotation.x = 0.28;
    const rampR = this._box(0.72, 0.2, 2.2, this.M.steel, 0.95, 0.96, 9.4);
    rampR.rotation.x = 0.28;
    trailer.add(rampL, rampR);

    // Rear low bumper strip (compact so the 120-ton excavator silhouette above is NEVER blocked!)
    const oversizeMat = new THREE.MeshStandardMaterial({
      map: makeChevronTexture('#f4f4f5', '#e53935'),
      roughness: 0.45
    });
    const rearBoard = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.42, 0.2), oversizeMat);
    rearBoard.position.set(0, 0.98, 8.82);
    trailer.add(rearBoard);
    // Rear taillights
    const tailL = this._box(0.5, 0.26, 0.2, this.M.redHi, -1.28, 1.24, 8.9, false);
    const tailR = this._box(0.5, 0.26, 0.2, this.M.redHi, 1.28, 1.24, 8.9, false);
    trailer.add(tailL, tailR);

    for (const wz of [6.6, 8.0]) {
      addWheel(trailer, -1.45, wz);
      addWheel(trailer, 1.45, wz);
    }

    // 120-Ton Heavy Tracked Excavator (Спецтехника Cargo chained onto the lowboy — bold silhouette!)
    const excav = new THREE.Group();
    excav.position.set(0, 1.35, 4.9);
    // Crawler tracks
    excav.add(this._box(0.95, 1.05, 4.3, this.M.dark, -1.22, 0.52, 0));
    excav.add(this._box(0.95, 1.05, 4.3, this.M.dark, 1.22, 0.52, 0));
    excav.add(this._box(0.66, 0.45, 3.8, this.M.steelDark, -1.22, 0.56, 0));
    excav.add(this._box(0.66, 0.45, 3.8, this.M.steelDark, 1.22, 0.56, 0));
    // Heavy bright amber machinery house + counterweight
    excav.add(this._box(2.95, 1.65, 3.6, this.M.amber, 0, 1.88, 0.2));
    excav.add(this._box(2.55, 1.15, 1.35, this.M.steelDark, 0, 2.05, 1.95));
    // Operator glass cab (tall & bright)
    excav.add(this._box(1.38, 1.55, 1.75, this.M.amber, -0.78, 3.32, -0.58));
    excav.add(this._box(1.18, 1.08, 1.38, this.M.glass, -0.78, 3.38, -1.26));
    // Excavator rear yellow-black hazard stripe & roof beacon
    const excStripe = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.42, 0.14), oversizeMat);
    excStripe.position.set(0, 1.95, 2.66);
    excav.add(excStripe);
    const excBeacon = this._box(0.42, 0.42, 0.42, this.M.amberGlow, -0.78, 4.28, -0.4, false);
    excav.add(excBeacon);
    this.truckBeacons.push(excBeacon);
    // Massive articulated hydraulic boom, stick arm, and crisp steel bucket clearly arched above cab!
    const boom = this._box(0.66, 0.72, 3.9, this.M.amber, 0.85, 3.55, -1.75);
    boom.rotation.x = 0.54;
    const boomTop = this._box(0.64, 0.7, 2.7, this.M.amber, 0.85, 4.82, -3.45);
    boomTop.rotation.x = -0.62;
    const bucket = this._box(1.05, 0.88, 1.1, this.M.steel, 0.85, 3.25, -4.55);
    excav.add(boom, boomTop, bucket);
    // Red Тралыч heavy tie-down straps securing cargo
    excav.add(this._box(3.15, 0.22, 0.3, this.M.red, 0, 1.35, 3.45));
    excav.add(this._box(3.15, 0.22, 0.3, this.M.red, 0, 1.35, 6.1));

    this.cargoMeshGroup.add(excav);
    trailer.add(this.cargoMeshGroup);

    this.truckGroup.add(tractor, trailer);

    // Subtle Cargo Integrity Beacon Ring around lowboy deck (visible in-game, hidden in menu)
    this.cargoRingMat = new THREE.MeshBasicMaterial({ color: 0x2ecc71, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
    this.cargoRing = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.45, 28), this.cargoRingMat);
    this.cargoRing.rotation.x = -Math.PI / 2;
    this.cargoRing.position.set(0, 0.45, 4.8);
    this.cargoRing.visible = false;
    this.truckGroup.add(this.cargoRing);

    // Position rig cleanly in the left-center heavy-haul lane at a slight three-quarter hero angle so BOTH the red cab AND yellow excavator read unmistakably AND the right-center highway is wide open for clear enemy visibility!
    this.truckGroup.position.set(CONFIG.truckX, 0, CONFIG.truckZ);
    this.truckGroup.rotation.y = 0.16;
    this.rigLight.position.set(-1.8, 6.2, 5.2);
    this.scene.add(this.truckGroup);
  }

  _buildViewmodelWeapons() {
    this.weaponRig = new THREE.Group();
    this.camera.add(this.weaponRig);
    this.weaponRig.position.set(0.36, -0.28, -0.58);

    // Weapon 1: Стропальщик / Rivet Carbine
    this.wpnModel1 = new THREE.Group();
    this.wpnModel1.add(this._box(0.11, 0.14, 0.64, this.M.steelDark, 0, 0, -0.1, false));
    this.wpnModel1.add(this._box(0.12, 0.12, 0.34, this.M.red, 0, 0.01, -0.22, false));
    this.wpnModel1.add(this._box(0.04, 0.05, 0.58, this.M.steel, 0.07, 0.02, -0.16, false));
    this.wpnModel1.add(this._box(0.05, 0.05, 0.42, this.M.steel, 0, 0.04, -0.52, false));
    this.wpnModel1.add(this._box(0.08, 0.2, 0.1, this.M.dark, 0, -0.15, -0.12, false)); // mag
    this.wpnModel1.add(this._box(0.05, 0.05, 0.12, this.M.amberGlow, 0, 0.09, -0.22, false)); // sight
    this.muzzle1 = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.32),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0xff6b35, transparent: true, opacity: 0, depthWrite: false })
    );
    this.muzzle1.position.set(0, 0.04, -0.78);
    this.wpnModel1.add(this.muzzle1);

    // Weapon 2: Такелаж 120т / Heavy Slug Cannon
    this.wpnModel2 = new THREE.Group();
    this.wpnModel2.visible = false;
    this.wpnModel2.add(this._box(0.22, 0.18, 0.66, this.M.dark, 0, 0, -0.12, false));
    this.wpnModel2.add(this._box(0.24, 0.12, 0.44, this.M.amber, 0, 0.02, -0.22, false));
    this.wpnModel2.add(this._box(0.06, 0.06, 0.65, this.M.steel, -0.07, 0.02, -0.54, false));
    this.wpnModel2.add(this._box(0.06, 0.06, 0.65, this.M.steel, 0.07, 0.02, -0.54, false));
    this.wpnModel2.add(this._box(0.14, 0.06, 0.24, this.M.redHi, 0, 0.11, -0.22, false));
    this.wpnModel2.add(this._box(0.14, 0.18, 0.18, this.M.red, 0, -0.14, -0.22, false));
    this.muzzle2 = new THREE.Mesh(
      new THREE.PlaneGeometry(0.56, 0.56),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0xffd166, transparent: true, opacity: 0, depthWrite: false })
    );
    this.muzzle2.position.set(0, 0.03, -0.92);
    this.wpnModel2.add(this.muzzle2);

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

    on('btn-play-solo', () => {
      const cs = this._saveCallsign(document.getElementById('input-callsign')?.value);
      this.net.callsign = cs;
      this.startGame('solo');
    });
    on('btn-start-online', () => {
      const cs = this._saveCallsign(document.getElementById('input-callsign')?.value);
      this.net.callsign = cs;
      this.startGame('online');
    });

    on('btn-create-room', async () => {
      const cs = this._saveCallsign(document.getElementById('input-callsign')?.value);
      const res = await this.net.createRoom(cs);
      if (!res.ok) this.showToast(t(res.error === 'p2p_timeout' || res.error === 'p2p_unavailable' ? 'roomP2PFallback' : 'roomNotFound'));
    });
    on('btn-join-room', async () => {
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
    on('btn-pause-restart', () => this.startGame(this.runMode));
    on('btn-pause-quit', () => this.quitToMenu());

    on('btn-go-retry', () => this.startGame(this.runMode));
    on('btn-go-menu', () => this.quitToMenu());
    on('btn-go-lb', () => this.openLeaderboardModal());
    on('btn-submit-score', () => this._submitCurrentScore());

    on('wpn-btn-1', () => this.setWeapon(1));
    on('wpn-btn-2', () => this.setWeapon(2));

    // Desktop keyboard & mouse
    window.addEventListener('keydown', (e) => this._onKeyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.state !== 'playing') return;
      this.sound.unlock();
      if (e.button === 0) {
        this.mouseDown = true;
        if (!this.pointerLocked && !this._isTouchDevice()) {
          this._tryRequestPointerLock();
        }
      }
    });
    window.addEventListener('mouseup', () => { this.mouseDown = false; });

    window.addEventListener('mousemove', (e) => {
      if (this.state !== 'playing' || this._isTouchDevice()) return;
      if (this.pointerLocked) {
        this._applyLookDelta(e.movementX || 0, e.movementY || 0);
      } else {
        // Graceful mouse-follow aim fallback when pointer lock is unavailable/blocked!
        if (this.lastMouse.x !== null) {
          const dx = clamp(e.clientX - this.lastMouse.x, -90, 90);
          const dy = clamp(e.clientY - this.lastMouse.y, -90, 90);
          this._applyLookDelta(dx * 1.15, dy * 1.15);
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
      joyZone.addEventListener('touchend', endJoy);
      joyZone.addEventListener('touchcancel', endJoy);
    }

    // Drag anywhere on canvas (especially right half) to aim on mobile
    this.canvas.addEventListener('touchstart', (e) => {
      if (this.state !== 'playing') return;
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
    }, { passive: true });

    this.canvas.addEventListener('touchmove', (e) => {
      if (this.state !== 'playing') return;
      for (const touch of e.changedTouches) {
        if (touch.identifier === this.touchLookId) {
          const dx = touch.clientX - this.touchLookLast.x;
          const dy = touch.clientY - this.touchLookLast.y;
          this.touchLookLast = { x: touch.clientX, y: touch.clientY };
          this._applyLookDelta(dx * 1.9, dy * 1.9);
          break;
        }
      }
    }, { passive: true });

    const endLook = (e) => {
      for (const touch of e.changedTouches) {
        if (touch.identifier === this.touchLookId) this.touchLookId = null;
      }
    };
    this.canvas.addEventListener('touchend', endLook);
    this.canvas.addEventListener('touchcancel', endLook);

    const fireBtn = document.getElementById('touch-btn-fire');
    if (fireBtn) {
      fireBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.sound.unlock();
        this.touchFire = true;
        this._fireWeapon();
      }, { passive: false });
      const stopFire = (e) => { e.preventDefault(); this.touchFire = false; };
      fireBtn.addEventListener('touchend', stopFire);
      fireBtn.addEventListener('touchcancel', stopFire);
    }

    document.getElementById('touch-btn-wpn')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.setWeapon(this.weaponId === 1 ? 2 : 1);
    });
    document.getElementById('touch-btn-reload')?.addEventListener('click', (e) => {
      e.preventDefault();
      this._startReload();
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
    this.touchMove.x = clamp(dx / maxR, -1, 1);
    this.touchMove.y = clamp(dy / maxR, -1, 1);
    this.touchMove.active = true;
  }

  _isTouchDevice() {
    return window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 820;
  }

  _tryRequestPointerLock() {
    try {
      if (this.canvas.requestPointerLock) {
        const p = this.canvas.requestPointerLock();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch (_) {}
  }

  _applyLookDelta(dx, dy) {
    const sens = 0.0024;
    this.player.yaw -= dx * sens;
    this.player.pitch = clamp(this.player.pitch - dy * sens, -0.85, 0.72);
  }

  _onKeyDown(e) {
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    this.keys.add(e.code);
    if (e.code === 'Digit1') this.setWeapon(1);
    else if (e.code === 'Digit2') this.setWeapon(2);
    else if (e.code === 'KeyQ' && this.state === 'playing') this.setWeapon(this.weaponId === 1 ? 2 : 1);
    else if (e.code === 'KeyR' && this.state === 'playing') this._startReload();
    else if (e.code === 'KeyE' && this.state === 'playing') this.triggerEscortStrike();
    else if (e.code === 'KeyM') this._toggleMute();
    else if ((e.code === 'KeyP' || e.code === 'Escape') && (this.state === 'playing' || this.state === 'paused')) {
      if (e.code === 'KeyP' || this.pointerLocked) {
        this.togglePause();
      }
    }
  }

  _setLanguage(lang) {
    setLang(lang);
    this.lang = lang;
    this._applyLanguage();
  }

  _applyLanguage() {
    document.documentElement.lang = this.lang;
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setTxt('lbl-brand-sub', t('brandSub'));
    setTxt('lbl-brand-banner', this.lang === 'ru' ? 'СИЛА, КОТОРАЯ ПЕРЕВОЗИТ · МАРШРУТ РФ' : 'STRENGTH THAT HAULS · ROUTE RF');
    setTxt('lbl-game-subtitle', t('gameSubtitle'));
    setTxt('lbl-game-desc', t('gameDesc'));
    setTxt('spec-cap-lbl', this.lang === 'ru' ? 'ПРЕДЕЛ ГРУЗА' : 'MAX CARGO');
    setTxt('spec-route-lbl', this.lang === 'ru' ? 'ТРАССА · КАРЬЕР' : 'ROUTE · QUARRY');
    setTxt('spec-edi-lbl', this.lang === 'ru' ? 'ДОСТАВКА В ОБЪЕКТ' : 'SITE DELIVERY');
    setTxt('lbl-callsign', t('callsign'));
    setTxt('lbl-solo-title', t('soloCardTitle'));
    setTxt('lbl-solo-desc', t('soloCardDesc'));
    setTxt('btn-play-solo', t('playSolo'));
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

    // Retranslate dynamic secondary UI (S2): mute buttons, online HUD badge, HUD overdrive/sector, Game Over header/reason/rank, open leaderboard
    this._updateMuteButtons();
    this._updateBackendChip();
    this._updateEscortHud();
    this._updateWeaponHud();
    this._updateOnlineHudBadge();
    this._updateRoomStatusText();
    this._updateHud();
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
    // Crimson & cyan Тралыч escort operator silhouette
    const torso = this._box(0.85, 1.15, 0.55, this.M.red, 0, 1.25, 0, false);
    const visor = this._box(0.74, 0.34, 0.58, this.M.cyanGlow, 0, 2.22, 0, false);
    const legsL = this._box(0.3, 0.85, 0.32, this.M.steelDark, -0.24, 0.42, 0, false);
    const legsR = this._box(0.3, 0.85, 0.32, this.M.steelDark, 0.24, 0.42, 0, false);
    const gun = this._box(0.18, 0.2, 1.05, this.M.cyanGlow, 0.42, 1.42, -0.55, false);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1.05, 20),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    const tag = makeLabelSprite(callsign, '#38bdf8');
    tag.scale.set(2.6, 0.65, 1);
    tag.position.set(0, 3.05, 0);
    grp.add(torso, visor, legsL, legsR, gun, ring, tag);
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
    const rows = data.entries.map((e, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>${this._esc(e.name)}</td>
        <td><strong>${Number(e.score || 0).toLocaleString()}</strong></td>
        <td>${Number(e.wave || 1)}</td>
        <td>${Number(e.kills || 0)}</td>
        <td>${Number(e.cargoPct ?? 100)}%</td>
        <td>${e.mode === 'online' ? 'ONLINE' : 'SOLO'}</td>
      </tr>
    `).join('');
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
    const res = await this.net.submitScore({
      name,
      score: this.score,
      wave: this.wave,
      kills: this.kills,
      cargoPct: Math.round((this.cargo.hp / this.cargo.maxHp) * 100),
      mode: this.runMode,
      lang: this.lang
    });
    if (res.saved) {
      this.scoreSubmitted = true;
      this.showToast(`${t('scoreSubmitted')} (${t(res.source === 'server' ? 'lbServerLabel' : 'lbLocalLabel')})`);
    }
  }

  // ==================== GAME LIFECYCLE ====================
  startGame(mode = 'solo') {
    if (!this.webglReady) return;
    this.sound.unlock();
    this.runMode = mode === 'online' && this.net.roomCode ? 'online' : 'solo';
    this.scoreSubmitted = false;
    this.lastEndOutcome = null;
    this.victoryTimer = 0;

    // Clean existing entities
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
    document.getElementById('menu-screen')?.classList.add('hidden');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    document.getElementById('gameover-overlay')?.classList.add('hidden');
    document.getElementById('hud')?.classList.remove('hidden');
    document.getElementById('crosshair')?.classList.remove('hidden');
    document.getElementById('lock-hint')?.classList.toggle('hidden', this._isTouchDevice() || this.hasLockedOnce);
    document.getElementById('touch-controls')?.classList.toggle('active', this._isTouchDevice());

    this.weaponRig.visible = true;
    this._startWave(1);
    this._updateHud();
    this._updateOnlineHudBadge();
    if (!this._isTouchDevice()) this._tryRequestPointerLock();
  }

  togglePause() {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.mouseDown = false;
      this.touchFire = false;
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
    if (!this._isTouchDevice()) this._tryRequestPointerLock();
  }

  quitToMenu() {
    this.state = 'menu';
    this.mouseDown = false;
    this.touchFire = false;
    if (document.pointerLockElement) document.exitPointerLock();
    this._clearEntities();
    this.weaponRig.visible = false;
    if (this.cargoRing) this.cargoRing.visible = false;
    document.getElementById('hud')?.classList.add('hidden');
    document.getElementById('crosshair')?.classList.add('hidden');
    document.getElementById('pause-overlay')?.classList.add('hidden');
    document.getElementById('gameover-overlay')?.classList.add('hidden');
    document.getElementById('touch-controls')?.classList.remove('active');
    document.getElementById('wave-banner')?.classList.remove('show');
    document.getElementById('lock-hint')?.classList.add('hidden');
    document.getElementById('menu-screen')?.classList.remove('hidden');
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
      // Fast Hijack Raider Buggy
      grp.add(this._box(2.1, 0.85, 3.2, this.M.enemyArmor, 0, 0.95, 0));
      grp.add(this._box(1.65, 0.55, 1.4, this.M.redDark, 0, 1.55, 0.25));
      const ram = this._box(2.25, 0.38, 0.4, this.M.redHi, 0, 0.72, 1.62, false);
      const cabLight = this._box(1.5, 0.28, 0.25, this.M.enemyCore, 0, 1.05, 1.64, false);
      grp.add(ram, cabLight);
      const wfl = this._cyl(0.52, 0.42, this.M.tire, 10); wfl.rotation.z = Math.PI / 2; wfl.position.set(-1.18, 0.52, 1.0);
      const wfr = this._cyl(0.52, 0.42, this.M.tire, 10); wfr.rotation.z = Math.PI / 2; wfr.position.set(1.18, 0.52, 1.0);
      const wrl = this._cyl(0.55, 0.46, this.M.tire, 10); wrl.rotation.z = Math.PI / 2; wrl.position.set(-1.18, 0.55, -1.05);
      const wrr = this._cyl(0.55, 0.46, this.M.tire, 10); wrr.rotation.z = Math.PI / 2; wrr.position.set(1.18, 0.55, -1.05);
      grp.add(wfl, wfr, wrl, wrr);
      // Turret gun
      grp.add(this._box(0.4, 0.35, 1.3, this.M.steel, 0, 1.92, 0.5));
      hp = 75 + this.wave * 14;
      speed = 5.2 + this.wave * 0.35;
      cargoDps = 3.3 + this.wave * 0.85;
      playerDmg = 7.0 + this.wave * 1.2;
      fireRate = 2.6;
      scoreVal = 120;
      radius = 1.45;
    } else if (type === 'drone') {
      // Hovering Industrial Assault Drone
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.92, 0), this.M.enemyArmor);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 10), this.M.enemyCore);
      eye.position.set(0, 0, 0.65);
      grp.add(body, eye);
      const rotors = [];
      for (const [rx, rz] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) {
        const arm = this._box(0.32, 0.18, 0.32, this.M.steel, rx * 0.72, 0.12, rz * 0.72);
        const ring = this._cyl(0.42, 0.14, this.M.enemyOrange, 10);
        ring.position.set(rx, 0.25, rz);
        grp.add(arm, ring);
        rotors.push(ring);
      }
      grp.userData.rotors = rotors;
      hp = 58 + this.wave * 12;
      speed = 4.2 + this.wave * 0.25;
      cargoDps = 2.8 + this.wave * 0.8;
      playerDmg = 6.5 + this.wave * 1.1;
      fireRate = 2.2;
      scoreVal = 160;
      radius = 1.25;
    } else {
      // Heavy Armored Rogue Walker Bot
      const legL = this._box(0.62, 1.55, 0.72, this.M.steelDark, -0.95, 0.78, 0);
      const legR = this._box(0.62, 1.55, 0.72, this.M.steelDark, 0.95, 0.78, 0);
      const torso = this._box(2.55, 2.25, 1.75, this.M.enemyArmor, 0, 2.68, 0);
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 0), this.M.enemyCore);
      core.position.set(0, 2.75, 0.92);
      const cannonL = this._box(0.55, 0.55, 2.2, this.M.steel, -1.58, 3.22, 0.55);
      const cannonR = this._box(0.55, 0.55, 2.2, this.M.steel, 1.58, 3.22, 0.55);
      const beacon = this._box(0.5, 0.42, 0.5, this.M.enemyOrange, 0, 4.05, 0, false);
      grp.add(legL, legR, torso, core, cannonL, cannonR, beacon);
      hp = 260 + this.wave * 45;
      speed = 2.9 + this.wave * 0.16;
      cargoDps = 7.5 + this.wave * 1.4;
      playerDmg = 10.5 + this.wave * 1.15;
      fireRate = 2.85;
      scoreVal = 350;
      radius = 2.05;
    }

    // Slight wave HP scaling for online co-op
    if (this.runMode === 'online' && this.roomRoster.length > 1) {
      hp = Math.round(hp * (1 + (this.roomRoster.length - 1) * 0.3));
    }

    // Bright hostile glow halo & overhead chevron so enemies pop clearly in dark industrial lighting
    const glowOrb = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xff3b30, transparent: true, opacity: 0.78, depthWrite: false }));
    glowOrb.scale.set(2.4, 2.4, 1);
    glowOrb.position.set(0, type === 'heavy' ? 2.7 : (type === 'drone' ? 0.2 : 1.3), 0.4);
    grp.add(glowOrb);
    const alertTop = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), this.M.enemyCore);
    alertTop.position.set(0, type === 'heavy' ? 4.75 : (type === 'drone' ? 1.45 : 2.55), 0);
    grp.add(alertTop);

    const x = forcedX !== null ? forcedX : (Math.random() < 0.50 ? rand(-7.5, -1.5) : rand(-1.0, 9.5));
    const z = forcedZ !== null ? forcedZ : rand(-46, -34);
    const baseY = type === 'drone' ? rand(3.1, 4.8) : 0;
    grp.position.set(x, baseY, z);
    grp.castShadow = true;
    this.scene.add(grp);

    // Assign clear attack role (cargo vs player): forced spawns near player attack player, near truck attack cargo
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
    this.recoil = this.weaponId === 2 ? 0.24 : (overdrive ? 0.09 : 0.075);
    this.muzzleFlashTimer = 0.06;
    this.shakeAmount = Math.min(0.32, this.shakeAmount + (this.weaponId === 2 ? 0.14 : 0.03));

    if (this.weaponId === 1) this.sound.playCarbine(overdrive);
    else this.sound.playSlugCannon();

    // Raycast from camera center
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    if (w.spread > 0) {
      dir.x += rand(-w.spread, w.spread);
      dir.y += rand(-w.spread, w.spread);
      dir.normalize();
    }

    const dmg = Math.round(w.dmg * (overdrive ? 1.55 : 1));
    let hitEnemy = null;
    let hitDist = 140;

    for (const e of this.enemies) {
      if (e.dead) continue;
      const center = new THREE.Vector3(e.x, e.y + (e.type === 'heavy' ? 2.2 : e.type === 'buggy' ? 1.15 : 0), e.z);
      const toE = center.clone().sub(origin);
      const proj = toE.dot(dir);
      if (proj <= 0 || proj >= hitDist) continue;
      const closest = origin.clone().addScaledVector(dir, proj);
      const perp = closest.distanceTo(center);
      if (perp <= e.radius * 1.18) {
        hitDist = proj;
        hitEnemy = { enemy: e, point: closest, crit: perp < e.radius * 0.42 };
      }
    }

    const endPt = origin.clone().addScaledVector(dir, hitDist);
    this._spawnTracer(origin.clone().addScaledVector(dir, 0.8).add(new THREE.Vector3(0.22, -0.15, 0)), endPt, this.weaponId === 2 ? 0xffb703 : 0xff5744);

    if (this.runMode === 'online' && this.roomCode) {
      this.net.sendGameEvent({
        kind: 'shot',
        x: origin.x, y: origin.y, z: origin.z,
        tx: endPt.x, ty: endPt.y, tz: endPt.z
      });
    }

    if (hitEnemy) {
      const isCrit = hitEnemy.crit;
      const finalDmg = Math.round(dmg * (isCrit ? 1.5 : 1));
      this._damageEnemy(hitEnemy.enemy, finalDmg, isCrit, false);
      this._spawnSparks(hitEnemy.point, isCrit ? 0xffd166 : 0xff784a, this.weaponId === 2 ? 16 : 9);
      if (w.splash > 0) {
        this._spawnShockwave(hitEnemy.point, 0xff6b35, w.splash);
        for (const other of this.enemies) {
          if (other.dead || other === hitEnemy.enemy) continue;
          const d = Math.hypot(other.x - hitEnemy.point.x, other.z - hitEnemy.point.z);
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
    // Red Тралыч Escort Vehicle rocketing down the corridor + crimson shockwave beam!
    if (this.escortActiveVehicle) this.scene.remove(this.escortActiveVehicle.mesh);
    const rig = new THREE.Group();
    rig.add(this._box(2.9, 2.0, 5.4, this.M.red, 0, 1.6, 0, false));
    rig.add(this._box(2.5, 0.9, 2.0, this.M.glass, 0, 2.2, -1.8, false));
    const strobeL = this._box(0.5, 0.4, 0.5, this.M.redHi, -1.0, 2.85, -0.4, false);
    const strobeR = this._box(0.5, 0.4, 0.5, this.M.redHi, 1.0, 2.85, -0.4, false);
    rig.add(strobeL, strobeR);
    const glow = new THREE.PointLight(0xff3b30, 48, 36, 1.4);
    glow.position.set(0, 2.6, 0);
    rig.add(glow);
    rig.position.set(0, 0, 24);
    this.scene.add(rig);
    this.escortActiveVehicle = { mesh: rig, z: 24 };

    // Crimson corridor blast beam
    const beamMesh = new THREE.Mesh(
      new THREE.BoxGeometry(22, 0.55, 92),
      new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.72 })
    );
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
    const cube = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 1.15), mat);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.25, 18),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.78, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.85;
    grp.add(cube, ring);
    grp.position.set(clamp(x, -10.5, 10.5), 1.15, clamp(z, -18, 15));
    this.scene.add(grp);
    this.pickups.push({ kind, mesh: grp, cube, x: grp.position.x, y: 1.15, z: grp.position.z, life: 24 });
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
    setTxt('btn-go-lb', t('goLbBtn'));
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

  _spawnSparks(pos, color, count = 12) {
    const geo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
    const mat = new THREE.MeshBasicMaterial({ color });
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        life: rand(0.25, 0.6),
        maxLife: 0.6,
        vel: new THREE.Vector3(rand(-7, 7), rand(2, 9), rand(-7, 7))
      });
    }
  }

  _spawnShockwave(pos, color, maxScale = 3.0) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.72, 20),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    ring.position.copy(pos);
    ring.rotation.x = -Math.PI / 2;
    this.scene.add(ring);
    this.particles.push({ mesh: ring, life: 0.34, maxLife: 0.34, shockwave: maxScale });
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

    if (!this.webglReady) return;

    const tSec = now * 0.001;

    // Always animate atmospheric world elements
    this._updateWorldAmbient(dt, tSec);

    if (this.state === 'menu') {
      // Attract-mode camera smoothly showcasing the red Тралыч lowboy + 120t yellow excavator in 3/4 view!
      const ang = 0.55 + Math.sin(tSec * 0.22) * 0.35;
      this.camera.position.set(-4.6 + Math.sin(ang) * 11.2, 4.3 + Math.sin(tSec * 0.7) * 0.25, CONFIG.truckZ + 4.8 + Math.cos(ang) * 9.2);
      this.camera.lookAt(-3.8, 2.3, CONFIG.truckZ + 1.4);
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

    // 2. Camera transform + subtle headbob + recoil + screen shake
    const bobY = Math.abs(Math.sin(this.player.bobPhase)) * 0.06;
    const shx = (Math.random() - 0.5) * this.shakeAmount;
    const shy = (Math.random() - 0.5) * this.shakeAmount;
    this.camera.position.set(this.player.x + shx, this.player.y + bobY + shy, this.player.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.player.yaw;
    this.camera.rotation.x = this.player.pitch + this.recoil * 0.25;

    // 3. Weapon sway, recoil, reload, firing
    this.recoil = Math.max(0, this.recoil - dt * 0.9);
    const bobX = Math.cos(this.player.bobPhase * 0.5) * 0.015;
    const reloadTilt = this.reloading ? -0.35 * Math.sin((this.reloadTimer / CONFIG.weapons[this.weaponId].reload) * Math.PI) : 0;
    this.weaponRig.position.set(0.36 + bobX, -0.28 + bobY * 0.6 + reloadTilt * 0.25, -0.58 + this.recoil * 0.65);
    this.weaponRig.rotation.set(this.recoil * 0.7, reloadTilt * 0.4, reloadTilt * 0.3);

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

    // 5. Wave spawning & progression
    if (this.victoryTimer > 0) {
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
      const desiredZ = e.attackTarget === 'cargo'
        ? (CONFIG.truckZ - (e.type === 'buggy' ? 3.4 : 6.8) + (e.zOffset || 0) * 0.45)
        : clamp(this.player.z - (e.type === 'buggy' ? 3.2 : 6.5) + (e.zOffset || 0) * 0.45, CONFIG.zMin + 1.5, CONFIG.zMax - 2.2);

      // Advance along highway corridor into engagement range (and close in if player moved behind enemy)
      if (e.z < desiredZ - 0.5) {
        e.z = Math.min(desiredZ, e.z + e.speed * dt);
      } else if (e.z > desiredZ + 3.0) {
        e.z = Math.max(desiredZ, e.z - e.speed * 0.55 * dt);
      }

      // Lateral steering & strafing toward actual target (truck at x=-4.6 or player)
      if (e.type === 'drone') {
        const strafeCenter = clamp(targetX, -9.5, 9.5);
        e.x = clamp(lerp(e.x, strafeCenter + Math.sin(e.phase * 0.85) * 3.0, Math.min(1, dt * 1.6)), -10.8, 10.8);
        e.y = e.baseY + Math.sin(tSec * 4.2 + e.phase) * 0.45;
        if (e.mesh.userData.rotors) {
          for (const r of e.mesh.userData.rotors) r.rotation.y += dt * 22;
        }
      } else {
        let steerX;
        if (e.attackTarget === 'cargo') {
          steerX = clamp(CONFIG.truckX + (e.laneOffset || 0) * 0.72, -8.8, -1.6);
        } else {
          // Flank around the 120t truck if the player is behind the rig
          const blockedByTruck = (e.x > CONFIG.cargoBox.minX && e.x < CONFIG.cargoBox.maxX) ||
            (Math.abs(this.player.x - CONFIG.truckX) < 3.4 && e.z < CONFIG.cargoBox.maxZ && this.player.z > CONFIG.cargoBox.minZ);
          if (blockedByTruck && this.player.x < -1.2 && e.z < CONFIG.cargoBox.maxZ + 1.0) {
            const flankX = this.player.x >= CONFIG.truckX ? (CONFIG.truckX + 3.8) : (CONFIG.truckX - 3.6);
            steerX = clamp(flankX, -10.2, 10.2);
          } else {
            steerX = clamp(this.player.x + (e.laneOffset || 0) * 0.68, -10.2, 10.2);
          }
        }
        e.x = lerp(e.x, steerX, Math.min(1, dt * (e.type === 'buggy' ? 1.7 : 1.2)));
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
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(e.type === 'heavy' ? 0.45 : 0.28, 8, 8), this.M.enemyCore);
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
    ctx.strokeStyle = 'rgba(48,51,58,0.7)';
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.beginPath();
    ctx.moveTo(w / 2, 4); ctx.lineTo(w / 2, h - 4);
    ctx.moveTo(4, h / 2); ctx.lineTo(w - 4, h / 2);
    ctx.stroke();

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
    const pctCargo = clamp((this.cargo.hp / this.cargo.maxHp) * 100, 0, 100);
    const pctHp = clamp((this.player.hp / this.player.maxHp) * 100, 0, 100);
    const pctArmor = clamp((this.player.armor / this.player.maxArmor) * 100, 0, 100);

    set('hud-cargo-val', `${Math.round(pctCargo)}%`);
    const cargoBar = document.getElementById('hud-cargo-bar');
    if (cargoBar) {
      cargoBar.style.width = `${pctCargo}%`;
      cargoBar.classList.toggle('warn', pctCargo <= 35);
    }
    set('hud-wave-label', `${t('hudWave')} ${this.wave}`);
    set('hud-sector-label', t(this._sectorNameKey(this.wave)));
    set('hud-wave-num', String(this.wave));
    set('hud-score-num', this.score.toLocaleString());
    set('hud-kills-num', String(this.kills));
    set('hud-hp-val', String(Math.ceil(this.player.hp)));
    set('hud-armor-val', String(Math.ceil(this.player.armor)));

    const hpBar = document.getElementById('hud-hp-bar');
    if (hpBar) hpBar.style.width = `${pctHp}%`;
    const armorBar = document.getElementById('hud-armor-bar');
    if (armorBar) armorBar.style.width = `${pctArmor}%`;

    this._updateEscortHud();
  }

  _updateEscortHud() {
    const ready = this.escortTimer <= 0;
    const box = document.getElementById('hud-escort-box');
    if (box) box.classList.toggle('ready', ready);
    const bar = document.getElementById('hud-escort-bar');
    if (bar) bar.style.width = `${(1 - this.escortTimer / CONFIG.escortCooldown) * 100}%`;
    const st = document.getElementById('hud-escort-status');
    if (st) {
      st.textContent = ready ? t('hudEscortReady') : `${t('hudEscortCooldown')} ${Math.ceil(this.escortTimer)}s`;
    }
  }

  _updateWeaponHud() {
    const w = CONFIG.weapons[this.weaponId];
    const cur = document.getElementById('hud-ammo-cur');
    const max = document.getElementById('hud-ammo-max');
    const nm = document.getElementById('hud-weapon-name');
    if (cur) cur.textContent = this.reloading ? t('hudReloading') : String(this.ammo[this.weaponId]);
    if (max) max.textContent = ` / ${w.mag}`;
    if (nm) nm.textContent = t(this.weaponId === 1 ? 'hudWeapon1' : 'hudWeapon2');
    document.getElementById('wpn-btn-1')?.classList.toggle('active', this.weaponId === 1);
    document.getElementById('wpn-btn-2')?.classList.toggle('active', this.weaponId === 2);
  }

  _onResize() {
    if (!this.renderer || !this.camera) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.fov = this.camera.aspect < 0.8 ? 82 : 66;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.state === 'playing') {
      document.getElementById('touch-controls')?.classList.toggle('active', this._isTouchDevice());
    }
  }

  _getDebugState() {
    return {
      state: this.state,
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
      cargoHp: Math.round(this.cargo.hp),
      playerHp: Math.round(this.player.hp),
      armor: Math.round(this.player.armor),
      weaponId: this.weaponId,
      ammo: { ...this.ammo },
      overdriveTimer: Number(this.overdriveTimer.toFixed(1)),
      escortReady: this.escortTimer <= 0,
      escortTimer: Number(this.escortTimer.toFixed(1)),
      enemiesCount: this.enemies.length,
      pickupsCount: this.pickups.length,
      playerPos: { x: Number(this.player.x.toFixed(2)), y: Number(this.player.y.toFixed(2)), z: Number(this.player.z.toFixed(2)) },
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
