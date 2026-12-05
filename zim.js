/* ZIM reader for the browser: header, directory entries, clusters (none / xz / zstd). */
(function (G) {
'use strict';
const te = new TextEncoder(), td = new TextDecoder();

/* ---------- XZ / LZMA2 decoder (enough for ZIM clusters) ---------- */
function xzDecode(src) {
  if (src[0] !== 0xFD || src[1] !== 0x37 || src[2] !== 0x7A) throw new Error('xz: bad magic');
  let ip = 12;                                   // stream header
  ip += (src[ip] + 1) * 4;                       // block header
  let out = new Uint8Array(Math.max(1 << 16, src.length * 4)), op = 0;
  const grow = n => { if (op + n > out.length) { let s = out.length * 2; while (s < op + n) s *= 2; const o = new Uint8Array(s); o.set(out.subarray(0, op)); out = o; } };
  let lc = 0, lp = 0, pb = 0, probs = null, state = 0, r0 = 0, r1 = 0, r2 = 0, r3 = 0;
  let range = 0, code = 0;
  const PM = 1024;
  // layout of probs
  const IS_MATCH = 0, IS_REP = 192, IS_G0 = 204, IS_G1 = 216, IS_G2 = 228, IS_REP0L = 240,
    POS_SLOT = 432, SPEC = 688, ALIGN = 802, LEN = 818, REPLEN = 818 + 514, LIT = 818 + 1028;
  const resetProbs = () => { probs = new Uint16Array(LIT + (0x300 << (lc + lp))).fill(PM); state = 0; r0 = r1 = r2 = r3 = 0; };
  const norm = () => { if (range < 16777216) { range = (range << 8) >>> 0; code = ((code << 8) | src[ip++]) >>> 0; } };
  const bit = i => {
    norm();
    const p = probs[i], bound = (range >>> 11) * p;
    if (code < bound) { range = bound; probs[i] = p + ((2048 - p) >> 5); return 0; }
    range -= bound; code -= bound; probs[i] = p - (p >> 5); return 1;
  };
  const tree = (base, n) => { let m = 1; for (let i = 0; i < n; i++) m = (m << 1) | bit(base + m); return m - (1 << n); };
  const rtree = (base, n) => { let m = 1, s = 0; for (let i = 0; i < n; i++) { const b = bit(base + m); m = (m << 1) | b; s |= b << i; } return s; };
  const direct = n => { let r = 0; for (let i = 0; i < n; i++) { norm(); range >>>= 1; if (code >= range) { code -= range; r = (r << 1) | 1; } else r <<= 1; } return r >>> 0; };
  const lenDec = (base, ps) => {
    if (!bit(base)) return tree(base + 2 + ps * 8, 3);
    if (!bit(base + 1)) return 8 + tree(base + 130 + ps * 8, 3);
    return 16 + tree(base + 258, 8);
  };
  for (;;) {
    const c = src[ip++];
    if (c === 0) break;
    if (c === 1 || c === 2) {
      const n = ((src[ip] << 8) | src[ip + 1]) + 1; ip += 2;
      grow(n); out.set(src.subarray(ip, ip + n), op); op += n; ip += n; continue;
    }
    if (c < 0x80) throw new Error('xz: bad chunk');
    const unp = ((c & 0x1F) << 16) + ((src[ip] << 8) | src[ip + 1]) + 1;
    const pk = ((src[ip + 2] << 8) | src[ip + 3]) + 1; ip += 4;
    const mode = (c >> 5) & 3;
    if (mode >= 2) { let p = src[ip++]; lc = p % 9; p = (p / 9) | 0; lp = p % 5; pb = (p / 5) | 0; }
    if (mode >= 1) resetProbs();
    const end = ip + pk;
    range = 0xFFFFFFFF; code = 0; ip++;
    for (let i = 0; i < 4; i++) code = ((code << 8) | src[ip++]) >>> 0;
    grow(unp);
    const stop = op + unp, pbm = (1 << pb) - 1, lpm = (1 << lp) - 1;
    while (op < stop) {
      const ps = op & pbm;
      if (!bit(IS_MATCH + (state << 4) + ps)) {
        const prev = op ? out[op - 1] : 0;
        const base = LIT + 0x300 * (((op & lpm) << lc) + (prev >> (8 - lc)));
        let s = 1;
        if (state >= 7) {
          let mb = out[op - r0 - 1];
          do { const m = (mb >> 7) & 1; mb <<= 1; const b = bit(base + 0x100 + (m << 8) + s); s = (s << 1) | b; if (m !== b) break; } while (s < 0x100);
        }
        while (s < 0x100) s = (s << 1) | bit(base + s);
        out[op++] = s & 0xFF;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }
      let len;
      if (bit(IS_REP + state)) {
        if (!bit(IS_G0 + state)) {
          if (!bit(IS_REP0L + (state << 4) + ps)) { state = state < 7 ? 9 : 11; out[op] = out[op - r0 - 1]; op++; continue; }
        } else {
          let d;
          if (!bit(IS_G1 + state)) d = r1;
          else { if (!bit(IS_G2 + state)) d = r2; else { d = r3; r3 = r2; } r2 = r1; }
          r1 = r0; r0 = d;
        }
        len = lenDec(REPLEN, ps); state = state < 7 ? 8 : 11;
      } else {
        r3 = r2; r2 = r1; r1 = r0;
        len = lenDec(LEN, ps); state = state < 7 ? 7 : 10;
        const slot = tree(POS_SLOT + (len < 3 ? len : 3) * 64, 6);
        if (slot < 4) r0 = slot;
        else {
          const nd = (slot >> 1) - 1;
          let d = ((2 | (slot & 1)) << nd) >>> 0;
          if (slot < 14) d += rtree(SPEC + d - slot - 1, nd);
          else d += (direct(nd - 4) * 16) + rtree(ALIGN - 1, 4);
          r0 = d >>> 0;
        }
      }
      let n = len + 2, from = op - r0 - 1;
      if (from < 0) throw new Error('xz: bad distance');
      while (n-- > 0 && op < stop) out[op++] = out[from++];
    }
    ip = end;
  }
  return out.subarray(0, op);
}

/* ---------- helpers ---------- */
function cmpBytes(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}
const u64 = (dv, o) => Number(dv.getBigUint64(o, true));

class Zim {
  constructor(blob) { this.blob = blob; this.dcache = new Map(); this.ccache = []; this.pcache = new Map(); }
  async read(pos, len) { return new Uint8Array(await this.blob.slice(pos, pos + len).arrayBuffer()); }
  static async open(blob) {
    const z = new Zim(blob);
    const h = await z.read(0, 80), dv = new DataView(h.buffer);
    if (dv.getUint32(0, true) !== 0x044D495A) throw new Error('ZIMファイルではありません');
    z.major = dv.getUint16(4, true); z.minor = dv.getUint16(6, true);
    z.count = dv.getUint32(24, true); z.clusterCount = dv.getUint32(28, true);
    z.urlPtrPos = u64(dv, 32); z.titlePtrPos = u64(dv, 40); z.clusterPtrPos = u64(dv, 48);
    z.mimePos = u64(dv, 56); z.mainPage = dv.getUint32(64, true); z.checksumPos = u64(dv, 72);
    const mb = await z.read(z.mimePos, Math.min(65536, z.urlPtrPos - z.mimePos));
    z.mimes = []; let s = 0;
    for (let i = 0; i < mb.length; i++) if (mb[i] === 0) { if (i === s) break; z.mimes.push(td.decode(mb.subarray(s, i))); s = i + 1; }
    z.newNs = z.major >= 6 && z.minor >= 1;
    z.contentNs = z.newNs ? 'C' : 'A';
    return z;
  }
  async ptr(kind, i) {   // kind: 'u' url ptr (8B), 't' title ptr (4B), 'c' cluster ptr (8B)
    const size = kind === 't' ? 4 : 8, base = kind === 'u' ? this.urlPtrPos : kind === 't' ? this.titlePtrPos : this.clusterPtrPos;
    const chunk = Math.floor(i / 4096), key = kind + chunk;
    let buf = this.pcache.get(key);
    if (!buf) {
      const total = kind === 'c' ? this.clusterCount : this.count;
      const n = Math.min(4096, total - chunk * 4096);
      buf = new DataView((await this.read(base + chunk * 4096 * size, n * size)).buffer);
      if (this.pcache.size > 256) this.pcache.clear();
      this.pcache.set(key, buf);
    }
    const o = (i % 4096) * size;
    return size === 4 ? buf.getUint32(o, true) : u64(buf, o);
  }
  async entry(i) {
    if (this.dcache.has(i)) return this.dcache.get(i);
    const pos = await this.ptr('u', i);
    let len = 512, b, e;
    for (;;) {
      b = await this.read(pos, len);
      const dv = new DataView(b.buffer), mime = dv.getUint16(0, true), redir = mime === 0xFFFF;
      let p = redir ? 12 : 16;
      const z1 = b.indexOf(0, p), z2 = z1 < 0 ? -1 : b.indexOf(0, z1 + 1);
      if (z2 < 0 && b.length === len && pos + len < this.blob.size) { len *= 4; continue; }
      const url = td.decode(b.subarray(p, z1)), title = td.decode(b.subarray(z1 + 1, z2));
      e = { i, ns: String.fromCharCode(b[3]), url, title: title || url, redirect: redir,
        mime: redir ? '' : this.mimes[mime] || '', target: redir ? dv.getUint32(8, true) : -1,
        cluster: redir ? -1 : dv.getUint32(8, true), blob: redir ? -1 : dv.getUint32(12, true) };
      e.path = e.ns + '/' + e.url;
      break;
    }
    if (this.dcache.size > 4000) this.dcache.clear();
    this.dcache.set(i, e);
    return e;
  }
  async find(ns, url) {
    const key = te.encode(ns + url);
    let lo = 0, hi = this.count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, e = await this.entry(mid);
      const c = cmpBytes(te.encode(e.ns + e.url), key);
      if (c === 0) return e;
      if (c < 0) lo = mid + 1; else hi = mid - 1;
    }
    return null;
  }
  async resolve(e) { for (let n = 0; e && e.redirect && n < 20; n++) e = await this.entry(e.target); return e; }
  async get(path) {
    const k = path.indexOf('/');
    let e = k === 1 ? await this.find(path[0], path.slice(2)) : null;
    if (!e && this.newNs) e = await this.find('C', path);
    return this.resolve(e);
  }
  async main() {
    if (this.mainPage !== 0xFFFFFFFF) return this.resolve(await this.entry(this.mainPage));
    const w = await this.find('W', 'mainPage');
    return w ? this.resolve(w) : null;
  }
  async cluster(c) {
    const hit = this.ccache.find(x => x.c === c);
    if (hit) return hit;
    const start = await this.ptr('c', c);
    const end = c + 1 < this.clusterCount ? await this.ptr('c', c + 1) : this.checksumPos;
    const info = (await this.read(start, 1))[0], comp = info & 15, ext = !!(info & 16);
    let r;
    if (comp <= 1) r = { c, start, raw: true, ext };
    else {
      const data = await this.read(start + 1, end - start - 1);
      let d;
      if (comp === 5) d = G.fzstd.decompress(data);
      else if (comp === 4) d = xzDecode(data);
      else throw new Error('未対応の圧縮形式です（' + comp + '）');
      r = { c, raw: false, ext, d, dv: new DataView(d.buffer, d.byteOffset, d.byteLength) };
    }
    this.ccache.unshift(r); if (this.ccache.length > 6) this.ccache.pop();
    return r;
  }
  async data(e) {
    const cl = await this.cluster(e.cluster), os = cl.ext ? 8 : 4;
    if (cl.raw) {
      const b = await this.read(cl.start + 1 + e.blob * os, os * 2), dv = new DataView(b.buffer);
      const a = os === 8 ? u64(dv, 0) : dv.getUint32(0, true), z = os === 8 ? u64(dv, 8) : dv.getUint32(4, true);
      return this.read(cl.start + 1 + a, z - a);
    }
    const g = o => os === 8 ? u64(cl.dv, o) : cl.dv.getUint32(o, true);
    const a = g(e.blob * os), z = g((e.blob + 1) * os);
    return cl.d.subarray(a, z);
  }
  async text(e) { return td.decode(await this.data(e)); }
  async meta(name) { const e = await this.find('M', name); return e ? this.resolve(e).then(x => this.data(x)) : null; }
  async metaText(name) { const d = await this.meta(name); return d ? td.decode(d) : ''; }
  async blobRange(e) {   // {start (absolute file pos) | bytes}
    const cl = await this.cluster(e.cluster), os = cl.ext ? 8 : 4;
    if (!cl.raw) return { bytes: await this.data(e) };
    const b = await this.read(cl.start + 1 + e.blob * os, os * 2), dv = new DataView(b.buffer);
    const a = os === 8 ? u64(dv, 0) : dv.getUint32(0, true), z = os === 8 ? u64(dv, 8) : dv.getUint32(4, true);
    return { start: cl.start + 1 + a, len: z - a };
  }
  async titleList() {
    if (this.tl) return this.tl;
    for (const p of ['X/listing/titleOrdered/v1', 'X/listing/titleOrdered/v0']) {
      const e = await this.get(p);
      if (!e) continue;
      const r = await this.blobRange(e);
      if (r.bytes) { const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset, r.bytes.byteLength); return this.tl = { n: r.bytes.length / 4, at: async i => dv.getUint32(i * 4, true) }; }
      const cache = new Map();
      return this.tl = { n: r.len / 4, at: async i => {
        const k = Math.floor(i / 4096); let dv = cache.get(k);
        if (!dv) { const n = Math.min(4096, r.len / 4 - k * 4096); dv = new DataView((await this.read(r.start + k * 16384, n * 4)).buffer); cache.set(k, dv); }
        return dv.getUint32((i % 4096) * 4, true);
      } };
    }
    if (this.titlePtrPos + this.count * 4 <= this.blob.size) return this.tl = { n: this.count, at: i => this.ptr('t', i) };
    return this.tl = { n: 0, at: async () => 0 };
  }
  async titleSearch(q, limit = 40) {
    const ns = this.contentNs, seen = new Set(), res = [], tl = await this.titleList();
    const vs = [q, q[0].toUpperCase() + q.slice(1), q.toLowerCase()];
    for (const v of [...new Set(vs)]) {
      const key = te.encode(ns + v);
      let lo = 0, hi = tl.n;
      while (lo < hi) {
        const mid = (lo + hi) >> 1, e = await this.entry(await tl.at(mid));
        if (cmpBytes(te.encode(e.ns + e.title), key) < 0) lo = mid + 1; else hi = mid;
      }
      for (let i = lo, n = 0; i < tl.n && n < limit * 3 && res.length < limit; i++, n++) {
        const e = await this.entry(await tl.at(i));
        if (e.ns !== ns || !e.title.startsWith(v)) break;
        const r = await this.resolve(e);
        if (!r || !/html/.test(r.mime) || seen.has(r.path)) continue;
        seen.add(r.path); res.push({ title: e.title, path: r.path });
      }
    }
    return res;
  }
}
G.Zim = Zim; G.xzDecode = xzDecode;
})(typeof self !== 'undefined' ? self : globalThis);
