// Just enough H.264 (Annex B) handling for low-latency WebCodecs playback.
//
// Why the SPS gets rewritten: many phone encoders send no "bitstream
// restriction" info, so a spec-following decoder (the hardware one in
// WebView2) assumes frames may be reordered and holds back up to 16 of them
// before showing anything. The phone only sends frames when the screen
// changes, so the picture would lag behind or freeze. Adding
// max_num_reorder_frames = 0 tells the decoder to show each frame at once.

/** Splits an Annex B byte stream into NAL units (without start codes). */
export function nalUnits(data: Uint8Array): Uint8Array[] {
  const starts: { at: number; len: number }[] = [];
  for (let i = 0; i + 2 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) {
        starts.push({ at: i, len: 3 });
        i += 2;
      } else if (data[i + 2] === 0 && i + 3 < data.length && data[i + 3] === 1) {
        starts.push({ at: i, len: 4 });
        i += 3;
      }
    }
  }
  return starts.map((s, k) => {
    const begin = s.at + s.len;
    const end = k + 1 < starts.length ? starts[k + 1].at : data.length;
    return data.subarray(begin, end);
  });
}

/** "avc1.PPCCLL" from the SPS in a config packet, or null if there is none. */
export function codecString(config: Uint8Array): string | null {
  for (const nal of nalUnits(config)) {
    if ((nal[0] & 0x1f) === 7 && nal.length >= 4) {
      const hex = (n: number) => n.toString(16).padStart(2, '0');
      return `avc1.${hex(nal[1])}${hex(nal[2])}${hex(nal[3])}`;
    }
  }
  return null;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ------------------------------------------------------------ bits

/** Removes emulation prevention bytes (00 00 03 -> 00 00). */
export function unescapeRbsp(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (const b of data) {
    if (zeros >= 2 && b === 3) {
      zeros = 0;
      continue;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return new Uint8Array(out);
}

/** Adds emulation prevention bytes. */
export function escapeRbsp(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (const b of data) {
    if (zeros >= 2 && b <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return new Uint8Array(out);
}

class BitReader {
  private pos = 0;
  constructor(private d: Uint8Array) {}
  bit(): number {
    if (this.pos >= this.d.length * 8) throw new Error('SPS ended early');
    const b = (this.d[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
    this.pos++;
    return b;
  }
  bits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }
  ue(): number {
    let zeros = 0;
    while (this.bit() === 0) {
      if (++zeros > 31) throw new Error('bad exp-golomb');
    }
    return 2 ** zeros - 1 + this.bits(zeros);
  }
  se(): number {
    const k = this.ue();
    return k % 2 ? (k + 1) / 2 : -(k / 2);
  }
}

class BitWriter {
  private out: number[] = [];
  private cur = 0;
  private n = 0;
  bit(b: number) {
    this.cur = (this.cur << 1) | (b & 1);
    if (++this.n === 8) {
      this.out.push(this.cur);
      this.cur = 0;
      this.n = 0;
    }
  }
  bits(v: number, n: number) {
    for (let i = n - 1; i >= 0; i--) this.bit(Math.floor(v / 2 ** i) % 2);
  }
  ue(v: number) {
    const x = v + 1;
    const len = Math.floor(Math.log2(x));
    this.bits(0, len);
    this.bits(x, len + 1);
  }
  se(v: number) {
    this.ue(v > 0 ? 2 * v - 1 : -2 * v);
  }
  /** rbsp_trailing_bits: a 1, then zeros up to the byte boundary. */
  finish(): Uint8Array {
    this.bit(1);
    while (this.n !== 0) this.bit(0);
    return new Uint8Array(this.out);
  }
}

export interface SpsInfo {
  profile: number;
  level: number;
  width: number;
  height: number;
  maxNumRefFrames: number;
  vui: boolean;
  bitstreamRestriction: boolean;
  maxNumReorderFrames: number | null;
  maxDecFrameBuffering: number | null;
}

const HIGH_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

/**
 * Reads an SPS NAL (header byte included). With `lowLatency`, also returns a
 * copy whose VUI says no frame is ever reordered (see top of file).
 */
export function processSps(nal: Uint8Array, lowLatency = false): { info: SpsInfo; nal: Uint8Array | null } {
  const r = new BitReader(unescapeRbsp(nal.subarray(1)));
  const w = new BitWriter();
  // Every field read is copied as-is unless we change it on purpose.
  const u = (n: number) => {
    const v = r.bits(n);
    w.bits(v, n);
    return v;
  };
  const ue = () => {
    const v = r.ue();
    w.ue(v);
    return v;
  };
  const se = () => {
    const v = r.se();
    w.se(v);
    return v;
  };

  const profile = u(8);
  u(8); // constraint flags
  const level = u(8);
  ue(); // seq_parameter_set_id
  let chromaFormat = 1;
  if (HIGH_PROFILES.has(profile)) {
    chromaFormat = ue();
    if (chromaFormat === 3) u(1);
    ue();
    ue();
    u(1);
    if (u(1)) {
      for (let i = 0; i < (chromaFormat !== 3 ? 8 : 12); i++) {
        if (u(1)) {
          const size = i < 6 ? 16 : 64;
          let last = 8;
          let next = 8;
          for (let j = 0; j < size; j++) {
            if (next !== 0) next = (last + se() + 256) % 256;
            last = next === 0 ? last : next;
          }
        }
      }
    }
  }
  ue(); // log2_max_frame_num_minus4
  const pocType = ue();
  if (pocType === 0) ue();
  else if (pocType === 1) {
    u(1);
    se();
    se();
    const n = ue();
    for (let i = 0; i < n; i++) se();
  }
  const maxNumRefFrames = ue();
  u(1);
  const widthMbs = ue() + 1;
  const heightUnits = ue() + 1;
  const frameMbsOnly = u(1);
  if (!frameMbsOnly) u(1);
  u(1); // direct_8x8_inference_flag
  let crop = [0, 0, 0, 0];
  if (u(1)) crop = [ue(), ue(), ue(), ue()];

  const cropX = chromaFormat === 0 ? 1 : chromaFormat === 3 ? 1 : 2;
  const cropY = (chromaFormat === 1 ? 2 : 1) * (2 - frameMbsOnly);
  const info: SpsInfo = {
    profile,
    level,
    width: widthMbs * 16 - cropX * (crop[0] + crop[1]),
    height: (2 - frameMbsOnly) * heightUnits * 16 - cropY * (crop[2] + crop[3]),
    maxNumRefFrames,
    vui: false,
    bitstreamRestriction: false,
    maxNumReorderFrames: null,
    maxDecFrameBuffering: null,
  };

  // Defaults from the spec (E.2.1) unless the phone sent its own values.
  const restriction = { mvOverBoundaries: 1, bytesPerPicDenom: 2, bitsPerMbDenom: 1, mvH: 15, mvV: 15, decBuffering: Math.max(1, maxNumRefFrames) };
  const writeRestriction = () => {
    w.bit(1); // bitstream_restriction_flag
    w.bit(restriction.mvOverBoundaries);
    w.ue(restriction.bytesPerPicDenom);
    w.ue(restriction.bitsPerMbDenom);
    w.ue(restriction.mvH);
    w.ue(restriction.mvV);
    w.ue(0); // max_num_reorder_frames: show every frame at once
    w.ue(restriction.decBuffering);
  };

  info.vui = r.bit() === 1;
  if (!info.vui) {
    w.bit(1);
    // An empty VUI except for the restriction block: aspect ratio, overscan,
    // video signal, chroma location, timing, NAL HRD, VCL HRD, pic struct.
    for (let i = 0; i < 8; i++) w.bit(0);
    writeRestriction();
    return { info, nal: lowLatency ? concat(nal.subarray(0, 1), escapeRbsp(w.finish())) : null };
  }
  w.bit(1);
  if (u(1)) {
    if (u(8) === 255) {
      u(16);
      u(16);
    }
  }
  if (u(1)) u(1);
  if (u(1)) {
    u(3);
    u(1);
    if (u(1)) {
      u(8);
      u(8);
      u(8);
    }
  }
  if (u(1)) {
    ue();
    ue();
  }
  if (u(1)) {
    u(32);
    u(32);
    u(1);
  }
  const hrd = () => {
    const cpbCnt = ue() + 1;
    u(4);
    u(4);
    for (let i = 0; i < cpbCnt; i++) {
      ue();
      ue();
      u(1);
    }
    u(5);
    u(5);
    u(5);
    u(5);
  };
  const nalHrd = u(1);
  if (nalHrd) hrd();
  const vclHrd = u(1);
  if (vclHrd) hrd();
  if (nalHrd || vclHrd) u(1);
  u(1); // pic_struct_present_flag
  info.bitstreamRestriction = r.bit() === 1;
  if (info.bitstreamRestriction) {
    restriction.mvOverBoundaries = r.bit();
    restriction.bytesPerPicDenom = r.ue();
    restriction.bitsPerMbDenom = r.ue();
    restriction.mvH = r.ue();
    restriction.mvV = r.ue();
    info.maxNumReorderFrames = r.ue();
    info.maxDecFrameBuffering = r.ue();
    restriction.decBuffering = Math.max(info.maxDecFrameBuffering, restriction.decBuffering);
  }
  writeRestriction();
  return { info, nal: lowLatency ? concat(nal.subarray(0, 1), escapeRbsp(w.finish())) : null };
}

/**
 * Rebuilds a config packet (SPS + PPS, Annex B) with low-latency SPS units.
 * Falls back to the original bytes if anything cannot be parsed.
 */
export function lowLatencyConfig(config: Uint8Array): Uint8Array {
  try {
    const start = new Uint8Array([0, 0, 0, 1]);
    const parts: Uint8Array[] = [];
    for (const nal of nalUnits(config)) {
      parts.push(start);
      if ((nal[0] & 0x1f) === 7) {
        const { info, nal: fixed } = processSps(nal, true);
        parts.push(info.maxNumReorderFrames === 0 || !fixed ? nal : fixed);
      } else {
        parts.push(nal);
      }
    }
    return parts.length ? concat(...parts) : config;
  } catch {
    return config;
  }
}

export function spsInfo(config: Uint8Array): SpsInfo | null {
  for (const nal of nalUnits(config)) {
    if ((nal[0] & 0x1f) === 7) {
      try {
        return processSps(nal).info;
      } catch {
        return null;
      }
    }
  }
  return null;
}
