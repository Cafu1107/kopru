import { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ArrowCounterClockwise,
  ArrowsIn,
  ArrowsOut,
  BellSimple,
  Camera,
  CaretLeft,
  Circle,
  DeviceMobileCamera,
  DownloadSimple,
  Power,
  Record,
  SpeakerHigh,
  SpeakerSlash,
  SpeakerSimpleHigh,
  SpeakerSimpleLow,
  Square,
  SquaresFour,
  Sun,
  SunDim,
  X,
} from '@phosphor-icons/react';
import { api, bridgeUrl, type Device, type MirrorInfo, type MirrorOptions, type Quality } from '../lib/api';
import { AudioPlayer } from '../mirror/audio';
import { Key, intentFor, isPlainAscii } from '../mirror/input';
import * as P from '../mirror/protocol';
import { Recorder } from '../mirror/recorder';
import { VideoPlayer } from '../mirror/video';
import { errorText } from '../i18n';
import { tNow, useStore, useT } from '../store';
import { clock, useInterval } from './kit';
import { useDropTarget } from '../lib/drop';

type Phase = 'idle' | 'connecting' | 'live' | 'ended' | 'error';

export function optionsFor(quality: Quality, wireless: boolean, audio: boolean, opus: boolean, stayAwake: boolean): MirrorOptions {
  const presets = {
    fast: { maxSize: 1024, bitRate: 4_000_000, maxFps: 30 },
    balanced: { maxSize: 1600, bitRate: 8_000_000, maxFps: 60 },
    sharp: { maxSize: 0, bitRate: 16_000_000, maxFps: 60 },
  };
  const q = quality === 'auto' ? (wireless ? { maxSize: 1280, bitRate: 5_000_000, maxFps: 45 } : { maxSize: 1920, bitRate: 12_000_000, maxFps: 60 }) : presets[quality];
  return { video: true, ...q, audio, audioCodec: opus ? 'opus' : 'raw', stayAwake };
}

interface Props {
  device: Device;
  /** Files dropped on the screen go to Downloads (APKs are installed). */
  onDropFiles: (paths: string[]) => void;
}

export function MirrorView({ device, onDropFiles }: Props) {
  const t = useT();
  const fullscreen = useStore((s) => s.fullscreen);
  const dragOver = useStore((s) => s.dragOver);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [info, setInfo] = useState<MirrorInfo | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [display, setDisplay] = useState({ w: 0, h: 0 });
  const [sound, setSound] = useState(true);
  const [screenOff, setScreenOff] = useState(false);
  const [recording, setRecording] = useState<Recorder | null>(null);
  const [recSec, setRecSec] = useState(0);
  const [fps, setFps] = useState(0);
  const [warnInject, setWarnInject] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const videoRef = useRef<VideoPlayer | null>(null);
  const audioRef = useRef<AudioPlayer | null>(null);
  const idRef = useRef<string | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const pressed = useRef(false);
  const notifOpen = useRef(false);
  // Characters the phone cannot type go through its clipboard. Typed quickly,
  // they are collected and pasted together: each paste is asynchronous, so a
  // new clipboard value could overtake the previous paste.
  const pasteBuf = useRef('');
  const pasteTimer = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  phaseRef.current = phase;

  useDropTarget(`mirror:${device.serial}`, onDropFiles);

  const send = useCallback((msg: Uint8Array) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(msg);
  }, []);

  const teardown = useCallback(() => {
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    if (idRef.current) void api.mirrorStop(idRef.current);
    idRef.current = null;
    videoRef.current?.close();
    videoRef.current = null;
    audioRef.current?.close();
    audioRef.current = null;
  }, []);

  const start = useCallback(async () => {
    if (!VideoPlayer.supported()) {
      setPhase('error');
      setError(t('mirror.noCodec'));
      return;
    }
    teardown();
    setPhase('connecting');
    setError('');
    setWarnInject(false);
    setScreenOff(false);
    const s = useStore.getState().settings;
    try {
      const opus = await AudioPlayer.opusSupported();
      const opts = optionsFor(s?.quality ?? 'auto', device.connection === 'wifi', s?.audio ?? true, opus, s?.stayAwake ?? true);
      const mi = await api.mirrorStart(device.serial, opts);
      idRef.current = mi.id;
      setInfo(mi);
      const canvas = canvasRef.current!;
      videoRef.current = new VideoPlayer(
        canvas,
        () => send(P.simple(P.MsgType.ResetVideo)),
        () => setPhase('live'),
        (st) => setFps(st.fps),
      );
      if (mi.audio) {
        audioRef.current = new AudioPlayer(mi.audio);
        audioRef.current.volume = sound ? 1 : 0;
      }
      const ws = new WebSocket(bridgeUrl(`/mirror/${mi.id}`, {}, true));
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          const msg = JSON.parse(ev.data) as { t: string; reason?: string; code?: string };
          if (msg.t === 'end') {
            setPhase((p) => (p === 'connecting' ? 'error' : 'ended'));
            if (msg.reason && !/^server stopped: *$/.test(msg.reason)) setError(msg.reason);
          } else if (msg.t === 'warn' && msg.code === 'INJECT_EVENTS') {
            setWarnInject(true);
          }
          return;
        }
        const buf = new Uint8Array(ev.data as ArrayBuffer);
        switch (buf[0]) {
          case P.StreamMsg.VideoSession: {
            const { width, height } = P.parseSession(buf);
            videoRef.current?.session(width, height);
            sizeRef.current = { w: width, h: height };
            setSize({ w: width, h: height });
            break;
          }
          case P.StreamMsg.Video:
            videoRef.current?.packet(P.parseMediaPacket(buf));
            break;
          case P.StreamMsg.Audio:
            audioRef.current?.packet(P.parseMediaPacket(buf));
            break;
        }
      };
      ws.onclose = () => {
        if (wsRef.current === ws) setPhase((p) => (p === 'connecting' ? 'error' : 'ended'));
      };
    } catch (e) {
      teardown();
      setPhase('error');
      setError(errorText(tNow(), e));
    }
  }, [device.serial, device.connection, send, teardown, t, sound]);

  // Stop when the phone goes away or the view unmounts.
  useEffect(() => () => teardown(), [teardown]);
  useEffect(() => {
    if (device.state !== 'device' && phaseRef.current !== 'idle') {
      teardown();
      setPhase('ended');
    }
  }, [device.state, teardown]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = sound ? 1 : 0;
  }, [sound]);

  // Fit the picture into the available space.
  useEffect(() => {
    const stage = stageRef.current;
    const col = colRef.current;
    if (!stage || !col) return;
    const fit = () => {
      const { w, h } = sizeRef.current;
      if (!w || !h) return;
      const body = col.parentElement as HTMLElement;
      const frame = 14;
      const nav = 46; // back/home/recents row under the phone
      const rail = 58; // side toolbar and its gap
      const pad = 36;
      const availH = stage.clientHeight - 24 - frame - nav;
      const maxColW = fullscreen ? body.clientWidth : Math.max(380, body.clientWidth * 0.6);
      let dh = availH;
      let dw = (dh * w) / h;
      if (dw + frame + rail + pad > maxColW) {
        dw = maxColW - frame - rail - pad;
        dh = (dw * h) / w;
      }
      dw = Math.max(120, Math.floor(dw));
      dh = Math.max(120, Math.floor(dh));
      setDisplay({ w: dw, h: dh });
      if (!fullscreen) col.style.setProperty('--mirror-w', `${Math.max(380, dw + frame + rail + pad)}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    ro.observe(col.parentElement as HTMLElement);
    return () => ro.disconnect();
  }, [size, fullscreen]);

  useEffect(() => {
    if (fullscreen) return;
    if (phase === 'idle' || phase === 'error') colRef.current?.style.removeProperty('--mirror-w');
  }, [phase, fullscreen]);

  useInterval(() => recording && setRecSec((Date.now() - recording.startedAt) / 1000), recording ? 500 : null);

  // ------------------------------------------------------------ input

  const pos = (e: { clientX: number; clientY: number }): P.Position => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    const { w, h } = sizeRef.current;
    const x = Math.min(w - 1, Math.max(0, ((e.clientX - r.left) * w) / r.width));
    const y = Math.min(h - 1, Math.max(0, ((e.clientY - r.top) * h) / r.height));
    return { x, y, width: w, height: h };
  };

  const flushPaste = () => {
    window.clearTimeout(pasteTimer.current);
    if (pasteBuf.current) {
      send(P.setClipboard(0n, pasteBuf.current, true));
      pasteBuf.current = '';
    }
  };

  const key = (code: number, meta = 0) => {
    send(P.keycode(P.KeyAction.Down, code, 0, meta));
    send(P.keycode(P.KeyAction.Up, code, 0, meta));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== 'live') return;
    e.currentTarget.focus();
    if (e.pointerType === 'touch') {
      send(P.touch(P.MotionAction.Down, BigInt(e.pointerId), pos(e), 1, 0, 0));
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 0) {
      pressed.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      send(P.touch(P.MotionAction.Down, P.POINTER_MOUSE, pos(e), 1, P.Button.Primary, P.Button.Primary));
    } else if (e.button === 2) {
      send(P.backOrScreenOn(P.KeyAction.Down));
    } else if (e.button === 1) {
      e.preventDefault();
      send(P.keycode(P.KeyAction.Down, Key.HOME));
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      if (e.buttons) send(P.touch(P.MotionAction.Move, BigInt(e.pointerId), pos(e), 1, 0, 0));
      return;
    }
    if (pressed.current) send(P.touch(P.MotionAction.Move, P.POINTER_MOUSE, pos(e), 1, 0, P.Button.Primary));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      send(P.touch(P.MotionAction.Up, BigInt(e.pointerId), pos(e), 0, 0, 0));
      return;
    }
    if (e.button === 0 && pressed.current) {
      pressed.current = false;
      send(P.touch(P.MotionAction.Up, P.POINTER_MOUSE, pos(e), 0, P.Button.Primary, 0));
    } else if (e.button === 2) {
      send(P.backOrScreenOn(P.KeyAction.Up));
    } else if (e.button === 1) {
      send(P.keycode(P.KeyAction.Up, Key.HOME));
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (phase !== 'live') return;
    const unit = e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 1 / 10 : 100;
    const clamp = (v: number) => Math.max(-16, Math.min(16, v));
    send(P.scroll(pos(e), clamp(-e.deltaX / unit), clamp(-e.deltaY / unit)));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (phase !== 'live' || e.nativeEvent.isComposing) return;
    if (e.key === 'F11') return; // handled globally
    const intent = intentFor({
      key: e.key,
      code: e.code,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      altGraph: e.getModifierState('AltGraph'),
    });
    switch (intent.kind) {
      case 'none':
        return;
      case 'paste':
        if (idRef.current) api.mirrorPaste(idRef.current).catch((err) => useStore.getState().toast('error', errorText(tNow(), err)));
        break;
      case 'copy':
        send(P.getClipboard(P.CopyKey.Copy));
        break;
      case 'cut':
        send(P.getClipboard(P.CopyKey.Cut));
        break;
      case 'key':
        flushPaste();
        send(P.keycode(P.KeyAction.Down, intent.code, e.repeat ? 1 : 0, intent.meta));
        break;
      case 'text':
        // Once a paste is pending, plain letters join it to keep the order.
        if (!isPlainAscii(intent.text) || pasteBuf.current) {
          pasteBuf.current += intent.text;
          window.clearTimeout(pasteTimer.current);
          pasteTimer.current = window.setTimeout(flushPaste, 180);
        } else {
          send(P.injectText(intent.text));
        }
        break;
    }
    e.preventDefault();
  };

  const onKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (phase !== 'live') return;
    const intent = intentFor({
      key: e.key,
      code: e.code,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      altGraph: e.getModifierState('AltGraph'),
    });
    if (intent.kind === 'key') {
      send(P.keycode(P.KeyAction.Up, intent.code, 0, intent.meta));
      e.preventDefault();
    }
  };

  // ------------------------------------------------------------ actions

  const toast = useStore((s) => s.toast);

  const screenshot = async () => {
    try {
      const path = await api.screenshot(device.serial);
      toast('ok', t('mirror.screenshotSaved'), { label: t('tr.show'), run: () => void api.reveal(path) });
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const toggleRecord = async () => {
    if (recording) {
      setRecording(null);
      try {
        const path = await recording.stop();
        toast('ok', t('mirror.recordSaved'), { label: t('tr.show'), run: () => void api.reveal(path) });
      } catch (e) {
        toast('error', errorText(t, e));
      }
      return;
    }
    try {
      const rec = await Recorder.start(canvasRef.current!, sound ? (audioRef.current?.recordStream() ?? null) : null);
      setRecSec(0);
      setRecording(rec);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const stop = async () => {
    if (recording) await toggleRecord();
    teardown();
    setPhase('idle');
    if (useStore.getState().fullscreen) void setFull(false);
  };

  const setFull = async (v: boolean) => {
    useStore.getState().setFullscreen(v);
    try {
      await getCurrentWindow().setFullscreen(v);
    } catch {
      /* window stays as is */
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F11' && phaseRef.current === 'live') {
        e.preventDefault();
        void setFull(!useStore.getState().fullscreen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const live = phase === 'live';
  const showCanvas = phase === 'live' || phase === 'connecting';
  const audioOk = !!info?.audio;

  const navKeys = (
    <div className="nav-keys">
      <button className="icon-btn" title={t('mirror.back')} disabled={!live} onClick={() => { send(P.backOrScreenOn(0)); send(P.backOrScreenOn(1)); }}>
        <CaretLeft size={19} weight="bold" />
      </button>
      <button className="icon-btn" title={t('mirror.home')} disabled={!live} onClick={() => key(Key.HOME)}>
        <Circle size={17} weight="bold" />
      </button>
      <button className="icon-btn" title={t('mirror.recents')} disabled={!live} onClick={() => key(Key.APP_SWITCH)}>
        <SquaresFour size={18} />
      </button>
    </div>
  );

  const rail = (
    <div className="rail">
      <button className="icon-btn" title={t('mirror.power')} disabled={!live} onClick={() => key(Key.POWER)}>
        <Power size={18} />
      </button>
      <button className="icon-btn" title={t('mirror.volUp')} disabled={!live} onClick={() => key(Key.VOLUME_UP)}>
        <SpeakerSimpleHigh size={18} />
      </button>
      <button className="icon-btn" title={t('mirror.volDown')} disabled={!live} onClick={() => key(Key.VOLUME_DOWN)}>
        <SpeakerSimpleLow size={18} />
      </button>
      <button className="icon-btn" title={t('mirror.rotate')} disabled={!live} onClick={() => send(P.simple(P.MsgType.RotateDevice))}>
        <ArrowCounterClockwise size={18} />
      </button>
      <button
        className="icon-btn"
        title={t('mirror.notifications')}
        disabled={!live}
        onClick={() => {
          send(P.simple(notifOpen.current ? P.MsgType.CollapsePanels : P.MsgType.ExpandNotifications));
          notifOpen.current = !notifOpen.current;
        }}
      >
        <BellSimple size={18} />
      </button>
      <span className="sep" />
      <button className="icon-btn" title={t('mirror.screenshot')} disabled={!live} onClick={screenshot}>
        <Camera size={18} />
      </button>
      <button className={`icon-btn${recording ? ' rec' : ''}`} title={recording ? t('mirror.stopRecord') : t('mirror.record')} disabled={!live} onClick={toggleRecord}>
        {recording ? <Square size={14} weight="fill" /> : <Record size={18} />}
      </button>
      <button
        className={`icon-btn${sound && audioOk ? ' on' : ''}`}
        title={!audioOk ? t('mirror.noSound') : sound ? t('mirror.soundOff') : t('mirror.soundOn')}
        disabled={!live || !audioOk}
        onClick={() => setSound((v) => !v)}
      >
        {sound && audioOk ? <SpeakerHigh size={18} /> : <SpeakerSlash size={18} />}
      </button>
      <button
        className={`icon-btn${screenOff ? ' on' : ''}`}
        title={screenOff ? t('mirror.screenOn') : t('mirror.screenOff')}
        disabled={!live}
        onClick={() => {
          send(P.displayPower(screenOff));
          setScreenOff(!screenOff);
        }}
      >
        {screenOff ? <SunDim size={18} /> : <Sun size={18} />}
      </button>
      <button className="icon-btn" title={fullscreen ? t('mirror.exitFullscreen') : t('mirror.fullscreen')} disabled={!live} onClick={() => void setFull(!fullscreen)}>
        {fullscreen ? <ArrowsIn size={18} /> : <ArrowsOut size={18} />}
      </button>
      <span className="sep" />
      <button className="icon-btn" title={t('mirror.stop')} onClick={stop}>
        <X size={18} />
      </button>
    </div>
  );

  return (
    <div className="mirror-col" ref={colRef} data-drop={`mirror:${device.serial}`}>
      <div className="mirror-stage" ref={stageRef}>
        {recording && <div className="rec-pill">{`${t('mirror.recording')} ${clock(recSec)}`}</div>}
        <div className={`phone-wrap${showCanvas ? '' : ' hidden'}`} style={phase === 'connecting' ? { opacity: 0.001, position: 'absolute' } : undefined}>
          <div className="phone-frame">
            <canvas
              ref={canvasRef}
              tabIndex={0}
              style={{ width: display.w || undefined, height: display.h || undefined }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onContextMenu={(e) => e.preventDefault()}
              onWheel={onWheel}
              onKeyDown={onKeyDown}
              onKeyUp={onKeyUp}
              onAuxClick={(e) => e.preventDefault()}
            />
          </div>
          {navKeys}
        </div>
        {live && rail}
        {!live && (
          <div className="mirror-placeholder">
            <div>
              {phase === 'connecting' ? (
                <>
                  <div className="spinner lg" />
                  <p>{t('mirror.connecting')}</p>
                </>
              ) : (
                <>
                  <DeviceMobileCamera size={40} weight="light" color="#ff7a47" />
                  {phase === 'error' && <p style={{ color: '#ffb59c' }}>{t('mirror.failed')}</p>}
                  {phase === 'ended' && <p>{t('mirror.ended')}</p>}
                  {phase === 'idle' && <p>{t('mirror.startHint')}</p>}
                  <button className="btn primary" onClick={start} disabled={device.state !== 'device'}>
                    {phase === 'idle' ? t('mirror.start') : t('mirror.retry')}
                  </button>
                  {error && phase === 'error' && (
                    <p className="selectable" style={{ fontSize: 11.5, maxHeight: 120, overflow: 'auto', overflowWrap: 'anywhere' }}>
                      {error}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {dragOver === `mirror:${device.serial}` && (
          <div className="drop-veil">
            <div>
              <DownloadSimple size={30} />
              {t('mirror.dropHint')}
            </div>
          </div>
        )}
      </div>

      <div className="mirror-foot">
        {warnInject ? (
          <div className="notice warn" style={{ textAlign: 'left' }}>
            {t('mirror.injectDenied')}
          </div>
        ) : live ? (
          <span>
            {t('mirror.typingHint')}
            {fps > 0 && <span className="mono" style={{ marginLeft: 8 }}>{t('mirror.stats', { fps })}</span>}
          </span>
        ) : null}
      </div>
    </div>
  );
}
