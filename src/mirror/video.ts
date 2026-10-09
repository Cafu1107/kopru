// Decodes the phone's H.264 stream with WebCodecs (hardware accelerated in
// WebView2) and paints the newest frame on a canvas.

import { codecString, concat, lowLatencyConfig } from './h264';
import type { MediaPacket } from './protocol';

/** Frames waiting in the decoder before we give up on them. */
const MAX_QUEUE = 30;

export interface VideoStats {
  fps: number;
  dropped: number;
}

export class VideoPlayer {
  private decoder: VideoDecoder | null = null;
  private codec = '';
  private config: Uint8Array | null = null;
  private needKey = true;
  private ctx: CanvasRenderingContext2D;
  private frames = 0;
  private dropped = 0;
  private lastStats = performance.now();
  private lastReset = 0;
  width = 0;
  height = 0;
  /** True once the first picture is on screen. */
  hasPicture = false;
  /** Counters for diagnostics (window.__kopruVideo in dev builds). */
  readonly debug = { packets: 0, keys: 0, configs: 0, decoded: 0, painted: 0, errors: 0, lastError: '' };

  constructor(
    private canvas: HTMLCanvasElement,
    /** Ask the phone for a fresh key frame (after drops or errors). */
    private requestKeyFrame: () => void,
    private onFirstFrame: () => void,
    private onStats?: (s: VideoStats) => void,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('canvas 2d unavailable');
    this.ctx = ctx;
    if (import.meta.env.DEV) (window as unknown as { __kopruVideo: VideoPlayer }).__kopruVideo = this;
  }

  static supported(): boolean {
    return typeof VideoDecoder !== 'undefined';
  }

  /** A new capture session (start or rotation) with its frame size. */
  session(width: number, height: number) {
    this.width = width;
    this.height = height;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  packet(p: MediaPacket) {
    this.debug.packets++;
    if (p.key) this.debug.keys++;
    if (p.config) {
      this.debug.configs++;
      this.config = lowLatencyConfig(p.data.slice());
      const codec = codecString(this.config);
      if (codec && codec !== this.codec) {
        this.codec = codec;
        this.reset();
      }
      return;
    }
    if (!this.decoder || this.decoder.state !== 'configured') {
      if (!p.key || !this.configure()) return;
    }
    const dec = this.decoder!;
    if (this.needKey && !p.key) {
      this.dropped++;
      // Keep asking until a key frame arrives (a request can get lost in a
      // capture restart).
      this.askKeyFrame();
      return;
    }
    // Really falling behind (about half a second of frames): skip to the next
    // key frame instead of piling up latency. The hardware decoder needs a
    // moment to start, so this only applies once pictures are flowing.
    if (!p.key && this.hasPicture && dec.decodeQueueSize > MAX_QUEUE) {
      this.dropped++;
      this.needKey = true;
      this.askKeyFrame();
      return;
    }
    // The decoder reads SPS/PPS in-band (Annex B), so key frames carry them.
    const data = p.key && this.config ? concat(this.config, p.data) : p.data;
    try {
      dec.decode(new EncodedVideoChunk({ type: p.key ? 'key' : 'delta', timestamp: p.pts, data }));
      if (p.key) this.needKey = false;
    } catch {
      this.reset();
      this.askKeyFrame();
    }
  }

  private askKeyFrame() {
    const now = performance.now();
    if (now - this.lastReset > 1000) {
      this.lastReset = now;
      this.requestKeyFrame();
    }
  }

  private configure(): boolean {
    if (!this.codec) return false;
    this.decoder?.close();
    this.decoder = new VideoDecoder({
      output: (frame) => this.onFrame(frame),
      error: (e) => {
        this.debug.errors++;
        this.debug.lastError = String(e);
        this.decoder = null;
        this.needKey = true;
        this.askKeyFrame();
      },
    });
    this.decoder.configure({
      codec: this.codec,
      optimizeForLatency: true,
      // WebView2's hardware H.264 decoder holds 12-16 frames before it shows
      // anything (measured), which freezes a mostly still phone screen. The
      // software decoder shows every frame at once and is light at these sizes.
      hardwareAcceleration: (window as unknown as { __kopruHw?: HardwareAcceleration }).__kopruHw ?? 'prefer-software',
    });
    this.needKey = true;
    return true;
  }

  private reset() {
    try {
      this.decoder?.close();
    } catch {
      /* already closed */
    }
    this.decoder = null;
    this.needKey = true;
  }

  /** Draws right away: no requestAnimationFrame, which stops while the
   *  window is covered (recordings and the stats must keep going). */
  private onFrame(frame: VideoFrame) {
    this.debug.decoded++;
    const w = frame.displayWidth;
    const h = frame.displayHeight;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.width = w;
      this.height = h;
    }
    this.ctx.drawImage(frame, 0, 0, w, h);
    frame.close();
    this.frames++;
    this.debug.painted++;
    if (!this.hasPicture) {
      this.hasPicture = true;
      this.onFirstFrame();
    }
    const now = performance.now();
    if (now - this.lastStats >= 1000) {
      this.onStats?.({ fps: Math.round((this.frames * 1000) / (now - this.lastStats)), dropped: this.dropped });
      this.frames = 0;
      this.lastStats = now;
    }
  }

  close() {
    this.reset();
  }
}
