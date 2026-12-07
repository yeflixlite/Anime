// ==MiruExtension==
// @name         Anime Premium
// @version      v0.1.0
// @author       YeaniFlix
// @lang         es
// @license      MIT
// @package      animepremium
// @type         bangumi
// @icon         https://animeflv.at/wp-content/themes/animeflv/assets/img/logo.png
// @webSite      https://animeflv.at
// @nsfw         false
// ==/MiruExtension==

// Anime Premium (https://animeflv.at) - Anime en espanol.
//
//   Catalogo : /browse/ y /browse/page/<page>/
//   Busqueda : /browse/?q=<q> y /browse/page/<page>/?q=<q>
//   Detalle  : /anime/<slug>/ -> var episodes = [[num, id, url, thumb], ...]
//   Episodio : /ver/<slug>/   -> var videos = [{ server, title, code }, ...]
//
// Prioridad de servidores:
//   1. Byse / Filemoon (predeterminado)
//   2. MP4Upload (respaldo automatico)
//   (VOE se excluye porque suele fallar por captcha)

const SITE = "https://animeflv.at";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const BYSE_RE =
  /(byse[a-z0-9]*\.|filemoon\.|filemooon|moonplayer|398fitus)/i;
const VOE_RE =
  /(voe\.sx|v-?o-?e\.|voe-video|johnfullwonder|charlestoughrace|derricknationtop|timmaybealready|richardquestionbuilding|nicolehappyoutside|rebeccapracticeloss|jenniferperformer|reitshof|ashleyhardat)/i;

export default class extends Extension {
  clean(s) {
    return String(s || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&#8211;/g, "-")
      .replace(/\s+/g, " ")
      .trim();
  }

  reqHeaders(url, referer) {
    return {
      "Miru-Url": url,
      "User-Agent": UA,
      "Referer": referer || SITE + "/",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
    };
  }

  // ------------------------------------------------------------------ listas
  async latest(page) {
    try {
      const p = Math.max(1, parseInt(page, 10) || 1);
      const url = p === 1 ? SITE + "/browse/" : SITE + "/browse/page/" + p + "/";
      const res = await this.request("", { headers: this.reqHeaders(url) });
      return this.parseCards(res);
    } catch (_) {
      return [];
    }
  }

  async search(kw, page) {
    try {
      const text = String(kw || "").trim();
      if (!text) return this.latest(page);
      const q = encodeURIComponent(text);
      const p = Math.max(1, parseInt(page, 10) || 1);
      const url =
        p === 1
          ? SITE + "/browse/?q=" + q
          : SITE + "/browse/page/" + p + "/?q=" + q;
      const res = await this.request("", { headers: this.reqHeaders(url) });
      return this.parseCards(res);
    } catch (_) {
      return [];
    }
  }

  async createFilter() {
    return [];
  }

  parseCards(res) {
    if (!res || typeof res !== "string") return [];
    const out = [];
    const seen = {};

    const reArticle = /<article\b[^>]*class=["'][^"']*\bAnime\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi;
    let m;
    while ((m = reArticle.exec(res)) !== null) {
      const block = m[1];
      const hrefMatch = block.match(/<a\b[^>]*href=["']([^"']*\/anime\/[^"']+)["']/i);
      if (!hrefMatch) continue;
      const url = this.norm(hrefMatch[1]);
      if (!url || seen[url]) continue;
      seen[url] = 1;

      const titleMatch =
        block.match(/<h3[^>]*class=["'][^"']*Title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i) ||
        block.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i) ||
        block.match(/alt=["']([^"']+)["']/i);
      const title = titleMatch ? this.clean(titleMatch[1]) : "";
      if (!title) continue;

      const imgMatch =
        block.match(/data-src=["']([^"']+)["']/i) ||
        block.match(/<img[^>]*\ssrc=["']([^"']+)["']/i);
      const cover = imgMatch ? this.norm(imgMatch[1]) : "";

      out.push({ title: title, url: url, cover: cover });
    }

    // Fallback generico por enlaces /anime/
    if (!out.length) {
      const reLink = /<a\b[^>]*href=["']([^"']*\/anime\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      while ((m = reLink.exec(res)) !== null) {
        const url = this.norm(m[1]);
        if (!url || seen[url]) continue;
        seen[url] = 1;
        const inner = m[2];
        const titleMatch =
          inner.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i) ||
          inner.match(/alt=["']([^"']+)["']/i);
        const title = titleMatch ? this.clean(titleMatch[1]) : "";
        if (!title) continue;
        const imgMatch =
          inner.match(/data-src=["']([^"']+)["']/i) ||
          inner.match(/src=["']([^"']+)["']/i);
        const cover = imgMatch ? this.norm(imgMatch[1]) : "";
        out.push({ title: title, url: url, cover: cover });
      }
    }

    return out;
  }

  // ------------------------------------------------------------------ detalle
  async detail(url) {
    const full = this.norm(url);
    let res = "";
    try {
      res = await this.request("", { headers: this.reqHeaders(full) });
    } catch (_) {
      res = "";
    }
    if (!res || typeof res !== "string") {
      return {
        title: "Anime Premium",
        cover: "",
        desc: "No se pudo cargar el detalle.",
        episodes: [],
      };
    }

    const titleMatch =
      res.match(/<h1[^>]*class=["'][^"']*Title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
      res.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ||
      res.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
    const title = titleMatch
      ? this.clean(titleMatch[1])
          .replace(/^Ver\s+/i, "")
          .replace(/\s+Online.*$/i, "")
          .trim()
      : "Anime Premium";

    const coverMatch =
      res.match(/<div[^>]*class=["'][^"']*AnimeCover[^"']*["'][^>]*>[\s\S]*?<img[^>]+src=["']([^"']*\/wp-content\/uploads\/[^"']+)["']/i) ||
      res.match(/<img[^>]+src=["']([^"']*\/wp-content\/uploads\/[^"']+)["']/i) ||
      res.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i);
    const cover = coverMatch ? this.norm(coverMatch[1]) : "";

    const descMatch =
      res.match(/<div[^>]*class=["'][^"']*Description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
      res.match(/property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
    const desc = descMatch ? this.clean(descMatch[1]) : "";

    // Episodios desde var episodes = [[num, id, url, thumb], ...]
    const eps = [];
    const seen = {};
    const epVar = res.match(/var\s+episodes\s*=\s*(\[[\s\S]*?\]);/);
    if (epVar) {
      try {
        const list = JSON.parse(epVar[1]);
        if (Array.isArray(list)) {
          list.sort((a, b) => (Number(a[0]) || 0) - (Number(b[0]) || 0));
          for (const item of list) {
            if (!Array.isArray(item) || !item[2]) continue;
            const epUrl = this.norm(item[2]);
            if (!epUrl || seen[epUrl]) continue;
            seen[epUrl] = 1;
            const num = item[0] !== undefined ? item[0] : eps.length + 1;
            eps.push({ name: "Episodio " + num, url: epUrl });
          }
        }
      } catch (_) {}
    }

    // Fallback por enlaces /ver/
    if (!eps.length) {
      const re = /<a\b[^>]*href=["']([^"']*\/ver\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(res)) !== null) {
        const href = this.norm(m[1]);
        if (!href || seen[href]) continue;
        seen[href] = 1;
        const name = this.clean(m[2]);
        eps.push({ name: name || "Episodio " + (eps.length + 1), url: href });
      }
    }

    const groups =
      eps.length > 0
        ? [{ title: "Episodios", urls: eps }]
        : [{ title: "Ver", urls: [{ name: "Reproducir", url: full }] }];

    return {
      title: title || "Anime Premium",
      cover: cover || "",
      desc: desc,
      episodes: groups,
    };
  }

  // ------------------------------------------------------------------ watch
  async watch(url) {
    const full = this.norm(url);
    if (!full) return this.err("URL vacia");

    // Si la app llama watch(embedUrl) al cambiar de servidor o hacer failover
    if (this.isEmbed(full)) {
      return (await this.resolveEmbed(full, SITE + "/")) || this.err("Servidor no resoluble");
    }

    let res = "";
    try {
      res = await this.request("", { headers: this.reqHeaders(full) });
    } catch (_) {
      res = "";
    }
    if (!res || typeof res !== "string") {
      return this.err("No se pudo cargar el episodio");
    }

    const servers = this.servers(res);
    if (!servers.length) {
      const inline = this.findStream(res, full);
      return inline || this.err("No se encontraron servidores disponibles");
    }

    // Ordenar segun prioridad: 1) Byse, 2) MP4Upload, 3) otros (VOE excluido)
    const ordered = servers
      .slice()
      .sort((a, b) => this.rankHost(a.url, a.name) - this.rankHost(b.url, b.name));

    const map = {};
    const refs = {};
    for (const s of ordered) {
      map[s.name] = s.url;
      refs[s.name] = full;
    }
    const extra = {
      "X-Servers": JSON.stringify(map),
      "X-Server-Referers": JSON.stringify(refs),
    };

    for (const s of ordered) {
      let r = null;
      try {
        r = await this.limit(this.resolveEmbed(s.url, full), 6500, null);
      } catch (_) {
        r = null;
      }
      if (r && r.url && !String(r.url).startsWith("error://")) {
        r.headers = Object.assign({}, r.headers, extra, {
          "X-Primary-Server": s.name,
        });
        return r;
      }
    }

    return {
      type: "hls",
      url: "error://Ningun servidor resoluble",
      headers: extra,
    };
  }

  err(msg) {
    return { type: "hls", url: "error://" + msg };
  }

  limit(p, ms, fallback) {
    const done = Promise.resolve(p).catch(() => fallback);
    if (typeof setTimeout !== "function") return done;
    return Promise.race([
      done,
      new Promise((res) => setTimeout(() => res(fallback), ms)),
    ]);
  }

  isEmbed(u) {
    const m = String(u || "").match(/^https?:\/\/([^\/]+)/i);
    const host = m ? m[1].toLowerCase() : "";
    if (!host) return false;
    return host.indexOf("animeflv.at") === -1;
  }

  rankHost(u, name) {
    const h = (String(u || "").match(/^https?:\/\/([^\/]+)/i) || ["", ""])[1].toLowerCase();
    const n = String(name || "").toLowerCase();
    // 0 = Byse / Filemoon (Prioridad principal)
    if (BYSE_RE.test(h) || n.indexOf("byse") !== -1 || n.indexOf("filemoon") !== -1) return 0;
    // 1 = MP4Upload (Segunda prioridad)
    if (h.indexOf("mp4upload") !== -1 || n.indexOf("mp4upload") !== -1) return 1;
    // 2 = StreamWish / Listeamed
    if (/streamwish|listeamed|swdyu|streamhg|hglink|awish|playnixes/i.test(h)) return 2;
    // 3 = DoodStream / MixDrop
    if (/dood|playmogo|ds2|mixdrop|mxdrop/i.test(h)) return 3;
    return 9;
  }

  servers(html) {
    const out = [];
    const seen = {};
    const m = String(html || "").match(/var\s+videos\s*=\s*(\[[\s\S]*?\]);/);
    if (m) {
      try {
        const arr = JSON.parse(m[1]);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (!item || !item.code) continue;
            const srv = String(item.server || "").toLowerCase();
            const title = String(item.title || item.server || "Servidor").trim();
            const u = this.fix(item.code);
            if (!u || seen[u]) continue;
            // Excluir VOE porque tiende a fallar por captcha
            if (srv === "voe" || title.toLowerCase() === "voe" || VOE_RE.test(u)) {
              continue;
            }
            seen[u] = 1;
            out.push({ name: title, url: u });
          }
        }
      } catch (_) {}
    }
    return out;
  }

  // ------------------------------------------------------------------ resolvers
  async resolveEmbed(embed, referer) {
    const src = this.fix(embed);
    if (!src) return null;
    if (/\.m3u8(\?|#|$)/i.test(src)) {
      return { type: "hls", url: src, headers: { Referer: referer, "User-Agent": UA } };
    }
    if (/\.mp4(\?|#|$)/i.test(src)) {
      return { type: "mp4", url: src, headers: { Referer: referer, "User-Agent": UA } };
    }

    if (BYSE_RE.test(src)) {
      const r = await this.byse(src);
      if (r) return r;
    }
    if (/mp4upload/i.test(src)) {
      const r = await this.mp4upload(src, referer);
      if (r) return r;
    }
    if (/streamwish|listeamed|swdyu|streamhg|hglink|awish|playnixes/i.test(src)) {
      const r = await this.streamwish(src);
      if (r) return r;
    }

    let html = "";
    try {
      html = await this.request("", {
        headers: { "Miru-Url": src, Referer: referer || SITE + "/", "User-Agent": UA },
      });
    } catch (_) {
      html = "";
    }
    if (typeof html !== "string" || !html) return null;

    if (html.indexOf("/pass_md5/") !== -1) {
      const r = await this.dood(src, html);
      if (r) return r;
    }
    if (html.indexOf("MDCore") !== -1) {
      const r = this.mixdrop(html);
      if (r) return r;
    }
    if (html.indexOf("eval(function(p,a,c,k,e") !== -1) {
      const r = this.filemoon(html, src);
      if (r) return r;
    }
    return this.findStream(html, src);
  }

  // ---- Byse / Filemoon (API playback AES-256-GCM) ------------------------
  async byse(embed) {
    try {
      if (typeof CryptoJS === "undefined") return null;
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

      const details = await this.jsonGet(
        origin + "/api/videos/" + id + "/embed/details",
        base
      );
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

      const token = captcha.pow_token;
      const playback = await this.jsonPost(
        io + "/api/videos/" + id + "/embed/playback",
        Object.assign({}, auth, {
          "Content-Type": "application/json",
          "X-Captcha-Token": token,
        }),
        JSON.stringify({
          fingerprint: { token: token, viewer_id: viewer, device_id: device },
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
      };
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
      const keyHex = sel
        .map((p) => this.b64wa(p).toString(CryptoJS.enc.Hex))
        .join("");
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

  // ---- MP4Upload ---------------------------------------------------------
  async mp4upload(embed, referer) {
    try {
      const src = this.fix(embed);
      const html = await this.request("", {
        headers: {
          "Miru-Url": src,
          "Referer": referer || SITE + "/",
          "User-Agent": UA,
        },
      });
      if (typeof html !== "string" || !html) return null;

      let text = html;
      if (text.indexOf("eval(function(p,a,c,k,e") !== -1) {
        const un = this.unpack(text);
        if (un) text = un;
      }

      const m =
        text.match(/player\.src\s*\(\s*["']([^"']+\.mp4[^"']*)["']/i) ||
        text.match(/src\s*:\s*["'](https?:[^"']+\.mp4[^"']*)["']/i) ||
        text.match(/["'](https?:\/\/[^"'\s<>]+mp4upload\.com[^"'\s<>]+\.mp4[^"'\s<>]*)["']/i);
      if (!m) return null;

      return {
        type: "mp4",
        url: this.fix(m[1]),
        headers: { Referer: "https://www.mp4upload.com/", "User-Agent": UA },
      };
    } catch (_) {
      return null;
    }
  }

  // ---- StreamWish / Listeamed --------------------------------------------
  async streamwish(embed) {
    try {
      const src = this.fix(embed);
      let page = src;
      let html = await this.request("", {
        headers: { "Miru-Url": page, Referer: SITE + "/", "User-Agent": UA },
      });
      if (typeof html !== "string" || !html) return null;

      const red = html.match(/window\.location\.replace\(['"]([^'"]+)['"]\)/i);
      if (red) {
        page = red[1];
        html = await this.request("", {
          headers: { "Miru-Url": page, Referer: src, "User-Agent": UA },
        });
        if (typeof html !== "string" || !html) return null;
      }

      let un = "";
      if (html.indexOf("eval(function(p,a,c,k,e") !== -1) {
        un =
          this.unpack(this.locate(html, "links")) ||
          this.unpack(this.locate(html, "sources")) ||
          this.unpack(html) ||
          "";
      }
      const text = un || html;
      const m =
        text.match(/["']((?:https?:)?\/\/[^"'\s]+\.m3u8[^"'\s]*)["']/i) ||
        text.match(/["'](https?:[^"']+\.mp4[^"']*)["']/i);
      if (m) {
        const u = this.fix(m[1]);
        return {
          type: /\.m3u8/i.test(u) ? "hls" : "mp4",
          url: u,
          headers: { Referer: page, "User-Agent": UA },
        };
      }
      return this.findStream(text, page);
    } catch (_) {
      return null;
    }
  }

  // ---- DoodStream --------------------------------------------------------
  async dood(embed, html) {
    try {
      const host = (embed.match(/^https?:\/\/[^\/]+/) || [""])[0];
      const after = html.split("/pass_md5/")[1];
      if (!after) return null;
      const md5 = after.split(/['")\s]/)[0];
      if (!md5) return null;
      const token = md5.split("/").pop();

      const base = await this.request("", {
        headers: { "Miru-Url": host + "/pass_md5/" + md5, Referer: embed, "User-Agent": UA },
      });
      if (typeof base !== "string" || !base || base.indexOf("RELOAD") !== -1) return null;

      const url =
        base.replace(/\s+$/, "") + this.rnd(10) + "?token=" + token + "&expiry=" + Date.now();
      return { type: "mp4", url: url, headers: { Referer: host + "/", "User-Agent": UA } };
    } catch (_) {
      return null;
    }
  }

  // ---- MixDrop -----------------------------------------------------------
  mixdrop(html) {
    const region = this.locate(html, "MDCore");
    const un = this.unpack(region);
    if (!un) return null;
    let u = (un.match(/Core\.wurl\s*=\s*["']([^"']+)["']/) || [])[1];
    if (!u) u = (un.match(/wurl\s*=\s*["']([^"']+)["']/) || [])[1];
    if (!u) return null;
    u = this.fix(u);
    return { type: "mp4", url: u, headers: { Referer: "https://mixdrop.co/", "User-Agent": UA } };
  }

  // ---- Filemoon clasico --------------------------------------------------
  filemoon(html, referer) {
    const un = this.unpack(this.locate(html, "eval(function"));
    if (!un) return null;
    const f =
      un.match(/sources\s*:\s*\[\s*\{[^}]*file\s*:\s*["']([^"']+)["']/i) ||
      un.match(/file\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i) ||
      un.match(/["'](https?:[^"']+\.m3u8[^"']*)["']/i);
    if (!f) return null;
    return { type: "hls", url: this.fix(f[1]), headers: { Referer: referer, "User-Agent": UA } };
  }

  // ---- Generico ----------------------------------------------------------
  findStream(text, referer) {
    if (!text || typeof text !== "string") return null;
    const headers = { Referer: referer, "User-Agent": UA };

    let m =
      text.match(/src\s*:\s*["'](https?:[^"']+\.mp4[^"']*)["']/i) ||
      text.match(/["'](https?:\\?\/\\?\/[^"'<>\s]+?\.mp4[^"'<>\s]*)["']/i);
    if (m) return { type: "mp4", url: this.fix(m[1]), headers: headers };

    m =
      text.match(/["'](https?:\\?\/\\?\/[^"'<>\s]+?\.m3u8[^"'<>\s]*)["']/i) ||
      text.match(/(https?:\\?\/\\?\/[^"'<>\s]+?\.m3u8[^"'<>\s]*)/i);
    if (m) return { type: "hls", url: this.fix(m[1]), headers: headers };

    if (text.indexOf("eval(function(p,a,c,k,e") !== -1) {
      const un = this.unpack(text);
      if (un) {
        const f = un.match(/file\s*:\s*["']([^"']+)["']/);
        if (f) return { type: "hls", url: this.fix(f[1]), headers: headers };
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ utils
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

  originOf(u) {
    const m = String(u || "").match(/^(https?:\/\/[^\/]+)/i);
    return m ? m[1] : "";
  }

  norm(u) {
    if (!u) return "";
    let s = String(u).trim();
    if (s.indexOf("//") === 0) s = "https:" + s;
    else if (s.charAt(0) === "/") s = SITE + s;
    return s;
  }

  fix(u) {
    if (!u) return "";
    let s = String(u).replace(/\\\//g, "/").replace(/\\u0026/g, "&").trim();
    if (s.indexOf("//") === 0) s = "https:" + s;
    return s;
  }

  rnd(n) {
    const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let r = "";
    for (let i = 0; i < n; i++) r += a.charAt(Math.floor(Math.random() * a.length));
    return r;
  }

  locate(html, needle) {
    const pos = html.indexOf(needle);
    if (pos === -1) return "";
    const open = html.lastIndexOf("<script", pos);
    const close = html.indexOf("</script>", pos);
    if (open !== -1 && close !== -1 && close > pos) return html.slice(open, close);
    return html.slice(Math.max(0, pos - 4000), pos + 6000);
  }

  unpack(src) {
    if (!src || typeof src !== "string") return "";
    const m = src.match(
      /}\s*\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:[^'\\]|\\.)*)'\.split\(/
    );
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
      if (k[i]) {
        p = p.replace(new RegExp("\\b" + enc(i) + "\\b", "g"), k[i]);
      }
    }
    return p;
  }

  unesc(s) {
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const c = s.charAt(i);
      if (c === "\\" && i + 1 < s.length) {
        const n = s.charAt(++i);
        if (n === "n") out += "\n";
        else if (n === "r") out += "\r";
        else if (n === "t") out += "\t";
        else out += n;
      } else {
        out += c;
      }
    }
    return out;
  }
}
