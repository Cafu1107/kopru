// Plays the phone's sound: Opus decoded with WebCodecs (or raw PCM),
// scheduled with a small, steady buffer so it stays in sync with the picture.

import type { MediaPacket } from './protocol';

const RATE = 48000;
const CHANNELS = 2;
/** Target delay between receiving sound and hearing it. */
const LEAD = 0.06;
/** Above this much queued audio, drop data to catch up. */
const MAX_AHEAD = 0.3;

export class AudioPlayer {
  readonly ctx: AudioContext;
  private gain: GainNode;
  private decoder: AudioDecoder | null = null;
  private next = 0;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  /** Counters for diagnostics (window.__kopruAudio in dev builds). */
  readonly debug = { packets: 0, decoded: 0, scheduled: 0, dropped: 0, errors: 0 };

  constructor(private codec: 'opus' | 'raw') {
    this.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
    if (import.meta.env.DEV) (window as unknown as { __kopruAudio: AudioPlayer }).__kopruAudio = this;
  }

  static async opusSupported(): Promise<boolean> {
    if (typeof AudioDecoder === 'undefined') return false;
    try {
      const r = await AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: RATE, numberOfChannels: CHANNELS });
      return !!r.supported;
    } catch {
      return false;
    }
  }

  set volume(v: number) {
    this.gain.gain.value = v;
  }

  /** A stream carrying the phone sound, for screen recordings. */
  recordStream(): MediaStream {
    if (!this.recordDest) {
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.gain.connect(this.recordDest);
    }
    return this.recordDest.stream;
  }

  packet(p: MediaPacket) {
    this.debug.packets++;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.codec === 'raw') {
      if (!p.config) this.playPcm(p.data);
      return;
    }
    if (p.config) {
      this.decoder?.close();
      this.decoder = new AudioDecoder({
        output: (d) => this.playDecoded(d),
        error: () => {
          this.debug.errors++;
          this.decoder = null;
        },
      });
      this.decoder.configure({
        codec: 'opus',
        sampleRate: RATE,
        numberOfChannels: CHANNELS,
        description: p.data.slice(),
      });
      return;
    }
    if (!this.decoder || this.decoder.state !== 'configured') return;
    try {
      this.decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: p.pts, data: p.data }));
    } catch {
      /* skip a broken packet */
    }
  }

  private playDecoded(d: AudioData) {
    this.debug.decoded++;
    const frames = d.numberOfFrames;
    const buf = this.ctx.createBuffer(d.numberOfChannels, frames, d.sampleRate);
    for (let c = 0; c < d.numberOfChannels; c++) {
      const plane = new Float32Array(frames);
      d.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
      buf.copyToChannel(plane, c);
    }
    d.close();
    this.schedule(buf);
  }

  /** Signed 16-bit little-endian interleaved stereo. */
  private playPcm(data: Uint8Array) {
    const frames = Math.floor(data.length / 4);
    if (!frames) return;
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const buf = this.ctx.createBuffer(CHANNELS, frames, RATE);
    const l = new Float32Array(frames);
    const r = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      l[i] = v.getInt16(i * 4, true) / 32768;
      r[i] = v.getInt16(i * 4 + 2, true) / 32768;
    }
    buf.copyToChannel(l, 0);
    buf.copyToChannel(r, 1);
    this.schedule(buf);
  }

  private schedule(buf: AudioBuffer) {
    const now = this.ctx.currentTime;
    if (this.next < now + 0.01) this.next = now + LEAD;
    if (this.next > now + MAX_AHEAD) {
      this.debug.dropped++; // too far behind real time
      return;
    }
    this.debug.scheduled++;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gain);
    src.start(this.next);
    this.next += buf.duration;
  }

  close() {
    try {
      this.decoder?.close();
    } catch {
      /* already closed */
    }
    void this.ctx.close();
  }
}
