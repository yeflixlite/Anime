// ==MiruExtension==
// @name         Yeflix
// @version      v0.3.9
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
// Lee catalogo.json y reproduce los enlaces guardados resolviendo el embed
// al momento de reproducir (Filemoon/Byse, DoodStream, StreamWish, Voe, Vidara,
// Vimeos/Videoapp o un embed generico). El enlace directo guardado solo se usa
// como respaldo.
//
// Los servidores viven "adentro" del reproductor:
//   detail() agrupa por idioma (o "Ver" para peliculas sin idioma) y cada
//   opcion concentra todos los servidores disponibles en servers[].
//   watch() resuelve el servidor primario por prioridad y devuelve X-Servers
//   (etiqueta -> token alternativo), X-Primary-Server y X-Language para el
//   selector y el failover automatico de la app.

const RAW_URL =
  "https://raw.githubusercontent.com/yeflixlite/Anime/main/catalogo.json";

const TOKEN_PREFIX = "yeflix://";
const CACHE_MS = 30 * 60 * 1000;
const RESOLVE_CACHE_MS = 15 * 60 * 1000;
// Margen para la atestacion Byse (ECDSA P-256 en JS), el captcha nativo y la
// red; antes 8 s quedaba muy justo en QuickJS y conexiones lentas.
const SERVER_TIMEOUT_MS = 12000;
const PROBE_TIMEOUT_MS = 6000;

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

// StreamWish rota dominios: streamwish.to y hglink.to cargan /main.js y
// redirigen a estos hosts, que son los que sirven el reproductor clasico.
const STREAMWISH_MIRRORS = [
  "hanerix.com",
  "audinifer.com",
  "vibuxer.com",
  "hgplaycdn.com",
  "playnixes.com",
  "hglamioz.com",
  "medixiru.com",
  "niramirus.com",
];

// StreamWish tambien tiene un reproductor nuevo (vsembed.com) para IDs cortos
// (~5 caracteres). Los enlaces viejos https://streamwish.to/e/<id5> que dejo
// el scraping no existen en los mirrors clasicos (dan 404): su ID pertenece a
// vsembed y se resuelve ahi. El HLS vive en un CDN cuyo host rota; cualquier
// host del pool sirve la misma ruta /<a>/play/<b>/master.txt que se deduce del
// poster de /api/stream o del redirect de /api/download/get.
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

const VOE_OPTION_RE =
  /voe\.sx|v-?o-?e\.|derricknationtop|johnfullwonder|charlestoughrace|timmaybealready|richardquestionbuilding|nicolehappyoutside|rebeccapracticeloss|allisonargueworker|reitshof/i;

function isVoeOption(server, embed, url) {
  const s = String(server || "").toLowerCase().trim();
  if (s === "voe") return true;
  return VOE_OPTION_RE.test(String(embed || "") + " " + String(url || ""));
}

// Hosts donde DoodStream atiende /pass_md5 (el embed suele redirigir a uno de
// ellos; se prueba primero el host del Referer guardado en el catalogo).
const DOOD_HOSTS = [
  "my3cloud.com",
  "ds2play.com",
  "playmogo.com",
  "doodstream.com",
  "dood.wf",
  "dood.to",
  "dood.so",
  "dood.pm",
  "dood.cx",
  "dood.la",
  "dood.sh",
  "dood.watch",
];

function guessType(url) {
  const u = String(url || "");
  if (/\.m3u8(\?|#|$)/i.test(u) || /m3u8/i.test(u)) return "hls";
  if (/\.mp4(\?|#|$)/i.test(u)) return "mp4";
  if (/^magnet:/i.test(u) || /\.torrent(\?|#|$)/i.test(u)) return "torrent";
  return "mp4";
}

const SERVER_LABELS = {
  filemoon: "Filemoon",
  doodstream: "DoodStream",
  streamwish: "StreamWish",
  voe: "Voe",
  vidara: "Vidara",
  vidhide: "VidHide",
  mixdrop: "MixDrop",
  mp4upload: "MP4Upload",
  vidsst: "Vidsst",
  vimeos: "Vimeos",
  videoapp: "Videoapp",
  generic: "Servidor",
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
  if (/doodstream|my3cloud|ds2play|playmogo|dood\.(wf|to|so|pm|cx|la|sh|watch|li|yt)/.test(s)) return "doodstream";
  if (/streamwish|vsembed|playnixes|hglamioz|medixiru|hglink|streamhg|awish|listeamed|streamhide|hanerix|audinifer|vibuxer|hgplaycdn|niramirus|dhcplay|hgcloud/.test(s)) return "streamwish";
  if (/voe\.sx|v-?o-?e\.|derricknationtop|johnfullwonder|charlestoughrace|timmaybealready|richardquestionbuilding|nicolehappyoutside|rebeccapracticeloss/.test(s)) return "voe";
  if (/(^|\/\/|\.)videoapp\./i.test(s)) return "videoapp";
  if (/(^|\/\/|\.)vimeos\./i.test(s)) return "vimeos";
  if (/vidaraa?\.(to|cc)|(^|\/\/)([a-z0-9-]+\.)*vidara\./.test(s)) return "vidara";
  if (/vidhide|earnvids|morencius|callistanise|minochinos|vsharea/.test(s)) return "vidhide";
  if (/mixdrop|mxdrop/.test(s)) return "mixdrop";
  if (/mp4upload/.test(s)) return "mp4upload";
  if (/(^|\/\/|\.)vids\.st(\/|$)/i.test(s)) return "vidsst";
  return "";
}

// Prioridad de servidores (menor = mas prioritario / mas rapido de servir).
// Filemoon primero (CineCalidad), luego StreamWish (Gnula), luego Vidara /
// DoodStream y por ultimo Voe / Vidsst.
function rankServer(server) {
  const s = String(server || "").toLowerCase();
  if (s === "filemoon") return 0;
  if (s === "streamwish") return 1;
  if (s === "vimeos") return 2;
  if (s === "videoapp") return 3;
  if (s === "vidara") return 4;
  if (s === "doodstream") return 5;
  if (s === "voe") return 6;
  if (s === "vidhide") return 7;
  if (s === "mixdrop") return 8;
  if (s === "mp4upload") return 9;
  if (s === "vidsst") return 10;
  return 11;
}

// Reconoce grupos que en realidad son "un servidor" (Filemoon, DoodStream...).
function serverFromLabel(label) {
  const s = String(label || "").toLowerCase().trim();
  if (!s) return "";
  if (/filemoon|byse|moonplayer/.test(s)) return "filemoon";
  if (/dood/.test(s)) return "doodstream";
  if (/stream\s*wish|streamwish|listeamed|vsembed/.test(s)) return "streamwish";
  if (/\bvoe\b|voe\./.test(s)) return "voe";
  if (/video\s*app/.test(s)) return "videoapp";
  if (/vimeos/.test(s)) return "vimeos";
  if (/vidara/.test(s)) return "vidara";
  if (/vidhide|earnvids/.test(s)) return "vidhide";
  if (/mixdrop/.test(s)) return "mixdrop";
  if (/mp4upload/.test(s)) return "mp4upload";
  if (/vids\.?st/.test(s)) return "vidsst";
  return "";
}

function isServerGroup(group) {
  if (!group) return false;
  if (serverFromLabel(group.title)) return true;
  const urls = Array.isArray(group.urls) ? group.urls : [];
  if (!urls.length) return false;
  // Grupo cuyo titulo coincide con la etiqueta de todos sus servidores.
  return urls.every((u) => {
    const srv = u && (u.server || serverOf(u.embed || u.url || ""));
    const label = srv && SERVER_LABELS[String(srv).toLowerCase()];
    return !!label && String(group.title || "").toLowerCase() === label.toLowerCase();
  });
}

function languageFromTitle(title) {
  const t = String(title || "").trim();
  if (!t || /^ver$/i.test(t)) return "";
  if (/latino/i.test(t)) return "Español Latino";
  if (/castellano/i.test(t)) return "Español Castellano";
  if (/subtitulad|sub\b/i.test(t)) return "Subtitulada";
  return "";
}

// Convierte una entrada del catalogo (y su servers[] opcional) en la lista de
// servidores normalizada (server, embed, url, type, headers).
function collectServers(entry, opts) {
  const out = [];
  const seen = {};
  const add = (s) => {
    if (!s) return;
    const embed = String(s.embed || "").trim();
    const url = String(s.url || "").trim();
    if (!embed && !url) return;
    let server = String(s.server || "").trim().toLowerCase();
    if (!server || server === "manual") server = serverOf(embed) || serverOf(url);
    if (!server) server = "generic";
    const key = server + "|" + (embed || url);
    if (seen[key]) return;
    seen[key] = true;
    out.push({
      server: server,
      embed: embed,
      url: url,
      type: s.type || guessType(embed || url),
      headers: s.headers && typeof s.headers === "object" ? s.headers : null,
    });
  };
  if (entry && Array.isArray(entry.servers)) {
    for (const s of entry.servers) add(s);
  }
  if (entry) {
    add({
      server: entry.server,
      embed: entry.embed,
      url: entry.url,
      type: entry.type,
      headers: entry.headers,
    });
  }
  out.sort((a, b) => rankServer(a.server) - rankServer(b.server));
  return out;
}

function pushServer(ep, server) {
  const key = server.server + "|" + (server.embed || server.url);
  if (ep._seen[key]) return;
  ep._seen[key] = true;
  ep.servers.push(server);
}

// Normaliza los grupos del catalogo:
// - Grupos por servidor (Filemoon, DoodStream, Voe...) se fusionan en un solo
//   grupo ("Ver" o el idioma de las entradas) cuyas opciones concentran todos
//   los servidores en servers[].
// - Grupos por idioma/temporada se conservan tal cual, completando servers[].
function normalizeItem(item) {
  const rawGroups = item && Array.isArray(item.groups) ? item.groups : [];
  const out = [];
  const byTitle = {};
  const ensure = (title) => {
    const t = String(title || "Ver").trim() || "Ver";
    if (!byTitle[t]) {
      byTitle[t] = { title: t, language: "", urls: [], _byName: {} };
      out.push(byTitle[t]);
    }
    return byTitle[t];
  };

  for (const g of rawGroups) {
    if (!g) continue;
    const urls = Array.isArray(g.urls) ? g.urls : [];
    const serverGroup = isServerGroup(g);
    let title = g.title || "Ver";
    if (serverGroup) {
      const langs = [];
      for (const u of urls) {
        const l = u && (u.languageName || "");
        if (l && langs.indexOf(l) === -1) langs.push(l);
      }
      title = langs.length === 1 ? langs[0] : "Ver";
    }
    const og = ensure(title);
    if (!og.language) {
      const withLang = urls.find((u) => u && u.languageName);
      og.language = (withLang && withLang.languageName) || languageFromTitle(title);
    }
    for (const u of urls) {
      if (!u) continue;
      const name =
        String(u.name || (serverGroup ? "Ver online" : "Reproducir")).trim() ||
        "Reproducir";
      let ep = og._byName[name];
      if (!ep) {
        ep = { name: name, servers: [], _seen: {} };
        og._byName[name] = ep;
        og.urls.push(ep);
      }
      for (const s of collectServers(u, {})) pushServer(ep, s);
    }
  }

  for (const g of out) {
    if (g.title === "Ver" && g.urls.length === 1 && /^reproducir$/i.test(g.urls[0].name)) {
      g.urls[0].name = "Ver online";
    }
    for (const ep of g.urls) {
      ep.servers.sort((a, b) => rankServer(a.server) - rankServer(b.server));
      delete ep._seen;
    }
    delete g._byName;
  }
  return out;
}

// Compatibilidad con tokens antiguos (cuando detail() devolvia un grupo por
// servidor). Reconstruye la lista de servidores del episodio juntando los
// grupos-por-servidor que comparten nombre de episodio.
function legacyEntry(item, rawGroup, rawUrl) {
  if (!rawUrl) return null;
  const ep = { name: String(rawUrl.name || "Reproducir"), servers: [], _seen: {} };
  for (const s of collectServers(rawUrl, {})) pushServer(ep, s);
  if (rawGroup && isServerGroup(rawGroup)) {
    const rawIndex = (rawGroup.urls || []).indexOf(rawUrl);
    const groups = item && Array.isArray(item.groups) ? item.groups : [];
    for (const g of groups) {
      if (!g || g === rawGroup || !isServerGroup(g)) continue;
      const list = Array.isArray(g.urls) ? g.urls : [];
      let match = list.find(
        (u) => u && String(u.name || "") === String(rawUrl.name || "")
      );
      if (!match && rawIndex >= 0 && rawIndex < list.length) match = list[rawIndex];
      if (match) for (const s of collectServers(match, {})) pushServer(ep, s);
    }
  }
  ep.servers.sort((a, b) => rankServer(a.server) - rankServer(b.server));
  delete ep._seen;
  return ep;
}

function buildLabels(servers) {
  const labels = [];
  const used = {};
  for (const s of servers || []) {
    const base =
      SERVER_LABELS[s.server] ||
      (s.server
        ? String(s.server).charAt(0).toUpperCase() + String(s.server).slice(1)
        : "Servidor");
    let label = base;
    let n = 2;
    while (used[label]) label = base + " #" + n++;
    used[label] = true;
    labels.push(label);
  }
  return labels;
}

// ---- ECDSA P-256 sin BigInt (QuickJS no lo expone) ----
// Byse exige firmar el nonce de /api/videos/access/challenge con una clave
// P-256 y enviar la clave publica en JWK. Se usan 16 limbos de 16 bits y
// reduccion propia para el primo P-256; la firma sale en formato compacto
// r||s (64 bytes) codificado en base64url, igual que WebCrypto/noble.
const P256_P = p256Hex(
  "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff"
);
const P256_PM2 = p256Hex(
  "ffffffff00000001000000000000000000000000fffffffffffffffffffffffd"
);
const P256_N = p256Hex(
  "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"
);
const P256_NHALF = p256ShiftRight1(P256_N);
const P256_GX = p256Hex(
  "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"
);
const P256_GY = p256Hex(
  "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"
);
const P256_ZERO = p256Zeros(16);
const P256_ONE = p256Hex(
  "0000000000000000000000000000000000000000000000000000000000000001"
);

function p256Zeros(n) {
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = 0;
  return out;
}

function p256Hex(hex) {
  const out = p256Zeros(16);
  let s = String(hex || "").replace(/^0x/i, "");
  while (s.length < 64) s = "0" + s;
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(s.slice(60 - i * 4, 64 - i * 4), 16) | 0;
  }
  return out;
}

function p256Trim(a) {
  while (a.length > 1 && a[a.length - 1] === 0) a.pop();
  return a;
}

function p256Cmp(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = n - 1; i >= 0; i--) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function p256IsZero(a) {
  for (let i = 0; i < a.length; i++) if (a[i]) return false;
  return true;
}

function p256Carry(a) {
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (v >= 65536 || v < 0) {
      const c = Math.floor(v / 65536);
      a[i] = v - c * 65536;
      if (i + 1 === a.length) a.push(0);
      a[i + 1] += c;
    }
  }
  return a;
}

function p256AddRaw(a, b) {
  const n = Math.max(a.length, b.length);
  const out = p256Zeros(n + 1);
  let carry = 0;
  for (let i = 0; i < n; i++) {
    const s = (a[i] || 0) + (b[i] || 0) + carry;
    if (s >= 65536) {
      out[i] = s - 65536;
      carry = 1;
    } else {
      out[i] = s;
      carry = 0;
    }
  }
  out[n] = carry;
  return out;
}

function p256SubRaw(a, b) {
  const n = Math.max(a.length, b.length);
  const out = p256Zeros(n);
  let borrow = 0;
  for (let i = 0; i < n; i++) {
    let d = (a[i] || 0) - (b[i] || 0) - borrow;
    if (d < 0) {
      d += 65536;
      borrow = 1;
    } else {
      borrow = 0;
    }
    out[i] = d;
  }
  return out;
}

// Reduce modulo p usando p = 2^256 - 2^224 + 2^192 + 2^96 - 1:
// 2^256 == 2^224 - 2^192 - 2^96 + 1 (mod p).
function p256Fold(a) {
  p256Carry(a);
  p256Trim(a);
  let guard = 0;
  while (a.length > 16 && guard++ < 24) {
    const high = a.slice(16);
    const out = p256Zeros(16 + high.length + 14);
    for (let i = 0; i < 16; i++) out[i] = a[i];
    for (let i = 0; i < high.length; i++) {
      const v = high[i];
      if (!v) continue;
      out[i] += v;
      out[i + 6] -= v;
      out[i + 12] -= v;
      out[i + 14] += v;
    }
    out.push(0);
    p256Carry(out);
    p256Trim(out);
    a = out;
  }
  while (a.length < 16) a.push(0);
  if (a.length > 16) a = a.slice(0, 16);
  guard = 0;
  while (p256Cmp(a, P256_P) >= 0 && guard++ < 4) {
    a = p256SubRaw(a, P256_P).slice(0, 16);
  }
  return a;
}

function p256Reduce(a) {
  const r = p256Zeros(17);
  for (let i = 0; i < a.length && i < 17; i++) r[i] = a[i];
  p256Carry(r);
  return p256Fold(r);
}

function p256Add(a, b) {
  return p256Reduce(p256AddRaw(a, b));
}

function p256Sub(a, b) {
  const s = p256AddRaw(a, P256_P);
  return p256Reduce(p256SubRaw(s, b));
}

function p256Mul(a, b) {
  const acc = p256Zeros(33);
  for (let i = 0; i < 16; i++) {
    const ai = a[i];
    if (!ai) continue;
    let carry = 0;
    for (let j = 0; j < 16; j++) {
      const t = acc[i + j] + ai * b[j] + carry;
      const c = Math.floor(t / 65536);
      acc[i + j] = t - c * 65536;
      carry = c;
    }
    acc[i + 16] += carry;
  }
  return p256Fold(acc);
}

function p256Sqr(a) {
  return p256Mul(a, a);
}

function p256Inv(a) {
  let r = P256_ONE.slice();
  for (let i = 255; i >= 0; i--) {
    r = p256Sqr(r);
    if ((P256_PM2[i >> 4] >> (i & 15)) & 1) r = p256Mul(r, a);
  }
  return r;
}

function p256FromBytes(arr) {
  const out = p256Zeros(16);
  for (let i = 0; i < 16; i++) {
    out[i] = ((arr[30 - 2 * i] & 255) << 8) | (arr[31 - 2 * i] & 255);
  }
  return out;
}

function p256ToBytes(a) {
  const out = p256Zeros(32);
  for (let i = 0; i < 16; i++) {
    out[30 - 2 * i] = (a[i] >> 8) & 255;
    out[31 - 2 * i] = a[i] & 255;
  }
  return out;
}

function p256BytesHex(hex) {
  const s = String(hex || "");
  const out = p256Zeros(s.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16) & 255;
  }
  return out;
}

function p256B64uBytes(arr) {
  const A =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  let i = 0;
  while (i + 2 < arr.length) {
    const n = (arr[i] << 16) | (arr[i + 1] << 8) | arr[i + 2];
    out +=
      A.charAt((n >> 18) & 63) +
      A.charAt((n >> 12) & 63) +
      A.charAt((n >> 6) & 63) +
      A.charAt(n & 63);
    i += 3;
  }
  const rem = arr.length - i;
  if (rem === 1) {
    const n = arr[i] << 16;
    out += A.charAt((n >> 18) & 63) + A.charAt((n >> 12) & 63);
  } else if (rem === 2) {
    const n = (arr[i] << 16) | (arr[i + 1] << 8);
    out +=
      A.charAt((n >> 18) & 63) +
      A.charAt((n >> 12) & 63) +
      A.charAt((n >> 6) & 63);
  }
  return out;
}

function p256Double(P) {
  if (!P || P.inf) {
    return { inf: true, X: P256_ZERO, Y: P256_ZERO, Z: P256_ZERO };
  }
  const X = P.X;
  const Y = P.Y;
  const Z = P.Z;
  const delta = p256Sqr(Z);
  const gamma = p256Sqr(Y);
  const beta = p256Mul(X, gamma);
  const t = p256Mul(p256Sub(X, delta), p256Add(X, delta));
  const t2 = p256Add(t, t);
  const alpha = p256Add(t2, t);
  const beta2 = p256Add(beta, beta);
  const beta4 = p256Add(beta2, beta2);
  const beta8 = p256Add(beta4, beta4);
  const X3 = p256Sub(p256Sqr(alpha), beta8);
  const yz = p256Add(Y, Z);
  const Z3 = p256Sub(p256Sub(p256Sqr(yz), gamma), delta);
  const gamma2 = p256Sqr(gamma);
  const g2 = p256Add(gamma2, gamma2);
  const g4 = p256Add(g2, g2);
  const g8 = p256Add(g4, g4);
  const Y3 = p256Sub(p256Mul(alpha, p256Sub(beta4, X3)), g8);
  return { inf: false, X: X3, Y: Y3, Z: Z3 };
}

function p256AddMixed(P, x2, y2) {
  if (!P || P.inf) {
    return { inf: false, X: x2.slice(), Y: y2.slice(), Z: P256_ONE.slice() };
  }
  const X1 = P.X;
  const Y1 = P.Y;
  const Z1 = P.Z;
  const Z1Z1 = p256Sqr(Z1);
  const U2 = p256Mul(x2, Z1Z1);
  const S2 = p256Mul(y2, p256Mul(Z1, Z1Z1));
  const H = p256Sub(U2, X1);
  const R = p256Sub(S2, Y1);
  if (p256IsZero(H)) {
    if (p256IsZero(R)) return p256Double(P);
    return { inf: true, X: P256_ZERO, Y: P256_ZERO, Z: P256_ZERO };
  }
  const HH = p256Sqr(H);
  const HH2 = p256Add(HH, HH);
  const I = p256Add(HH2, HH2);
  const J = p256Mul(H, I);
  const R2 = p256Add(R, R);
  const V = p256Mul(X1, I);
  const X3 = p256Sub(p256Sub(p256Sqr(R2), J), p256Add(V, V));
  const YJ = p256Mul(Y1, J);
  const Y3 = p256Sub(p256Mul(R2, p256Sub(V, X3)), p256Add(YJ, YJ));
  const ZH = p256Add(Z1, H);
  const Z3 = p256Sub(p256Sub(p256Sqr(ZH), Z1Z1), HH);
  return { inf: false, X: X3, Y: Y3, Z: Z3 };
}

function p256ScalarMult(k, Gx, Gy) {
  let R = { inf: true, X: P256_ZERO, Y: P256_ZERO, Z: P256_ZERO };
  for (let i = 255; i >= 0; i--) {
    if (!R.inf) R = p256Double(R);
    if ((k[i >> 4] >> (i & 15)) & 1) R = p256AddMixed(R, Gx, Gy);
  }
  return R;
}

function p256ToAffine(P) {
  const zi = p256Inv(P.Z);
  const zi2 = p256Sqr(zi);
  const x = p256Mul(P.X, zi2);
  const y = p256Mul(P.Y, p256Mul(zi2, zi));
  return { x: x, y: y };
}

function p256ShiftRight1(a) {
  const out = p256Zeros(a.length);
  let carry = 0;
  for (let i = a.length - 1; i >= 0; i--) {
    const v = a[i] | 0;
    out[i] = (v >> 1) | (carry << 15);
    carry = v & 1;
  }
  return out;
}

function p256ScalarFromBytes(arr) {
  let s = p256FromBytes(arr);
  if (p256Cmp(s, P256_N) >= 0) s = p256SubRaw(s, P256_N).slice(0, 16);
  return s;
}

function p256ScalarAdd(a, b) {
  let s = p256AddRaw(a, b).slice(0, 17);
  while (s.length < 17) s.push(0);
  if (p256Cmp(s, P256_N) >= 0) s = p256SubRaw(s, P256_N).slice(0, 17);
  while (s.length < 16) s.push(0);
  return s.slice(0, 16);
}

function p256ScalarSub(a, b) {
  let d;
  if (p256Cmp(a, b) >= 0) {
    d = p256SubRaw(a, b);
  } else {
    d = p256SubRaw(p256AddRaw(a, P256_N).slice(0, 17), b);
  }
  while (d.length < 16) d.push(0);
  return d.slice(0, 16);
}

function p256ScalarMul(a, b) {
  let r = p256Zeros(16);
  for (let i = 255; i >= 0; i--) {
    r = p256ScalarAdd(r, r);
    if ((b[i >> 4] >> (i & 15)) & 1) r = p256ScalarAdd(r, a);
  }
  return r;
}

function p256ScalarInv(a) {
  let u = a.slice(0, 16);
  let v = P256_N.slice();
  let x1 = p256Zeros(17);
  let x2 = p256Zeros(17);
  x1[0] = 1;
  const isOne = (t) => {
    for (let i = 1; i < 16; i++) if (t[i]) return false;
    return t[0] === 1;
  };
  while (!isOne(u) && !isOne(v)) {
    while ((u[0] & 1) === 0) {
      u = p256ShiftRight1(u).slice(0, 16);
      if (x1[0] & 1) x1 = p256ShiftRight1(p256AddRaw(x1, P256_N)).slice(0, 17);
      else x1 = p256ShiftRight1(x1).slice(0, 17);
    }
    while ((v[0] & 1) === 0) {
      v = p256ShiftRight1(v).slice(0, 16);
      if (x2[0] & 1) x2 = p256ShiftRight1(p256AddRaw(x2, P256_N)).slice(0, 17);
      else x2 = p256ShiftRight1(x2).slice(0, 17);
    }
    if (p256Cmp(u, v) >= 0) {
      u = p256SubRaw(u, v).slice(0, 16);
      x1 = p256ScalarSub(x1.slice(0, 16), x2.slice(0, 16));
      x1.push(0);
    } else {
      v = p256SubRaw(v, u).slice(0, 16);
      x2 = p256ScalarSub(x2.slice(0, 16), x1.slice(0, 16));
      x2.push(0);
    }
  }
  return (isOne(u) ? x1 : x2).slice(0, 16);
}

function p256RandomBytes(n) {
  const out = p256Zeros(n);
  try {
    if (
      typeof crypto !== "undefined" &&
      crypto &&
      typeof crypto.getRandomValues === "function"
    ) {
      const buf = new Uint8Array(n);
      crypto.getRandomValues(buf);
      for (let i = 0; i < n; i++) out[i] = buf[i] & 255;
      return out;
    }
  } catch (_) {}
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256) & 255;
  return out;
}

function p256RandomScalar() {
  for (let tries = 0; tries < 32; tries++) {
    const s = p256ScalarFromBytes(p256RandomBytes(32));
    if (!p256IsZero(s)) return s;
  }
  const fallback = p256Zeros(16);
  fallback[0] = 1;
  return fallback;
}

function p256KeyPair() {
  for (let tries = 0; tries < 32; tries++) {
    const d = p256RandomScalar();
    const Q = p256ScalarMult(d, P256_GX, P256_GY);
    if (!Q || Q.inf) continue;
    const aff = p256ToAffine(Q);
    return {
      d: d,
      jwk: {
        kty: "EC",
        crv: "P-256",
        x: p256B64uBytes(p256ToBytes(aff.x)),
        y: p256B64uBytes(p256ToBytes(aff.y)),
      },
    };
  }
  return null;
}

function p256Sign(key, hashHex) {
  const e = p256ScalarFromBytes(p256BytesHex(hashHex));
  for (let tries = 0; tries < 32; tries++) {
    const k = p256RandomScalar();
    const R = p256ScalarMult(k, P256_GX, P256_GY);
    if (!R || R.inf) continue;
    const aff = p256ToAffine(R);
    const r = p256ScalarFromBytes(p256ToBytes(aff.x));
    if (p256IsZero(r)) continue;
    const rd = p256ScalarMul(r, key.d);
    const sum = p256ScalarAdd(e, rd);
    const ki = p256ScalarInv(k);
    let s = p256ScalarMul(ki, sum);
    if (p256IsZero(s)) continue;
    if (p256Cmp(s, P256_NHALF) > 0) {
      s = p256SubRaw(P256_N, s).slice(0, 16);
    }
    const sig = p256ToBytes(r).concat(p256ToBytes(s));
    return p256B64uBytes(sig);
  }
  return null;
}

export default class extends Extension {
  constructor() {
    super();
    this._items = null;
    this._byId = {};
    this._loadedAt = 0;
    this._resolved = {};
  }

  async loadItems(force) {
    const now = Date.now();
    if (!force && this._items && now - this._loadedAt < CACHE_MS) {
      return this._items;
    }
    try {
      // Sin cache-busting en las cargas normales: el CDN de GitHub puede
      // responder desde su cache y se evita bajar 10 MB cada vez. Solo una
      // carga forzada agrega el parametro temporal.
      const sep = RAW_URL.indexOf("?") === -1 ? "?" : "&";
      const raw = await this.request("", {
        headers: {
          "Miru-Url": force ? RAW_URL + sep + "t=" + now : RAW_URL,
        },
      });
      const data = typeof raw === "string" ? JSON.parse(raw) : raw;
      const list = Array.isArray(data)
        ? data
        : data && Array.isArray(data.items)
        ? data.items
        : [];
      this._items = list;
      this._loadedAt = now;
      this._byId = {};
      for (const item of list) {
        if (item && item.id) this._byId[item.id] = item;
      }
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

  // detail(): grupos por idioma (o "Ver" para peliculas sin idioma). Cada
  // opcion apunta a una entrada normalizada que incluye todos los servidores.
  async detail(id) {
    const list = await this.loadItems(false);
    const item = this._byId[id] || list.find((x) => x.id === id);
    if (!item) {
      return {
        title: "No encontrado",
        cover: "",
        desc: "",
        episodes: [],
      };
    }
    const groups = normalizeItem(item);
    const episodes = groups
      .map((g, gi) => ({
        title: g.title || "Ver",
        urls: (Array.isArray(g.urls) ? g.urls : [])
          .map((ep, ui) => ({
            name: ep.name || "Reproducir",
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
      const item = this._byId[parsed.id] || list.find((x) => x.id === parsed.id);
      if (!item) {
        return { type: "mp4", url: "error://Enlace no disponible" };
      }

      const groups = normalizeItem(item);
      const group = groups[parsed.groupIndex];
      let entry = group && group.urls ? group.urls[parsed.urlIndex] : null;
      let language = (group && group.language) || "";

      if (!entry) {
        // Token antiguo: los indices apuntaban a los grupos crudos por servidor.
        const rawGroups = Array.isArray(item.groups) ? item.groups : [];
        const rawGroup = rawGroups[parsed.groupIndex];
        const rawUrl = rawGroup && rawGroup.urls ? rawGroup.urls[parsed.urlIndex] : null;
        if (!rawUrl) {
          return { type: "mp4", url: "error://Enlace no disponible" };
        }
        entry = legacyEntry(item, rawGroup, rawUrl);
        language = rawUrl.languageName || languageFromTitle(rawGroup.title);
        if (!entry) {
          return { type: "mp4", url: "error://Enlace no disponible" };
        }
      }

      if (parsed.altIndex !== null) {
        // La app pide un servidor alternativo concreto (selector o failover).
        const alt = Array.isArray(entry.servers) ? entry.servers[parsed.altIndex] : null;
        if (!alt) return { type: "mp4", url: "error://Servidor no disponible" };
        const fresh = await this.limit(this.resolveOne(alt, true), SERVER_TIMEOUT_MS, null);
        if (this.okResult(fresh)) return fresh;
        return { type: "mp4", url: "error://Servidor no disponible" };
      }

      return await this.resolveEntry(
        entry,
        parsed.id,
        parsed.groupIndex,
        parsed.urlIndex,
        language
      );
    }

    if (/^https?:\/\//i.test(String(url || ""))) {
      const src = String(url);
      if (/\.m3u8(\?|#|$)/i.test(src)) {
        return { type: "hls", url: src, headers: { "User-Agent": UA }, subtitles: [] };
      }
      if (/\.mp4(\?|#|$)/i.test(src)) {
        return { type: "mp4", url: src, headers: { "User-Agent": UA }, subtitles: [] };
      }
      const server = serverOf(src);
      if (server) {
        const fresh = await this.limit(
          this.resolveOne({ server: server, embed: src }, true),
          SERVER_TIMEOUT_MS,
          null
        );
        if (this.okResult(fresh)) return fresh;
      }
      return { type: guessType(src), url: src, subtitles: [] };
    }
    return { type: "mp4", url: "error://Enlace no disponible" };
  }

  okResult(r) {
    return !!(r && r.url && !/^(error|about):/i.test(String(r.url)));
  }

  // Resuelve el servidor primario en paralelo (gana el primer stream valido)
  // y devuelve X-Servers, X-Primary-Server y X-Language para el selector y el
  // failover de la app. Las URLs directas caducadas se descartan antes de
  // probarlas.
  async resolveEntry(entry, itemId, gi, ui, language) {
    const servers = Array.isArray(entry && entry.servers) ? entry.servers.slice() : [];
    servers.sort((a, b) => rankServer(a.server) - rankServer(b.server));

    const labels = buildLabels(servers);
    const map = {};
    for (let i = 0; i < servers.length; i++) {
      map[labels[i]] = makeToken(itemId, gi, ui, i);
    }
    const lang = String(language || "");

    const primaryTasks = [];
    const fallbackTasks = [];
    const pushTask = (i, task) => {
      const srv = String((servers[i] && servers[i].server) || "").toLowerCase();
      if (rankServer(srv) <= 4) primaryTasks.push(task);
      else fallbackTasks.push(task);
    };
    for (let i = 0; i < servers.length; i++) {
      const opt = servers[i];
      if (!opt) continue;
      if (opt.embed) {
        pushTask(
          i,
          this.limit(
            this.resolveOne(
              {
                server: opt.server,
                embed: opt.embed,
                url: opt.url,
                type: opt.type,
                headers: opt.headers,
              },
              false
            ).then((r) => ({ r: r, i: i })),
            SERVER_TIMEOUT_MS,
            null
          )
        );
      }
      if (opt.url && !this.isExpiredUrl(opt.url)) {
        pushTask(
          i,
          this.limit(
            this.resolveOne(
              {
                server: opt.server,
                url: opt.url,
                type: opt.type,
                headers: opt.headers,
              },
              true
            ).then((r) => ({ r: r, i: i })),
            SERVER_TIMEOUT_MS,
            null
          )
        );
      }
    }

    let picked = primaryTasks.length ? await this.firstOk(primaryTasks) : null;
    if (!picked && fallbackTasks.length) {
      picked = await this.firstOk(fallbackTasks);
    }
    const result = picked ? picked.r : null;
    const chosen = picked ? picked.i : -1;

    const metaHeaders = {
      "X-Servers": JSON.stringify(map),
      "X-Primary-Server": chosen >= 0 ? labels[chosen] : "",
      "X-Language": lang,
    };

    if (!result) {
      // Se devuelven las cabeceras para que la app pueda intentar el failover
      // servidor por servidor desde X-Servers.
      return {
        type: "hls",
        url: "error://Ningun servidor responde",
        subtitles: [],
        headers: metaHeaders,
      };
    }

    return {
      type: result.type,
      url: result.url,
      subtitles: result.subtitles || [],
      headers: Object.assign({}, result.headers || {}, metaHeaders),
    };
  }

  // ---------- Resolver fresco por servidor ----------
  async resolveOne(opt, allowDirect) {
    try {
      if (!opt) return null;
      const embed = this.fix(opt.embed || "");
      const server = opt.server || serverOf(embed);
      let srv = String(server || "").toLowerCase();
      if ((!srv || srv === "manual") && embed) srv = serverOf(embed) || "generic";
      // Filemoon/Byse: si el catalogo ya trae un HLS directo vigente, se usa
      // al instante (1 peticion) sin resolver el captcha PoW, que en QuickJS
      // tarda varios segundos. Si caduco, se resuelve el embed como siempre.
      if (srv === "filemoon" && opt.url && !this.isExpiredUrl(opt.url)) {
        const directHeaders = {};
        if (opt.headers && typeof opt.headers === "object") {
          for (const k of Object.keys(opt.headers)) {
            if (opt.headers[k]) directHeaders[k] = String(opt.headers[k]);
          }
        }
        const direct = {
          type: opt.type || guessType(opt.url),
          url: this.fix(opt.url),
          headers: directHeaders,
          subtitles: [],
        };
        if (await this.probe(direct)) return direct;
      }
      if (embed && srv) {
        const key = srv + "|" + embed;
        const hit = this._resolved[key];
        let value = null;
        if (
          hit &&
          hit.value &&
          Date.now() - hit.at < RESOLVE_CACHE_MS &&
          !this.isExpiredUrl(hit.value.url)
        ) {
          value = hit.value;
        } else {
          if (srv === "filemoon") value = await this.byse(embed);
          else if (srv === "doodstream") value = await this.dood(embed, opt.headers);
          else if (srv === "streamwish") value = await this.streamwish(embed);
          else if (srv === "voe") value = await this.voe(embed);
          else if (srv === "vidara") value = await this.vidara(embed);
          else if (srv === "vimeos" || srv === "videoapp") value = await this.vimeos(embed);
          else value = await this.generic(embed);
          // Solo se cachean resoluciones validas: un fallo no debe bloquear
          // los reintentos durante los siguientes minutos.
          if (value && value.url) {
            this._resolved[key] = { at: Date.now(), value: value };
          } else {
            delete this._resolved[key];
          }
        }
        if (value) {
          const out = {
            type: value.type,
            url: this.fix(value.url),
            subtitles: value.subtitles || [],
            headers: Object.assign({}, value.headers || {}),
          };
          if (out.type === "hls" || /\.m3u8/i.test(out.url)) {
            if (await this.probe(out)) return out;
          } else {
            return out;
          }
        }
      }
      if (allowDirect !== false && opt.url && !this.isExpiredUrl(opt.url)) {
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
        if (out.type === "hls" || /\.m3u8/i.test(out.url)) {
          if (await this.probe(out)) return out;
        } else {
          return out;
        }
      }
      return null;
    } catch (_) {
      return null;
    }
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

      // El reproductor actual exige atestacion de dispositivo (firma P-256 de
      // un nonce) y envia ese fingerprint en captcha/verify/playback. Sin el,
      // POST /embed/playback responde 403 (o 405 sin fingerprint).
      const fp = await this.byseAttest(io, frame);

      const viewer =
        fp && fp.viewer_id ? fp.viewer_id : this.rnd(16) + this.rnd(16);
      const device =
        fp && fp.device_id ? fp.device_id : this.rnd(16) + this.rnd(16);
      const auth = Object.assign({}, frame, {
        "Cookie": "byse_viewer_id=" + viewer + "; byse_device_id=" + device,
      });

      const captcha = await this.jsonPost(
        io + "/api/videos/" + id + "/embed/captcha",
        Object.assign({}, auth, { "Content-Type": "application/json" }),
        fp ? JSON.stringify({ fingerprint: fp }) : "{}"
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

      const verifyBody = { pow_token: captcha.pow_token, solution: solution };
      if (fp) verifyBody.fingerprint = fp;
      const verify = await this.jsonPost(
        io + "/api/videos/" + id + "/embed/captcha/verify",
        Object.assign({}, auth, { "Content-Type": "application/json" }),
        JSON.stringify(verifyBody)
      );
      if (!verify || !verify.token || (verify.status && verify.status !== "ok")) {
        return null;
      }

      let playback = null;
      if (fp) {
        playback = await this.jsonPost(
          io + "/api/videos/" + id + "/embed/playback",
          Object.assign({}, auth, {
            "Content-Type": "application/json",
            "Accept": "*/*",
            "X-Captcha-Token": verify.token,
          }),
          JSON.stringify({ fingerprint: fp })
        );
      }
      // Respaldo para hosts con la API anterior: GET con el token de captcha
      // o POST con una huella local si la atestacion no estuvo disponible.
      if (!playback || !playback.playback) {
        playback = await this.jsonGet(
          io + "/api/videos/" + id + "/embed/playback",
          Object.assign({}, auth, {
            "Accept": "*/*",
            "X-Captcha-Token": verify.token,
          })
        );
      }
      if (!playback || !playback.playback) {
        playback = await this.jsonPost(
          io + "/api/videos/" + id + "/embed/playback",
          Object.assign({}, auth, {
            "Content-Type": "application/json",
            "Accept": "*/*",
            "X-Captcha-Token": verify.token,
          }),
          JSON.stringify({
            fingerprint: fp || {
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

  // Atestacion de dispositivo de Byse: /access/challenge -> firma ECDSA
  // P-256 (SHA-256) del nonce -> /access/attest. El token resultante se
  // reutiliza unos minutos para no repetir la firma en cada reproduccion.
  async byseAttest(io, frame) {
    try {
      const now = Date.now();
      const cache = this._byseAttest;
      if (
        cache &&
        cache.io === io &&
        cache.exp > now + 60000 &&
        cache.token
      ) {
        return {
          token: cache.token,
          viewer_id: cache.viewer_id,
          device_id: cache.device_id,
        };
      }
      if (typeof CryptoJS === "undefined") return null;
      if (!this._byseKey) this._byseKey = p256KeyPair();
      const key = this._byseKey;
      if (!key) return null;

      const headers = Object.assign({}, frame, {
        "Origin": io,
        "Referer": io + "/",
        "Content-Type": "application/json",
      });
      delete headers["x-embed-parent"];

      const challenge = await this.jsonPost(
        io + "/api/videos/access/challenge",
        headers,
        "{}"
      );
      if (!challenge || !challenge.challenge_id || !challenge.nonce) {
        return null;
      }

      const hashHex = CryptoJS.SHA256(String(challenge.nonce)).toString(
        CryptoJS.enc.Hex
      );
      const signature = p256Sign(key, hashHex);
      if (!signature) return null;

      const client = {
        user_agent: UA,
        platform: "Windows",
        languages: ["es-ES", "es"],
        timezone: "America/Mexico_City",
      };
      const body = {
        viewer_id: "",
        device_id: "",
        challenge_id: challenge.challenge_id,
        nonce: challenge.nonce,
        signature: signature,
        public_key: key.jwk,
        client: client,
        storage: {},
        attributes: { entropy: "low" },
      };
      const att = await this.jsonPost(
        io + "/api/videos/access/attest",
        headers,
        JSON.stringify(body)
      );
      if (!att || !att.token || !att.viewer_id || !att.device_id) {
        return null;
      }
      let exp = now + 8 * 60 * 1000;
      const parsedExp = Date.parse(String(att.expires_at || ""));
      if (!isNaN(parsedExp)) exp = Math.min(exp, parsedExp);
      this._byseAttest = {
        io: io,
        token: att.token,
        viewer_id: att.viewer_id,
        device_id: att.device_id,
        exp: exp,
      };
      return {
        token: att.token,
        viewer_id: att.viewer_id,
        device_id: att.device_id,
      };
    } catch (_) {
      return null;
    }
  }

  // Prueba de trabajo de Byse (sha256-leading-zero-bits). Version optimizada:
  // estado en variables escalares y mix en linea (mismo resultado, ~5x mas
  // rapida que la version con arrays y funciones auxiliares, clave en QuickJS).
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

  // ---- StreamWish (hosts activos con reproductor clasico) ----
  // El embed puede venir de streamwish.to, hglink.to, audinifer o cualquier
  // host de StreamWish: se extrae el ID y se prueba con los hosts activos.
  // Si el ID es corto (reproductor vsembed: los enlaces viejos
  // streamwish.to/e/<id5> que dejaba el scraping de Gnula) o el embed apunta
  // a vsembed.com, se resuelve con vsembed() en lugar de los mirrors.
  async streamwish(embed) {
    try {
      const src = this.fix(embed);
      const clean = src.split("#")[0];
      const id = (clean.split("?")[0].split("/").filter(Boolean).pop() || "").replace(/\.html?$/i, "");
      if (!id) return null;
      const host = ((src.match(/^https?:\/\/([^\/?#]+)/i) || [])[1] || "").toLowerCase();
      const vsHost = /(^|\.)vsembed\./.test(host);
      const shortId = /^[A-Za-z0-9]{3,8}$/.test(id);
      // IDs cortos (vsembed) o embeds de vsembed.com: no probar los mirrors
      // clasicos, ahi dan 404.
      if (vsHost || shortId) return await this.vsembed(id);
      const search = (clean.match(/\?[^#]*/) || [""])[0];
      const hosts = [];
      const add = (h) => {
        h = String(h || "").toLowerCase().trim();
        if (h && hosts.indexOf(h) === -1) hosts.push(h);
      };
      for (const h of STREAMWISH_MIRRORS) add(h);
      for (const host of hosts) {
        const page = "https://" + host + "/e/" + id + search;
        const html = await this.swGet(page, "https://www.google.com/");
        if (!html) continue;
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

  // ---- vsembed (reproductor nuevo de StreamWish para IDs cortos) ----
  // El player real pide /api/stream/tracking y recibe la URL del HLS en la
  // cabecera x-tracking (cifrada), pero el runtime de la app solo devuelve el
  // cuerpo de las respuestas. La misma ruta <a>/<b> del HLS se puede sacar
  // de dos sitios que si vienen en el cuerpo:
  //   - el poster: https://vsembed.com/img/<a>/<b>/poster.jpg
  //   - el redirect de descarga: /api/download/get?s=<id>&t=<calidad> manda a
  //     https://<cdn>/e/<ts>/<token>/<a>/dl/<b>/<calidad> (el 302 se lee con
  //     followRedirects:false, que en la app acepta status < 400).
  // El HLS es https://<cdn>/<a>/play/<b>/master.txt; cualquier host del pool
  // del CDN sirve esa misma ruta.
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

  // ---- Vidara (vidara.to / vidaraa.cc) ----
  // El embed publica la URL HLS firmada mediante POST /api/stream con el
  // codigo del archivo (ultimo segmento de /e/CODIGO).
  async vidara(embed) {
    try {
      const src = this.fix(embed);
      const origin = this.originOf(src);
      const clean = src.split("#")[0].split("?")[0];
      const m = clean.match(/\/(?:e|v|embed)\/([A-Za-z0-9]+)/);
      if (!origin || !m) return null;
      const postStream = async () =>
        this.jsonPost(
          origin + "/api/stream",
          {
            "Content-Type": "application/json",
            "Accept": "application/json, text/plain, */*",
            "Origin": origin,
            "Referer": clean,
            "User-Agent": UA,
          },
          JSON.stringify({ filecode: m[1], device: "web", codecs: [] })
        );
      let data = await postStream();
      if (!data || typeof data !== "object" || !data.streaming_url) {
        // Algunos nodos/IPs requieren visitar la ficha del embed primero.
        await this.swGet(clean, origin + "/");
        data = await postStream();
      }
      if (!data || typeof data !== "object") return null;
      let url = String(data.streaming_url || "").trim();
      if (url.startsWith("//")) url = "https:" + url;
      else if (url.startsWith("/")) url = origin + url;
      if (!url || !/^https?:\/\//i.test(url)) return null;
      return {
        type: /\.m3u8/i.test(url) ? "hls" : "mp4",
        url: url,
        headers: { "Referer": origin + "/", "Origin": origin, "User-Agent": UA },
        subtitles: [],
      };
    } catch (_) {
      return null;
    }
  }

  // ---- Vimeos / Videoapp ----
  // Vimeos entrega una antesala con <form id="playback"> que el navegador
  // envia por POST; despues publica XVSPlaybackGuard.create({url, credential}).
  // El HLS exige la cabecera X-XVS-Playback con ese credential. Videoapp solo
  // envuelve un iframe al mismo embed de Vimeos.
  vimeosUnescape(raw) {
    return String(raw || "")
      .replace(/\\\//g, "/")
      .replace(/\\u0026/gi, "&")
      .replace(/&amp;/gi, "&")
      .trim();
  }

  vimeosAbs(u, base) {
    const raw = this.vimeosUnescape(u || "");
    if (!raw) return "";
    if (raw.indexOf("//") === 0) return "https:" + raw;
    if (/^https?:\/\//i.test(raw)) return raw;
    const origin = this.originOf(base);
    if (raw.charAt(0) === "/") return origin + raw;
    return String(base || "").replace(/\/[^\/]*$/, "/") + raw;
  }

  vimeosGate(html, baseUrl) {
    const text = String(html || "");
    const open = text.match(/<form[^>]*\bid=["']playback["'][^>]*>/i);
    if (!open) return null;
    const start = open.index || 0;
    const end = text.indexOf("</form>", start);
    const chunk = text.slice(start, end > 0 ? end : start + 12000);
    const actionMatch = open[0].match(/\baction=["']([^"']*)["']/i);
    const fields = {};
    const re = /<input\b[^>]*>/gi;
    let m;
    while ((m = re.exec(chunk)) !== null) {
      const tag = m[0];
      const nm = tag.match(/\bname=["']([^"']+)["']/i);
      if (!nm) continue;
      const vm = tag.match(/\bvalue=["']([^"']*)["']/i);
      fields[nm[1]] = this.vimeosUnescape(vm ? vm[1] : "");
    }
    if (!Object.keys(fields).length) return null;
    return {
      action: actionMatch ? this.vimeosAbs(actionMatch[1], baseUrl) : "",
      fields: fields,
    };
  }

  async vimeosGet(url, referer, origin) {
    try {
      const headers = {
        "Miru-Url": url,
        "Referer": referer || "https://www.google.com/",
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
        "User-Agent": UA,
      };
      if (origin) headers["Origin"] = origin;
      const res = await this.request("", { headers: headers });
      return typeof res === "string" ? res : "";
    } catch (_) {
      return "";
    }
  }

  async vimeos(embed) {
    try {
      let src = this.fix(embed);
      if (!src) return null;
      let wrapperOrigin = "";
      const host = (src.match(/^https?:\/\/([^\/]+)/i) || [])[1] || "";
      if (/videoapp/i.test(host)) {
        wrapperOrigin = this.originOf(src);
        const wrapperHtml = await this.vimeosGet(
          src,
          "https://www.cinecalidad.am/",
          ""
        );
        if (!wrapperHtml) return null;
        const fm =
          wrapperHtml.match(/<iframe[^>]*\bid=["']frame["'][^>]*\bsrc=["']([^"']+)["']/i) ||
          wrapperHtml.match(/<iframe[^>]*\bsrc=["']([^"']+)["'][^>]*\bid=["']frame["']/i) ||
          wrapperHtml.match(/<iframe[^>]*\bsrc=["']([^"']+)["']/i);
        if (!fm) return null;
        src = this.vimeosAbs(fm[1], src);
        if (!/^https?:\/\//i.test(src)) return null;
      }
      const origin = this.originOf(src);
      if (!origin) return null;
      let html = await this.vimeosGet(
        src,
        wrapperOrigin ? wrapperOrigin + "/" : origin + "/",
        origin
      );
      if (!html) return null;

      for (let attempt = 0; attempt < 3; attempt++) {
        const gate = this.vimeosGate(html, src);
        if (!gate) break;
        const action = gate.action || src;
        const pairs = [];
        for (const k in gate.fields) {
          if (!Object.prototype.hasOwnProperty.call(gate.fields, k)) continue;
          pairs.push(
            encodeURIComponent(k) + "=" + encodeURIComponent(gate.fields[k])
          );
        }
        let post = "";
        try {
          post = await this.request("", {
            method: "post",
            data: pairs.join("&"),
            headers: {
              "Miru-Url": action,
              "Referer": src,
              "Origin": origin,
              "Content-Type": "application/x-www-form-urlencoded",
              "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
              "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
              "User-Agent": UA,
            },
          });
        } catch (_) {
          post = "";
        }
        if (typeof post !== "string" || !post) return null;
        html = post;
      }
      if (this.vimeosGate(html, src)) return null;

      const gm =
        html.match(/XVSPlaybackGuard\.create\(\s*(\{[\s\S]*?\})\s*\)/i) ||
        html.match(/["']?pgRuntimeGrant["']?\s*:\s*(\{[\s\S]*?\})/i);
      let grant = null;
      if (gm) {
        try {
          grant = JSON.parse(gm[1]);
        } catch (_) {
          grant = null;
        }
      }
      let url = grant && grant.url ? this.vimeosUnescape(grant.url) : "";
      const credential = grant && grant.credential ? String(grant.credential) : "";
      if (!url) {
        const cm = html.match(/<script[^>]*\bid=["']config["'][^>]*>([\s\S]*?)<\/script>/i);
        if (cm) {
          try {
            const cfg = JSON.parse(cm[1]);
            if (cfg && cfg.file) url = this.vimeosUnescape(cfg.file);
          } catch (_) {}
        }
      }
      if (!url) {
        const dm = html.match(/https?:\/\/[^"'\s<\\]+\.m3u8[^"'\s<\\]*/i);
        if (dm) url = this.vimeosUnescape(dm[0]);
      }
      if (!url && html.indexOf("eval(function(p,a,c,k,e") !== -1) {
        const un = this.unpack(html);
        if (un) {
          const dm = un.match(/https?:\/\/[^"'\s<\\]+\.m3u8[^"'\s<\\]*/i);
          if (dm) url = this.vimeosUnescape(dm[0]);
        }
      }
      if (url.indexOf("//") === 0) url = "https:" + url;
      if (!url || !/^https?:\/\//i.test(url)) return null;
      const headers = {
        "Referer": origin + "/",
        "Origin": origin,
        "User-Agent": UA,
      };
      if (credential) headers["X-XVS-Playback"] = credential;
      return {
        type: "hls",
        url: url,
        headers: headers,
        subtitles: [],
      };
    } catch (_) {
      return null;
    }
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
  // El embed suele redirigir a otro host (p. ej. my3cloud.com). El runtime de
  // la app no expone la URL final, asi que se prueba /pass_md5 contra el host
  // del Referer guardado, el del embed y mirrors conocidos.
  async dood(embed, optHeaders) {
    try {
      const src = this.fix(embed);
      if (!src) return null;
      let page = "";
      try {
        page = await this.request("", {
          headers: {
            "Miru-Url": src,
            "Referer": "https://google.com/",
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
          },
        });
      } catch (_) {
        return null;
      }
      if (typeof page !== "string" || page.indexOf("/pass_md5/") === -1) return null;
      const after = page.split("/pass_md5/")[1] || "";
      const md5 = after.split(/['")\s]/)[0];
      if (!md5) return null;
      const token = md5.split("/").pop();
      if (!token) return null;

      const hosts = [];
      const addHost = (h) => {
        const o = this.originOf(h);
        if (o && hosts.indexOf(o) === -1) hosts.push(o);
      };
      if (optHeaders && typeof optHeaders === "object") {
        addHost(optHeaders.Referer || optHeaders.referer || "");
      }
      addHost(src);
      for (const h of DOOD_HOSTS) {
        addHost("https://" + h);
        if (hosts.length >= 6) break;
      }

      for (const host of hosts) {
        let base = "";
        try {
          base = await this.request("", {
            headers: {
              "Miru-Url": host + "/pass_md5/" + md5,
              "Referer": src,
              "X-Requested-With": "XMLHttpRequest",
              "Accept": "*/*",
              "User-Agent": UA,
            },
          });
        } catch (_) {
          continue;
        }
        if (typeof base !== "string") continue;
        base = base.trim();
        if (!base || !/^https?:\/\//i.test(base)) continue;
        if (/RELOAD|not found/i.test(base)) continue;
        const url = base + this.rnd(10) + "?token=" + token + "&expiry=" + Date.now();
        return {
          type: "mp4",
          url: url,
          headers: { Referer: host + "/", "User-Agent": UA },
          subtitles: [],
        };
      }
      return null;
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

  // PBKDF2-HMAC-SHA256 enfocado en Altcha: busca el primer contador cuyo
  // derivedKey empiece con keyPrefix. Solo calcula el primer bloque SHA-256
  // (keyLength <= 32) y reutiliza los midstates de ipad/opad, reduciendo cada
  // iteracion a 2 compresiones SHA-256. Devuelve:
  //   { counter, derivedKey } si encuentra solucion,
  //   null si vence el deadline, undefined si los parametros no son soportados.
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

  // ---- utilidades ----
  // Timeout de una promesa (como en Pelis Premium). En los runtimes de la app
  // (QuickJS/JSC) no existe setTimeout: ahi se resuelve con el propio error de
  // la peticion y el limite se ignora sin romper nada.
  limit(p, ms, fallback) {
    const done = Promise.resolve(p).catch(() => fallback);
    if (typeof setTimeout !== "function") return done;
    return Promise.race([
      done,
      new Promise((res) => setTimeout(() => res(fallback), ms)),
    ]);
  }

  // Detecta enlaces directos cuya firma ya expiro. En el catalogo los enlaces
  // usan s=<epoch>&e=<duracion>; otros CDN usan e=<epoch>. Margen de 60 s.
  isExpiredUrl(url) {
    try {
      const m = String(url || "").match(/\?([^#]*)/);
      if (!m) return false;
      const q = {};
      for (const part of m[1].split("&")) {
        const kv = part.split("=");
        if (!kv[0]) continue;
        const k = decodeURIComponent(kv[0]);
        q[k] = decodeURIComponent(kv.slice(1).join("=") || "");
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

  // Resuelve con el primer resultado valido de una lista de promesas.
  firstOk(tasks) {
    return new Promise((resolve) => {
      let pending = tasks.length;
      let done = false;
      if (!pending) return resolve(null);
      for (const t of tasks) {
        Promise.resolve(t)
          .then(
            (r) => {
              if (!done && r && r.r && this.okResult(r.r)) {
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
                new Promise((res) => setTimeout(() => res(""), PROBE_TIMEOUT_MS)),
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
