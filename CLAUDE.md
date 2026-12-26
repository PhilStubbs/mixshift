# MixShift (personal)

Live at https://philstubbs.github.io/mixshift/ . Spotify DJ PWA. Single file `index.html`, no build, no backend (an optional helper runs on hq, see below), hosted on GitHub Pages from PhilStubbs/mixshift (public repo, `main` branch, root folder).

- Keep it one file. The Home Screen icon and manifest are generated in JS for that reason.
- Never commit a Spotify Client ID, tokens or backup JSON. Users paste the Client ID in the Setup tab and they stay in localStorage.
- Storage: `mixshift_shared_v2` (keys and profile list) and `mixshift_profile_v2_<id>` (one per profile). `mixshift_state_v1` is the old v1 format; it is migrated on first load.
- Spotify endpoints removed for new apps (recommendations, related-artists, artist top-tracks, audio-features) must not be used. Discovery is Deezer via JSONP (no key). Last.fm was dropped on 2026-12-24 because its API keys now need Last.fm Pro.
- To test without Spotify: serve the folder on 127.0.0.1, replace `window.fetch` with a fake in the console, set `state.accessToken`, and drive `startMix()` and `poll()` by hand.
- Not EFI work, so it is not part of the CyberspaceAuto org backup.

## hq helper (agent/)
- `agent/mixshift-agent.js` runs on hq as the systemd service `mixshift-agent` (user scott, files in `~/mixshift-agent`, data and Spotify tokens in `~/.config/mixshift-agent`, mode 600, never synced or pushed). Node 22 from apt, no packages.
- It does not copy the engine: it loads the `<script>` of the live GitHub Pages `index.html` (rechecked every 30 min; `~/mixshift-agent/index.html` is the fallback) and runs it in a `vm` sandbox with a fake DOM (`IS_AGENT` is true there). So engine changes reach hq by pushing to `main`. Keep engine function names stable: the agent calls `startMix`, `poll`, `toggleLike` and others by name.
- Listens on 127.0.0.1:8790. Tailscale Serve publishes it at `https://hq.<tailnet>.ts.net/mixshift` (tailnet only). The phone needs Tailscale on.
- Phone side: Setup → Run on hq. "Connect hq" signs in to Spotify with the normal redirect URI and hands the code to hq, so hq gets its own session. While on, the app is a remote (`hqOn()` routes actions to `/api/cmd`) and pushes changed settings with `/api/push`.
- Redeploy the agent file: `scp agent/mixshift-agent.js scott@hq:mixshift-agent/ && ssh scott@hq sudo systemctl restart mixshift-agent`. Logs: `journalctl -u mixshift-agent`.
- To test locally, load the agent module with a fake `fetchImpl` (see `createAgent`).
