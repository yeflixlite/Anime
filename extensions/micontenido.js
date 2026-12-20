// ==MiruExtension==
// @name         Mi Contenido
// @version      v0.1.0
// @author       YeaniFlix
// @lang         es
// @license      MIT
// @package      micontenido
// @type         bangumi
// @icon         https://github.com/yeflixlite.png
// @webSite      https://raw.githubusercontent.com/yeflixlite/Anime/main
// @nsfw         false
// ==/MiruExtension==

// Mi Contenido - catálogo propio publicado desde el panel local.
// Lee catalogo.json del repositorio y muestra los títulos con sus enlaces
// directos (hls / mp4 / torrent).

const RAW_URL =
  "https://raw.githubusercontent.com/yeflixlite/Anime/main/catalogo.json";

const TOKEN_PREFIX = "micontenido://";
const CACHE_MS = 60 * 1000;

function guessType(url) {
  const u = String(url || "");
  if (/\.m3u8(\?|$)/i.test(u) || /m3u8/i.test(u)) return "hls";
  if (/\.mp4(\?|$)/i.test(u)) return "mp4";
  if (/^magnet:/i.test(u) || /\.torrent(\?|$)/i.test(u)) return "torrent";
  return "mp4";
}

function makeToken(id, groupIndex, urlIndex) {
  return (
    TOKEN_PREFIX +
    encodeURIComponent(id) +
    "/" +
    groupIndex +
    "/" +
    urlIndex
  );
}

function parseToken(token) {
  const m = String(token || "").match(
    /^micontenido:\/\/([^/]+)\/(\d+)\/(\d+)$/
  );
  if (!m) return null;
  return {
    id: decodeURIComponent(m[1]),
    groupIndex: parseInt(m[2], 10),
    urlIndex: parseInt(m[3], 10),
  };
}

export default class extends Extension {
  constructor() {
    super();
    this._items = null;
    this._loadedAt = 0;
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
      if (!entry || !entry.url) {
        return { type: "mp4", url: "error://Enlace no disponible" };
      }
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
    if (/^https?:\/\//i.test(String(url || ""))) {
      return {
        type: guessType(url),
        url: url,
        subtitles: [],
      };
    }
    return { type: "mp4", url: "error://Enlace no disponible" };
  }
}
