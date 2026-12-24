// ==MiruExtension==
// @name         Anime Premium
// @version      v0.2.1
// @author       YeaniFlix
// @lang         es
// @license      MIT
// @package      animepremium
// @type         bangumi
// @icon         https://cdn.jkdesa.com/assets3/css/img/favicon.ico
// @webSite      https://jkanime.net
// @nsfw         false
// ==/MiruExtension==

// Anime Premium (https://jkanime.net) - Anime en espanol (sub y latino).
//
//   Catalogo : /directorio?p=<page>  -> var animes = {...JSON paginado...}
//   Busqueda : /buscar?q=<q>&p=<page> -> tarjetas div.anime__item
//   Detalle  : /<slug>/               -> data-anime, csrf-token, idiomas
//              POST /ajax/episodes/<id>/<pag> con _token y cookies de sesion
//   Episodio : /<slug>/<num>/         -> var video[] (Tengu/Desu/Magi),
//              botones .btn-show con clase lg_<lang>, var servers[] (base64)
//   Playlist : /jkplayer/um (Desu) y /jkplayer/umv (Magi) entregan el m3u8.
//
// Prioridad de servidores:
//   1. Filemoon (Byse)
//   2. StreamWish
//   3. Desu
//   4. Magi
//   5. Voe
//
// Los idiomas se leen de #deflang (p. ej. 1=Japones Sub. Espanol,
// 3=Espanol latino). X-Language, los grupos del detalle y el filtrado de
// servidores respetan el idioma seleccionado.

const SITE = "https://jkanime.net";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const BYSE_RE = /(byse|filemoon|filemooon|moonplayer|398fitus)/i;
const VOE_RE =
  /(voe\.sx|v-?o-?e\.|voe-video|derricknationtop|johnfullwonder|charlestoughrace|timmaybealready|richardquestionbuilding|nicolehappyoutside|rebeccapracticeloss|reitshof|ashleyhardat)/i;
const VOE_MIRRORS = [
  "derricknationtop.com",
  "johnfullwonder.com",
  "charlestoughrace.com",
  "timmaybealready.com",
  "richardquestionbuilding.com",
  "nicolehappyoutside.com",
  "rebeccapracticeloss.com",
];
const SW_HOSTS = [
  "playnixes.com",
  "hglamioz.com",
  "medixiru.com",
  "hanerix.com",
  "audinifer.com",
  "vibuxer.com",
  "hgplaycdn.com",
  "niramirus.com",
  "hglink.to",
  "streamhg.com",
  "streamwish.to",
  "hgcloud.to",
  "awish.pro",
  "streamhide.to",
];
const VSEMBED_ORIGIN = "https://vsembed.com";
const VSEMBED_HOSTS = [
  "s71.primefieldventures.site",
  "s71.westpeakanalytics.store",
  "s1.velvetbloomart.shop",
  "s1.pinefieldventures.store",
  "s1.vibechilllounge.cyou",
  "s2.clearcrestinnovation.site",
  "s1.radiantwaveholdings.site",
  "s1.trendwavemetro.cyou",
];
const PROBE_TIMEOUT_MS = 4000;
const RESOLVE_TIMEOUT_MS = 9000;

export default class extends Extension {
  constructor() {
    super();
    this._lastResolveError = "";
    this._sw = this._sw || {};
  }

  clean(s) {
    return String(s || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
        String.fromCharCode(parseInt(n, 16))
      )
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

  async get(url, referer) {
    try {
      return await this.request("", {
        headers: this.reqHeaders(url, referer),
      });
    } catch (_) {
      return "";
    }
  }

  metaContent(html, name) {
    const s = String(html || "");
    const r1 = new RegExp(
      '<meta[^>]+(?:name|property)=["\']' +
        name +
        '["\'][^>]*content=["\']([^"\']*)["\']',
      "i"
    );
    const r2 = new RegExp(
      '<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:name|property)=["\']' +
        name +
        '["\']',
      "i"
    );
    const m = s.match(r1) || s.match(r2);
    return m ? m[1] : "";
  }

  // ------------------------------------------------------------------ listas
  async latest(page) {
    try {
      const p = Math.max(1, parseInt(page, 10) || 1);
      const html = await this.get(SITE + "/directorio?p=" + p, SITE + "/");
      return this.parseDirectory(html);
    } catch (_) {
      return [];
    }
  }

  parseDirectory(html) {
    if (!html || typeof html !== "string") return [];
    const data = this.jsonVar(html, "animes");
    if (!data || !Array.isArray(data.data)) return [];
    const out = [];
    const seen = {};
    for (const it of data.data) {
      if (!it) continue;
      const url = this.norm(it.url || (it.slug ? SITE + "/" + it.slug + "/" : ""));
      if (!url || seen[url]) continue;
      seen[url] = 1;
      const title = this.clean(it.title || "");
      if (!title) continue;
      out.push({
        title: title,
        url: url,
        cover: it.image || "",
        desc: this.clean(it.synopsis || ""),
      });
    }
    return out;
  }

  async search(kw, page) {
    try {
      const text = String(kw || "").trim();
      if (!text) return this.latest(page);
      const p = Math.max(1, parseInt(page, 10) || 1);
      // La busqueda de JKAnime no pagina: siempre devuelve los mismos
      // resultados. Las paginas siguientes se dejan vacias para no duplicar.
      if (p > 1) return [];
      const url = SITE + "/buscar?q=" + encodeURIComponent(text);
      const html = await this.get(url, SITE + "/");
      return this.parseSearchCards(html);
    } catch (_) {
      return [];
    }
  }

  parseSearchCards(html) {
    if (!html || typeof html !== "string") return [];
    const out = [];
    const seen = {};
    const parts = html.split(
      /<div[^>]*class=["'][^"']*\banime__item\b[^"']*["'][^>]*>/i
    );
    for (let i = 1; i < parts.length; i++) {
      const seg = parts[i].slice(0, 4000);
      const href = seg.match(/<a\b[^>]*href=["']([^"']+)["']/i);
      if (!href) continue;
      const url = this.norm(href[1]);
      if (!url || seen[url]) continue;
      if (!/^https?:\/\/jkanime\.net\//i.test(url)) continue;
      if (/\/(?:buscar|directorio|idioma|genero|horario|top)\//i.test(url))
        continue;
      const tm =
        seg.match(/<h5[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i) ||
        seg.match(/alt=["']([^"']+)["']/i);
      const title = tm ? this.clean(tm[1]) : "";
      if (!title) continue;
      const im =
        seg.match(/data-setbg=["']([^"']+)["']/i) ||
        seg.match(/background-image:\s*url\(["']?([^"')]+)["']?\)/i) ||
        seg.match(/<img[^>]*\bsrc=["']([^"']+)["']/i);
      seen[url] = 1;
      out.push({
        title: title,
        url: url,
        cover: im ? this.fix(im[1]) : "",
      });
    }
    return out;
  }

  async createFilter() {
    return [];
  }

  jsonVar(html, name) {
    const src = String(html || "");
    const re = new RegExp("var\\s+" + name + "\\s*=\\s*");
    const m = re.exec(src);
    if (!m) return null;
    const i = m.index + m[0].length;
    const open = src.charAt(i);
    if (open !== "{" && open !== "[") return null;
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < src.length; j++) {
      const ch = src.charAt(j);
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(src.slice(i, j + 1));
          } catch (_) {
            return null;
          }
        }
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ detalle
  async detail(url) {
    const full = this.norm(String(url || "").trim()).split("#")[0];
    if (!full) throw new Error("URL vacia");
    const html = await this.get(full, SITE + "/");
    if (!html || typeof html !== "string") {
      return {
        title: "Anime Premium",
        cover: "",
        desc: "No se pudo cargar el detalle.",
        episodes: [],
      };
    }
    const info = this.animeInfo(html);
    const langList = this.parseLanguagesDetail(html);
    const animeId = this.animeId(html);
    let eps = [];
    if (animeId) {
      eps = await this.loadEpisodes(full, html, animeId);
    }
    if (!eps.length) {
      // Anime sin episodios publicados (p. ej. temporadas proximas) o ficha
      // que el sitio entrega vacia: no inventar un enlace roto a la ficha.
      return {
        title: info.title || "Anime Premium",
        cover: info.cover || "",
        desc: info.desc || "",
        episodes: [],
      };
    }

    if (langList.length > 1) {
      const groups = langList.map((l) => ({
        title: l.label,
        urls: eps.map((e) => ({
          name: e.name,
          url: e.url + "#lang=" + encodeURIComponent(l.slug || l.label),
        })),
      }));
      return {
        title: info.title || "Anime Premium",
        cover: info.cover || "",
        desc: info.desc || "",
        episodes: groups,
      };
    }

    return {
      title: info.title || "Anime Premium",
      cover: info.cover || "",
      desc: info.desc || "",
      episodes: [
        {
          title: langList.length ? langList[0].label : "Episodios",
          urls: eps,
        },
      ],
    };
  }

  animeInfo(html) {
    const s = String(html || "");
    let title = "";
    const infoBlock = s.match(/class=["'][^"']*anime_info[^"']*["'][\s\S]{0,2500}/i);
    if (infoBlock) {
      const h3 = infoBlock[0].match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
      if (h3) title = this.clean(h3[1]);
    }
    if (!title) {
      const og = this.metaContent(s, "og:title");
      title = this.clean(og)
        .replace(/\s*-\s*anime\b[\s\S]*$/i, "")
        .replace(/\s+online\s+JkAnime.*$/i, "")
        .trim();
    }
    let cover = this.metaContent(s, "og:image");
    if (!cover) {
      const im = s.match(
        /data-animepic=["']([^"']+)["']|<img[^>]*\bsrc=["'](https?:\/\/cdn\.jkdesa\.com[^"']+)["']/i
      );
      cover = im ? im[1] || im[2] : "";
    }
    let desc = "";
    if (infoBlock) {
      const p = infoBlock[0].match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      if (p) desc = this.clean(p[1]);
    }
    if (!desc) desc = this.clean(this.metaContent(s, "description"));
    return { title: title, cover: this.fix(cover), desc: desc };
  }

  animeId(html) {
    const s = String(html || "");
    const m =
      s.match(
        /id=["']guardar-anime["'][^>]*data-anime=["'](\d+)["']/i
      ) ||
      s.match(
        /data-anime=["'](\d+)["'][^>]*id=["']guardar-anime["']/i
      ) ||
      s.match(/data-anime=["'](\d+)["']/i);
    return m ? m[1] : "";
  }

  parseLanguagesDetail(html) {
    const out = [];
    const m = String(html || "").match(
      /<span>\s*Idiomas\s*:\s*<\/span>([\s\S]*?)<\/li>/i
    );
    if (m) {
      const re = /<a\b[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let a;
      while ((a = re.exec(m[1])) !== null) {
        const href = a[1];
        const slug = (href.match(/\/idioma\/([^\/"']+)/i) || [])[1] || "";
        const raw = this.clean(a[2]);
        const label = this.langLabelFromSlug(slug, raw);
        if (label && !out.some((x) => x.label === label)) {
          out.push({ label: label, slug: slug || label.toLowerCase() });
        }
      }
    }
    if (!out.length) {
      out.push({ label: "Japonés sub. español", slug: "japones" });
    }
    return out;
  }

  langLabelFromSlug(slug, raw) {
    const s = (String(slug || "") + " " + String(raw || "")).toLowerCase();
    if (s.indexOf("latino") !== -1) return "Español latino";
    if (s.indexOf("castellano") !== -1) return "Español castellano";
    if (s.indexOf("japon") !== -1 || /\bsub\b/.test(s))
      return "Japonés sub. español";
    return this.clean(raw) || "Japonés sub. español";
  }

  normalizeLangLabel(text) {
    const raw = this.clean(text);
    const s = raw.toLowerCase();
    if (s.indexOf("latino") !== -1) return "Español latino";
    if (s.indexOf("castellano") !== -1) return "Español castellano";
    if (s.indexOf("japon") !== -1 || /\bsub\b/.test(s))
      return "Japonés sub. español";
    return raw;
  }

  async episodesPage(animeId, page, token, referer) {
    const url = SITE + "/ajax/episodes/" + animeId + "/" + page;
    let res = "";
    try {
      res = await this.request("", {
        method: "post",
        data: "_token=" + encodeURIComponent(token || ""),
        headers: Object.assign(this.reqHeaders(url, referer), {
          "Accept": "application/json, text/plain, */*",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          "Origin": SITE,
        }),
      });
    } catch (_) {
      return null;
    }
    if (typeof res === "string") {
      try {
        return JSON.parse(res);
      } catch (_) {
        return null;
      }
    }
    return res;
  }

  episodeBase(pageUrl) {
    return String(pageUrl || "")
      .split("#")[0]
      .split("?")[0]
      .replace(/\/+$/, "");
  }

  // Respaldo cuando la API de episodios falla (sesion caducada/CSRF): usa el
  // ultimo episodio visible y el contador de la ficha para construir 1..N.
  fallbackEpisodes(html, pageUrl) {
    const s = String(html || "");
    const base = this.episodeBase(pageUrl);
    if (!base) return [];
    const byNum = {};
    let max = 0;
    const lastHref =
      (s.match(/id=["']uep["'][^>]*href=["']([^"']+)["']/i) ||
        s.match(/href=["']([^"']+)["'][^>]*id=["']uep["']/i) || [])[1] || "";
    if (lastHref) {
      const m = lastHref.match(/\/(\d+(?:\.\d+)?)\/?$/);
      if (m) max = Math.max(max, parseFloat(m[1]) || 0);
    }
    const countMatch = s.match(/Episodios:\s*<\/span>\s*(\d+)/i);
    if (countMatch) max = Math.max(max, parseInt(countMatch[1], 10) || 0);
    const legacy = this.jsonVar(s, "episodes");
    if (Array.isArray(legacy)) {
      for (const it of legacy) {
        const num = Array.isArray(it)
          ? it[0]
          : it && (it.number !== undefined ? it.number : it.episode);
        const href = Array.isArray(it)
          ? it[2] || it[1]
          : (it && (it.url || it.link)) || "";
        const n = String(num === undefined || num === null ? "" : num)
          .replace(/^0+(?=\d)/, "")
          .trim();
        if (!n) continue;
        const url = /^https?:\/\//i.test(String(href))
          ? this.fix(String(href))
          : base + "/" + encodeURIComponent(n) + "/";
        byNum[n] = { name: "Episodio " + n, url: url };
        const v = parseFloat(n);
        if (v > max) max = v;
      }
    }
    for (let i = 1; i <= max; i++) {
      const k = String(i);
      if (!byNum[k]) {
        byNum[k] = {
          name: "Episodio " + k,
          url: base + "/" + i + "/",
        };
      }
    }
    return Object.keys(byNum)
      .sort((a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0))
      .map((k) => byNum[k]);
  }

  async loadEpisodes(pageUrl, html, animeId) {
    const baseUrl = this.episodeBase(pageUrl);
    if (!baseUrl) return [];
    let token =
      (String(html).match(
        /<meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)/i
      ) || [])[1] || "";
    let first = await this.episodesPage(animeId, 1, token, pageUrl);
    if (!first || typeof first !== "object") {
      // La sesion puede haber caducado: renovar la ficha (y su cookie) y
      // reintentar una vez antes de usar el respaldo por ultimo episodio.
      try {
        const retryHtml = await this.get(pageUrl, SITE + "/");
        if (retryHtml) {
          token =
            (String(retryHtml).match(
              /<meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)/i
            ) || [])[1] || token;
          html = retryHtml;
        }
      } catch (_) {}
      first = await this.episodesPage(animeId, 1, token, pageUrl);
    }
    if (!first || typeof first !== "object") {
      return this.fallbackEpisodes(html, pageUrl);
    }
    const data = Array.isArray(first.data) ? first.data : [];
    const total = parseInt(first.total, 10) || data.length;
    const lastPage = parseInt(first.last_page, 10) || 1;
    const byNum = {};
    const add = (it) => {
      if (!it) return;
      const raw =
        it.number !== undefined && it.number !== null
          ? String(it.number).trim()
          : "";
      if (!raw) return;
      const n = raw.replace(/^0+(?=\d)/, "");
      if (!byNum[n]) {
        byNum[n] = {
          name: "Episodio " + n,
          url: baseUrl + "/" + encodeURIComponent(n) + "/",
        };
      }
    };
    for (const it of data) add(it);
    let maxNum = 0;
    for (const k of Object.keys(byNum)) {
      const n = parseInt(k, 10) || 0;
      if (n > maxNum) maxNum = n;
    }

    if (lastPage > 1) {
      if (lastPage <= 4) {
        const ps = [];
        for (let p = 2; p <= lastPage; p++) {
          ps.push(this.episodesPage(animeId, p, token, pageUrl));
        }
        const rest = await Promise.all(
          ps.map((p) => p.catch(() => null))
        );
        for (const r of rest) {
          if (r && Array.isArray(r.data)) for (const it of r.data) add(it);
        }
      } else {
        // Series largas: solo se pide la ultima pagina para conocer el
        // numero maximo y se generan los episodios 1..N sin 70 peticiones.
        const last = await this.episodesPage(animeId, lastPage, token, pageUrl);
        if (last && Array.isArray(last.data)) {
          for (const it of last.data) {
            add(it);
            const n = parseInt(String(it.number), 10) || 0;
            if (n > maxNum) maxNum = n;
          }
        }
        const count = Math.max(total, maxNum);
        for (let i = 1; i <= count; i++) {
          const k = String(i);
          if (!byNum[k]) {
            byNum[k] = {
              name: "Episodio " + i,
              url: baseUrl + "/" + i + "/",
            };
          }
        }
      }
    }

    const nums = Object.keys(byNum).sort((a, b) => {
      const na = parseFloat(a);
      const nb = parseFloat(b);
      return (isNaN(na) ? 0 : na) - (isNaN(nb) ? 0 : nb);
    });
    const out = nums.map((n) => byNum[n]);
    if (!out.length) return this.fallbackEpisodes(html, pageUrl);
    return out;
  }

  // ------------------------------------------------------------------ watch
  async watch(url) {
    this._lastResolveError = "";
    const raw = this.norm(String(url || "").trim());
    if (!raw) return this.err("URL vacia");
    const base = raw.split("#")[0];
    const frag = (raw.match(/#(.*)$/) || [])[1] || "";
    const wantLang = (frag.match(/(?:^|&)lang=([^&]+)/i) || [])[1] || "";

    if (/\.m3u8(\?|#|$)/i.test(base) || /\.mp4(\?|#|$)/i.test(base)) {
      return {
        type: /\.m3u8/i.test(base) ? "hls" : "mp4",
        url: base,
        headers: { "User-Agent": UA },
        subtitles: [],
      };
    }

    if (this.isEmbedUrl(base)) {
      const r = await this.resolveEmbed(base, SITE + "/");
      if (this.ok(r)) return r;
      return this.err(this._lastResolveError || "Servidor no resoluble");
    }

    let html = "";
    try {
      html = await this.get(base, SITE + "/");
    } catch (_) {
      html = "";
    }
    if (!html || typeof html !== "string") {
      return this.err("No se pudo cargar el episodio");
    }

    const data = this.episodeData(html, base, wantLang);
    if (!data.servers.length) {
      return this.err("No se encontraron servidores disponibles");
    }

    const map = {};
    const refs = {};
    data.servers.forEach((s) => {
      map[s.label] = s.embed;
      refs[s.label] = base;
    });
    const extra = {
      "X-Servers": JSON.stringify(map),
      "X-Server-Referers": JSON.stringify(refs),
      "X-Language": data.language,
    };

    const failures = [];
    for (const s of data.servers) {
      let r = null;
      try {
        r = await this.limit(
          this.resolveServer(s, base),
          RESOLVE_TIMEOUT_MS,
          null
        );
      } catch (_) {
        r = null;
      }
      if (this.ok(r)) {
        r.headers = Object.assign({}, r.headers || {}, extra, {
          "X-Primary-Server": s.label,
        });
        if (!r.subtitles) r.subtitles = [];
        return r;
      }
      if (this._lastResolveError) {
        failures.push(s.label + ": " + this._lastResolveError);
      }
    }

    return {
      type: "hls",
      url:
        "error://" +
        (failures.length
          ? "Ningun servidor responde. " + failures.slice(0, 2).join(" | ")
          : "Ningun servidor responde"),
      subtitles: [],
      headers: extra,
    };
  }

  isEmbedUrl(u) {
    const s = String(u || "");
    const host = ((s.match(/^https?:\/\/([^\/?#]+)/i) || [])[1] || "")
      .toLowerCase();
    if (!host) return false;
    if (host === "jkanime.net" || host.endsWith(".jkanime.net")) {
      return /\/jkplayer\//i.test(s);
    }
    return true;
  }

  episodeData(html, pageUrl, wantLang) {
    const s = String(html || "");
    const langOptions = this.parseLangOptions(s);
    let selected = langOptions[0] || {
      id: "1",
      label: "Japonés sub. español",
    };
    if (wantLang) {
      const w = String(wantLang).toLowerCase();
      const found = langOptions.find((o) => {
        const l = String(o.label || "").toLowerCase();
        if (w.indexOf("latino") !== -1) return l.indexOf("latino") !== -1;
        if (w.indexOf("castellano") !== -1)
          return l.indexOf("castellano") !== -1;
        if (w.indexOf("japon") !== -1 || /\bsub\b/.test(w))
          return l.indexOf("japon") !== -1 || /\bsub\b/.test(l);
        return l.indexOf(w) !== -1 || String(o.id) === w;
      });
      if (found) selected = found;
    }

    const buttons = {};
    const btnRe =
      /<a\b([^>]*class=["'][^"']*\bbtn-show\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
    let bm;
    while ((bm = btnRe.exec(s)) !== null) {
      const attrs = bm[1];
      const idm = attrs.match(/\bdata-id=["'](\d+)["']/i);
      if (!idm) continue;
      const lan = attrs.match(/\blg_(\d+)\b/i);
      const text = this.clean(bm[2]);
      if (!buttons[idm[1]]) {
        buttons[idm[1]] = {
          name: text,
          langId: lan ? lan[1] : selected.id,
        };
      }
    }

    const videos = {};
    const vidRe =
      /video\[(\d+)\]\s*=\s*['"]<iframe[^>]*\bsrc=["']([^"']+)["']/gi;
    let vm;
    while ((vm = vidRe.exec(s)) !== null) {
      videos[vm[1]] = this.fix(vm[2]);
    }

    const out = [];
    const seen = {};
    const add = (name, embed, langId) => {
      if (!embed) return;
      const pri = this.priorityOf(name, embed);
      if (pri > 8) return;
      const lid = String(langId || selected.id || "1");
      const key = name + "|" + embed + "|" + lid;
      if (seen[key]) return;
      seen[key] = 1;
      out.push({
        name: name,
        embed: this.fix(embed),
        langId: lid,
        priority: pri,
      });
    };

    // video[0] es Tengu (no solicitado); 1 es Desu y 2 es Magi normalmente.
    for (const idx of Object.keys(videos)) {
      const src = videos[idx];
      const btn = buttons[String(idx)] || {};
      let name = String(btn.name || "").trim();
      let langId = btn.langId || selected.id;
      const low = name.toLowerCase();
      if (low.indexOf("tengu") !== -1) continue;
      if (low.indexOf("desu") === -1 && low.indexOf("magi") === -1) {
        if (/\/jkplayer\/umv\b/i.test(src)) name = "Magi";
        else if (/\/jkplayer\/um\b/i.test(src)) name = "Desu";
        else if (/\/jkplayer\/jk\b/i.test(src) || low.indexOf("desuka") !== -1)
          name = name || "Desuka";
        else name = name || "Servidor";
      }
      if (name.toLowerCase().indexOf("desu") !== -1) name = "Desu";
      else if (name.toLowerCase().indexOf("magi") !== -1) name = "Magi";
      add(name, src, langId);
    }

    const servers = this.jsonVar(s, "servers");
    if (Array.isArray(servers)) {
      for (const item of servers) {
        if (!item || !item.remote) continue;
        let embed = "";
        const rem = String(item.remote).replace(/\s+/g, "");
        if (/^https?:\/\//i.test(rem)) embed = this.fix(rem);
        else embed = this.fix(this.b64(rem));
        if (!/^https?:\/\//i.test(embed)) continue;
        const sname = String(item.server || "").trim();
        let name = "";
        if (BYSE_RE.test(embed) || /filemoon/i.test(sname)) name = "Filemoon";
        else if (
          /streamwish|streamwish|hgcloud|hglink|streamhg|awish|vsembed|playnixes|hglamioz|medixiru|hanerix|audinifer|vibuxer|hgplaycdn|niramirus/i.test(
            sname + " " + embed
          )
        )
          name = "StreamWish";
        else if (VOE_RE.test(embed) || /^voe$/i.test(sname)) name = "Voe";
        else if (sname && !/^(mediafire|mega)$/i.test(sname)) name = sname;
        else name = (embed.match(/^https?:\/\/([^\/]+)/i) || [])[1] || "Servidor";
        const langId =
          item.lang !== undefined && item.lang !== null
            ? String(item.lang)
            : selected.id;
        add(name, embed, langId);
      }
    }

    let chosen = out.filter((x) => x.langId === String(selected.id));
    if (!chosen.length) chosen = out;
    chosen.sort((a, b) => {
      const am = a.langId === String(selected.id) ? 0 : 5;
      const bm = b.langId === String(selected.id) ? 0 : 5;
      return a.priority - b.priority || am - bm;
    });

    const used = {};
    const counters = {};
    for (const srv of chosen) {
      const baseName = srv.name;
      let label = baseName;
      if (used[label]) {
        counters[baseName] = (counters[baseName] || 1) + 1;
        label = baseName + " #" + counters[baseName];
        while (used[label]) {
          counters[baseName]++;
          label = baseName + " #" + counters[baseName];
        }
      }
      used[label] = 1;
      srv.label = label;
    }

    return {
      servers: chosen,
      language: this.normalizeLangLabel(selected.label || "Japonés sub. español"),
      selectedId: String(selected.id || "1"),
      pageUrl: pageUrl,
    };
  }

  parseLangOptions(html) {
    const out = [];
    const sel = String(html || "").match(
      /<select[^>]*id=["']deflang["'][^>]*>([\s\S]*?)<\/select>/i
    );
    if (!sel) return out;
    const re = /<option[^>]*value=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi;
    let m;
    while ((m = re.exec(sel[1])) !== null) {
      const label = this.clean(m[2]);
      if (label) out.push({ id: m[1], label: label });
    }
    return out;
  }

  priorityOf(name, url) {
    const n = String(name || "").toLowerCase();
    const u = String(url || "").toLowerCase();
    if (n.indexOf("filemoon") !== -1 || BYSE_RE.test(u)) return 0;
    if (
      n.indexOf("streamwish") !== -1 ||
      /hgcloud|hglink|streamwish|streamhg|awish|vsembed|playnixes|hglamioz|medixiru|hanerix|audinifer|vibuxer|hgplaycdn|niramirus/.test(
        u
      )
    )
      return 1;
    if (n.indexOf("desu") !== -1 || /\/jkplayer\/um\?/i.test(u)) return 2;
    if (n.indexOf("magi") !== -1 || /\/jkplayer\/umv\?/i.test(u)) return 3;
    if (n.indexOf("voe") !== -1 || VOE_RE.test(u)) return 4;
    if (n.indexOf("desuka") !== -1 || /\/jkplayer\/jk\?/i.test(u)) return 5;
    if (/vidhide|vidara|vids\.st|savefiles|dood|streamhide/i.test(n + " " + u))
      return 6;
    return 7;
  }

  async resolveServer(srv, referer) {
    const url = this.fix(srv.embed || "");
    const name = String(srv.name || "").toLowerCase();
    if (name.indexOf("desu") !== -1 || name.indexOf("magi") !== -1) {
      return await this.desuMagi(url, referer);
    }
    if (/\/jkplayer\/umv?\?/i.test(url)) {
      return await this.desuMagi(url, referer);
    }
    if (name.indexOf("filemoon") !== -1 || BYSE_RE.test(url)) {
      return await this.byse(url);
    }
    if (name.indexOf("streamwish") !== -1) {
      return await this.streamwish(url);
    }
    if (name.indexOf("voe") !== -1 || VOE_RE.test(url)) {
      return await this.voe(url);
    }
    return await this.resolveEmbed(url, referer);
  }

  async resolveEmbed(embed, referer) {
    const src = this.fix(embed);
    if (!src) return null;
    if (/\.m3u8(\?|#|$)/i.test(src)) {
      return {
        type: "hls",
        url: src,
        headers: { Referer: referer || SITE + "/", "User-Agent": UA },
        subtitles: [],
      };
    }
    if (/\.mp4(\?|#|$)/i.test(src)) {
      return {
        type: "mp4",
        url: src,
        headers: { Referer: referer || SITE + "/", "User-Agent": UA },
        subtitles: [],
      };
    }
    if (/\/jkplayer\/umv?\?/i.test(src) || /\/jkplayer\//i.test(src)) {
      return await this.desuMagi(src, referer);
    }
    if (BYSE_RE.test(src)) {
      const r = await this.byse(src);
      if (this.ok(r)) return r;
    }
    if (
      /streamwish|streamwish|hgcloud|hglink|streamhg|awish|vsembed|playnixes|hglamioz|medixiru|hanerix|audinifer|vibuxer|hgplaycdn|niramirus/i.test(
        src
      )
    ) {
      const r = await this.streamwish(src);
      if (this.ok(r)) return r;
    }
    if (VOE_RE.test(src) || /voe/i.test(this.originOf(src))) {
      const r = await this.voe(src);
      if (this.ok(r)) return r;
    }
    let html = "";
    try {
      html = await this.request("", {
        headers: {
          "Miru-Url": src,
          Referer: referer || SITE + "/",
          "User-Agent": UA,
        },
      });
    } catch (_) {
      html = "";
    }
    if (typeof html !== "string" || !html) return null;
    return this.findStream(html, src);
  }

  // Desu (/jkplayer/um) y Magi (/jkplayer/umv) entregan un m3u8 en el HTML.
  async desuMagi(embed, referer) {
    try {
      const url = this.fix(embed);
      const pageRef =
        referer && /^https?:\/\/jkanime\.net\//i.test(referer)
          ? referer
          : SITE + "/";
      let html = "";
      try {
        html = await this.request("", {
          headers: {
            "Miru-Url": url,
            "Referer": pageRef,
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
          },
        });
      } catch (_) {
        html = "";
      }
      if (typeof html !== "string" || !html) return null;
      let m = html.match(/https?:\/\/[^'"\s<>]+\.m3u8[^'"\s<>]*/i);
      if (!m) {
        const esc = html.match(/https?:\\\/\\\/[^'"\s<>]+\.m3u8[^'"\s<>]*/i);
        if (esc) m = [esc[0].replace(/\\\//g, "/")];
      }
      if (!m) return null;
      const stream = this.fix(m[0]).replace(/&amp;/gi, "&");
      if (this.isExpiredUrl(stream)) {
        this._lastResolveError = "El enlace del reproductor expiró.";
        return null;
      }
      const out = {
        type: "hls",
        url: stream,
        headers: { "Referer": SITE + "/", "User-Agent": UA },
        subtitles: [],
      };
      if (!(await this.probe(out))) {
        this._lastResolveError = "El m3u8 no respondió.";
        return null;
      }
      return out;
    } catch (_) {
      return null;
    }
  }

  // ---- StreamWish (mirrors clasicos + vsembed para IDs cortos) ------------
  async streamwish(embed) {
    try {
      const src = this.fix(embed);
      const clean = src.split("#")[0];
      const id = (
        clean.split("?")[0].split("/").filter(Boolean).pop() || ""
      ).replace(/\.html?$/i, "");
      if (!id) return null;
      const own = (this.originOf(src) || "")
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./i, "")
        .replace(/\/.*$/, "")
        .toLowerCase();
      if (/(^|\.)vsembed\./.test(own) || /^[A-Za-z0-9]{3,8}$/.test(id)) {
        const v = await this.vsembed(id);
        if (this.ok(v)) return v;
        return null;
      }
      const search = (clean.match(/\?[^#]*/) || [""])[0];

      this._sw = this._sw || {};
      const now = Date.now();
      const hit = this._sw[id];
      if (hit && hit.exp > now && !this.isExpiredUrl(hit.url)) {
        return {
          type: "hls",
          url: hit.url,
          headers: Object.assign({}, hit.headers),
          subtitles: [],
        };
      }

      const norm = (h) =>
        String(h || "")
          .replace(/^https?:\/\//i, "")
          .replace(/^www\./i, "")
          .replace(/\/.*$/, "")
          .toLowerCase();
      const wave1 = [];
      const add1 = (h) => {
        h = norm(h);
        if (h && wave1.indexOf(h) === -1) wave1.push(h);
      };
      if (!/^(hglink\.to|streamwish\.to|streamhg\.com)$/i.test(own))
        add1(own);
      add1("playnixes.com");
      add1("hglamioz.com");
      add1("medixiru.com");
      add1("hgcloud.to");

      let got = await this.swFirst(
        wave1.map((h) => this.swHost(h, id, search))
      );
      if (!got) {
        const wave2 = SW_HOSTS.map(norm)
          .filter((h) => wave1.indexOf(h) === -1)
          .slice(0, 4);
        got = await this.swFirst(
          wave2.map((h) => this.swHost(h, id, search))
        );
      }
      if (!got) {
        if (!this._lastResolveError)
          this._lastResolveError =
            "StreamWish no devolvió la lista de reproducción.";
        return null;
      }
      const picked = await this.swPick(got.cands);
      if (!picked) {
        this._lastResolveError = "StreamWish devolvió un HLS que no responde.";
        return null;
      }
      if (picked.url && this.isExpiredUrl(picked.url)) {
        this._lastResolveError = "El enlace de StreamWish expiró.";
        return null;
      }
      this._sw[id] = {
        url: picked.url,
        headers: Object.assign({}, picked.headers || {}),
        exp: now + 600000,
      };
      return {
        type: "hls",
        url: picked.url,
        headers: Object.assign({}, picked.headers || {}),
        subtitles: [],
      };
    } catch (_) {
      return null;
    }
  }

  isExpiredUrl(url) {
    try {
      const m = String(url || "").match(/\?([^#]*)/);
      if (!m) return false;
      const q = {};
      for (const part of m[1].split("&")) {
        const kv = part.split("=");
        if (!kv[0]) continue;
        q[decodeURIComponent(kv[0])] = decodeURIComponent(
          kv.slice(1).join("=") || ""
        );
      }
      const now = Math.floor(Date.now() / 1000);
      const e = parseInt(q.e, 10);
      const s = parseInt(q.s, 10);
      let expiry = 0;
      if (!isNaN(e)) {
        if (e > 1000000000) expiry = e;
        else if (!isNaN(s) && s > 1000000000) expiry = s + e;
      }
      if (!expiry) {
        for (const k of ["expires", "expire", "exp", "deadline"]) {
          const v = parseInt(q[k], 10);
          if (!isNaN(v) && v > 1000000000) {
            expiry = v;
            break;
          }
        }
      }
      return !!expiry && expiry <= now + 60;
    } catch (_) {
      return false;
    }
  }

  ok(r) {
    return !!(r && r.url && !/^(error|about):/i.test(String(r.url)));
  }

  err(msg) {
    return { type: "hls", url: "error://" + msg, subtitles: [] };
  }

  // Verifica que el stream HLS responda de verdad.
  async probe(result) {
    try {
      if (!result || !result.url) return false;
      if (
        result.type !== "hls" &&
        !/\.m3u8|master\.txt|playlist\.txt|\/hls\//i.test(result.url)
      )
        return true;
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
                new Promise((res) => setTimeout(() => res(""), PROBE_TIMEOUT_MS)),
              ])
            : await req;
      } catch (_) {
        return false;
      }
      if (typeof body === "string") return body.indexOf("#EXTM3U") !== -1;
      return !!body;
    } catch (_) {
      return false;
    }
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

  norm(u) {
    if (!u) return "";
    let s = String(u).trim();
    if (s.indexOf("//") === 0) s = "https:" + s;
    else if (s.charAt(0) === "/") s = SITE + s;
    return s;
  }

  limit(p, ms, fallback) {
    const done = Promise.resolve(p).catch(() => fallback);
    if (typeof setTimeout !== "function") return done;
    return Promise.race([
      done,
      new Promise((res) => setTimeout(() => res(fallback), ms)),
    ]);
  }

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
        // El WAF de Byse bloquea Accept application/json en este POST.
        "Accept": "*/*",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        "X-Requested-With": "XMLHttpRequest",
        "Origin": origin,
        "Referer": parent,
        // El WAF de Byse exige cabeceras de navegador en el POST de captcha.
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        "sec-ch-ua": '"Microsoft Edge";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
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

      let solution = null;
      if (typeof this.solvePowNative === "function") {
        try {
          solution = await this.solvePowNative(
            captcha.pow_nonce,
            captcha.pow_difficulty
          );
        } catch (_) {
          solution = null;
        }
      }
      if (solution === null || solution === undefined || solution === "") {
        solution = this.solvePow(captcha.pow_nonce, captcha.pow_difficulty);
      }
      if (solution === null) return null;

      const verify = await this.jsonPost(
        io + "/api/videos/" + id + "/embed/captcha/verify",
        Object.assign({}, auth, { "Content-Type": "application/json" }),
        JSON.stringify({ pow_token: captcha.pow_token, solution: solution })
      );
      if (!verify || !verify.token || (verify.status && verify.status !== "ok")) {
        return null;
      }

      // Sin atestacion de huella el reproductor nuevo pide el playback con GET
      // y el token de captcha; el POST con huella falsa devuelve 403.
      let playback = await this.jsonGet(
        io + "/api/videos/" + id + "/embed/playback",
        Object.assign({}, auth, {
          "Accept": "*/*",
          "X-Captcha-Token": verify.token,
        })
      );
      if (!playback || !playback.playback) {
        playback = await this.jsonPost(
          io + "/api/videos/" + id + "/embed/playback",
          Object.assign({}, auth, {
            "Content-Type": "application/json",
            "Accept": "*/*",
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
      }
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
      const lr = 2654435761;
      const hr = 2246822519;
      const sbox = new Uint32Array(512);
      const prefix = nonce + ":";
      const plen = prefix.length;
      const buf = new Uint8Array(plen + 16);
      for (let i = 0; i < plen; i++) buf[i] = prefix.charCodeAt(i) & 255;
      const deadline = Date.now() + 18000;

      for (let s = 0; s < 3000000; s++) {
        // Escribe el contador decimal en el buffer.
        let v = s;
        let n = 0;
        if (v === 0) {
          buf[plen] = 48;
          n = 1;
        } else {
          const tmp = [];
          while (v > 0) {
            tmp.push(48 + (v % 10));
            v = Math.floor(v / 10);
          }
          for (let i = tmp.length - 1; i >= 0; i--) buf[plen + n++] = tmp[i];
        }
        const len = plen + n;

        let e0 = 1779033703;
        let e1 = 3144134277;
        let e2 = 1013904242;
        let e3 = 2773480762;

        for (let i = 0; i < len; i++) {
          e0 = (e0 + buf[i]) >>> 0;
          e0 = ((e0 << 7) | (e0 >>> 25)) >>> 0;
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 16) | (e3 >>> 16)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 12) | (e1 >>> 20)) >>> 0;
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 8) | (e3 >>> 24)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 7) | (e1 >>> 25)) >>> 0;
        }
        for (let i = 0; i < 8; i++) {
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 16) | (e3 >>> 16)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 12) | (e1 >>> 20)) >>> 0;
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 8) | (e3 >>> 24)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 7) | (e1 >>> 25)) >>> 0;
        }
        for (let i = 0; i < 512; i++) {
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 16) | (e3 >>> 16)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 12) | (e1 >>> 20)) >>> 0;
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 8) | (e3 >>> 24)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 7) | (e1 >>> 25)) >>> 0;
          sbox[i] = (e0 ^ e2) >>> 0;
        }
        for (let round = 0; round < 2; round++) {
          for (let si = 0; si < 512; si++) {
            const a = sbox[si] & 511;
            let c = (sbox[si] + sbox[a]) >>> 0;
            c = ((c << 13) | (c >>> 19)) >>> 0;
            c = (c ^ Math.imul(sbox[(si + 1) & 511], lr)) >>> 0;
            sbox[si] = c;
            e0 = (e0 ^ c) >>> 0;
            e0 = (e0 + e1) >>> 0;
            e3 = (e3 ^ e0) >>> 0;
            e3 = ((e3 << 16) | (e3 >>> 16)) >>> 0;
            e2 = (e2 + e3) >>> 0;
            e1 = (e1 ^ e2) >>> 0;
            e1 = ((e1 << 12) | (e1 >>> 20)) >>> 0;
            e0 = (e0 + e1) >>> 0;
            e3 = (e3 ^ e0) >>> 0;
            e3 = ((e3 << 8) | (e3 >>> 24)) >>> 0;
            e2 = (e2 + e3) >>> 0;
            e1 = (e1 ^ e2) >>> 0;
            e1 = ((e1 << 7) | (e1 >>> 25)) >>> 0;
          }
        }

        let bitsCount = 0;
        let ok = false;
        for (let i = 0; i < 8; i++) {
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 16) | (e3 >>> 16)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 12) | (e1 >>> 20)) >>> 0;
          e0 = (e0 + e1) >>> 0;
          e3 = (e3 ^ e0) >>> 0;
          e3 = ((e3 << 8) | (e3 >>> 24)) >>> 0;
          e2 = (e2 + e3) >>> 0;
          e1 = (e1 ^ e2) >>> 0;
          e1 = ((e1 << 7) | (e1 >>> 25)) >>> 0;
          let acc = e0;
          const a = i * 64;
          for (let c = 0; c < 64; c++) {
            const val = sbox[a + c];
            acc = (acc + val) >>> 0;
            acc = ((acc << 5) | (acc >>> 27)) >>> 0;
            acc = (acc ^ Math.imul(val, hr)) >>> 0;
          }
          const word = (acc ^ e2) >>> 0;
          if (word === 0) {
            bitsCount += 32;
            if (bitsCount >= d) {
              ok = true;
              break;
            }
          } else {
            bitsCount += Math.clz32(word);
            if (bitsCount >= d) ok = true;
            break;
          }
        }
        if (ok) return String(s);
        if ((s & 255) === 255 && Date.now() > deadline) return null;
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
  async vsembed(id) {
    try {
      const origin = VSEMBED_ORIGIN;
      const enc = encodeURIComponent(id);
      const page = origin + "/e/" + enc;
      const apiHeaders = {
        "Referer": page,
        "Origin": origin,
        "User-Agent": UA,
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
      };
      let a = "";
      let b = "";
      const info = await this.jsonGet(
        origin + "/api/stream?s=" + enc + "&ld=1",
        apiHeaders
      );
      const data = info && (info.data || info);
      if (data && typeof data === "object") {
        const poster = String(
          data.poster || (data.slide && (data.slide.sprite || data.slide.url)) || ""
        );
        const m = poster.match(/\/img\/([A-Za-z0-9]+)\/([A-Za-z0-9]+)\//);
        if (m) {
          a = m[1];
          b = m[2];
        }
      }
      // Sin poster (algunos videos viejos): la ruta sale del redirect de la
      // descarga, que apunta al mismo <a>/<b> del CDN.
      if (!a || !b) {
        const tiers = await this.jsonGet(
          origin + "/api/download/tiers?s=" + enc,
          apiHeaders
        );
        const td = tiers && (tiers.data || tiers);
        const tier = td && Array.isArray(td.tiers) && td.tiers[0] && td.tiers[0].file;
        if (tier) {
          let loc = "";
          try {
            const body = await this.request("", {
              headers: {
                "Miru-Url":
                  origin +
                  "/api/download/get?s=" +
                  enc +
                  "&t=" +
                  encodeURIComponent(String(tier)),
                "Referer": origin + "/download/" + enc,
                "Origin": origin,
                "User-Agent": UA,
                "Accept": "*/*",
                "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
              },
              followRedirects: false,
            });
            const href = String(body || "").match(/href="([^"]+)"/i);
            loc = href ? href[1].replace(/&amp;/g, "&") : String(body || "");
          } catch (_) {
            loc = "";
          }
          const lm = loc.match(/\/([A-Za-z0-9]+)\/dl\/([A-Za-z0-9]+)\//);
          if (lm) {
            a = lm[1];
            b = lm[2];
          }
        }
      }
      if (!a || !b) return null;
      const referer = origin + "/";
      for (const host of VSEMBED_HOSTS) {
        const url = "https://" + host + "/" + a + "/play/" + b + "/master.txt";
        let body = "";
        try {
          body = await this.request("", {
            headers: {
              "Miru-Url": url,
              "Referer": referer,
              "Origin": origin,
              "User-Agent": UA,
              "Accept": "*/*",
              "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
            },
          });
        } catch (_) {
          body = "";
        }
        if (typeof body === "string" && body.indexOf("#EXTM3U") !== -1) {
          return {
            type: "hls",
            url: url,
            headers: { "Referer": referer, "User-Agent": UA },
            subtitles: [],
          };
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  }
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
      // Presupuesto total de Voe (incluye resolver el reto Altcha) para no
      // exceder el timeout de servidor (15 s).
      const deadline = Date.now() + 13000;
      for (const h of hosts) {
        if (seen[h]) continue;
        if (Date.now() > deadline) break;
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
          const solved = await this.voeAltcha(pageUrl, res, deadline);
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

  async voeAltcha(pageUrl, html, deadline) {
    try {
      const csrf = (html.match(/name=["']_token["']\s+value=["']([^"']+)["']/i) || [])[1] || "";
      const chUrl = (html.match(/<altcha-widget[^>]*\schallenge=["']([^"']+)["']/i) || [])[1] || "";
      if (!chUrl) return "";
      const chRaw = await this.jsonGet(chUrl, { "Referer": pageUrl, "User-Agent": UA });
      const ch = typeof chRaw === "string" ? JSON.parse(chRaw) : chRaw;
      const p = ch && ch.parameters;
      if (!p || !p.nonce || !p.salt || !p.keyPrefix || !ch.signature) return "";
      const algo = String(p.algorithm || "");
      const host = this.originOf(pageUrl);
      const limit = deadline || Date.now() + 12000;
      const cost = Number(p.cost) || 10000;
      const keyLen = Number(p.keyLength) || 32;
      const start = Date.now();
      let sol = null;
      if (!/384|512/i.test(algo)) {
        // Altcha PBKDF2/SHA-256 con implementacion propia rapida (sin CryptoJS:
        // su PBKDF2 puro es ~10x mas lento en el runtime de la app y agotaba
        // el tiempo antes de probar suficientes contadores).
        const solved = this.pbkdf2Sha256Prefix(
          p.nonce,
          p.salt,
          cost,
          keyLen,
          String(p.keyPrefix || "").toLowerCase(),
          limit
        );
        if (solved === null) return "";
        if (solved) {
          sol = {
            counter: solved.counter,
            derivedKey: solved.derivedKey,
            time: Date.now() - start,
          };
        }
      }
      if (!sol && /384|512/i.test(algo)) {
        if (typeof CryptoJS === "undefined" || !CryptoJS.PBKDF2) return "";
        const hasher = /512/i.test(algo) ? CryptoJS.algo.SHA512 : CryptoJS.algo.SHA384;
        const prefix = String(p.keyPrefix || "").toLowerCase();
        const keyWords = Math.max(1, Math.round(keyLen / 4));
        const salt = CryptoJS.enc.Hex.parse(p.salt);
        for (let n = 0; n < 2000; n++) {
          const ctr = (n >>> 0).toString(16).padStart(8, "0");
          const pass = CryptoJS.enc.Hex.parse(p.nonce + ctr);
          const dk = CryptoJS.PBKDF2(pass, salt, {
            keySize: keyWords,
            iterations: cost,
            hasher: hasher,
          });
          const hex = dk.toString(CryptoJS.enc.Hex);
          if (!prefix || hex.indexOf(prefix) === 0) {
            sol = { counter: n, derivedKey: hex, time: Date.now() - start };
            break;
          }
          if (Date.now() > limit) break;
        }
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
          "Origin": host,
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": UA,
        },
      });
      return typeof res === "string" ? res : "";
    } catch (_) {
      return "";
    }
  }
  async swHost(host, id, search) {
    try {
      let html = await this.swGet(
        "https://" + host + "/e/" + id + search,
        "https://www.google.com/"
      );
      let cands = this.swHtml(html, "https://" + host);
      if (!cands.length && !this._lastResolveError) {
        html = await this.swGet(
          "https://" + host + "/v/" + id + search,
          "https://" + host + "/"
        );
        cands = this.swHtml(html, "https://" + host);
      }
      return cands.length ? { host: host, cands: cands } : null;
    } catch (_) {
      return null;
    }
  }

  async swGet(url, referer) {
    const req = this.request("", {
      headers: {
        "Miru-Url": url,
        "Referer": referer || "https://www.google.com/",
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
      },
    }).catch(() => "");
    let html = "";
    try {
      html =
        typeof setTimeout === "function"
          ? await Promise.race([
              req,
              new Promise((res) => setTimeout(() => res(""), 3000)),
            ])
          : await req;
    } catch (_) {
      return "";
    }
    if (typeof html !== "string" || html.length < 800) return "";
    if (/no longer available|expired or has been deleted|file (?:was )?not found/i.test(html)) {
      this._lastResolveError = "El enlace de StreamWish expiró o fue eliminado.";
      return "";
    }
    if (/Page is loading|Redirecting|Just a moment/i.test(html)) {
      this._lastResolveError =
        "StreamWish está bloqueando la petición (Cloudflare o redirección).";
      return "";
    }
    return html;
  }

  swHtml(html, base) {
    const out = [];
    let un = this.unpack(this.locate(html, "links"));
    if (!un) un = this.unpack(this.locate(html, "sources"));
    if (!un) return out;
    const block =
      un.match(/links\s*=\s*\{([\s\S]*?)\}/) ||
      un.match(/sources\s*[:=]\s*\[([\s\S]*?)\]/);
    if (!block) return out;
    const links = {};
    const re = /["']([a-zA-Z0-9_]+)["']\s*:\s*["']([^"']+)["']/g;
    let m;
    while ((m = re.exec(block[1]))) links[m[1]] = m[2];

    // PRIORIDAD: hls2 es el .m3u8 real con video MPEG-TS.
    // hls3 suele ser .txt y hls4 suele ser anuncio/tiktokcdn.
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
      if (!/\.m3u8|master\.txt|playlist\.txt|\/hls\//i.test(u)) continue;
      const ref = k === "hls4" || rooted ? base + "/" : "https://streamwish.to/";
      out.push({
        type: "hls",
        url: u,
        headers: { Referer: ref, "User-Agent": UA },
      });
    }

    // Sin packer: cualquier m3u8 suelto en el HTML.
    if (!out.length) {
      const rx = /["']((?:https?:)?\/\/[^"'\s]+\.m3u8[^"'\s]*|\/[^"'\s]+\.m3u8[^"'\s]*)["']/gi;
      while ((m = rx.exec(String(html || ""))) !== null) {
        let u = this.fix(m[1]);
        if (u.indexOf("/") === 0) u = base + u;
        if (!out.some((x) => x.url === u)) {
          out.push({
            type: "hls",
            url: u,
            headers: { Referer: base + "/", "User-Agent": UA },
          });
        }
      }
    }
    return out;
  }

  swPick(cands) {
    if (!cands || !cands.length) return Promise.resolve(null);
    // Priorizar hls2 (.m3u8 estándar con segmentos .ts de video)
    const hls2 = cands.filter(
      (c) => /premilkyway|\.m3u8/i.test(c.url) && !/\/stream\//i.test(c.url)
    );
    const hls3 = cands.filter(
      (c) => !/premilkyway/i.test(c.url) && !/\/stream\//i.test(c.url)
    );
    const rest = cands.filter((c) => /\/stream\//i.test(c.url));
    const sorted = hls2.concat(hls3).concat(rest);
    if (!sorted.length) return Promise.resolve(null);

    const primary = sorted[0];
    const alts = sorted.slice(1).map((x) => x.url);
    const headers = Object.assign({}, primary.headers || {});
    if (alts.length > 0) {
      headers["X-Netu-Alts"] = JSON.stringify(alts);
    }
    return Promise.resolve({
      type: "hls",
      url: primary.url,
      headers: headers,
      verified: true,
    });
  }

  swReq(url, headers, ms) {
    const req = this.request("", {
      headers: Object.assign({ "Miru-Url": url }, headers || {}),
    }).catch(() => "");
    if (typeof setTimeout !== "function") return req;
    return Promise.race([
      req,
      new Promise((res) => setTimeout(() => res(""), ms || 5000)),
    ]);
  }

  absUrl(u, base) {
    u = this.fix(u);
    if (!u) return "";
    if (/^https?:\/\//i.test(u)) return u;
    const o = this.originOf(base) || "";
    if (u.charAt(0) === "/") return o + u;
    const b = String(base || "").split("#")[0].split("?")[0];
    return o + b.slice(o.length, b.lastIndexOf("/") + 1) + u;
  }

  hlsParse(txt, base) {
    const lines = String(txt || "").split(/\r?\n/);
    const variants = [];
    const segs = [];
    if (String(txt || "").indexOf("#EXT-X-STREAM-INF") !== -1) {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim().indexOf("#EXT-X-STREAM-INF") !== 0) continue;
        for (let j = i + 1; j < lines.length; j++) {
          const s = lines[j].trim();
          if (!s) continue;
          if (s.charAt(0) !== "#") {
            const u = this.absUrl(s, base);
            if (u && variants.indexOf(u) === -1) variants.push(u);
            break;
          }
        }
      }
    } else {
      for (let i = 0; i < lines.length; i++) {
        const s = lines[i].trim();
        if (!s || s.charAt(0) === "#") continue;
        const u = this.absUrl(s, base);
        if (u) segs.push(u);
      }
    }
    return { variants: variants, segs: segs };
  }

  async swProbe(c, ms) {
    if (!c || !c.url) return null;
    const hdr = Object.assign({ "Accept": "*/*" }, c.headers || {});
    const master = await this.swReq(c.url, hdr, ms || 5000);
    if (typeof master !== "string" || master.indexOf("#EXTM3U") === -1) return null;

    let vurl = c.url;
    let body = master;
    let parsed = this.hlsParse(master, c.url);
    if (parsed.variants.length) {
      vurl = parsed.variants[0];
      body = await this.swReq(vurl, hdr, ms || 5000);
      if (typeof body !== "string" || body.indexOf("#EXTM3U") === -1) return null;
      parsed = this.hlsParse(body, vurl);
    }
    const segs = parsed.segs;
    if (!segs.length) return null;

    let img = 0;
    let media = 0;
    for (const u of segs) {
      if (/tiktokcdn|\.png(\?|$)|\.jpe?g(\?|$)|\.webp(\?|$)|[?&]x-expires=|image\//i.test(u)) {
        img++;
      } else if (/\.ts(\?|$)|\.m4s(\?|$)|\.aac(\?|$)|\.mp4(\?|$)|\.txt(\?|$)/i.test(u) || !/\.(png|jpe?g|webp|gif|bmp|svg)/i.test(u)) {
        media++;
      }
    }
    if (!media || img * 2 >= segs.length) return null;

    return Object.assign({}, c, { verified: true });
  }

  swFirst(tasks) {
    return new Promise((resolve) => {
      let pending = tasks.length;
      let done = false;
      if (!pending) return resolve(null);
      for (const t of tasks) {
        Promise.resolve(t)
          .then(
            (r) => {
              if (!done && r) {
                done = true;
                resolve(r);
              }
            },
            () => {}
          )
          .then(() => {
            pending--;
            if (!pending && !done) resolve(null);
          });
      }
    });
  }
  pbkdf2Sha256Prefix(nonceHex, saltHex, cost, keyLen, prefixHex, deadline) {
    try {
      const K = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
      ];
      const W = new Uint32Array(64);
      const compress = (state, block) => {
        for (let i = 0; i < 16; i++) {
          W[i] =
            ((block[i * 4] << 24) |
              (block[i * 4 + 1] << 16) |
              (block[i * 4 + 2] << 8) |
              block[i * 4 + 3]) |
            0;
        }
        for (let i = 16; i < 64; i++) {
          const a = W[i - 15];
          const b = W[i - 2];
          const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
          const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
          W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
        }
        let a = state[0];
        let b = state[1];
        let c = state[2];
        let d = state[3];
        let e = state[4];
        let f = state[5];
        let g = state[6];
        let h = state[7];
        for (let i = 0; i < 64; i++) {
          const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
          const ch = (e & f) ^ (~e & g);
          const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
          const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
          const maj = (a & b) ^ (a & c) ^ (b & c);
          const t2 = (S0 + maj) | 0;
          h = g;
          g = f;
          f = e;
          e = (d + t1) | 0;
          d = c;
          c = b;
          b = a;
          a = (t1 + t2) | 0;
        }
        state[0] = (state[0] + a) | 0;
        state[1] = (state[1] + b) | 0;
        state[2] = (state[2] + c) | 0;
        state[3] = (state[3] + d) | 0;
        state[4] = (state[4] + e) | 0;
        state[5] = (state[5] + f) | 0;
        state[6] = (state[6] + g) | 0;
        state[7] = (state[7] + h) | 0;
      };
      const bytes = (hex) => {
        const s = String(hex || "");
        const arr = [];
        for (let i = 0; i < s.length; i += 2) {
          arr.push(parseInt(s.substr(i, 2), 16) || 0);
        }
        return new Uint8Array(arr);
      };
      const nonce = bytes(nonceHex);
      const salt = bytes(saltHex);
      const prefix = bytes(prefixHex);
      if (
        keyLen <= 0 ||
        keyLen > 32 ||
        nonce.length + 4 > 64 ||
        salt.length + 4 > 51
      ) {
        return undefined;
      }
      const initState = new Uint32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
      ]);
      const innerMid = new Uint32Array(8);
      const outerMid = new Uint32Array(8);
      const block = new Uint8Array(64);
      const st = new Uint32Array(8);
      const u = new Uint32Array(8);
      const acc = new Uint32Array(8);
      const tmp = new Uint32Array(8);
      const out = new Uint8Array(keyLen);

      for (let counter = 0; ; counter++) {
        const ctr = [
          (counter >>> 24) & 255,
          (counter >>> 16) & 255,
          (counter >>> 8) & 255,
          counter & 255,
        ];
        for (let i = 0; i < 64; i++) block[i] = 0x36;
        for (let i = 0; i < nonce.length; i++) block[i] ^= nonce[i];
        for (let i = 0; i < 4; i++) block[nonce.length + i] ^= ctr[i];
        innerMid.set(initState);
        compress(innerMid, block);
        for (let i = 0; i < 64; i++) block[i] = 0x5c;
        for (let i = 0; i < nonce.length; i++) block[i] ^= nonce[i];
        for (let i = 0; i < 4; i++) block[nonce.length + i] ^= ctr[i];
        outerMid.set(initState);
        compress(outerMid, block);

        let first = true;
        for (let iter = 0; iter < cost; iter++) {
          let msgLen;
          if (first) {
            first = false;
            for (let i = 0; i < 64; i++) block[i] = 0;
            for (let i = 0; i < salt.length; i++) block[i] = salt[i];
            block[salt.length] = 0;
            block[salt.length + 1] = 0;
            block[salt.length + 2] = 0;
            block[salt.length + 3] = 1;
            block[salt.length + 4] = 0x80;
            msgLen = 64 + salt.length + 4;
          } else {
            for (let i = 0; i < 8; i++) {
              block[i * 4] = (u[i] >>> 24) & 255;
              block[i * 4 + 1] = (u[i] >>> 16) & 255;
              block[i * 4 + 2] = (u[i] >>> 8) & 255;
              block[i * 4 + 3] = u[i] & 255;
            }
            block[32] = 0x80;
            for (let i = 33; i < 56; i++) block[i] = 0;
            msgLen = 64 + 32;
          }
          const bits = msgLen * 8;
          block[60] = (bits >>> 24) & 255;
          block[61] = (bits >>> 16) & 255;
          block[62] = (bits >>> 8) & 255;
          block[63] = bits & 255;
          st.set(innerMid);
          compress(st, block);

          for (let i = 0; i < 8; i++) {
            block[i * 4] = (st[i] >>> 24) & 255;
            block[i * 4 + 1] = (st[i] >>> 16) & 255;
            block[i * 4 + 2] = (st[i] >>> 8) & 255;
            block[i * 4 + 3] = st[i] & 255;
          }
          block[32] = 0x80;
          for (let i = 33; i < 56; i++) block[i] = 0;
          block[56] = 0;
          block[57] = 0;
          block[58] = 0;
          block[59] = 0;
          block[60] = 0;
          block[61] = 0;
          block[62] = 3;
          block[63] = 0;
          tmp.set(outerMid);
          compress(tmp, block);
          if (iter === 0) {
            u.set(tmp);
            acc.set(tmp);
          } else {
            u.set(tmp);
            for (let i = 0; i < 8; i++) acc[i] ^= tmp[i];
          }
        }
        for (let i = 0; i < keyLen; i++) {
          out[i] = (acc[i >> 2] >>> (24 - (i & 3) * 8)) & 255;
        }
        let ok = true;
        for (let i = 0; i < prefix.length; i++) {
          if (out[i] !== prefix[i]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          let hex = "";
          for (let i = 0; i < keyLen; i++) {
            hex += (out[i] < 16 ? "0" : "") + out[i].toString(16);
          }
          return { counter: counter, derivedKey: hex };
        }
        if (Date.now() > deadline) return null;
      }
    } catch (_) {
      return undefined;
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
