// Records the phone screen (and sound) with MediaRecorder, streaming the file
// to the PC disk through the bridge while recording.

import { bridgeUrl } from '../lib/api';

const TYPES: { mime: string; ext: 'mp4' | 'webm' }[] = [
  { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4' },
  { mime: 'video/mp4;codecs=avc1.640028,opus', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
];

export class Recorder {
  private rec: MediaRecorder;
  private id = '';
  private chain: Promise<unknown> = Promise.resolve();
  private failed: string | null = null;
  readonly startedAt = Date.now();

  private constructor(rec: MediaRecorder) {
    this.rec = rec;
  }

  static async start(canvas: HTMLCanvasElement, audio: MediaStream | null): Promise<Recorder> {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t.mime));
    if (!type) throw new Error('RECORDING_UNSUPPORTED');
    const stream = canvas.captureStream(30);
    audio?.getAudioTracks().forEach((t) => stream.addTrack(t));
    const rec = new MediaRecorder(stream, {
      mimeType: type.mime,
      videoBitsPerSecond: 8_000_000,
      audioBitsPerSecond: 160_000,
    });
    const r = new Recorder(rec);
    const res = await fetch(bridgeUrl('/rec', { op: 'start', ext: type.ext }), { method: 'POST' });
    if (!res.ok) throw new Error(await res.text());
    r.id = await res.text();
    try {
      r.begin();
    } catch (e) {
      // Do not leave an empty file behind.
      await fetch(bridgeUrl('/rec', { op: 'abort', id: r.id }), { method: 'POST' }).catch(() => {});
      throw e;
    }
    return r;
  }

  private begin() {
    this.rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      this.chain = this.chain.then(async () => {
        const up = await fetch(bridgeUrl('/rec', { op: 'chunk', id: this.id }), { method: 'POST', body: e.data });
        if (!up.ok) this.failed = `HTTP ${up.status}`;
      });
    };
    this.rec.start(1000);
  }

  /** Stops and returns the saved file path. */
  async stop(): Promise<string> {
    if (this.rec.state !== 'inactive') {
      const stopped = new Promise((ok) => (this.rec.onstop = ok));
      this.rec.stop();
      await stopped;
    }
    this.rec.stream.getTracks().forEach((t) => t.stop());
    await this.chain;
    const res = await fetch(bridgeUrl('/rec', { op: 'finish', id: this.id }), { method: 'POST' });
    if (this.failed) throw new Error(this.failed);
    if (!res.ok) throw new Error(await res.text());
    return res.text();
  }
}
