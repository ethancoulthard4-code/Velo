# Velo Browser

**Browse at speed.** A Windows Chromium browser (Electron) with Echo's glass theme: deep charcoal-teal, mint/turquoise, lime accents.

## Run it (Windows)
1. Download `Velo-1.0.0-win.zip`, extract it anywhere.
2. Run `Velo.exe` inside the extracted folder. No installer needed (portable).
3. Windows SmartScreen may warn because the app isn't code-signed: **More info → Run anyway**.

## Features
- Tabs (Ctrl+T new, Ctrl+W close), favicons, loading state
- Address/search bar (Ctrl+L): type a site or search (DuckDuckGo)
- Back / forward / reload (Ctrl+R) / home (opens Echo)
- Bookmarks (☆ toggle, 🔖 list) and history (🕘 list, clear) — saved locally on your PC
- New-window links open as tabs
- Sandboxed web pages, no Node access for sites, permission requests denied by default

## Honest limits
- v1.0: no extensions, no sync/accounts, no password manager, no ad-blocker, no devtools shortcut, no private/incognito mode yet
- Not code-signed (SmartScreen warning); icon is embedded in the app but the .exe file icon is Electron's default because signing/icon editing needs Windows tooling
- Built and packaged on Linux; not yet tested on a real Windows PC — Ethan's test is the verdict
- Electron/Chromium updates aren't automatic; new builds needed for security updates

## Develop
```
npm install
npm start            # run locally
npm run pack:win     # build Windows zip (dist/)
```
Source: `src/main.js` (tabs/windows), `src/index.html` (glass UI), `src/preload.js` (safe bridge).

## Sync proposal
Echo-account sync: add authenticated `/api/velo/sync` (GET/PUT, per-user D1 row, bookmarks/history/settings JSON, version vector + updatedAt, E2E-encrypt client-side with account-derived key). Velo signs in via Echo web flow in a tab, stores only a scoped token in OS keychain. Not enabled until server endpoint exists. Export/import JSON works today.
## Code signing
Unsigned builds trigger SmartScreen. Proper signing needs an OV/EV code-signing certificate (~£200-400/yr OV, EV more, identity checks; EV builds SmartScreen reputation faster). No fake signing is used.
## Extensions
Load unpacked only. Electron MV3 is partial: many MV2 content-script extensions work; service-worker/background, Web Store install, and some chrome.* APIs may not. Disable/remove fully applies after restart (Electron cannot unload at runtime).

## v1.5.0
- RAM: inactive tabs sleep after 5 min (💤, click to wake/reload), max 4 live tabs, renderer processes capped at 4, unused Chromium features disabled. Bench (8 heavy tabs, Linux): 607MB → 570MB total working set, 7/8 tabs sleeping; shared pages are double-counted in that total, real saving grows with heavier pages.
- Downloads actually download to your Downloads folder with progress panel (⬇), open/show-in-folder.
- Light/dark theme toggle (🌙/☀️), persisted.
- Wave AI sidebar (🌊): sign in with your Echo account (2FA supported), chat via Echo Wave API. No keys embedded; session cookie encrypted at rest.
- All toolbar icons visible with tooltips.

## v1.6.0 — button audit
- Root cause of "half the buttons don't work": panels (bookmarks/history/downloads/extensions/sync/settings/Wave) opened *behind* the native BrowserView, so they were invisible and unclickable. Panels now shrink the page view.
- New-tab script had a syntax error killing tiles, clock, search and customise — fixed.
- Every toolbar/sidebar button audited: panels toggle shut, ✕/Esc close, toast feedback, back/forward disable when unavailable, reload becomes stop while loading, star explains itself on new-tab/incognito, bookmark remove in panel, real Settings panel, Wave logout/send states fixed, Ctrl+T/W/L/R + Alt+arrows work while a page is focused.
- Headless click test: `VELO_BUTTON_TEST=1 npm run test:buttons` — 65/65 checks.


## Velo Vault (1.7.0)

Built-in password manager: master password → scrypt → AES-256-GCM, encrypted locally. Detects login forms and prompts to save/fill (never auto-submits, off in incognito). Echo account sync uploads only a client-side-encrypted blob. Also available as standalone Velo Vault app.

## v1.7.2 — alive polish + Microsoft Rewards
- New tab feels alive: drifting aurora ribbons, twinkling stars, subtle mouse parallax, staggered tile entrance, tile hover lift+glow, search focus glow, smooth panel/tab transitions. Transform/opacity only, pauses when hidden, respects prefers-reduced-motion.
- Microsoft Rewards: sidebar medal button + Rewards tile open rewards.microsoft.com; Settings can switch search to Bing. Points are earned by Microsoft — sign in with your Microsoft account and use Bing searches. Velo cannot grant points itself, and no automated/farming searches are done (against Rewards terms).

## v1.8.0 — smoked glass & midnight black
- Frameless window: custom title/tab bar with integrated minimise/maximise/close, no blue Windows title bar, drag region + edge resize.
- Decluttered toolbar (customisable, max 6; rest in ⋯ menu), monochrome SVG icons, no emoji, no duplicate branding.
- Collapsible sidebar (icons / icons+labels / hidden) with bookmarks, history, downloads, Rewards, Wave, Vault, settings, pinned sites; optional vertical tabs.
- New tab: photorealistic aurora wallpaper (Ethan's image, upscaled from 480×270), smoked-glass search/tiles, folded-ribbon V, live clock, labelled Customise. Address bar goes minimal on new tab so search isn't duplicated.
- Customisation that genuinely works: light/dark/auto, accent colour, glass transparency, compact mode, vertical tabs, sidebar mode, toolbar buttons, pinned sites, keyboard shortcut letters (Ctrl+key), wallpaper gallery (aurora colour / violet / dusk / AMOLED / midnight mono) + upload your own, custom shortcuts.
- Wallpaper binary ships as `assets/alpine-midnight.webp.b64` and is decoded by `scripts/extract-assets.js` on `npm install` (postinstall), because snapshot pushes are text-only.
