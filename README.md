# ТРАЛЫЧ: НЕГАБАРИТ (Tralych: Oversize) — 3D WebGL Online Convoy Shooter

A 3D First-Person Heavy Convoy Defense WebGL shooter built with **Three.js** and authentic visual identity and content from **ТРАЛЫЧ** (Russian heavy-haul lowboy transport up to 120 tons).

## Play Immediately

### 1. Local Self-Contained Server (Recommended for Server Multiplayer & Shared Leaderboard)
Requires **Node.js 20+** (zero `npm install` needed):

```bash
node server.mjs
```

Open in your browser: `http://127.0.0.1:8787/`

- Serves the full 3D WebGL game and local assets (`vendor/three.module.min.js`, `vendor/peerjs.min.js`, `assets/`).
- Provides a real persistent shared leaderboard at `/api/leaderboard` backed by `leaderboard.json`.
- Provides real-time multiplayer rooms via `/api/rooms/*` and WebSocket `/ws` (`?room=CODE` invite links).

### 2. Static / GitHub Pages Hosting (Zero Backend Required)
Open `index.html` via any static web server or GitHub Pages (e.g. `https://hovl.github.io/tralich-shooter/`):

- **Solo Convoy Defense** works immediately in any WebGL2 desktop or mobile browser.
- **Online Multiplayer Rooms** automatically use **P2P WebRTC (PeerJS)** room codes and shareable `?room=CODE` invite links.
- **Leaderboard** clearly displays `Локальный рейтинг (браузер)` / `Local Leaderboard (browser)` using `localStorage` when no backend server is running (never fabricates online scores).

## Controls

### Desktop (Mac / PC)
- **WASD / Arrow Keys** — Move along convoy highway
- **Mouse** — Aim (click locks pointer; graceful mouse-follow fallback if pointer lock is blocked)
- **Left Click / Space** — Fire
- **Shift** — Sprint
- **1 / 2 (or Q)** — Switch weapon (`Стропальщик / Rivet Carbine` · `Такелаж 120т / Heavy Slug Cannon`)
- **E** — `Машина прикрытия` (Escort Strike corridor sweep)
- **R** — Reload
- **P / Esc** — Pause / Resume
- **M** — Mute / Unmute synthesized Web Audio SFX

### Mobile / iPhone (Touchscreen)
- **Left Virtual Joystick** — Move
- **Right Drag** — Pan & aim camera
- **On-Screen Buttons** — `ОГОНЬ / FIRE`, `1/2` weapon switch, `ПРИКРЫТИЕ / ESCORT`, `R` reload

## Features

- **Authentic Тралыч Visual & Content Identity**: Dark industrial charcoal (`#111214`, `#181a1e`, `#212429`, `#30333a`), signature crimson red (`#e53935`, `#ff5744`), Oswald/Roboto Condensed typography, real Тралыч logo (`assets/logo-256.png` + `assets/logo-fallback.svg`), 3D low-poly **Тралыч heavy-haul lowboy rig carrying a 120-ton tracked excavator**.
- **Solo Convoy Defense**: 8 escalating waves across Route RF (`Погрузка · Карьер` → `Трасса РФ · Негабарит` → `Финишная прямая · Объект · ЭДО`) against Hijack Buggies, Assault Drones, and Heavy Rogue Walkers.
- **Тралыч Weapons, Abilities & Pickups**: `Стропальщик / Rivet Carbine`, `Такелаж 120т / Heavy Slug Cannon`, `Машина прикрытия [E]` Escort Strike, `Разрешение на негабарит` Overdrive, `Такелаж` Cargo/Armor Repair, `Аптечка / Ремкомплект` Medkit.
- **Bilingual RU / EN**: Russian default with instant RU / EN toggle in title screen, HUD, pause, and game over.

## Optional GitHub Pages Deploy

This repository is static-ready out of the box:

1. Push the site files to `Hovl/tralich-shooter` on GitHub.
2. Go to **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `(root)`**.
3. Save and play at `https://hovl.github.io/tralich-shooter/`.
