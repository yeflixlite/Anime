// ==MiruExtension==
// @name         Anime Premium
// @version      v0.3.0
// @author       YeaniFlix
// @lang         es
// @license      MIT
// @package      animepremium
// @type         bangumi
// @icon         https://animeav1.com/favicon.png
// @webSite      https://animeav1.com/
// @nsfw         false
// ==/MiruExtension==

// Anime Premium (https://animeav1.com/) - Anime en espanol (SUB / DUB).
//
//   Catalogo : /catalogo?page=<n>              -> payload SSR {results:[...], pagination}
//   Busqueda : /catalogo?search=<q>&page=<n>   -> mismo payload SSR
//   Detalle  : /media/<slug>                   -> payload SSR {media:{...episodes}}
//   Episodio : /media/<slug>/<num>             -> payload SSR {media, episode, embeds, downloads}
//   Embeds   : HLS (Zilla), UPNShare (Turbooro), Byse, MP4Upload, StreamWish, Voe.
//
// El payload SSR de SvelteKit viene como literal JS (con referencias sueltas
// como `category:a` o `void 0`), por eso se parsea con un lector tolerante en
// vez de JSON.parse o expresiones regulares sobre el HTML.
//
// Voe queda excluido: nunca se lista en X-Servers ni se intenta resolver.
//
// Prioridad de servidores:
//   1. Byse
//   2. HLS (Zilla)
//   3. UPNShare (TurboEmbed)
//   4. MP4Upload
//   5. StreamWish / vsembed
//   6. Otros

const SITE = "https://animeav1.com";
const SITE_URL = "https://animeav1.com/";
const CDN = "https://cdn.animeav1.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const BYSE_RE = /(byse|byselapuix|filemoon|filemooon|moonplayer|398fitus)/i;
const VOE_RE =
  /(voe\.sx|v-?o-?e\.|voe-video|derricknationtop|johnfullwonder|charlestoughrace|timmaybealready|richardquestionbuilding|nicolehappyoutside|rebeccapracticeloss|reitshof|ashleyhardat)/i;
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
const TURBO_ORIGIN = "https://turboembed.com";
const TURBO_HOSTS = [
  "s9.sunrisebridgegroup.space",
  "s9.silverstreamcreative.shop",
  "s9.redwooddigitalventures.shop",
];
const PROBE_TIMEOUT_MS = 4000;
const RESOLVE_TIMEOUT_MS = 15000;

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
    this._lastResolveError = "";
    this._sw = this._sw || {};
    this._byseKey = null;
    this._byseAttest = null;
  }

  // ------------------------------------------------ lector SSR (SvelteKit)
  svSkipWs(s, i) {
    while (i < s.length) {
      const c = s.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
    return i;
  }

  svString(s, i) {
    const q = s.charAt(i);
    let out = "";
    i++;
    while (i < s.length) {
      const ch = s.charAt(i++);
      if (ch === q) break;
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      if (i >= s.length) break;
      const e = s.charAt(i++);
      if (e === "n") out += "\n";
      else if (e === "r") out += "\r";
      else if (e === "t") out += "\t";
      else if (e === "b") out += "\b";
      else if (e === "f") out += "\f";
      else if (e === "v") out += "\v";
      else if (e === "0") out += "\0";
      else if (e === "x") {
        const n = parseInt(s.substr(i, 2), 16);
        out += String.fromCharCode(isNaN(n) ? 0 : n);
        i += 2;
      } else if (e === "u") {
        if (s.charAt(i) === "{") {
          const j = s.indexOf("}", i);
          if (j > i) {
            const cp = parseInt(s.slice(i + 1, j), 16);
            out += String.fromCodePoint(isNaN(cp) ? 0 : cp);
            i = j + 1;
          }
        } else {
          const cp = parseInt(s.substr(i, 4), 16);
          i += 4;
          out += String.fromCharCode(isNaN(cp) ? 0 : cp);
        }
      } else if (e === "\n") {
        // continuacion de linea
      } else {
        out += e;
      }
    }
    return { value: out, end: i };
  }

  svSkipBalanced(s, i, open, close) {
    let depth = 0;
    while (i < s.length) {
      const ch = s.charAt(i);
      if (ch === '"' || ch === "'" || ch === "`") {
        i = this.svString(s, i).end;
        continue;
      }
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return i + 1;
      }
      i++;
    }
    return i;
  }

  svExprEnd(s, i) {
    let depth = 0;
    while (i < s.length) {
      const ch = s.charAt(i);
      if (ch === '"' || ch === "'" || ch === "`") {
        i = this.svString(s, i).end;
        continue;
      }
      if (ch === "(" || ch === "[" || ch === "{") {
        depth++;
        i++;
        continue;
      }
      if (ch === ")" || ch === "]" || ch === "}") {
        if (depth === 0) return i;
        depth--;
        i++;
        continue;
      }
      if (ch === "," || ch === ";") {
        if (depth === 0) return i;
        i++;
        continue;
      }
      i++;
    }
    return i;
  }

  svNumber(s, i) {
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
    if (!m) return { value: 0, end: i };
    return { value: Number(m[0]), end: i + m[0].length };
  }

  svArray(s, i) {
    const out = [];
    i++;
    let guard = 0;
    while (i < s.length && guard++ < 500000) {
      i = this.svSkipWs(s, i);
      if (s.charAt(i) === "]") return { value: out, end: i + 1 };
      if (s.charAt(i) === ",") {
        i++;
        continue;
      }
      const r = this.svValue(s, i);
      if (r.end <= i) {
        i++;
        continue;
      }
      out.push(r.value);
      i = r.end;
      i = this.svSkipWs(s, i);
      if (s.charAt(i) === ",") {
        i++;
        continue;
      }
      if (s.charAt(i) === "]") return { value: out, end: i + 1 };
      const end = this.svExprEnd(s, i);
      if (end === i) i++;
      else i = end;
      if (s.charAt(i) === ",") i++;
    }
    return { value: out, end: i };
  }

  svObject(s, i) {
    const out = {};
    i++;
    let guard = 0;
    while (i < s.length && guard++ < 500000) {
      i = this.svSkipWs(s, i);
      const c0 = s.charAt(i);
      if (c0 === "}") return { value: out, end: i + 1 };
      if (c0 === ",") {
        i++;
        continue;
      }
      let key = null;
      if (c0 === '"' || c0 === "'" || c0 === "`") {
        const r = this.svString(s, i);
        key = r.value;
        i = r.end;
      } else if (c0 === "[") {
        i = this.svSkipBalanced(s, i, "[", "]");
      } else {
        const m = /^[A-Za-z0-9_$\-]+/.exec(s.slice(i));
        if (!m) {
          const end = this.svExprEnd(s, i);
          if (end === i) i++;
          else i = end;
          if (s.charAt(i) === ",") i++;
          continue;
        }
        key = m[0];
        i += m[0].length;
      }
      i = this.svSkipWs(s, i);
      if (s.charAt(i) !== ":") {
        const end = this.svExprEnd(s, i);
        if (end === i) i++;
        else i = end;
        if (s.charAt(i) === ",") i++;
        continue;
      }
      i++;
      const r = this.svValue(s, i);
      i = r.end;
      if (key !== null) out[key] = r.value;
      i = this.svSkipWs(s, i);
      if (s.charAt(i) === ",") {
        i++;
        continue;
      }
      if (s.charAt(i) === "}") return { value: out, end: i + 1 };
      const end = this.svExprEnd(s, i);
      if (end === i) i++;
      else i = end;
      if (s.charAt(i) === ",") i++;
    }
    return { value: out, end: i };
  }

  svValue(s, i) {
    i = this.svSkipWs(s, i);
    const ch = s.charAt(i);
    if (ch === "{") return this.svObject(s, i);
    if (ch === "[") return this.svArray(s, i);
    if (ch === '"' || ch === "'" || ch === "`") return this.svString(s, i);
    if (ch === "-" || ch === "+" || ch === "." || (ch >= "0" && ch <= "9"))
      return this.svNumber(s, i);
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(s.slice(i));
      const w = m[0];
      const j = i + w.length;
      if (w === "true") return { value: true, end: j };
      if (w === "false") return { value: false, end: j };
      if (w === "null") return { value: null, end: j };
      if (w === "undefined") return { value: undefined, end: j };
      if (w === "void") {
        const n = this.svSkipWs(s, j);
        const num = this.svNumber(s, n);
        return { value: undefined, end: num.end };
      }
      if (w === "function") {
        let k = this.svSkipWs(s, j);
        if (s.charAt(k) === "(") k = this.svSkipBalanced(s, k, "(", ")");
        k = this.svSkipWs(s, k);
        if (s.charAt(k) === "{") k = this.svSkipBalanced(s, k, "{", "}");
        k = this.svSkipWs(s, k);
        if (s.charAt(k) === "(") k = this.svSkipBalanced(s, k, "(", ")");
        return { value: undefined, end: k };
      }
      return { value: null, end: this.svExprEnd(s, j) };
    }
    return { value: null, end: this.svExprEnd(s, i) };
  }

  ssrData(html, marker, rootKey) {
    try {
      const src = String(html || "");
      const ks = src.indexOf("kit.start(");
      if (ks < 0) return null;
      let from = ks;
      for (let tries = 0; tries < 8; tries++) {
        const mi = src.indexOf(marker, from);
        if (mi < 0) return null;
        let start = src.lastIndexOf("data:{", mi);
        while (start >= ks) {
          try {
            const r = this.svValue(src, start + 5);
            const v = r && r.value;
            if (
              v &&
              typeof v === "object" &&
              (!rootKey ||
                Object.prototype.hasOwnProperty.call(v, rootKey))
            ) {
              return v;
            }
          } catch (_) {}
          const prev = src.lastIndexOf("data:{", start - 1);
          if (prev < ks) break;
          start = prev;
        }
        from = mi + marker.length;
      }
    } catch (_) {}
    return null;
  }

  // ------------------------------------------------------------------ listas
  itemFrom(r) {
    if (!r) return null;
    const slug = String(r.slug || "").trim();
    const title = this.clean(r.title || "");
    if (!slug || !title) return null;
    const id = r.id !== undefined && r.id !== null ? String(r.id) : "";
    return {
      title: title,
      url: SITE + "/media/" + slug,
      cover: id ? CDN + "/covers/" + encodeURIComponent(id) + ".jpg" : "",
      desc: this.clean(r.synopsis || ""),
    };
  }

  parseCatalog(html) {
    if (!html || typeof html !== "string") return [];
    const data = this.ssrData(html, "results:[", "results");
    const list = data && Array.isArray(data.results) ? data.results : [];
    const out = [];
    const seen = {};
    for (const r of list) {
      const it = this.itemFrom(r);
      if (!it || seen[it.url]) continue;
      seen[it.url] = 1;
      out.push(it);
    }
    return out;
  }

  async latest(page) {
    try {
      const p = Math.max(1, parseInt(page, 10) || 1);
      const html = await this.get(SITE + "/catalogo?page=" + p, SITE_URL);
      return this.parseCatalog(html);
    } catch (_) {
      return [];
    }
  }

  async search(kw, page) {
    try {
      const text = String(kw || "").trim();
      const p = Math.max(1, parseInt(page, 10) || 1);
      if (!text) return this.latest(p);
      const url =
        SITE +
        "/catalogo?search=" +
        encodeURIComponent(text) +
        "&page=" +
        p;
      const html = await this.get(url, SITE_URL);
      return this.parseCatalog(html);
    } catch (_) {
      return [];
    }
  }

  async createFilter() {
    return {};
  }

  // ------------------------------------------------------------------ detalle
  slugFromUrl(u) {
    const s = String(u || "").split("#")[0].split("?")[0];
    const m = s.match(/\/media\/([^\/]+)/i);
    if (m) {
      try {
        return decodeURIComponent(m[1]);
      } catch (_) {
        return m[1];
      }
    }
    const tail = s.replace(/\/+$/, "").split("/").pop() || "";
    return tail;
  }

  async detail(url) {
    const full = this.norm(String(url || "").trim()).split("#")[0];
    if (!full) throw new Error("URL vacia");
    const slug = this.slugFromUrl(full);
    let html = "";
    try {
      html = await this.get(full, SITE_URL);
    } catch (_) {
      html = "";
    }
    const data =
      html && typeof html === "string"
        ? this.ssrData(html, "media:{", "media")
        : null;
    const m = data && data.media;
    if (!m) {
      return {
        title: "Anime Premium",
        cover: "",
        desc: "No se pudo cargar el detalle.",
        episodes: [],
      };
    }
    const id = m.id !== undefined && m.id !== null ? String(m.id) : "";
    const title = this.clean(m.title || "Anime Premium");
    const out = {
      title: title,
      cover: id ? CDN + "/covers/" + encodeURIComponent(id) + ".jpg" : "",
      desc: this.clean(m.synopsis || ""),
      episodes: [],
    };
    const genres = [];
    if (Array.isArray(m.genres)) {
      for (const g of m.genres) {
        const name = this.clean((g && g.name) || "");
        if (name && genres.indexOf(name) === -1) genres.push(name);
      }
    }
    if (genres.length) out.genres = genres;
    const score = Number(m.score);
    if (!isNaN(score) && score > 0) out.rating = score;
    if (m.startDate) {
      const start = String(m.startDate);
      const y = parseInt(start.slice(0, 4), 10);
      if (y > 1900) out.year = y;
      if (/^\d{4}-\d{2}-\d{2}/.test(start)) out.releaseDate = start.slice(0, 10);
    }
    const catName = this.clean((m.category && m.category.name) || "");
    if (catName) out.kind = catName;
    const aka = m.aka && typeof m.aka === "object" ? m.aka : null;
    if (aka) {
      let orig = aka["ja-jp"] || aka.ja || aka.jp || "";
      if (!orig) {
        for (const k of Object.keys(aka)) {
          if (aka[k]) {
            orig = aka[k];
            break;
          }
        }
      }
      if (orig) out.originalTitle = this.clean(String(orig));
    }
    const eps = [];
    const seen = {};
    const list = Array.isArray(m.episodes) ? m.episodes.slice() : [];
    list.sort((a, b) => {
      const na = Number(a && a.number);
      const nb = Number(b && b.number);
      return (isNaN(na) ? 0 : na) - (isNaN(nb) ? 0 : nb);
    });
    const base = SITE + "/media/" + (m.slug || slug);
    for (const ep of list) {
      if (!ep || ep.number === undefined || ep.number === null) continue;
      const num = String(ep.number).replace(/^0+(?=\d)/, "").trim();
      if (!num) continue;
      const eurl = base + "/" + encodeURIComponent(num);
      if (seen[eurl]) continue;
      seen[eurl] = 1;
      eps.push({ name: "Episodio " + num, url: eurl });
    }
    if (eps.length) out.episodes = [{ title: "Episodios", urls: eps }];
    return out;
  }

  // ------------------------------------------------------------------ watch
  isDirectUrl(u) {
    const s = String(u || "");
    return /\.m3u8(\?|#|$)/i.test(s) || /\.mp4(\?|#|$)/i.test(s);
  }

  directResult(u, referer) {
    const isHls = /\.m3u8(\?|#|$)/i.test(u);
    return {
      type: isHls ? "hls" : "mp4",
      url: u,
      headers: { "User-Agent": UA, "Referer": referer || SITE_URL },
      subtitles: [],
    };
  }

  isEmbedUrl(u) {
    const s = String(u || "");
    const m = s.match(/^https?:\/\/([^\/?#]+)([^?#]*)/i);
    if (!m) return false;
    const host = m[1].toLowerCase();
    const path = m[2] || "";
    if (host === "animeav1.com" || host.endsWith(".animeav1.com")) {
      return !/^\/media\//i.test(path);
    }
    return true;
  }

  isVoe(name, url) {
    const n = String(name || "").toLowerCase();
    const u = String(url || "").toLowerCase();
    if (n === "voe" || n.indexOf("voe") !== -1) return true;
    const host = ((u.match(/^https?:\/\/([^\/?#]+)/i) || [])[1] || "")
      .toLowerCase();
    if (
      host === "voe.sx" ||
      host.endsWith(".voe.sx") ||
      host.indexOf("voe-video") !== -1
    ) {
      return true;
    }
    return VOE_RE.test(u);
  }

  variantLabel(v) {
    const s = String(v || "").trim();
    if (!s) return "SUB";
    return s;
  }

  priorityOf(name, url) {
    const n = String(name || "").toLowerCase();
    const u = String(url || "").toLowerCase();
    if (n.indexOf("byse") !== -1 || BYSE_RE.test(u)) return 0;
    if (n.indexOf("hls") !== -1 || /zilla-networks\.com/.test(u)) return 1;
    if (n.indexOf("upnshare") !== -1 || /uns\.bio|turboembed\.com|turbovio\.com/.test(u))
      return 2;
    if (n.indexOf("mp4upload") !== -1 || /mp4upload\.com/.test(u)) return 3;
    if (
      n.indexOf("streamwish") !== -1 ||
      n.indexOf("vsembed") !== -1 ||
      /streamwish|streamwish|hgcloud|hglink|streamhg|awish|vsembed|playnixes|hglamioz|medixiru|hanerix|audinifer|vibuxer|hgplaycdn|niramirus/.test(
        u
      )
    )
      return 4;
    return 5;
  }

  async watch(url) {
    this._lastResolveError = "";
    const raw = this.norm(String(url || "").trim());
    if (!raw) return this.err("URL vacia");
    const hashIdx = raw.indexOf("#");
    const frag = hashIdx >= 0 ? raw.slice(hashIdx + 1) : "";
    // Solo se quita el fragmento cuando es un selector de idioma (#lang=...).
    // Los embeds de UPNShare usan el hash como id (uns.bio/#3zq51b).
    const base =
      frag && /(?:^|&)lang=/i.test(frag) ? raw.slice(0, hashIdx) : raw;
    const wantLang = (frag.match(/(?:^|&)lang=([^&]+)/i) || [])[1] || "";

    if (this.isDirectUrl(base)) {
      return this.directResult(base, SITE_URL);
    }

    if (this.isEmbedUrl(base)) {
      const r = await this.limit(
        this.resolveEmbed(base, SITE_URL),
        RESOLVE_TIMEOUT_MS,
        null
      );
      if (this.ok(r)) {
        if (!r.subtitles) r.subtitles = [];
        return r;
      }
      return this.err(this._lastResolveError || "Servidor no resoluble");
    }

    let html = "";
    try {
      html = await this.get(base, SITE_URL);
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
          "X-Language": this.variantLabel(s.variant || data.selectedVariant),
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

  episodeData(html, pageUrl, wantLang) {
    const data = this.ssrData(html, "media:{", "media") || {};
    const ep = data.episode || {};
    const embeds =
      data.embeds && typeof data.embeds === "object" ? data.embeds : {};
    const variants = [];
    for (const k of Object.keys(embeds)) {
      if (Array.isArray(embeds[k]) && embeds[k].length) variants.push(k);
    }
    const rank = (x) => (x === "SUB" ? 0 : x === "DUB" ? 1 : 2);
    variants.sort((a, b) => rank(a) - rank(b) || String(a).localeCompare(String(b)));

    let selected = "";
    if (wantLang) {
      const w = String(wantLang).toLowerCase();
      const found = variants.find((v) => {
        const l = String(v).toLowerCase();
        if (
          w.indexOf("dub") !== -1 ||
          w.indexOf("latino") !== -1 ||
          w.indexOf("castellano") !== -1
        )
          return l === "dub";
        if (w.indexOf("sub") !== -1 || w.indexOf("japon") !== -1)
          return l === "sub";
        return l === w;
      });
      if (found) selected = found;
    }
    if (!selected) {
      selected =
        variants.indexOf("SUB") !== -1 ? "SUB" : variants[0] || "SUB";
    }
    const multi = variants.length > 1;
    const out = [];
    const seen = {};
    const add = (variant, item) => {
      if (!item) return;
      const server = String(item.server || "").trim() || "Servidor";
      let embed = this.fix(item.url || "");
      if (!embed) return;
      if (!/^https?:\/\//i.test(embed)) {
        if (embed.indexOf("//") === 0) embed = "https:" + embed;
        else return;
      }
      if (this.isVoe(server, embed)) return;
      const pri = this.priorityOf(server, embed);
      const key = variant + "|" + server + "|" + embed;
      if (seen[key]) return;
      seen[key] = 1;
      const baseLabel = server;
      const label = multi ? baseLabel + " (" + variant + ")" : baseLabel;
      out.push({
        name: baseLabel,
        variant: variant,
        embed: embed,
        priority: pri,
        isSelected: variant === selected,
        baseLabel: label,
      });
    };
    for (const v of variants) {
      const arr = embeds[v];
      if (!Array.isArray(arr)) continue;
      for (const item of arr) add(v, item);
    }

    out.sort((a, b) => {
      const as = a.isSelected ? 0 : 1;
      const bs = b.isSelected ? 0 : 1;
      return as - bs || a.priority - b.priority;
    });

    const used = {};
    const counters = {};
    for (const s of out) {
      let label = s.baseLabel;
      if (used[label]) {
        let n = (counters[s.baseLabel] || 1) + 1;
        while (used[s.baseLabel + " #" + n]) n++;
        counters[s.baseLabel] = n;
        label = s.baseLabel + " #" + n;
      }
      used[label] = 1;
      s.label = label;
    }

    return {
      servers: out,
      language: this.variantLabel(selected),
      selectedVariant: selected,
      variants: variants,
      episode: ep,
      media: data.media || null,
      pageUrl: pageUrl,
    };
  }

  async resolveServer(srv, referer) {
    const url = this.fix((srv && srv.embed) || "");
    const name = String((srv && srv.name) || "").toLowerCase();
    if (!url) return null;
    if (this.isVoe(name, url)) {
      this._lastResolveError = "Voe no esta disponible.";
      return null;
    }
    if (name.indexOf("byse") !== -1 || BYSE_RE.test(url)) {
      return await this.byse(url);
    }
    if (/zilla-networks\.com/i.test(url)) {
      return await this.zilla(url);
    }
    if (/uns\.bio/i.test(url) || name.indexOf("upnshare") !== -1) {
      return await this.upnshare(url);
    }
    if (/mp4upload/i.test(url) || name.indexOf("mp4upload") !== -1) {
      return await this.mp4upload(url);
    }
    if (
      name.indexOf("streamwish") !== -1 ||
      name.indexOf("vsembed") !== -1 ||
      /streamwish|vsembed|hgcloud|hglink|streamhg|awish|playnixes|hglamioz|medixiru|hanerix|audinifer|vibuxer|hgplaycdn|niramirus/i.test(
        url
      )
    ) {
      return await this.streamwish(url);
    }
    return await this.resolveEmbed(url, referer);
  }

  async resolveEmbed(embed, referer) {
    try {
      const src = this.fix(embed);
      if (!src) return null;
      if (this.isVoe("", src)) {
        this._lastResolveError = "Voe no esta disponible.";
        return null;
      }
      if (/\.m3u8(\?|#|$)/i.test(src)) {
        return {
          type: "hls",
          url: src,
          headers: { Referer: referer || SITE_URL, "User-Agent": UA },
          subtitles: [],
        };
      }
      if (/\.mp4(\?|#|$)/i.test(src)) {
        return {
          type: "mp4",
          url: src,
          headers: { Referer: referer || SITE_URL, "User-Agent": UA },
          subtitles: [],
        };
      }
      if (/zilla-networks\.com/i.test(src)) {
        const r = await this.zilla(src);
        if (this.ok(r)) return r;
      }
      if (/uns\.bio/i.test(src)) {
        const r = await this.upnshare(src);
        if (this.ok(r)) return r;
      }
      if (/mp4upload\.com/i.test(src)) {
        const r = await this.mp4upload(src);
        if (this.ok(r)) return r;
      }
      if (/turbovio\.com|turboembed\.com/i.test(src)) {
        const r = await this.turboEmbed(src);
        if (this.ok(r)) return r;
      }
      if (/vsembed|streamwish|hgcloud|hglink|streamhg|awish|playnixes|hglamioz|medixiru|hanerix|audinifer|vibuxer|hgplaycdn|niramirus/i.test(src)) {
        const r = await this.streamwish(src);
        if (this.ok(r)) return r;
      }
      if (BYSE_RE.test(src)) {
        const r = await this.byse(src);
        if (this.ok(r)) return r;
      }
      let html = "";
      try {
        html = await this.request("", {
          headers: {
            "Miru-Url": src,
            Referer: referer || SITE_URL,
            "User-Agent": UA,
          },
        });
      } catch (_) {
        html = "";
      }
      if (typeof html !== "string" || !html) return null;
      return this.findStream(html, src);
    } catch (_) {
      return null;
    }
  }

  // ---- Zilla (HLS) -------------------------------------------------------
  async zilla(embed) {
    try {
      const src = this.fix(embed);
      const m =
        src.match(/zilla-networks\.com\/play\/([A-Za-z0-9]+)/i) ||
        src.match(/\/play\/([A-Za-z0-9]{8,})/i);
      if (!m) {
        this._lastResolveError = "Zilla: enlace invalido.";
        return null;
      }
      const url = "https://player.zilla-networks.com/m3u8/" + m[1];
      const out = {
        type: "hls",
        url: url,
        headers: {
          "User-Agent": UA,
          "Referer": "https://player.zilla-networks.com/",
          "Origin": "https://player.zilla-networks.com",
          "Sec-Fetch-Site": "same-origin",
        },
        subtitles: [],
      };
      if (!(await this.probe(out))) {
        this._lastResolveError = "El m3u8 de Zilla no respondio.";
        return null;
      }
      return out;
    } catch (_) {
      return null;
    }
  }

  // ---- UPNShare -> TurboEmbed -------------------------------------------
  async upnshare(embed) {
    try {
      const src = this.fix(embed);
      const origin = "https://animeav1.uns.bio";
      let id = "";
      const hm = src.match(/#([A-Za-z0-9_-]{3,})/);
      if (hm) id = hm[1];
      if (!id) {
        const qm = src.match(/[?&](?:file1|id|v|code)=([^&#]+)/i);
        if (qm) id = decodeURIComponent(qm[1]);
      }
      if (!id) {
        const path = src.split("#")[0].split("?")[0].replace(/\/+$/, "");
        const tail = path.slice(path.lastIndexOf("/") + 1);
        if (/^[A-Za-z0-9_-]{3,}$/.test(tail)) id = tail;
      }
      if (!id) {
        this._lastResolveError = "UPNShare: enlace invalido.";
        return null;
      }
      let info = null;
      try {
        info = await this.jsonGet(
          origin +
            "/api/public/resolve?file1=" +
            encodeURIComponent(id) +
            "&host=animeav1.uns.bio",
          {
            "Referer": origin + "/",
            "X-Forwarded-Host": "animeav1.uns.bio",
            "User-Agent": UA,
            "Accept": "application/json, text/plain, */*",
          }
        );
      } catch (_) {
        info = null;
      }
      const target = info && info.url ? this.fix(info.url) : "";
      if (!target) {
        this._lastResolveError = "UPNShare no devolvio el reproductor.";
        return null;
      }
      if (/turboembed\.com|turbovio\.com/i.test(target)) {
        const r = await this.turboEmbed(target);
        if (this.ok(r)) return r;
      }
      const r2 = await this.resolveEmbed(target, origin + "/");
      if (this.ok(r2)) return r2;
      return null;
    } catch (_) {
      return null;
    }
  }

  async turboEmbed(embed) {
    try {
      const src = this.fix(embed);
      let slug = "";
      let sm = src.match(/\/e\/([A-Za-z0-9_-]+)/i);
      if (!sm) sm = src.match(/\/embed\/([A-Za-z0-9_-]+)/i);
      if (!sm) sm = src.match(/\/download\/([A-Za-z0-9_-]+)/i);
      if (sm) slug = sm[1];
      if (!slug && /^[A-Za-z0-9_-]{2,}$/.test(src)) slug = src;
      if (!slug) {
        const cleanPath = src.split("#")[0].split("?")[0].replace(/\/+$/, "");
        const tail = cleanPath.slice(cleanPath.lastIndexOf("/") + 1);
        if (/^[A-Za-z0-9_-]{2,}$/.test(tail)) slug = tail;
      }
      if (!slug) {
        this._lastResolveError = "TurboEmbed: enlace invalido.";
        return null;
      }
      const origin = TURBO_ORIGIN;
      const page = origin + "/" + slug;
      const api = {
        "User-Agent": UA,
        "Referer": page,
        "Origin": origin,
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
      };
      let info = null;
      try {
        info = await this.jsonGet(
          origin + "/api/stream?s=" + encodeURIComponent(slug) + "&ld=1",
          api
        );
      } catch (_) {
        info = null;
      }
      const d = info && (info.data || info);
      let a = "";
      let b = "";
      if (d && typeof d === "object") {
        const poster = String(
          d.poster || (d.slide && (d.slide.sprite || d.slide.url)) || ""
        );
        const pm = poster.match(/\/img\/([A-Za-z0-9]+)\/([A-Za-z0-9]+)\//);
        if (pm) {
          a = pm[1];
          b = pm[2];
        }
      }
      if (a && b) {
        for (const host of TURBO_HOSTS) {
          const url = "https://" + host + "/" + a + "/play/" + b + "/master.txt";
          let body = "";
          try {
            body = await this.request("", {
              headers: {
                "Miru-Url": url,
                "Referer": origin + "/",
                "Origin": origin,
                "User-Agent": UA,
                "Accept": "*/*",
              },
            });
          } catch (_) {
            body = "";
          }
          if (typeof body === "string" && body.indexOf("#EXTM3U") !== -1) {
            return {
              type: "hls",
              url: url,
              headers: { "Referer": origin + "/", "User-Agent": UA },
              subtitles: [],
            };
          }
        }
      }
      return await this.turboDownload(slug, api);
    } catch (_) {
      return null;
    }
  }

  sleep(ms) {
    return new Promise((res) => {
      if (typeof setTimeout !== "function") {
        res();
        return;
      }
      setTimeout(res, ms);
    });
  }

  async turboDownload(slug, api) {
    try {
      const origin = TURBO_ORIGIN;
      const dlHeaders = Object.assign({}, api, {
        "Referer": origin + "/download/" + slug,
      });
      const tiers = await this.jsonGet(
        origin + "/api/download/tiers?s=" + encodeURIComponent(slug),
        dlHeaders
      );
      const td = tiers && (tiers.data || tiers);
      const list = td && Array.isArray(td.tiers) ? td.tiers : [];
      if (!list.length) {
        this._lastResolveError = "TurboEmbed no tiene descargas.";
        return null;
      }
      let pick = null;
      for (const t of list) {
        if (!t || !t.file) continue;
        if (!pick) {
          pick = t;
          continue;
        }
        const h = Number(t.height) || 0;
        const ph = Number(pick.height) || 0;
        if (h > ph) pick = t;
      }
      if (!pick) return null;
      const jsonHeaders = Object.assign({}, dlHeaders, {
        "Content-Type": "application/json",
      });
      const ticketRes = await this.jsonPost(
        origin + "/api/download/ticket",
        jsonHeaders,
        JSON.stringify({ s: slug, t: String(pick.file) })
      );
      const tk = ticketRes && (ticketRes.data || ticketRes);
      const ticket = tk && tk.ticket;
      if (!ticket) {
        this._lastResolveError = "TurboEmbed no entrego ticket.";
        return null;
      }
      let waitMs = Number(tk.wait_ms);
      if (!(waitMs > 0)) waitMs = 5000;
      waitMs = Math.min(Math.max(waitMs + 450, 1500), 8500);
      await this.sleep(waitMs);
      let link = "";
      for (let attempt = 0; attempt < 2 && !link; attempt++) {
        try {
          const lk = await this.jsonPost(
            origin + "/api/download/link",
            jsonHeaders,
            JSON.stringify({ ticket: ticket })
          );
          const ld = lk && (lk.data || lk);
          if (ld && ld.url) link = this.fix(ld.url);
        } catch (_) {
          link = "";
        }
        if (!link && attempt === 0) await this.sleep(1200);
      }
      if (!link) {
        this._lastResolveError = "TurboEmbed no entrego el enlace.";
        return null;
      }
      return {
        type: "mp4",
        url: link,
        headers: { "Referer": origin + "/download/" + slug, "User-Agent": UA },
        subtitles: [],
      };
    } catch (_) {
      return null;
    }
  }

  // ---- MP4Upload ---------------------------------------------------------
  async mp4upload(embed) {
    try {
      const src = this.fix(embed);
      let html = "";
      try {
        html = await this.request("", {
          headers: {
            "Miru-Url": src,
            "Referer": SITE_URL,
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
            "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
          },
        });
      } catch (_) {
        html = "";
      }
      if (typeof html !== "string" || !html) {
        this._lastResolveError = "MP4Upload no respondio.";
        return null;
      }
      let m = html.match(/<video[^>]+src=["']([^"']+)["']/i);
      if (!m) m = html.match(/src\s*:\s*["'](https?:[^"']+\.mp4[^"']*)["']/i);
      if (!m) m = html.match(/["'](https?:\/\/[^"'\\\s]+\.mp4[^"'\\\s]*)["']/i);
      if (!m) {
        const un = this.findStream(html, src);
        if (un && un.type === "mp4") return un;
        this._lastResolveError = "MP4Upload no expuso el video.";
        return null;
      }
      let url = this.fix(m[1]);
      if (!/^https?:\/\//i.test(url)) {
        if (url.indexOf("//") === 0) url = "https:" + url;
        else return null;
      }
      return {
        type: "mp4",
        url: url,
        headers: { "Referer": src, "User-Agent": UA },
        subtitles: [],
      };
    } catch (_) {
      return null;
    }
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
