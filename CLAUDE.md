# MixShift (personal)

Live at https://philstubbs.github.io/mixshift/ . Spotify DJ PWA. Single file `index.html`, no build, no backend, hosted on GitHub Pages from PhilStubbs/mixshift (public repo, `main` branch, root folder).

- Keep it one file. The Home Screen icon and manifest are generated in JS for that reason.
- Never commit a Spotify Client ID, tokens or backup JSON. Users paste the Client ID in the Setup tab and they stay in localStorage.
- Storage: `mixshift_shared_v2` (keys and profile list) and `mixshift_profile_v2_<id>` (one per profile). `mixshift_state_v1` is the old v1 format; it is migrated on first load.
- Spotify endpoints removed for new apps (recommendations, related-artists, artist top-tracks, audio-features) must not be used. Discovery is Deezer via JSONP (no key). Last.fm was dropped on 2026-12-24 because its API keys now need Last.fm Pro.
- To test without Spotify: serve the folder on 127.0.0.1, replace `window.fetch` with a fake in the console, set `state.accessToken`, and drive `startMix()` and `poll()` by hand.
- Not EFI work, so it is not part of the CyberspaceAuto org backup.
