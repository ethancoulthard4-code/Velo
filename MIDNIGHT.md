# Velo 1.8.1 – Midnight Glass
Local source update based on 1.8.0. This archive is not a published installer.

Open a new tab and choose Customise. Changes preview immediately. Drag a shortcut onto another tile or focus it and use Alt + Left or Right. Move to the left edge to reveal an auto-collapsed sidebar. Vertical tabs keep their tab list when navigation buttons are hidden.

Midnight Glass is the default for fresh profiles. Existing wallpaper choices take priority. Pure Black disables blur and transparency. Minimal hides the clock, shortcuts, sidebar navigation and optional toolbar buttons. Reset restores the default appearance and leaves saved shortcuts, uploaded photos, bookmarks, history, passwords and other browser settings alone. Upload two or more PNG, JPEG or WebP images (up to 20 MB each) for personal rotation. Pictures stay in the local profile.

For local development, extract the archive and run npm ci followed by npm start from the project directory. Use an isolated test profile for release testing. No production publish is needed to preview the new tab in Chromium by opening src/newtab.html. Native window controls and tab layout require Electron.

Verified in Chromium with a simulated browser host: presets, shortcut reordering, visibility controls, wallpaper uploads and rotation selection, layout changes and reload. A separate Chromium profile retained preferences and two images across a restart. Native Electron integration, installed upgrades, automatic rotation over time and GPU performance remain unverified.
