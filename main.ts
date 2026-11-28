// png-squeeze-01 v4: lossless PNG re-encoder.
//
// v4 = v3 + ONE variable: the filter-ranking proxy. Form selection is unchanged
// (level-6 rank + chunk overhead, validated across v1-v3). Filter selection inside
// the winning form now ranks by a level-4 deflate with the Z_FILTERED strategy
// instead of the level-6 default-strategy rank.
//
// Why: the level-6 rank misranks the filter choice on the practice set. On i002 it
// picks fixed filter 0 while the Viterbi stream is 345 bytes smaller under the full
// pipeline; on i006 it picks the Viterbi stream while 'pairs' is 467 bytes smaller.
// The 1-iteration optimal-parse proxy the v3 report suggested as the v4 lead was
// measured and REJECTED: it is wrong on i006 (picks viterbi over pairs) and costs
// ~2.5 s per candidate, ~45 s for the set - far past the 60 s wall. The
// level-4/filtered rank picks the true winner on all 8 practice instances
// (i002 viterbi, i006 pairs) at ~15 ms per stream, ~1 s for the whole set.
// Measured practice total: 528,053 bytes vs v3's 528,865 (-812).
//
// The level-4/filtered rank is used ONLY for the filter choice inside the winning
// form, never for form selection: applied to form selection it flips the palette
// order on i001 (+2 B) and i005 (+544 B) to worse forms, wasting two thirds of the
// gain. The custom optimal-parse / lazy-match DEFLATE engine, dynamic block
// splitting and Viterbi strip filter are unchanged from v3.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants, deflateSync, inflateSync } from 'node:zlib';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------- CRC-32 ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(bytes, start = 0, end = bytes.length) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// ---------- PNG writing ----------
const SIG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
function pngOf(chunks) {
  let size = SIG.length;
  for (const [, d] of chunks) size += 12 + d.length;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out.set(SIG, 0);
  let at = SIG.length;
  for (const [type, data] of chunks) {
    v.setUint32(at, data.length);
    out[at + 4] = type.charCodeAt(0);
    out[at + 5] = type.charCodeAt(1);
    out[at + 6] = type.charCodeAt(2);
    out[at + 7] = type.charCodeAt(3);
    out.set(data, at + 8);
    v.setUint32(at + 8 + data.length, crc32(out, at + 4, at + 8 + data.length));
    at += 12 + data.length;
  }
  return out;
}
function ihdrOf(width, height, colourType) {
  const d = new Uint8Array(13);
  const v = new DataView(d.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  d[8] = 8;
  d[9] = colourType;
  return d;
}

// ---------- PNG decoding ----------
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = p > a ? p - a : a - p;
  const pb = p > b ? p - b : b - p;
  const pc = p > c ? p - c : c - p;
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  let header = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (at < bytes.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const data = bytes.subarray(at + 8, at + 8 + len);
    at += 12 + len;
    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, 13);
      header = { width: dv.getUint32(0), height: dv.getUint32(4), colourType: data[9] };
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  const { width, height, colourType } = header;
  const bpp = CHANNELS[colourType];
  const stride = width * bpp;
  const raw = inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat));
  const samples = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const o = y * stride;
    const p = o - stride;
    if (ft === 0) samples.set(raw.subarray(src, src + stride), o);
    else if (ft === 1) {
      for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (i >= bpp ? samples[o + i - bpp] : 0);
    } else if (ft === 2) {
      for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (y > 0 ? samples[p + i] : 0);
    } else if (ft === 3) {
      for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (((i >= bpp ? samples[o + i - bpp] : 0) + (y > 0 ? samples[p + i] : 0)) >> 1);
    } else {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? samples[o + i - bpp] : 0;
        const b = y > 0 ? samples[p + i] : 0;
        const c = y > 0 && i >= bpp ? samples[p + i - bpp] : 0;
        samples[o + i] = raw[src + i] + paeth(a, b, c);
      }
    }
  }
  const n = width * height;
  const rgba = new Uint8Array(n * 4);
  if (colourType === 6) rgba.set(samples);
  else if (colourType === 2) {
    const key = trns === null ? -1 : (trns[1] << 16) | (trns[3] << 8) | trns[5];
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 3, d += 4) {
      rgba[d] = samples[s];
      rgba[d + 1] = samples[s + 1];
      rgba[d + 2] = samples[s + 2];
      rgba[d + 3] = ((samples[s] << 16) | (samples[s + 1] << 8) | samples[s + 2]) === key ? 0 : 255;
    }
  } else if (colourType === 0) {
    const key = trns === null ? -1 : trns[1];
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const g = samples[i];
      rgba[d] = rgba[d + 1] = rgba[d + 2] = g;
      rgba[d + 3] = g === key ? 0 : 255;
    }
  } else if (colourType === 4) {
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 2, d += 4) {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = samples[s];
      rgba[d + 3] = samples[s + 1];
    }
  } else {
    const entries = palette.length / 3;
    const lut = new Uint8Array(entries * 4);
    for (let e = 0; e < entries; e++) {
      lut[e * 4] = palette[e * 3];
      lut[e * 4 + 1] = palette[e * 3 + 1];
      lut[e * 4 + 2] = palette[e * 3 + 2];
      lut[e * 4 + 3] = trns !== null && e < trns.length ? trns[e] : 255;
    }
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const e = samples[i];
      rgba[d] = lut[e * 4];
      rgba[d + 1] = lut[e * 4 + 1];
      rgba[d + 2] = lut[e * 4 + 2];
      rgba[d + 3] = lut[e * 4 + 3];
    }
  }
  return { width, height, rgba };
}

// ---------- analysis ----------
function analyse(rgba) {
  const n = rgba.length >>> 2;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  let opaque = true;
  let grey = true;
  const counts = new Map();
  let many = false;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (!many) {
      const c = u32[i];
      const k = counts.get(c);
      if (k === undefined) {
        if (counts.size === 256) many = true;
        else counts.set(c, 1);
      } else counts.set(c, k + 1);
    }
  }
  const colours = many
    ? null
    : [...counts.keys()].map((c) => {
        const b = new Uint8Array(Uint32Array.of(c).buffer);
        return { rgba: [b[0], b[1], b[2], b[3]], word: c, count: counts.get(c) };
      });
  return { opaque, grey, colours };
}
function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return null;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v;
    else if (key !== v) return null;
  }
  if (key === -1) return null;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return null;
  }
  return key;
}
function samplesOf(rgba, ct) {
  const n = rgba.length >>> 2;
  if (ct === 6) return rgba;
  const ch = ct === 0 ? 1 : ct === 4 ? 2 : 3;
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    if (ct === 0) out[s] = rgba[d];
    else if (ct === 4) {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 3];
    } else {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 1];
      out[s + 2] = rgba[d + 2];
    }
  }
  return out;
}
// Palette entry orders: by count (frequent first), by luminance (smooth gradients), and by first
// appearance scanning rows (spatially adjacent colours get adjacent indices). Transparent entries
// always come first so the tRNS chunk stays short.
function paletteEntries(colours, order, rgba) {
  const lum = (c) => 299 * c.rgba[0] + 587 * c.rgba[1] + 114 * c.rgba[2];
  let first = null;
  if (order === 'first') {
    first = new Map();
    const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length >>> 2);
    for (let i = 0; i < u32.length; i++) if (!first.has(u32[i])) first.set(u32[i], first.size);
  }
  return [...colours].sort((x, y) => {
    const ta = x.rgba[3] === 255 ? 1 : 0;
    const tb = y.rgba[3] === 255 ? 1 : 0;
    if (ta !== tb) return ta - tb;
    if (ta === 0 && x.rgba[3] !== y.rgba[3]) return x.rgba[3] - y.rgba[3];
    if (order === 'luminance') return lum(x) - lum(y) || x.word - y.word;
    if (order === 'first') return first.get(x.word) - first.get(y.word);
    return y.count - x.count || x.word - y.word;
  });
}
function paletteForm(rgba, colours, order) {
  const entries = paletteEntries(colours, order, rgba);
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  let transparent = 0;
  entries.forEach((c, i) => {
    plte[i * 3] = c.rgba[0];
    plte[i * 3 + 1] = c.rgba[1];
    plte[i * 3 + 2] = c.rgba[2];
    if (c.rgba[3] !== 255) transparent = i + 1;
  });
  const trns = transparent === 0 ? null : Uint8Array.from(entries.slice(0, transparent), (c) => c.rgba[3]);
  const n = rgba.length >>> 2;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) indices[i] = index.get(u32[i]);
  return { plte, trns, indices };
}

// ---------- filters ----------
function filterRow(type, cur, prev, bpp, out) {
  const n = cur.length;
  if (type === 0) out.set(cur);
  else if (type === 1) {
    for (let i = 0; i < n; i++) out[i] = cur[i] - (i >= bpp ? cur[i - bpp] : 0);
  } else if (type === 2) {
    for (let i = 0; i < n; i++) out[i] = cur[i] - (prev === null ? 0 : prev[i]);
  } else if (type === 3) {
    for (let i = 0; i < n; i++) out[i] = cur[i] - (((i >= bpp ? cur[i - bpp] : 0) + (prev === null ? 0 : prev[i])) >> 1);
  } else {
    for (let i = 0; i < n; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev === null ? 0 : prev[i];
      const c = prev !== null && i >= bpp ? prev[i - bpp] : 0;
      out[i] = cur[i] - paeth(a, b, c);
    }
  }
}
function signedSum(row) {
  let s = 0;
  for (let i = 0; i < row.length; i++) {
    const v = row[i];
    s += v < 128 ? v : 256 - v;
  }
  return s;
}
function pairsOf(row, seen, stamp) {
  let n = 0;
  for (let i = 1; i < row.length; i++) {
    const pair = (row[i - 1] << 8) | row[i];
    if (seen[pair] !== stamp) {
      seen[pair] = stamp;
      n++;
    }
  }
  return n;
}
// Viterbi strip filter (v3): per-row greedy deflate-cost choice (as 'brute') plus a
// 1-row lookahead on close calls. When the best and second-best greedy costs are
// within VIT_THRESHOLD bytes, the top-2 x top-2 filter pairs on (row y, row y+1) are
// evaluated jointly (both rows deflated together with the same 32 KiB context) and the
// first filter of the best pair is committed; row y+1 is re-decided next iteration
// (receding horizon). Returns the filtered stream in `raw`.
const VIT_THRESHOLD = 3;
function filteredViterbi(samples, width, height, bpp, raw) {
  const stride = width * bpp;
  const trial = Array.from({ length: 5 }, (_, t) => {
    const row = new Uint8Array(stride + 1);
    row[0] = t;
    return row;
  });
  const nextTrial = Array.from({ length: 5 }, (_, t) => {
    const row = new Uint8Array(stride + 1);
    row[0] = t;
    return row;
  });
  const joint = new Uint8Array(2 * (stride + 1));
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const at = y * (stride + 1);
    const before = raw.subarray(Math.max(0, at - BRUTE_CONTEXT), at);
    const opts =
      before.length === 0
        ? { level: BRUTE_LEVEL, memLevel: 9 }
        : { level: BRUTE_LEVEL, memLevel: 9, dictionary: before };
    const costs = new Float64Array(5);
    for (let t = 0; t < 5; t++) {
      filterRow(t, cur, prev, bpp, trial[t].subarray(1));
      costs[t] = deflateSync(trial[t], opts).length;
    }
    const order = [0, 1, 2, 3, 4].sort((a, b) => costs[a] - costs[b]);
    let type = order[0];
    if (y + 1 < height && costs[order[1]] - costs[order[0]] <= VIT_THRESHOLD) {
      const cur2 = samples.subarray((y + 1) * stride, (y + 2) * stride);
      for (let t = 0; t < 5; t++) filterRow(t, cur2, cur, bpp, nextTrial[t].subarray(1));
      const f1 = order[0];
      const f2 = order[1];
      let bestPair = f1;
      let bestJoint = Infinity;
      for (const f of [f1, f2])
        for (const g of [f1, f2]) {
          joint.set(trial[f], 0);
          joint.set(nextTrial[g], stride + 1);
          const c = deflateSync(joint, opts).length;
          if (c < bestJoint) {
            bestJoint = c;
            bestPair = f;
          }
        }
      type = bestPair;
    }
    raw.set(trial[type], at);
  }
  return raw;
}
const BRUTE_CONTEXT = 32768;
const BRUTE_LEVEL = 4;
// Filter `samples` into `raw` by `choice`: a fixed type, 'minsum', 'pairs', 'brute' (each row the
// filter whose single-row deflate at BRUTE_LEVEL, with the preceding BRUTE_CONTEXT bytes as the
// dictionary, is smallest), or 'viterbi' (brute plus a 1-row lookahead on close calls).
function filtered(samples, width, height, bpp, choice, raw) {
  if (choice === 'viterbi') return filteredViterbi(samples, width, height, bpp, raw);
  const stride = width * bpp;
  const trial = Array.from({ length: 5 }, (_, t) => {
    const row = new Uint8Array(stride + 1);
    row[0] = t;
    return row;
  });
  const seen = new Uint32Array(65536);
  let stamp = 0;
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const at = y * (stride + 1);
    if (typeof choice === 'number') {
      raw[at] = choice;
      filterRow(choice, cur, prev, bpp, raw.subarray(at + 1, at + 1 + stride));
      continue;
    }
    const before = raw.subarray(Math.max(0, at - BRUTE_CONTEXT), at);
    let type = 0;
    let best = Infinity;
    for (let t = 0; t < 5; t++) {
      filterRow(t, cur, prev, bpp, trial[t].subarray(1));
      let cost;
      if (choice === 'minsum') cost = signedSum(trial[t].subarray(1));
      else if (choice === 'pairs') cost = pairsOf(trial[t].subarray(1), seen, ++stamp);
      else
        cost = deflateSync(trial[t], before.length === 0 ? { level: BRUTE_LEVEL, memLevel: 9 } : { level: BRUTE_LEVEL, memLevel: 9, dictionary: before }).length;
      if (cost < best) {
        best = cost;
        type = t;
      }
    }
    raw.set(trial[type], at);
  }
  return raw;
}

// ---------- forms ----------
function formsOf(rgba) {
  const { opaque, grey, colours } = analyse(rgba);
  const forms = [];
  if (colours !== null) {
    for (const [order, filters] of [
      ['count', [0]],
      ['luminance', [0, 'viterbi']],
      ['first', [0]],
    ]) {
      const p = paletteForm(rgba, colours, order);
      forms.push({ colourType: 3, bpp: 1, samples: p.indices, plte: p.plte, trns: p.trns, filters });
    }
    if (!grey) return forms;
  }
  const key = opaque ? null : transparentKey(rgba, grey);
  let ct;
  let trns = null;
  if (grey) {
    ct = opaque || key !== null ? 0 : 4;
    if (key !== null) trns = Uint8Array.of(0, key);
  } else {
    ct = opaque || key !== null ? 2 : 6;
    if (key !== null) trns = Uint8Array.of(0, key >>> 16, 0, (key >>> 8) & 0xff, 0, key & 0xff);
  }
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  forms.push({ colourType: ct, bpp, samples: samplesOf(rgba, ct), plte: null, trns, filters: [0, 1, 2, 3, 4, 'minsum', 'pairs', 'viterbi'] });
  return forms;
}

const chunkBytes = (form) => (form.plte === null ? 0 : 12 + form.plte.length) + (form.trns === null ? 0 : 12 + form.trns.length);
// The level-6 setting every FORM is ranked by (best filter's rank + chunk overhead),
// and the level-9 variants tried on a winner. v4 adds RANK_FILTER below for the
// filter choice inside the winning form.
const RANK = Object.freeze({ level: 6, memLevel: 8, strategy: constants.Z_DEFAULT_STRATEGY });
// v4: the filter-ranking proxy. Level 4 with Z_FILTERED ranks filtered PNG rows the
// way the full custom pipeline does: on the practice set it picks the true winner on
// all 8 instances, where the level-6 rank picks fixed-0 on i002 and viterbi on i006.
// (Level 9, level 6/filtered, level 1 and the 1-iteration optimal-parse proxy were
// all measured and fail on at least one instance; level 4/filtered is the only
// 8/8 proxy, at ~15 ms per stream.)
const RANK_FILTER = Object.freeze({ level: 4, memLevel: 8, strategy: constants.Z_FILTERED });
const ZLIB_VARIANTS = [
  { level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY },
  { level: 9, memLevel: 8, strategy: constants.Z_DEFAULT_STRATEGY },
  { level: 9, memLevel: 9, strategy: constants.Z_FILTERED },
  { level: 9, memLevel: 8, strategy: constants.Z_FILTERED },
];
// Fixed file overhead around the IDAT stream: signature 8 + IHDR 25 + IDAT header 12 + IEND 12.
const FIXED_OVERHEAD = 57;

// deflate.mjs — zopfli-style optimal-parse DEFLATE, written from scratch (prototype for png-squeeze v2).
// No dependencies beyond node:zlib (used only by the test driver for comparison/verification).
// Deterministic: all work is budgeted by fixed computation, never by the wall clock.

// ---------- DEFLATE tables ----------
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EB = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const LEN_SYM = new Uint16Array(259); // values 257..285 do NOT fit in Uint8
const LEN_EB_ARR = new Uint8Array(259);
for (let k = 0; k < 29; k++) {
  const next = k + 1 < 29 ? LEN_BASE[k + 1] : 259;
  for (let L = LEN_BASE[k]; L < next; L++) { LEN_SYM[L] = 257 + k; LEN_EB_ARR[L] = LEN_EB[k]; }
}
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EB = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const DIST_SYM = new Uint8Array(32769);
const DIST_EB_ARR = new Uint8Array(32769);
for (let k = 0; k < 30; k++) {
  const next = k + 1 < 30 ? DIST_BASE[k + 1] : 32769;
  for (let D = DIST_BASE[k]; D < next; D++) { DIST_SYM[D] = k; DIST_EB_ARR[D] = DIST_EB[k]; }
}
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const FIXED_LL = new Uint8Array(288);
for (let s = 0; s < 288; s++) FIXED_LL[s] = s < 144 ? 8 : s < 256 ? 9 : s < 280 ? 7 : 8;

// ---------- Huffman: optimal length-limited code lengths via package-merge ----------
function huffmanLengths(freqs, maxLen) {
  const n = freqs.length;
  const lengths = new Uint8Array(n);
  const items = [];
  for (let s = 0; s < n; s++) if (freqs[s] > 0) items.push(s);
  const m = items.length;
  if (m === 0) return lengths;
  if (m === 1) { lengths[items[0]] = 1; return lengths; }
  items.sort((a, b) => freqs[a] - freqs[b] || a - b);
  // A package is { w, members: number[] }.
  let list = items.map((s) => ({ w: freqs[s], members: [s] }));
  const first = list;
  const cap = 2 * m - 2; // a complete tree over m leaves holds at most 2m-2 packages per level list
  for (let level = 1; level < maxLen; level++) {
    // package(list): pair adjacent packages
    const packaged = [];
    for (let i = 0; i + 1 < list.length; i += 2) {
      packaged.push({ w: list[i].w + list[i + 1].w, members: list[i].members.concat(list[i + 1].members) });
    }
    if (list.length % 2 === 1) packaged.push(list[list.length - 1]);
    // merge(packaged, first) by weight, stable (prefer first on ties for determinism)
    const merged = [];
    let a = 0, b = 0;
    while (a < packaged.length && b < first.length) {
      if (packaged[a].w <= first[b].w) merged.push(packaged[a++]);
      else merged.push(first[b++]);
    }
    while (a < packaged.length) merged.push(packaged[a++]);
    while (b < first.length) merged.push(first[b++]);
    list = merged.length > cap ? merged.slice(0, cap) : merged;
  }
  for (const pkg of list) for (const s of pkg.members) lengths[s]++;
  return lengths;
}

// ---------- canonical Huffman codes (bit-reversed for the LSB-first writer) ----------
function reverseBits(code, len) {
  let r = 0;
  for (let i = 0; i < len; i++) { r = (r << 1) | (code & 1); code >>>= 1; }
  return r;
}
function canonicalCodes(lengths) {
  const n = lengths.length;
  const blCount = new Uint16Array(16);
  for (let s = 0; s < n; s++) if (lengths[s]) blCount[lengths[s]]++;
  const nextCode = new Uint32Array(16);
  let code = 0;
  for (let bits = 1; bits <= 15; bits++) { code = (code + blCount[bits - 1]) << 1; nextCode[bits] = code; }
  const codes = new Uint32Array(n);
  for (let s = 0; s < n; s++) {
    const l = lengths[s];
    if (l) { codes[s] = reverseBits(nextCode[l], l); nextCode[l]++; }
  }
  return codes;
}

// ---------- bit writer (LSB-first into bytes) ----------
class BitWriter {
  constructor(capacity) {
    this.buf = new Uint8Array(capacity);
    this.pos = 0;
    this.bitBuf = 0;
    this.bitCnt = 0;
  }
  grow() {
    const nb = new Uint8Array(this.buf.length * 2);
    nb.set(this.buf.subarray(0, this.pos));
    this.buf = nb;
  }
  write(code, len) {
    if (this.pos + 4 > this.buf.length) this.grow();
    this.bitBuf |= (code << this.bitCnt) >>> 0;
    this.bitCnt += len;
    while (this.bitCnt >= 8) {
      this.buf[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf >>>= 8;
      this.bitCnt -= 8;
    }
  }
  align() {
    if (this.bitCnt > 0) {
      if (this.pos >= this.buf.length) this.grow();
      this.buf[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf = 0;
      this.bitCnt = 0;
    }
  }
  bytes() { return this.buf.subarray(0, this.pos); }
  bitLength() { return this.pos * 8 + this.bitCnt; }
}

function adler32(data) {
  const MOD = 65521;
  let a = 1, b = 0;
  let i = 0;
  const n = data.length;
  while (i < n) {
    const end = Math.min(i + 5552, n);
    for (; i < end; i++) { a += data[i]; b += a; }
    a %= MOD; b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

// ---------- match finder: 3-byte hash + chains ----------
function hash3(data, i) {
  return (Math.imul(((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) >>> 0, 0x9e3779b1) >>> 16) & 0xffff;
}
function findMatches(data, opts) {
  const n = data.length;
  const mlen = new Uint16Array(n);
  const mdist = new Int32Array(n);
  const head = new Int32Array(65536).fill(-1);
  const prev = new Int32Array(n);
  const maxChain = opts.maxChain;
  const nice = opts.niceLength;
  const good = opts.goodLength;
  for (let i = 0; i + 2 < n; i++) {
    const h = hash3(data, i);
    let c = head[h];
    prev[i] = c;
    head[h] = i;
    if (i + 3 > n) continue;
    const maxPossible = Math.min(258, n - i);
    let best = 2;
    let bestD = 0;
    let chainLeft = maxChain;
    let reduced = false;
    while (c !== -1 && chainLeft-- > 0) {
      const d = i - c;
      if (d > 32768) break;
      if (best >= 3) {
        if (best >= maxPossible || data[c + best] !== data[i + best]) { c = prev[c]; continue; }
      }
      let l = 0;
      while (l < maxPossible && data[c + l] === data[i + l]) l++;
      if (l > best) {
        best = l; bestD = d;
        if (best >= nice) break;
        if (!reduced && best >= good) { chainLeft = Math.min(chainLeft, maxChain >> 2); reduced = true; }
      }
      c = prev[c];
    }
    if (best >= 3) { mlen[i] = best; mdist[i] = bestD; }
  }
  return { mlen, mdist };
}

// ---------- greedy/lazy sequence frequencies (initial Huffman) ----------
function greedyFreqs(data, mlen, mdist) {
  const lit = new Uint32Array(288);
  const dist = new Uint32Array(30);
  const n = data.length;
  let i = 0;
  while (i < n) {
    const L = mlen[i];
    if (L >= 3 && !(i + 1 < n && mlen[i + 1] > L)) {
      lit[LEN_SYM[L]]++;
      dist[DIST_SYM[mdist[i]]]++;
      i += L;
    } else {
      lit[data[i]]++;
      i++;
    }
  }
  lit[256]++;
  return { lit, dist };
}

// ---------- cost tables from code lengths ----------
function costTables(llLen, dLen) {
  const litCost = new Uint8Array(288);
  for (let s = 0; s < 288; s++) litCost[s] = llLen[s] === 0 ? FIXED_LL[s] : llLen[s];
  const lenCost = new Uint16Array(259);
  for (let L = 3; L <= 258; L++) lenCost[L] = litCost[LEN_SYM[L]] + LEN_EB_ARR[L];
  const distCost = new Uint16Array(32769);
  for (let D = 1; D <= 32768; D++) distCost[D] = (dLen[DIST_SYM[D]] === 0 ? 5 : dLen[DIST_SYM[D]]) + DIST_EB_ARR[D];
  return { litCost, lenCost, distCost };
}

// ---------- optimal-parse DP ----------
// Cost tables may be a single set ({litCost,lenCost,distCost}) or per-block sets
// (arrays of sets + blockSize for uniform blocks, or + blockOf, a Uint16Array giving the
// block index of every input byte, for dynamic boundaries). Returns { cost, prev }.
function optimalParse(data, mlen, mdist, tables, loopCap) {
  const n = data.length;
  const INF = 1e9;
  const cost = new Int32Array(n + 1);
  cost.fill(INF);
  cost[0] = 0;
  const prev = new Int32Array(n + 1);
  const perBlock = tables.sets !== undefined;
  const blockSize = perBlock ? tables.blockSize : 0;
  for (let i = 0; i < n; i++) {
    const ci = cost[i];
    if (ci === INF) continue;
    const t = perBlock ? (tables.blockOf ? tables.sets[tables.blockOf[i]] : tables.sets[(i / blockSize) | 0]) : tables;
    const litCost = t.litCost, lenCost = t.lenCost, distCost = t.distCost;
    const cl = ci + litCost[data[i]];
    if (cl < cost[i + 1]) { cost[i + 1] = cl; prev[i + 1] = i; }
    const L = mlen[i];
    if (L >= 3) {
      const base = ci + distCost[mdist[i]];
      const lim = L < loopCap ? L : loopCap;
      for (let j = 3; j <= lim; j++) {
        const c = base + lenCost[j];
        const tt = i + j;
        if (c < cost[tt]) { cost[tt] = c; prev[tt] = i; }
      }
      if (L > lim) {
        const c = base + lenCost[L];
        const tt = i + L;
        if (c < cost[tt]) { cost[tt] = c; prev[tt] = i; }
      }
    }
  }
  return { cost, prev };
}

// ---------- tokens: packed Uint32Array, (len<<16)|dist, len 0 = literal (dist field = byte) ----------
function backtrackTokens(data, mlen, mdist, prev) {
  const toks = new Uint32Array(data.length + 1);
  let count = data.length + 1;
  let t = data.length;
  while (t > 0) {
    const p = prev[t];
    const L = t - p;
    if (L === 1) toks[--count] = data[p];
    else toks[--count] = (L << 16) | mdist[p];
    t = p;
  }
  return { toks: toks.subarray(count), count: toks.length - count };
}
function tokenFreqs(toks) {
  const lit = new Uint32Array(288);
  const dist = new Uint32Array(30);
  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k];
    const L = tok >>> 16;
    if (L === 0) lit[tok & 0xff]++;
    else { lit[LEN_SYM[L]]++; dist[DIST_SYM[tok & 0xffff]]++; }
  }
  lit[256]++;
  return { lit, dist };
}
// Bit cost of a token range under given code lengths (excluding block header, including end symbol).
function tokenBits(toks, llLen, dLen) {
  let bits = llLen[256];
  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k];
    const L = tok >>> 16;
    if (L === 0) bits += llLen[tok & 0xff];
    else {
      const D = tok & 0xffff;
      bits += llLen[LEN_SYM[L]] + LEN_EB_ARR[L] + dLen[DIST_SYM[D]] + DIST_EB_ARR[D];
    }
  }
  return bits;
}
function tokenBitsFixed(toks) {
  let bits = FIXED_LL[256];
  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k];
    const L = tok >>> 16;
    if (L === 0) bits += FIXED_LL[tok & 0xff];
    else {
      const D = tok & 0xffff;
      bits += FIXED_LL[LEN_SYM[L]] + LEN_EB_ARR[L] + 5 + DIST_EB_ARR[D];
    }
  }
  return bits;
}

// ---------- dynamic Huffman header ----------
function buildDynamicHeader(llLen, dLen) {
  let lastLL = 256;
  for (let s = 287; s >= 257; s--) if (llLen[s]) { lastLL = s; break; }
  let dl = dLen.slice(0, 30);
  let lastD = -1;
  for (let s = 29; s >= 0; s--) if (dl[s]) { lastD = s; break; }
  if (lastD === -1) { dl = dl.slice(); dl[0] = 1; lastD = 0; }
  const lens = [];
  for (let s = 0; s <= lastLL; s++) lens.push(llLen[s]);
  for (let s = 0; s <= lastD; s++) lens.push(dl[s]);
  // RLE encode into {sym, extra, extraBits}
  const rle = [];
  let i = 0;
  while (i < lens.length) {
    const v = lens[i];
    let run = 1;
    while (i + run < lens.length && lens[i + run] === v) run++;
    if (v === 0) {
      let r = run;
      while (r >= 11) { const take = Math.min(r, 138); rle.push({ sym: 18, extra: take - 11, extraBits: 7 }); r -= take; }
      if (r >= 3) { rle.push({ sym: 17, extra: r - 3, extraBits: 3 }); r = 0; }
      while (r-- > 0) rle.push({ sym: 0, extra: 0, extraBits: 0 });
    } else {
      rle.push({ sym: v, extra: 0, extraBits: 0 });
      let r = run - 1;
      while (r >= 3) { const take = Math.min(r, 6); rle.push({ sym: 16, extra: take - 3, extraBits: 2 }); r -= take; }
      while (r-- > 0) rle.push({ sym: v, extra: 0, extraBits: 0 });
    }
    i += run;
  }
  const clFreq = new Uint32Array(19);
  for (const e of rle) clFreq[e.sym]++;
  const clLen = huffmanLengths(clFreq, 7);
  let hclen = 0;
  for (let k = 18; k >= 4; k--) if (clLen[CL_ORDER[k]]) { hclen = k - 3; break; }
  const clCodes = canonicalCodes(clLen);
  let bits = 14 + 3 * (hclen + 4);
  for (const e of rle) bits += clLen[e.sym] + e.extraBits;
  return { hlit: lastLL - 256, hdist: lastD, hclen, clLen, clCodes, rle, bits, dl };
}
function writeDynamicHeader(bw, hdr) {
  bw.write(hdr.hlit, 5);
  bw.write(hdr.hdist, 5);
  bw.write(hdr.hclen, 4);
  for (let k = 0; k < hdr.hclen + 4; k++) bw.write(hdr.clLen[CL_ORDER[k]], 3);
  for (const e of hdr.rle) {
    bw.write(hdr.clCodes[e.sym], hdr.clLen[e.sym]);
    if (e.extraBits) bw.write(e.extra, e.extraBits);
  }
}

// ---------- emit one block ----------
function emitBlock(bw, toks, llLen, dLen, isLast, useFixed) {
  bw.write(isLast ? 1 : 0, 1);
  if (useFixed) {
    bw.write(1, 2);
    const llCodes = canonicalCodes(FIXED_LL);
    const dCodes = canonicalCodes(new Uint8Array(32).fill(5));
    writeTokens(bw, toks, llCodes, FIXED_LL, dCodes, new Uint8Array(32).fill(5));
  } else {
    bw.write(2, 2);
    const hdr = buildDynamicHeader(llLen, dLen);
    writeDynamicHeader(bw, hdr);
    const llCodes = canonicalCodes(llLen);
    const dCodes = canonicalCodes(hdr.dl);
    writeTokens(bw, toks, llCodes, llLen, dCodes, hdr.dl);
  }
}
function writeTokens(bw, toks, llCodes, llLen, dCodes, dLen) {
  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k];
    const L = tok >>> 16;
    if (L === 0) {
      bw.write(llCodes[tok & 0xff], llLen[tok & 0xff]);
    } else {
      const D = tok & 0xffff;
      const ls = LEN_SYM[L];
      bw.write(llCodes[ls], llLen[ls]);
      if (LEN_EB_ARR[L]) bw.write(L - LEN_BASE[ls - 257], LEN_EB_ARR[L]);
      const ds = DIST_SYM[D];
      bw.write(dCodes[ds], dLen[ds]);
      if (DIST_EB_ARR[D]) bw.write(D - DIST_BASE[ds], DIST_EB_ARR[D]);
    }
  }
  bw.write(llCodes[256], llLen[256]);
}

// ---------- dynamic block splitting (v3): DP over split points ----------
// Exact emit cost (bits) of encoding tokens[t0..t1) as ONE block, including the 3-bit
// block header: dynamic header + token bits under the block's own optimal Huffman
// lengths, or the fixed-code cost, whichever is smaller.
function tokenBitsRange(toks, t0, t1, llLen, dLen) {
  let bits = llLen[256];
  for (let k = t0; k < t1; k++) {
    const tok = toks[k];
    const L = tok >>> 16;
    if (L === 0) bits += llLen[tok & 0xff];
    else {
      const D = tok & 0xffff;
      bits += llLen[LEN_SYM[L]] + LEN_EB_ARR[L] + dLen[DIST_SYM[D]] + DIST_EB_ARR[D];
    }
  }
  return bits;
}
function tokenBitsFixedRange(toks, t0, t1) {
  let bits = FIXED_LL[256];
  for (let k = t0; k < t1; k++) {
    const tok = toks[k];
    const L = tok >>> 16;
    if (L === 0) bits += FIXED_LL[tok & 0xff];
    else {
      const D = tok & 0xffff;
      bits += FIXED_LL[LEN_SYM[L]] + LEN_EB_ARR[L] + 5 + DIST_EB_ARR[D];
    }
  }
  return bits;
}
function blockCost(toks, t0, t1) {
  const lit = new Uint32Array(288);
  const dist = new Uint32Array(30);
  for (let k = t0; k < t1; k++) {
    const tok = toks[k];
    const L = tok >>> 16;
    if (L === 0) lit[tok & 0xff]++;
    else { lit[LEN_SYM[L]]++; dist[DIST_SYM[tok & 0xffff]]++; }
  }
  lit[256]++;
  const ll = huffmanLengths(lit, 15);
  const dd = huffmanLengths(dist, 15);
  const dynBits = 3 + buildDynamicHeader(ll, dd).bits + tokenBitsRange(toks, t0, t1, ll, dd);
  const fixBits = 3 + tokenBitsFixedRange(toks, t0, t1);
  return dynBits < fixBits ? dynBits : fixBits;
}
// Input byte offset where each token starts (pos[T] = data length).
function tokPos(toks) {
  const pos = new Int32Array(toks.length + 1);
  for (let k = 0; k < toks.length; k++) {
    const L = toks[k] >>> 16;
    pos[k + 1] = pos[k] + (L === 0 ? 1 : L);
  }
  return pos;
}
function lowerBoundPos(arr, v) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
// Recursive candidate splitting over token ranges. At each node the whole range is
// compared against splits at 1/grid fractions; the best split (if it saves more than
// `margin` bits) is taken and both halves are split recursively, up to `depth` deep
// and down to `minBytes` input bytes per block. Returns token-index boundaries plus
// the matching byte boundaries. Deterministic: fixed candidate grid, fixed order.
function dynSplit(toks, dataLen, opts) {
  const grid = opts.grid ?? 16;
  const depth = opts.depth ?? 5;
  const minBytes = opts.minBytes ?? 4096;
  const margin = opts.margin ?? 8;
  const T = toks.length;
  const pos = tokPos(toks);
  const cache = new Map();
  const cost = (a, b) => {
    const key = a * (T + 1) + b;
    let c = cache.get(key);
    if (c === undefined) {
      c = blockCost(toks, a, b);
      cache.set(key, c);
    }
    return c;
  };
  function rec(a, b, d) {
    const whole = cost(a, b);
    if (d === 0 || pos[b] - pos[a] < minBytes * 2) return [a, b];
    let bestM = -1;
    let bestC = whole - margin;
    for (let f = 1; f < grid; f++) {
      const m = a + Math.floor((b - a) * f / grid);
      if (m <= a || m >= b) continue;
      const c = cost(a, m) + cost(m, b);
      if (c < bestC) {
        bestC = c;
        bestM = m;
      }
    }
    if (bestM === -1) return [a, b];
    return rec(a, bestM, d - 1).concat(rec(bestM, b, d - 1).slice(1));
  }
  const tokBounds = rec(0, T, depth);
  return { tokBounds, byteBounds: tokBounds.map((t) => pos[t]) };
}
// Re-parse the stream against per-block cost tables defined by byte boundaries.
function reparseWithBounds(data, toks, mlen, mdist, byteBounds, loopCap) {
  const pos = tokPos(toks);
  const sets = [];
  for (let b = 0; b + 1 < byteBounds.length; b++) {
    const t0 = lowerBoundPos(pos, byteBounds[b]);
    const t1 = lowerBoundPos(pos, byteBounds[b + 1]);
    const lit = new Uint32Array(288);
    const dist = new Uint32Array(30);
    for (let k = t0; k < t1; k++) {
      const tok = toks[k];
      const L = tok >>> 16;
      if (L === 0) lit[tok & 0xff]++;
      else { lit[LEN_SYM[L]]++; dist[DIST_SYM[tok & 0xffff]]++; }
    }
    lit[256]++;
    sets.push(costTables(huffmanLengths(lit, 15), huffmanLengths(dist, 15)));
  }
  const blockOf = new Uint16Array(data.length);
  for (let b = 0; b + 1 < byteBounds.length; b++) blockOf.fill(b, byteBounds[b], byteBounds[b + 1]);
  const { prev } = optimalParse(data, mlen, mdist, { sets, blockOf }, loopCap);
  return backtrackTokens(data, mlen, mdist, prev).toks;
}

// ---------- main entry ----------
function deflateOptimal(data, opts = {}) {
  const o = {
    maxChain: opts.maxChain ?? 128,
    niceLength: opts.niceLength ?? 64,
    goodLength: opts.goodLength ?? 32,
    iterations: opts.iterations ?? 2,
    loopCap: opts.loopCap ?? 258,
    grid: opts.grid ?? 32,
    depth: opts.depth ?? 5,
    minBytes: opts.minBytes ?? 4096,
    margin: opts.margin ?? 8,
  };
  const { mlen, mdist } = findMatches(data, o);
  let freqs = greedyFreqs(data, mlen, mdist);
  let llLen = huffmanLengths(freqs.lit, 15);
  let dLen = huffmanLengths(freqs.dist, 15);
  let toks = null;
  for (let it = 0; it < o.iterations; it++) {
    const tables = costTables(llLen, dLen);
    const { prev } = optimalParse(data, mlen, mdist, tables, o.loopCap);
    const bt = backtrackTokens(data, mlen, mdist, prev);
    toks = bt.toks;
    freqs = tokenFreqs(toks);
    llLen = huffmanLengths(freqs.lit, 15);
    dLen = huffmanLengths(freqs.dist, 15);
  }
  // dynamic block splitting (v3): split where token statistics change, re-parse
  // against the per-block tables, then split once more. Uniform sizes are no longer tried.
  let split = dynSplit(toks, data.length, o);
  if (split.tokBounds.length > 2) {
    toks = reparseWithBounds(data, toks, mlen, mdist, split.byteBounds, o.loopCap);
    split = dynSplit(toks, data.length, o);
  }
  // emit
  const bw = new BitWriter(data.length + 65536);
  for (let b = 0; b + 1 < split.tokBounds.length; b++) {
    const bl = toks.subarray(split.tokBounds[b], split.tokBounds[b + 1]);
    const f = tokenFreqs(bl);
    const ll = huffmanLengths(f.lit, 15);
    const dd = huffmanLengths(f.dist, 15);
    const dynBits = 3 + buildDynamicHeader(ll, dd).bits + tokenBits(bl, ll, dd);
    const fixBits = 3 + tokenBitsFixed(bl);
    emitBlock(bw, bl, ll, dd, b === split.tokBounds.length - 2, fixBits < dynBits);
  }
  bw.align();
  const deflate = bw.bytes();
  const out = new Uint8Array(deflate.length + 6);
  out[0] = 0x78; out[1] = 0x9c;
  out.set(deflate, 2);
  const ad = adler32(data);
  out[out.length - 4] = (ad >>> 24) & 0xff;
  out[out.length - 3] = (ad >>> 16) & 0xff;
  out[out.length - 2] = (ad >>> 8) & 0xff;
  out[out.length - 1] = ad & 0xff;
  return { stream: out, blocks: split.tokBounds.length - 1 };
}

// Custom optimal-parse DEFLATE settings (zopfli-style, written from scratch).
// loopCap 64 + maxChain 256, 2 iterations, dynamic block splitting (grid 16, depth 5).
// Grid 32 gained only ~155 bytes over grid 16 on practice but cost ~2x the split time,
// so grid 16 is the time/quality sweet spot.
// Runtime fallback, measured on practice: loopCap 32 runs ~27 s at ~719k (v2 numbers);
// switch DEFLATE_OPTS.loopCap to 32 only if the server grade is at risk of the 60 s wall.
const DEFLATE_OPTS = Object.freeze({ maxChain: 256, niceLength: 64, goodLength: 32, iterations: 2, loopCap: 64, grid: 16, depth: 5, minBytes: 4096, margin: 8 });

function compressInstance(rgba, width, height) {
  // Stage 1 — form selection (v3 behaviour, unchanged): rank every filter choice
  // of every form by the level-6 deflate, keep every candidate stream, and pick
  // the best form by (best level-6 rank + chunk overhead).
  let bestForm = null; // {form, cands, rank, chunks, score}
  for (const form of formsOf(rgba)) {
    const size = height * (width * form.bpp + 1);
    const chunks = chunkBytes(form);
    const scratch = new Uint8Array(size);
    const cands = [];
    let bestRank = Infinity;
    for (const choice of form.filters) {
      filtered(form.samples, width, height, form.bpp, choice, scratch);
      const rank = deflateSync(scratch, RANK).length;
      cands.push({ choice, stream: Uint8Array.from(scratch), rank });
      if (rank < bestRank) bestRank = rank;
    }
    const score = bestRank + chunks;
    if (bestForm === null || score < bestForm.score) bestForm = { form, cands, rank: bestRank, chunks, score };
  }
  // Stage 2 — filter selection inside the winning form (v4): re-rank its
  // candidates by the level-4/filtered deflate and take the best stream.
  const { form, cands, chunks } = bestForm;
  let filteredStream = null;
  let bestFilterRank = Infinity;
  for (const c of cands) {
    const r = deflateSync(c.stream, RANK_FILTER).length;
    if (r < bestFilterRank) {
      bestFilterRank = r;
      filteredStream = c.stream;
    }
  }
  let bestStream = deflateOptimal(filteredStream, DEFLATE_OPTS).stream;
  for (const opts of ZLIB_VARIANTS) {
    const s = deflateSync(filteredStream, opts);
    if (s.length < bestStream.length) bestStream = s;
  }
  const fileChunks = [['IHDR', ihdrOf(width, height, form.colourType)]];
  if (form.plte !== null) fileChunks.push(['PLTE', form.plte]);
  if (form.trns !== null) fileChunks.push(['tRNS', form.trns]);
  fileChunks.push(['IDAT', bestStream]);
  fileChunks.push(['IEND', new Uint8Array(0)]);
  return pngOf(fileChunks);
}

for (const id of readdirSync(I).sort()) {
  const { width, height, rgba } = decodePng(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  const png = compressInstance(rgba, width, height);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), png);
}
