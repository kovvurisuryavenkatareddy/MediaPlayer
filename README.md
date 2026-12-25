# Media Player

Windows media player built with Node.js, Electron and libVLC 3.0.24. VLC does not need to be installed.

- `npm install`, then `npm run fetch-vlc` to download the verified VLC libraries
- `npm start` runs the app
- `npm test` checks the app (needs ffmpeg); `node scripts/smoke-test.mjs "dist/win-unpacked/Media Player.exe"` checks the built exe
- `npm run dist` creates the installer and the portable exe in `dist/`

Menu text is in `src/i18n.js`, one row per phrase. To add a language, add it to `languages` and add its text to every row.

VLC is made by VideoLAN. Its licence is included in the app at `resources/vlc/COPYING.txt`; read it before distributing the player.
