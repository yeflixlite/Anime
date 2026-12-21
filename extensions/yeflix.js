// ==MiruExtension==
// @name         Yeflix
// @version      v0.2.1
// @author       YeaniFlix
// @lang         es
// @license      MIT
// @package      yeflix
// @type         bangumi
// @icon         https://raw.githubusercontent.com/yeflixlite/Anime/main/icons/yeflix.png
// @webSite      https://raw.githubusercontent.com/yeflixlite/Anime/main
// @nsfw         false
// ==/MiruExtension==

// Yeflix - catalogo propio publicado desde el panel local.
// Lee catalogo.json y reproduce los enlaces guardados. Si el enlace tiene
// datos del reproductor (Filemoon/Byse, DoodStream, StreamWish, Voe) o un embed
// generico, lo resuelve fresco al momento de reproducir; el enlace directo guardado
// solo se usa como respaldo si existe.
// Si el titulo trae varios servidores, devuelve X-Servers/X-Primary-Server/X-Language
// para que la app muestre el selector de servidor e idioma.

const RAW_URL =
  "https://raw.githubusercontent.com/yeflixlite/Anime/main/catalogo.json";

const TOKEN_PREFIX = "yeflix://";
const CACHE_MS = 60 * 1000;
const RESOLVE_CACHE_MS = 5 * 60 * 1000;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const VOE_MIRRORS = [
  "derricknationtop.com",
  "johnfullwonder.com",
  "charlestoughrace.com",
  "timmaybealready.com",
  "richardquestionbuilding.com",
  "nicolehappyoutside.com",
  "rebeccapracticeloss.com",
];

function guessType(url) {
  const u = String(url || "");
  if (/\.m3u8(\?|$)/i.test(u) || /m3u8/i.test(u)) return "hls";
  if (/\.mp4(\?|$)/i.test(u)) return "mp4";
  if (/^magnet:/i.test(u) || /\.torrent(\?|$)/i.test(u)) return "torrent";
  return "mp4";
}

const SERVER_LABELS = {
  filemoon: "Filemoon",
  doodstream: "DoodStream",
  streamwish: "StreamWish",
  voe: "Voe",
};

function makeToken(id, groupIndex, urlIndex, altIndex) {
  let t = TOKEN_PREFIX + encodeURIComponent(id) + "/" + groupIndex + "/" + urlIndex;
  if (altIndex !== undefined && altIndex !== null) t += "/a" + altIndex;
  return t;
}

function parseToken(token) {
  const m = String(token || "").match(
    /^yeflix:\/\/([^/]+)\/(\d+)\/(\d+)(?:\/a(\d+))?$/
  );
  if (!m) return null;
  return {
    id: decodeURIComponent(m[1]),
    groupIndex: parseInt(m[2], 10),
    urlIndex: parseInt(m[3], 10),
    altIndex: m[4] !== undefined ? parseInt(m[4], 10) : null,
  };
}

function serverOf(url) {
  const s = String(url || "").toLowerCase();
  if (/bysedikamoum|byse|filemoon|filemooon|moonplayer/.test(s)) return "filemoon";
  if (/doodstream|my3cloud|ds2play|playmogo/.test(s)) return "doodstream";
  if (/streamwish|vsembed|playnixes|hglamioz|medixiru|hglink|streamhg|awish/.test(s)) return "streamwish";
  if (/voe\.sx|allisonargueworker|v-?o-?e\./.test(s)) return "voe";
  return "";
}

// Prioridad de servidores (menor = mas prioritario / mas rapido de servir).
// Filemoon primero (CineCalidad), luego StreamWish (Gnula), luego DoodStream
// (MP4 directo) y por ultimo Voe. Coincide con lo que funciona en el proxy.
function rankServer(server) {
  const s = String(server || "").toLowerCase();
  if (s === "filemoon") return 0;
  if (s === "streamwish") return 1;
  if (s === "doodstream") return 2;
  if (s === "voe") return 3;
  return 9;
}

export default class extends Extension {
  constructor() {
    super();
    this._items = null;
    this._loadedAt = 0;
    this._resolved = {};
  }

  async loadItems(force) {
    const now = Date.now();
    if (!force && this._items && now - this._loadedAt < CACHE_MS) {
      return this._items;
    }
    try {
      const sep = RAW_URL.indexOf("?") === -1 ? "?" : "&";
      const raw = await this.request("", {
        headers: { "Miru-Url": RAW_URL + sep + "t=" + now },
      });
      const data = typeof raw === "string" ? JSON.parse(raw) : raw;
      const list = Array.isArray(data)
        ? data
        : data && Array.isArray(data.items)
        ? data.items
        : [];
      this._items = list;
      this._loadedAt = now;
      return list;
    } catch (_) {
      if (this._items) return this._items;
      return [];
    }
  }

  async latest(page) {
    const list = await this.loadItems(false);
    const p = Math.max(1, parseInt(page) || 1);
    const pageSize = 24;
    const start = (p - 1) * pageSize;
    return list.slice(start, start + pageSize).map((item) => ({
      title: item.title || "Sin título",
      url: item.id,
      cover: item.cover || "",
      desc: item.desc || "",
    }));
  }

  async search(kw, page) {
    const q = String(kw || "")
      .toLowerCase()
      .trim();
    if (!q) return [];
    const list = await this.loadItems(false);
    const filtered = list.filter((item) => {
      const title = String(item.title || "").toLowerCase();
      const original = String(item.originalTitle || "").toLowerCase();
      const desc = String(item.desc || "").toLowerCase();
      const genres = Array.isArray(item.genres)
        ? item.genres.join(" ").toLowerCase()
        : "";
      return (
        title.includes(q) ||
        original.includes(q) ||
        desc.includes(q) ||
        genres.includes(q)
      );
    });
    const p = Math.max(1, parseInt(page) || 1);
    const pageSize = 24;
    const start = (p - 1) * pageSize;
    return filtered.slice(start, start + pageSize).map((item) => ({
      title: item.title || "Sin título",
      url: item.id,
      cover: item.cover || "",
      desc: item.desc || "",
    }));
  }

  async detail(id) {
    const list = await this.loadItems(false);
    const item = list.find((x) => x.id === id);
    if (!item) {
      return {
        title: "No encontrado",
        cover: "",
        desc: "",
        episodes: [],
      };
    }
    const groups = Array.isArray(item.groups) ? item.groups : [];
    const episodes = groups
      .map((g, gi) => ({
        title: g.title || "Opciones",
        urls: (Array.isArray(g.urls) ? g.urls : [])
          .map((u, ui) => ({
            name: u.name || "Reproducir",
            url: makeToken(item.id, gi, ui),
          }))
          .filter((u) => u.name),
      }))
      .filter((g) => g.urls.length > 0);
    return {
      title: item.title || "Sin título",
      cover: item.cover || "",
      desc: item.desc || "",
      episodes: episodes,
    };
  }

  async watch(url) {
    const parsed = parseToken(url);
    if (parsed) {
      const list = await this.loadItems(false);
      const item = list.find((x) => x.id === parsed.id);
      const group = item && item.groups ? item.groups[parsed.groupIndex] : null;
      const entry = group && group.urls ? group.urls[parsed.urlIndex] : null;
      if (!entry) {
        return { type: "mp4", url: "error://Enlace no disponible" };
      }
      if (parsed.altIndex !== null) {
        const alt = Array.isArray(entry.servers) ? entry.servers[parsed.altIndex] : null;
        if (alt) {
          const fresh = await this.resolveOne(alt, true);
          if (fresh) return fresh;
        }
        return { type: "mp4", url: "error://Servidor no disponible" };
      }
      const fresh = await this.resolvePrimary(entry, item.id, parsed.groupIndex, parsed.urlIndex);
      if (fresh) return fresh;
      if (entry.url) {
        const result = {
          type: entry.type || guessType(entry.url),
          url: entry.url,
          subtitles: [],
        };
        if (entry.headers && typeof entry.headers === "object") {
          const h = {};
          for (const k of Object.keys(entry.headers)) {
            if (entry.headers[k]) h[k] = String(entry.headers[k]);
          }
          if (Object.keys(h).length) result.headers = h;
        }
        return result;
      }
      return { type: "mp4", url: "error://Enlace no disponible" };
    }
    if (/^https?:\/\//i.test(String(url || ""))) {
      const server = serverOf(url);
      if (server) {
        const fresh = await this.resolveOne({ server: server, embed: url }, true);
        if (fresh) return fresh;
      }
      return {
        type: guessType(url),
        url: url,
        subtitles: [],
      };
    }
    return { type: "mp4", url: "error://Enlace no disponible" };
  }

  // ---------- Resolver fresco por servidor ----------
  async resolveOne(opt, allowDirect) {
    try {
      if (!opt) return null;
      const embed = this.fix(opt.embed || "");
      const server = opt.server || serverOf(embed);
      let srv = server || "";
      if ((!srv || srv === "manual") && embed) srv = serverOf(embed) || "generic";
      if (embed && srv) {
        const key = srv + "|" + embed;
        const hit = this._resolved[key];
        let value = null;
        if (hit && Date.now() - hit.at < RESOLVE_CACHE_MS) {
          value = hit.value || null;
        } else {
          if (srv === "filemoon") value = await this.byse(embed);
          else if (srv === "doodstream") value = await this.dood(embed);
          else if (srv === "streamwish") value = await this.streamwish(embed);
          else if (srv === "voe") value = await this.voe(embed);
          else value = await this.generic(embed);
          this._resolved[key] = { at: Date.now(), value: value || null };
        }
        if (value) {
          return {
            type: value.type,
            url: this.fix(value.url),
            subtitles: [],
            headers: Object.assign({}, value.headers || {}),
          };
        }
      }
      if (allowDirect !== false && opt.url) {
        const out = {
          type: opt.type || guessType(opt.url),
          url: this.fix(opt.url),
          subtitles: [],
        };
        const headers = {};
        if (opt.headers && typeof opt.headers === "object") {
          for (const k of Object.keys(opt.headers)) {
            if (opt.headers[k]) headers[k] = String(opt.headers[k]);
          }
        }
        if (Object.keys(headers).length) out.headers = headers;
        return out;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  async resolvePrimary(entry, itemId, gi, ui) {
    const opts = [];
    const seen = {};
    const add = (o) => {
      if (!o) return;
      const embed = o.embed || "";
      const server = o.server || serverOf(embed || o.url || "");
      const key = (server || "") + "|" + (embed || o.url || "");
      if (seen[key]) return;
      seen[key] = true;
      opts.push({ server: server, embed: embed, url: o.url || "", type: o.type || "", headers: o.headers || null });
    };
    add({ server: entry.server, embed: entry.embed, url: entry.url, type: entry.type, headers: entry.headers });
    if (Array.isArray(entry.servers)) {
      for (const s of entry.servers) add(s);
    }
    // Ordenar por prioridad de servidor (Filemoon -> StreamWish -> DoodStream -> Voe)
    opts.sort((a, b) => rankServer(a.server) - rankServer(b.server));

    // Resolver en orden de prioridad con timeout corto, verificando que el
    // stream responda de verdad. Se devuelve el primero valido (el "mas rapido").
    let result = null;
    for (const opt of opts) {
      try {
        const r = await this.limit(
          this.resolveOne({ server: opt.server, embed: opt.embed }, false),
          9000,
          null
        );
        if (r && r.url && !String(r.url).startsWith("error://") && (await this.probe(r))) {
          result = r;
          break;
        }
      } catch (_) {}
    }
    if (!result) {
      for (const opt of opts) {
        if (!opt.url) continue;
        try {
          const r = await this.limit(
            this.resolveOne({ server: opt.server, url: opt.url, type: opt.type, headers: opt.headers }, true),
            9000,
            null
          );
          if (r && r.url && !String(r.url).startsWith("error://") && (await this.probe(r))) {
            result = r;
            break;
          }
        } catch (_) {}
      }
    }
    if (!result) return null;
    if (Array.isArray(entry.servers) && entry.servers.length) {
      const map = {};
      const used = {};
      entry.servers.forEach((s, idx) => {
        const base = SERVER_LABELS[s.server] || s.server || "Servidor";
        let label = base;
        let n = 2;
        while (used[label]) label = base + " #" + n++;
        used[label] = true;
        map[label] = makeToken(itemId, gi, ui, idx);
      });
      result.headers = Object.assign({}, result.headers || {}, {
        "X-Servers": JSON.stringify(map),
        "X-Primary-Server": Object.keys(map)[0] || "",
        "X-Language": entry.languageName || "",
      });
    } else if (entry.languageName) {
      result.headers = Object.assign({}, result.headers || {}, { "X-Language": entry.languageName });
    }
    return result;
  }

  // ---- Archivo: Byse / Filemoon (API con captcha PoW) ----
  async byse(embed) {
    try {
      const src = this.fix(embed);
      const origin = this.originOf(src);
      const idm = src.match(/\/(?:e|v|embed)\/([A-Za-z0-9]+)/);
      if (!origin || !idm) return null;
      const id = idm[1];
      const parent = origin + "/e/" + id;
      const base = {
        "User-Agent": UA,
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        "X-Requested-With": "XMLHttpRequest",
        "Origin": origin,
        "Referer": parent,
      };

      const details = await this.jsonGet(origin + "/api/videos/" + id + "/embed/details", base);
      if (!details || !details.embed_frame_url) return null;
      const iframe = details.embed_frame_url;
      const io = this.originOf(iframe) || origin;
      const frame = Object.assign({}, base, {
        "Origin": io,
        "Referer": iframe,
        "x-embed-parent": parent,
      });

      await this.jsonGet(io + "/api/videos/" + id + "/embed/settings", frame);

      const viewer = this.rnd(16) + this.rnd(16);
      const device = this.rnd(16) + this.rnd(16);
      const auth = Object.assign({}, frame, {
        "Cookie": "byse_viewer_id=" + viewer + "; byse_device_id=" + device,
      });

      const captcha = await this.jsonPost(
        io + "/api/videos/" + id + "/embed/captcha",
        Object.assign({}, auth, { "Content-Type": "application/json" }),
        "{}"
      );
      if (!captcha || !captcha.pow_token) return null;

      const solution = this.solvePow(captcha.pow_nonce, captcha.pow_difficulty);
      if (solution === null) return null;

      const verify = await this.jsonPost(
        io + "/api/videos/" + id + "/embed/captcha/verify",
        Object.assign({}, auth, { "Content-Type": "application/json" }),
        JSON.stringify({ pow_token: captcha.pow_token, solution: solution })
      );
      if (!verify || !verify.token) return null;

      const playback = await this.jsonPost(
        io + "/api/videos/" + id + "/embed/playback",
        Object.assign({}, auth, {
          "Content-Type": "application/json",
          "X-Captcha-Token": verify.token,
        }),
        JSON.stringify({
          fingerprint: {
            token: verify.token,
            viewer_id: viewer,
            device_id: device,
          },
        })
      );
      if (!playback || !playback.playback) return null;

      const data = this.byseDecrypt(playback.playback);
      if (!data) return null;
      const list = data.sources || (data.source ? [data] : []);
      let pick = "";
      let mime = "";
      for (const s of list) {
        const u = s && (s.url || s.file);
        if (!u) continue;
        const mimeType = String((s && s.mime_type) || "");
        if (!pick || /mpegurl/i.test(mimeType)) {
          pick = u;
          mime = mimeType;
        }
        if (/mpegurl/i.test(mime)) break;
      }
      if (!pick) return null;
      const isHls = /\.m3u8/i.test(pick) || /mpegurl/i.test(mime);
      return {
        type: isHls ? "hls" : "mp4",
        url: this.fix(pick),
        headers: { Referer: origin + "/", "User-Agent": UA },
        subtitles: [],
      };
    } catch (_) {
      return null;
    }
  }

  solvePow(nonce, difficulty) {
    try {
      if (!nonce) return null;
      const d = Number(difficulty) || 0;
      if (d <= 0) return "0";
      const be = 512, lt = be - 1, dr = 2, lr = 2654435761, hr = 2246822519;
      const rot = (t, e) => ((t << e) | (t >>> (32 - e))) >>> 0;
      const mul = (t, e) => Math.imul(t, e) >>> 0;
      const mix = (t) => {
        t[0] = (t[0] + t[1]) >>> 0;
        t[3] = rot(t[3] ^ t[0], 16);
        t[2] = (t[2] + t[3]) >>> 0;
        t[1] = rot(t[1] ^ t[2], 12);
        t[0] = (t[0] + t[1]) >>> 0;
        t[3] = rot(t[3] ^ t[0], 8);
        t[2] = (t[2] + t[3]) >>> 0;
        t[1] = rot(t[1] ^ t[2], 7);
      };
      const hash = (t) => {
        const e = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762]);
        for (let i = 0; i < t.length; i++) {
          e[0] = (e[0] + t[i]) >>> 0;
          e[0] = rot(e[0], 7);
          mix(e);
        }
        for (let i = 0; i < 8; i++) mix(e);
        const r = new Uint32Array(be);
        for (let i = 0; i < be; i++) {
          mix(e);
          r[i] = (e[0] ^ e[2]) >>> 0;
        }
        for (let i = 0; i < dr; i++) {
          for (let s = 0; s < be; s++) {
            const a = r[s] & lt;
            let c = (r[s] + r[a]) >>> 0;
            c = rot(c, 13);
            c = (c ^ mul(r[(s + 1) & lt], lr)) >>> 0;
            r[s] = c;
            e[0] = (e[0] ^ c) >>> 0;
            mix(e);
          }
        }
        const n = new Uint32Array(8);
        const o = be / 8;
        for (let i = 0; i < 8; i++) {
          mix(e);
          let s = e[0];
          const a = i * o;
          for (let c = 0; c < o; c++) {
            const v = r[a + c];
            s = (s + v) >>> 0;
            s = rot(s, 5);
            s = (s ^ mul(v, hr)) >>> 0;
          }
          n[i] = (s ^ e[2]) >>> 0;
        }
        return n;
      };
      const bits = (t) => {
        let b = 0;
        for (let i = 0; i < t.length; i++) {
          if (t[i] === 0) {
            b += 32;
            continue;
          }
          return b + Math.clz32(t[i]);
        }
        return b;
      };
      const bytes = (s) => {
        const a = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255;
        return a;
      };
      const prefix = nonce + ":";
      const deadline = Date.now() + 18000;
      for (let s = 0; s < 3000000; s++) {
        if (bits(hash(bytes(prefix + s))) >= d) return String(s);
        if ((s & 2047) === 2047 && Date.now() > deadline) return null;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  byseDecrypt(pl) {
    try {
      if (!pl || !pl.iv || !pl.payload || !pl.key_parts) return null;
      if (typeof CryptoJS === "undefined") return null;
      const parts = pl.key_parts;
      let sel = parts;
      const v = Number(pl.version);
      if (v >= 1 && v <= 20) {
        const a = v;
        const b = 31 - v;
        if (a <= parts.length && b <= parts.length) {
          sel = [parts[a - 1], parts[b - 1]];
        }
      }
      const keyHex = sel.map((p) => this.b64wa(p).toString(CryptoJS.enc.Hex)).join("");
      const payload = this.b64wa(pl.payload);
      const ctBytes = payload.sigBytes - 16;
      if (ctBytes <= 0) return null;
      const ct = CryptoJS.lib.WordArray.create(
        payload.words.slice(0, Math.ceil(ctBytes / 4)),
        ctBytes
      );
      const ivHex = this.b64wa(pl.iv).toString(CryptoJS.enc.Hex) + "00000002";
      const dec = CryptoJS.AES.decrypt(
        { ciphertext: ct },
        CryptoJS.enc.Hex.parse(keyHex),
        {
          iv: CryptoJS.enc.Hex.parse(ivHex),
          mode: CryptoJS.mode.CTR,
          padding: CryptoJS.pad.NoPadding,
        }
      );
      return JSON.parse(dec.toString(CryptoJS.enc.Utf8));
    } catch (_) {
      return null;
    }
  }

  b64wa(s) {
    let v = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
    while (v.length % 4) v += "=";
    return CryptoJS.enc.Base64.parse(v);
  }

  // ---- StreamWish (mirrors con reproductor clasico) ----
  async streamwish(embed) {
    try {
      const src = this.fix(embed);
      const clean = src.split("#")[0];
      const id = (clean.split("?")[0].split("/").filter(Boolean).pop() || "").replace(/\.html?$/i, "");
      if (!id) return null;
      const search = (clean.match(/\?[^#]*/) || [""])[0];
      const own = (this.originOf(src) || "")
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./i, "")
        .replace(/\/.*$/, "")
        .toLowerCase();
      const hosts = [];
      const add = (h) => {
        h = String(h || "").toLowerCase();
        if (h && hosts.indexOf(h) === -1) hosts.push(h);
      };
      if (own && !/^(streamwish\.to|hglink\.to|streamhg\.com)$/i.test(own)) add(own);
      add("playnixes.com");
      add("hglamioz.com");
      add("medixiru.com");
      if (own) add(own);
      add("streamwish.to");
      for (const host of hosts) {
        let page = "https://" + host + "/e/" + id + search;
        let html = await this.swGet(page, "https://www.google.com/");
        if (!html) continue;
        const red = html.match(/window\.location\.(?:replace|href)\s*[=(]\s*['"]([^'"]+)['"]/i);
        if (red && /^https?:\/\//i.test(red[1])) {
          page = red[1];
          html = await this.swGet(page, "https://" + host + "/");
          if (!html) continue;
        }
        if (/Page is loading|Just a moment|Redirecting/i.test(html) && html.length < 3000) continue;
        const cands = this.swCandidates(html, "https://" + host, page);
        if (cands.length) {
          for (const c of cands) {
            if (await this.probe(c)) return c;
          }
          return cands[0];
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  async swGet(url, referer) {
    try {
      const res = await this.request("", {
        headers: {
          "Miru-Url": url,
          "Referer": referer || "https://www.google.com/",
          "User-Agent": UA,
          "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
          "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        },
      });
      if (typeof res !== "string" || res.length < 300) return "";
      if (/no longer available|expired or has been deleted|file (?:was )?not found/i.test(res.slice(0, 5000))) return "";
      return res;
    } catch (_) {
      return "";
    }
  }

  swCandidates(html, base, pageUrl) {
    const out = [];
    const un =
      this.unpack(this.locate(html, "links")) ||
      this.unpack(this.locate(html, "sources")) ||
      this.unpack(html) ||
      "";
    const text = un || html;
    const block =
      text.match(/links\s*=\s*\{([\s\S]*?)\}/) ||
      text.match(/sources\s*[:=]\s*\[([\s\S]*?)\]/);
    const links = {};
    if (block) {
      const re = /["']?([a-zA-Z0-9_]+)["']?\s*:\s*["']([^"']+)["']/g;
      let m;
      while ((m = re.exec(block[1]))) links[m[1]] = m[2];
    }
    const keys = ["hls2", "hls3", "hls4"].concat(Object.keys(links));
    const seen = {};
    for (const k of keys) {
      if (seen[k]) continue;
      seen[k] = true;
      let u = this.fix(links[k] || "");
      if (!u) continue;
      let rooted = false;
      if (u.indexOf("/") === 0) {
        u = base + u;
        rooted = true;
      }
      if (!/^https?:\/\//i.test(u)) continue;
      if (!/\.m3u8|master\.txt|playlist\.txt|\/hls\//i.test(u)) continue;
      if (/\/stream\//i.test(u) && k !== "hls2" && k !== "hls3" && k !== "hls4") continue;
      const referer = rooted || k === "hls4" ? base + "/" : (pageUrl ? this.originOf(pageUrl) + "/" : "https://streamwish.to/");
      out.push({ type: "hls", url: u, headers: { Referer: referer, "User-Agent": UA }, subtitles: [] });
    }
    if (!out.length) {
      const rx = /["']((?:https?:)?\/\/[^"'\s]+\.(?:m3u8|txt)(?:\?[^"'\s]*)?)["']/gi;
      let m;
      while ((m = rx.exec(String(text || ""))) !== null) {
        const u = this.fix(m[1]);
        if (!u || out.some((x) => x.url === u)) continue;
        out.push({ type: "hls", url: u, headers: { Referer: base + "/", "User-Agent": UA }, subtitles: [] });
      }
    }
    return out;
  }

  // ---- Embed generico / manual ----
  async generic(embed) {
    try {
      const src = this.fix(embed);
      if (/\.m3u8(\?|#|$)/i.test(src)) {
        return { type: "hls", url: src, headers: { "User-Agent": UA }, subtitles: [] };
      }
      if (/\.mp4(\?|#|$)/i.test(src)) {
        return { type: "mp4", url: src, headers: { "User-Agent": UA }, subtitles: [] };
      }
      const html = await this.swGet(src, this.originOf(src) + "/");
      if (!html) return null;
      return this.findStream(html, src);
    } catch (_) {
      return null;
    }
  }

  findStream(text, referer) {
    if (!text || typeof text !== "string") return null;
    const headers = { Referer: referer || this.originOf(referer) + "/", "User-Agent": UA };
    let m =
      text.match(/src\s*:\s*["'](https?:[^"']+\.mp4[^"']*)["']/i) ||
      text.match(/["'](https?:\\?\/\\?\/[^"'<>\s]+?\.mp4[^"'<>\s]*)["']/i);
    if (m) return { type: "mp4", url: this.fix(m[1]), headers: headers, subtitles: [] };
    m =
      text.match(/["'](https?:\\?\/\\?\/[^"'<>\s]+?\.m3u8[^"'<>\s]*)["']/i) ||
      text.match(/(https?:\\?\/\\?\/[^"'<>\s]+?\.m3u8[^"'<>\s]*)/i);
    if (m) return { type: "hls", url: this.fix(m[1]), headers: headers, subtitles: [] };
    if (text.indexOf("eval(function(p,a,c,k,e") !== -1) {
      const un = this.unpack(text);
      if (un) {
        const f = un.match(/file\s*:\s*["']([^"']+)["']/);
        if (f) return { type: "hls", url: this.fix(f[1]), headers: headers, subtitles: [] };
      }
    }
    return null;
  }

  locate(html, marker) {
    const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html))) {
      if (m[1].indexOf(marker) !== -1 && m[1].indexOf("eval(function(p,a,c,k,e") !== -1) return m[1];
    }
    return html;
  }

  unpack(src) {
    if (!src || typeof src !== "string") return "";
    const m = src.match(/}\s*\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:[^'\\]|\\.)*)'\.split\(/);
    if (!m) return "";
    let p = this.unesc(m[1]);
    const a = parseInt(m[2], 10);
    const c = parseInt(m[3], 10);
    const k = m[4].split("|");
    const enc = (idx) => {
      let s = "";
      if (idx >= a) s = enc(Math.floor(idx / a));
      const d = idx % a;
      return s + (d > 35 ? String.fromCharCode(d + 29) : d.toString(36));
    };
    for (let i = c - 1; i >= 0; i--) {
      if (k[i]) p = p.replace(new RegExp("\\b" + enc(i) + "\\b", "g"), k[i]);
    }
    return p;
  }

  unesc(s) {
    let o = "";
    for (let i = 0; i < s.length; i++) {
      const ch = s.charAt(i);
      if (ch === "\\" && i + 1 < s.length) {
        const n = s.charAt(i + 1);
        if (n === "n") o += "\n";
        else if (n === "r") o += "\r";
        else if (n === "t") o += "\t";
        else o += n;
        i++;
      } else {
        o += ch;
      }
    }
    return o;
  }

  // ---- DoodStream ----
  async dood(embed) {
    try {
      const src = this.fix(embed);
      let page = await this.request("", {
        headers: { "Miru-Url": src, "Referer": "https://google.com/", "User-Agent": UA },
      });
      if (typeof page !== "string" || page.indexOf("/pass_md5/") === -1) return null;
      const host = (src.match(/^https?:\/\/[^\/]+/) || [""])[0];
      const after = page.split("/pass_md5/")[1] || "";
      const md5 = after.split(/['")\s]/)[0];
      if (!md5) return null;
      const token = md5.split("/").pop();
      const base = await this.request("", {
        headers: {
          "Miru-Url": host + "/pass_md5/" + md5,
          "Referer": src,
          "X-Requested-With": "XMLHttpRequest",
          "User-Agent": UA,
        },
      });
      if (typeof base !== "string" || !base || base.indexOf("RELOAD") !== -1) return null;
      const url = base.replace(/\s+$/, "") + this.rnd(10) + "?token=" + token + "&expiry=" + Date.now();
      return { type: "mp4", url: url, headers: { Referer: host + "/", "User-Agent": UA }, subtitles: [] };
    } catch (_) {
      return null;
    }
  }

  // ---- Voe ----
  async voe(embed) {
    try {
      const src = this.fix(embed);
      const id = (src.split("?")[0].split("/").filter(Boolean).pop() || "").trim();
      if (!id) return null;
      const search = (src.match(/\?[^#]*/) || [""])[0];
      const host = (this.originOf(src) || "").replace(/^https?:\/\//i, "");
      if (!host) return null;
      const hosts = [host].concat(VOE_MIRRORS);
      const seen = {};
      let html = "";
      let origin = this.originOf(src);
      for (const h of hosts) {
        if (seen[h]) continue;
        seen[h] = true;
        let pageUrl = "https://" + h + "/e/" + id + search;
        let res = "";
        try {
          res = await this.request("", {
            headers: { "Miru-Url": pageUrl, "Referer": "https://google.com/", "User-Agent": UA },
          });
        } catch (_) {
          continue;
        }
        if (typeof res !== "string" || !res) continue;
        const red = res.match(/window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
        if (red && res.indexOf("application/json") === -1 && res.indexOf("altcha-widget") === -1) {
          pageUrl = red[1];
          try {
            const r2 = await this.request("", {
              headers: { "Miru-Url": pageUrl, "Referer": h, "User-Agent": UA },
            });
            if (typeof r2 === "string" && r2) {
              res = r2;
              origin = this.originOf(pageUrl) || origin;
            }
          } catch (_) {}
        } else {
          origin = this.originOf(pageUrl) || origin;
        }
        if (res.indexOf("altcha-widget") !== -1 || /Confirm you/i.test(res)) {
          const solved = await this.voeAltcha(pageUrl, res);
          if (!solved) continue;
          res = solved;
          origin = this.originOf(pageUrl) || origin;
        }
        if (res.indexOf('<script type="application/json">["') !== -1 || /\.m3u8/i.test(res)) {
          html = res;
          break;
        }
      }
      if (!html) return null;
      let url = "";
      const m = html.match(/<script type="application\/json">\["([^"]+)"\]<\/script>/);
      if (m) {
        const cfg = this.voeDecode(m[1]);
        if (cfg) url = cfg.source || cfg.file || "";
      }
      if (!url) {
        const d = html.match(/['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i);
        if (d) url = d[1];
      }
      if (!url) return null;
      url = this.fix(url);
      if (search && url.indexOf("t=") === -1) {
        url += (url.indexOf("?") === -1 ? "?" : "&") + search.substring(1);
      }
      return {
        type: /\.m3u8/i.test(url) ? "hls" : "mp4",
        url: url,
        headers: { Referer: origin + "/", "User-Agent": UA },
        subtitles: [],
      };
    } catch (_) {
      return null;
    }
  }

  async voeAltcha(pageUrl, html) {
    try {
      if (typeof CryptoJS === "undefined" || !CryptoJS.PBKDF2) return "";
      const csrf = (html.match(/name=["']_token["']\s+value=["']([^"']+)["']/i) || [])[1] || "";
      const chUrl = (html.match(/<altcha-widget[^>]*\schallenge=["']([^"']+)["']/i) || [])[1] || "";
      if (!chUrl) return "";
      const chRaw = await this.jsonGet(chUrl, { "Referer": pageUrl, "User-Agent": UA });
      const ch = typeof chRaw === "string" ? JSON.parse(chRaw) : chRaw;
      const p = ch && ch.parameters;
      if (!p || !p.nonce || !p.salt || !p.keyPrefix || !ch.signature) return "";
      const algo = String(p.algorithm || "");
      const hasher = /512/i.test(algo) ? CryptoJS.algo.SHA512 : /384/i.test(algo) ? CryptoJS.algo.SHA384 : CryptoJS.algo.SHA256;
      const prefix = String(p.keyPrefix || "").toLowerCase();
      const cost = Number(p.cost) || 10000;
      const keyWords = Math.max(1, Math.round((Number(p.keyLength) || 32) / 4));
      const salt = CryptoJS.enc.Hex.parse(p.salt);
      const start = Date.now();
      let sol = null;
      for (let n = 0; n < 5000; n++) {
        const ctr = (n >>> 0).toString(16).padStart(8, "0");
        const pass = CryptoJS.enc.Hex.parse(p.nonce + ctr);
        const dk = CryptoJS.PBKDF2(pass, salt, { keySize: keyWords, iterations: cost, hasher: hasher });
        const hex = dk.toString(CryptoJS.enc.Hex);
        if (!prefix || hex.indexOf(prefix) === 0) {
          sol = { counter: n, derivedKey: hex, time: Date.now() - start };
          break;
        }
        if ((n & 15) === 15 && Date.now() - start > 8000) break;
      }
      if (!sol) return "";
      const payload = this.b64ascii(
        JSON.stringify({ challenge: { parameters: p, signature: ch.signature }, solution: sol })
      );
      const body = "_token=" + encodeURIComponent(csrf) + "&access=0&altcha=" + encodeURIComponent(payload);
      const res = await this.request("", {
        method: "post",
        data: body,
        headers: {
          "Miru-Url": pageUrl,
          "Referer": pageUrl,
          "Origin": this.originOf(pageUrl),
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": UA,
        },
      });
      return typeof res === "string" ? res : "";
    } catch (_) {
      return "";
    }
  }

  b64ascii(str) {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const s = String(str || "");
    let out = "";
    for (let i = 0; i < s.length; i += 3) {
      const a = s.charCodeAt(i) & 255;
      const b = i + 1 < s.length ? s.charCodeAt(i + 1) & 255 : 0;
      const c = i + 2 < s.length ? s.charCodeAt(i + 2) & 255 : 0;
      const n = (a << 16) | (b << 8) | c;
      out += A[(n >> 18) & 63] + A[(n >> 12) & 63];
      out += i + 1 < s.length ? A[(n >> 6) & 63] : "=";
      out += i + 2 < s.length ? A[n & 63] : "=";
    }
    return out;
  }

  voeDecode(encoded) {
    try {
      const rot = String(encoded || "").replace(/[a-zA-Z]/g, (c) => {
        const code = c.charCodeAt(0);
        return String.fromCharCode((c <= "Z" ? 90 : 122) >= code + 13 ? code + 13 : code - 13);
      });
      let str = rot;
      for (const tag of ["@$", "^^", "~@", "%?", "*~", "!!", "#&"]) {
        str = str.split(tag).join("");
      }
      const first = this.b64u(str);
      let off = "";
      for (let i = 0; i < first.length; i++) {
        off += String.fromCharCode(first.charCodeAt(i) - 3);
      }
      const rev = off.split("").reverse().join("");
      return JSON.parse(this.utf8(this.b64u(rev)));
    } catch (_) {
      return null;
    }
  }

  // ---- utilidades ----
  // Timeout de una promesa (como en Pelis Premium).
  limit(p, ms, fallback) {
    const done = Promise.resolve(p).catch(() => fallback);
    if (typeof setTimeout !== "function") return done;
    return Promise.race([
      done,
      new Promise((res) => setTimeout(() => res(fallback), ms)),
    ]);
  }

  // Verifica que el stream resuelto responda de verdad (HLS master valido).
  async probe(result) {
    try {
      if (!result || !result.url) return false;
      if (result.type !== "hls") return true;
      if (!/\.m3u8/i.test(result.url)) return true;
      const headers = result.headers || {};
      const req = this.request("", {
        headers: Object.assign({ "Miru-Url": result.url }, headers),
      }).catch(() => "");
      let body = "";
      try {
        body =
          typeof setTimeout === "function"
            ? await Promise.race([
                req,
                new Promise((res) => setTimeout(() => res(""), 6000)),
              ])
            : await req;
      } catch (_) {
        return false;
      }
      if (typeof body !== "string") return false;
      return body.indexOf("#EXTM3U") !== -1;
    } catch (_) {
      return false;
    }
  }

  async jsonGet(url, headers) {
    const res = await this.request("", {
      headers: Object.assign({ "Miru-Url": url }, headers),
    });
    if (typeof res === "string") {
      try {
        return JSON.parse(res);
      } catch (_) {
        return null;
      }
    }
    return res;
  }

  async jsonPost(url, headers, data) {
    const res = await this.request("", {
      method: "post",
      data: data,
      headers: Object.assign({ "Miru-Url": url }, headers),
    });
    if (typeof res === "string") {
      try {
        return JSON.parse(res);
      } catch (_) {
        return null;
      }
    }
    return res;
  }

  b64(s) {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    s = String(s || "")
      .replace(/=+$/, "")
      .replace(/[^A-Za-z0-9+/]/g, "");
    let bits = "";
    for (let i = 0; i < s.length; i++) {
      const v = A.indexOf(s.charAt(i));
      if (v < 0) continue;
      bits += ("000000" + v.toString(2)).slice(-6);
    }
    let out = "";
    for (let i = 0; i + 8 <= bits.length; i += 8) {
      out += String.fromCharCode(parseInt(bits.substr(i, 8), 2));
    }
    return out;
  }

  b64u(s) {
    return this.b64(String(s || "").replace(/-/g, "+").replace(/_/g, "/"));
  }

  utf8(bin) {
    let out = "";
    let i = 0;
    while (i < bin.length) {
      const c = bin.charCodeAt(i++);
      if (c < 0x80) {
        out += String.fromCharCode(c);
      } else if (c < 0xe0) {
        out += String.fromCharCode(((c & 0x1f) << 6) | (bin.charCodeAt(i++) & 0x3f));
      } else if (c < 0xf0) {
        out += String.fromCharCode(
          ((c & 0x0f) << 12) |
            ((bin.charCodeAt(i++) & 0x3f) << 6) |
            (bin.charCodeAt(i++) & 0x3f)
        );
      } else {
        const cp =
          ((c & 0x07) << 18) |
          ((bin.charCodeAt(i++) & 0x3f) << 12) |
          ((bin.charCodeAt(i++) & 0x3f) << 6) |
          (bin.charCodeAt(i++) & 0x3f);
        out += String.fromCodePoint(cp);
      }
    }
    return out;
  }

  rnd(n) {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let s = "";
    for (let i = 0; i < n; i++) s += A.charAt(Math.floor(Math.random() * A.length));
    return s;
  }

  originOf(u) {
    const m = String(u || "").match(/^(https?:\/\/[^\/]+)/i);
    return m ? m[1] : "";
  }

  fix(u) {
    const s = String(u || "")
      .replace(/\\\//g, "/")
      .replace(/\\u0026/gi, "&")
      .replace(/&amp;/gi, "&")
      .trim();
    if (s.indexOf("//") === 0) return "https:" + s;
    return s;
  }
}
