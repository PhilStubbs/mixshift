#!/usr/bin/env node
// MixShift helper for hq (the always-on home server).
//
// It runs the same song-picking engine as index.html, around the clock, so the Spotify
// queue stays full while the phone is locked or off. The phone app is the remote:
// Setup -> Run on hq. The engine code is not copied here: it is read out of index.html
// (the live GitHub Pages copy, checked every 30 minutes, or the local file as a fallback)
// and run in a sandbox with a stand-in for the browser page.
//
// Node 18+ only, no packages. Listens on 127.0.0.1; Tailscale Serve puts HTTPS in front.
// Data (Spotify sign-in, buckets, history) lives in ~/.config/mixshift-agent, mode 600.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), vm = require("vm"), os = require("os");
const nodeCrypto = require("crypto");

const PORT = +(process.env.MIXSHIFT_PORT || 8790);
const DATA = process.env.MIXSHIFT_DATA || path.join(os.homedir(), ".config", "mixshift-agent");
const APP_URL = process.env.MIXSHIFT_APP_URL || "https://philstubbs.github.io/mixshift/index.html";
const LOCAL_INDEX = process.env.MIXSHIFT_INDEX || path.join(__dirname, "..", "index.html");
const ORIGINS = (process.env.MIXSHIFT_ORIGINS || "https://philstubbs.github.io,http://localhost:8765,http://127.0.0.1:8765").split(",");
const TOKEN_KEYS = ["accessToken", "refreshToken", "tokenExpiry", "hq"];
const COMMANDS = ["startMix", "skipNow", "shiftGenreNow", "togglePause", "toggleLike", "togglePin", "banCurrent", "jumpBucket", "refreshDevices", "hqStop"];

const log = (...a) => console.log(new Date().toISOString(), ...a);

// Runs inside each profile's sandbox, after index.html's own script.
const GLUE = `
var __agent = { status: "", statusErr: false, statusAt: 0, needWake: false };
setStatus = function (msg, isErr) {
  msg = String(msg || "").replace(/ Keep MixShift open now and then.*$/, " hq keeps the queue full.");
  __agent.status = msg; __agent.statusErr = !!isErr; __agent.statusAt = Date.now(); };
wakeSpotify = function () { __agent.needWake = true; setStatus("No Spotify device is ready."); };
// Deezer: plain JSON from a server (JSONP is only needed in a browser)
deezer = async function (p) {
  if (dzCache[p]) return dzCache[p];
  const res = await fetch("https://api.deezer.com" + p);
  const data = await res.json();
  if (data && data.error) throw new Error("Deezer: " + (data.error.message || "error"));
  dzCache[p] = data; return data;
};
function hqStop() { state.mixOn = false; saveState(); setStatus("hq stopped topping up the queue."); }
function __snap() {
  const s = {};
  for (const k of Object.keys(state)) if (!${JSON.stringify(TOKEN_KEYS)}.includes(k)) s[k] = state[k];
  return { version: APP_VERSION, state: s, current, status: __agent.status, statusErr: __agent.statusErr, statusAt: __agent.statusAt,
    isPlaying: String(document.getElementById("pauseBtn").textContent || "").includes("Pause"), connected: !!state.refreshToken, needWake: __agent.needWake };
}
function __merge(data) {
  for (const k of Object.keys(data)) if (!${JSON.stringify(TOKEN_KEYS)}.includes(k)) state[k] = data[k];
  saveState();
}
`;

// Stand-in for DOM things the engine touches (status text, buttons). Reads of unknown things give a harmless dummy.
const DUMMY = new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : DUMMY),
  set: () => true, apply: () => DUMMY
});
function makeEl() {
  return new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : DUMMY),
    set: (t, k, v) => { t[k] = v; return true; }
  });
}
function memStore(obj, onChange) {
  return {
    getItem: k => (Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : null),
    setItem: (k, v) => { obj[k] = String(v); onChange && onChange(); },
    removeItem: k => { delete obj[k]; onChange && onChange(); }
  };
}

class Profile {
  constructor(id, source, fetchImpl) {
    this.id = id; this.fetch = fetchImpl;
    this.file = path.join(DATA, id + ".json");
    try { this.store = JSON.parse(fs.readFileSync(this.file, "utf8")); } catch (e) { this.store = {}; }
    this.build(source);
  }
  get key() { return this.store.agent_key || ""; }
  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      fs.writeFileSync(this.file + ".tmp", JSON.stringify(this.store), { mode: 0o600 });
      fs.renameSync(this.file + ".tmp", this.file);
    }, 500);
  }
  build(source) {
    // Make the app act as this profile
    let shared = {};
    try { shared = JSON.parse(this.store.mixshift_shared_v2 || "{}"); } catch (e) {}
    shared.profiles = shared.profiles || [{ id: this.id, name: this.id }];
    if (!shared.profiles.some(p => p.id === this.id)) shared.profiles.push({ id: this.id, name: this.id });
    shared.activeProfile = this.id; shared.clientId = shared.clientId || "";
    this.store.mixshift_shared_v2 = JSON.stringify(shared);

    const timers = this.timers = new Set();
    const self = this, els = {};
    const ctx = {
      MIXSHIFT_AGENT: true, console, URL, URLSearchParams, TextEncoder, TextDecoder, Response, Headers, btoa, atob,
      crypto: nodeCrypto.webcrypto, Promise, JSON, Math, Date,
      setTimeout: (fn, ms) => {
        if (self.disposed) return 0;
        const h = setTimeout(() => { timers.delete(h); fn(); }, ms);
        timers.add(h); return h;
      },
      clearTimeout: h => { if (h) { clearTimeout(h); timers.delete(h); } },
      fetch: (...a) => self.fetch(...a),
      localStorage: memStore(this.store, () => this.save()),
      sessionStorage: memStore({}),
      document: {
        hidden: false, title: "", head: DUMMY, addEventListener() {}, querySelectorAll: () => [],
        getElementById: id => (els[id] = els[id] || makeEl()), createElement: () => makeEl()
      },
      location: { origin: "https://philstubbs.github.io", pathname: "/mixshift/", href: "https://philstubbs.github.io/mixshift/", search: "" },
      history: { replaceState() {} }, navigator: {}, matchMedia: () => ({ matches: false }),
      alert() {}, confirm: () => false, prompt: () => null
    };
    ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
    vm.createContext(ctx);
    vm.runInContext(source, ctx, { filename: "index.html" });
    vm.runInContext(GLUE, ctx, { filename: "glue" });
    this.ctx = ctx;
    this.version = vm.runInContext("APP_VERSION", ctx);
    if (this.store.agent_key) this.eval("poll()");
  }
  dispose() { this.disposed = true; for (const h of this.timers) clearTimeout(h); this.timers.clear(); }
  eval(code) { return vm.runInContext(code, this.ctx); }
  snap() { return this.eval("__snap()"); }
  async command(cmd, args) {
    if (!COMMANDS.includes(cmd)) throw httpError(400, "unknown command");
    this.ctx.__args = Array.isArray(args) ? args : [];
    this.eval("__agent.needWake = false");
    await this.eval(`${cmd}(...__args)`);
    return this.snap();
  }
  merge(data) { this.ctx.__data = data || {}; this.eval("__merge(__data)"); return this.snap(); }
  async connect({ code, verifier, redirectUri, clientId, state }) {
    const res = await this.fetch("https://accounts.spotify.com/api/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier })
    });
    const data = await res.json().catch(() => ({}));
    if (!data.access_token) throw httpError(400, "Spotify sign-in failed: " + (data.error_description || data.error || res.status));
    this.ctx.__tok = { clientId, access: data.access_token, refresh: data.refresh_token || "", expiry: Date.now() + (data.expires_in - 60) * 1000 };
    this.eval(`shared.clientId = __tok.clientId; saveShared();
      state.accessToken = __tok.access; state.refreshToken = __tok.refresh; state.tokenExpiry = __tok.expiry; saveState();`);
    if (state) this.merge(state);
    this.store.agent_key = nodeCrypto.randomBytes(24).toString("base64url");
    this.save();
    this.eval("setStatus('hq is connected to Spotify.'); poll()");
    log(`profile ${this.id}: connected`);
    return { key: this.store.agent_key, snap: this.snap() };
  }
  disconnect() {
    this.eval("state.accessToken = ''; state.refreshToken = ''; state.tokenExpiry = 0; state.mixOn = false; saveState(); clearTimeout(pollTimer);");
    delete this.store.agent_key; this.save();
    log(`profile ${this.id}: disconnected`);
  }
}

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function scriptOf(html) {
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const s = blocks.find(b => b.includes("APP_VERSION"));
  if (!s) throw new Error("no MixShift script in index.html");
  return s;
}

function createAgent({ fetchImpl = fetch } = {}) {
  fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
  const profiles = new Map();
  let source = null;

  async function loadSource() {
    try {
      const res = await fetchImpl(APP_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return scriptOf(await res.text());
    } catch (e) {
      log("couldn't fetch the live app (" + e.message + "), using " + LOCAL_INDEX);
      return scriptOf(fs.readFileSync(LOCAL_INDEX, "utf8"));
    }
  }
  function profile(id, create) {
    if (!/^[a-z0-9_-]{1,32}$/.test(id || "")) throw httpError(400, "bad profile");
    if (!profiles.has(id)) {
      if (!create && !fs.existsSync(path.join(DATA, id + ".json"))) throw httpError(404, "profile not connected");
      profiles.set(id, new Profile(id, source, fetchImpl));
    }
    return profiles.get(id);
  }
  async function start() {
    source = await loadSource();
    for (const f of fs.readdirSync(DATA)) if (f.endsWith(".json")) profile(f.slice(0, -5));
    log(`app v${(source.match(/APP_VERSION = "([^"]+)"/) || [])[1]}, profiles: ${[...profiles.keys()].join(", ") || "none"}`);
  }
  // New app version on GitHub Pages: rebuild each profile's sandbox (data is kept on disk)
  async function checkForUpdate() {
    const next = await loadSource();
    if (next === source) return;
    for (const [id, p] of profiles) {
      try { const np = new Profile(id, next, fetchImpl); p.dispose(); profiles.set(id, np); }
      catch (e) { log(`update failed for ${id}: ${e.message}`); return; }
    }
    source = next;
    log("app updated to v" + (source.match(/APP_VERSION = "([^"]+)"/) || [])[1]);
  }

  async function handle(req, res) {
    const origin = req.headers.origin;
    const cors = ORIGINS.includes(origin) ? {
      "Access-Control-Allow-Origin": origin, "Vary": "Origin",
      "Access-Control-Allow-Headers": "Content-Type, X-MixShift-Key, X-MixShift-Profile",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
    } : {};
    const send = (status, obj) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors }); res.end(JSON.stringify(obj)); };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    try {
      const route = new URL(req.url, "http://x").pathname.replace(/^\/mixshift/, "").replace(/\/+$/, "");
      if (route === "/api/ping") return send(200, { ok: true, app: "MixShift", version: profiles.values().next().value?.version || null });
      let body = {};
      if (req.method === "POST") {
        let raw = ""; for await (const c of req) { raw += c; if (raw.length > 2e6) throw httpError(413, "too big"); }
        body = raw ? JSON.parse(raw) : {};
      }
      const id = req.headers["x-mixshift-profile"];
      if (route === "/api/connect" && req.method === "POST") return send(200, await profile(id, true).connect(body));
      const p = profile(id, false);
      const key = String(req.headers["x-mixshift-key"] || "");
      const ok = p.key && key.length === p.key.length && nodeCrypto.timingSafeEqual(Buffer.from(key), Buffer.from(p.key));
      if (!ok) throw httpError(401, "not paired with this phone. Tap Connect hq again.");
      if (route === "/api/state") return send(200, p.snap());
      if (route === "/api/cmd" && req.method === "POST") return send(200, await p.command(body.cmd, body.args));
      if (route === "/api/push" && req.method === "POST") return send(200, p.merge(body.data));
      if (route === "/api/disconnect" && req.method === "POST") { p.disconnect(); return send(200, { ok: true }); }
      throw httpError(404, "not found");
    } catch (e) {
      if (!e.status) log("error:", e.stack || e.message);
      send(e.status || 500, { error: e.message });
    }
  }

  return { start, checkForUpdate, handle, profiles };
}

module.exports = { createAgent };

if (require.main === module) {
  process.on("unhandledRejection", e => log("unhandled:", e && (e.stack || e.message)));
  const agent = createAgent();
  agent.start().then(() => {
    http.createServer(agent.handle).listen(PORT, "127.0.0.1", () => log(`MixShift helper on 127.0.0.1:${PORT}`));
    setInterval(() => agent.checkForUpdate().catch(e => log("update check:", e.message)), 30 * 60e3);
  }).catch(e => { log("start failed:", e.stack || e.message); process.exit(1); });
}
