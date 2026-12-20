import { useEffect, useRef, useState } from 'react';
import { MAX_VOICE_SECONDS, VOICE_BARS, VoiceInfo } from '@obscura/core';
import { duration } from '../format';
import { Pause, Play, Send, Trash } from './Icons';

const FORMATS = [
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/mp4', 'm4a'],
  ['audio/ogg;codecs=opus', 'ogg'],
] as const;
const format = () => FORMATS.find(([type]) => MediaRecorder.isTypeSupported(type));

/** Needs HTTPS (or localhost) and a browser that can record something the other side can play. */
export const canRecord = () => !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && !!format();

export interface Clip extends VoiceInfo {
  data: Uint8Array;
  name: string;
  mime: string;
}

function micError(e: unknown): string {
  const name = (e as Error).name;
  if (name === 'NotAllowedError') return 'Microphone access is blocked. Allow it in your browser settings for this site.';
  if (name === 'NotFoundError') return 'No microphone found';
  return 'Could not start the microphone';
}

/** Squeeze loudness samples into a fixed number of bars, so the count says nothing about the length. */
function bars(levels: number[]): number[] {
  const top = Math.max(0.05, ...levels);
  return Array.from({ length: VOICE_BARS }, (_, i) => {
    const part = levels.slice(Math.floor((i * levels.length) / VOICE_BARS), Math.max(1, Math.ceil(((i + 1) * levels.length) / VOICE_BARS)));
    return Math.round((Math.max(0, ...part) / top) * 15);
  });
}

/**
 * The microphone is open only while this is on screen: unmounting for any
 * reason (cancel, leaving the chat, locking) stops it and drops the audio.
 * The recording stays in memory until it is encrypted and sent.
 */
export function VoiceRecorder(props: { onDone: (clip: Clip) => void; onCancel: (why?: string) => void }) {
  const [seconds, setSeconds] = useState(0);
  const [live, setLive] = useState<number[]>([]);
  const [state, setState] = useState<'starting' | 'recording' | 'full'>('starting');
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const levels = useRef<number[]>([]);
  const length = useRef(0);
  const sendButton = useRef<HTMLButtonElement>(null);
  const cancel = useRef(props.onCancel);
  cancel.current = props.onCancel;

  useEffect(() => {
    let over = false;
    let stream: MediaStream | null = null;
    let audio: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const release = () => {
      over = true;
      clearInterval(timer);
      const r = recorder.current;
      if (r) r.ondataavailable = null;
      if (r && r.state !== 'inactive') r.stop();
      stream?.getTracks().forEach((t) => t.stop());
      void audio?.close().catch(() => undefined);
      chunks.current = [];
    };
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
        if (over) return stream.getTracks().forEach((t) => t.stop()); // left while the permission prompt was open
        const r = new MediaRecorder(stream, { mimeType: format()![0], audioBitsPerSecond: 32_000 });
        recorder.current = r;
        r.ondataavailable = (e) => void (e.data.size && chunks.current.push(e.data));
        r.start(250);
        const started = performance.now();
        setState('recording');
        audio = new AudioContext();
        const meter = audio.createAnalyser();
        meter.fftSize = 1024;
        audio.createMediaStreamSource(stream).connect(meter);
        const wave = new Float32Array(meter.fftSize);
        timer = setInterval(() => {
          meter.getFloatTimeDomainData(wave);
          levels.current.push(Math.sqrt(wave.reduce((s, x) => s + x * x, 0) / wave.length));
          length.current = Math.min(MAX_VOICE_SECONDS, (performance.now() - started) / 1000);
          setSeconds(length.current);
          setLive(levels.current.slice(-VOICE_BARS));
          if (length.current >= MAX_VOICE_SECONDS) {
            clearInterval(timer);
            r.stop();
            stream!.getTracks().forEach((t) => t.stop());
            setState('full');
          }
        }, 100);
      } catch (e) {
        release();
        cancel.current(micError(e));
      }
    })();
    window.addEventListener('pagehide', release);
    return () => {
      window.removeEventListener('pagehide', release);
      release();
    };
  }, []);

  useEffect(() => {
    if (state !== 'starting') sendButton.current?.focus();
  }, [state]);

  async function finish() {
    const r = recorder.current;
    if (!r) return;
    if (length.current < 0.7) return props.onCancel('Too short. Tap the microphone, speak, then tap send.');
    if (r.state !== 'inactive') {
      const stopped = new Promise((done) => r.addEventListener('stop', done, { once: true }));
      r.stop();
      await stopped;
    }
    const [type, ext] = format()!;
    const data = new Uint8Array(await new Blob(chunks.current).arrayBuffer());
    if (!data.length) return props.onCancel('Nothing was recorded');
    props.onDone({ data, name: `Voice message.${ext}`, mime: type.split(';')[0], duration: Math.round(length.current * 10) / 10, wave: bars(levels.current) });
  }

  const top = Math.max(0.05, ...live);
  return (
    <div className="recorder" role="group" aria-label="Voice message" onKeyDown={(e) => e.key === 'Escape' && props.onCancel()}>
      <button className="icon" onClick={() => props.onCancel()} aria-label="Cancel recording">
        <Trash size={26} />
      </button>
      <div className="recorder-live">
        <span role="status">{state === 'starting' ? 'Waiting for the microphone' : state === 'full' ? 'Time limit reached' : 'Recording'}</span>
        <span className="recorder-meter" aria-hidden="true">
          {Array.from({ length: VOICE_BARS }, (_, i) => (
            <i key={i} style={{ height: `${8 + ((live[i - VOICE_BARS + live.length] ?? 0) / top) * 92}%` }} />
          ))}
        </span>
        <span className="recorder-time">{duration(seconds)}</span>
      </div>
      <button ref={sendButton} className="shutter send" onClick={() => void finish()} disabled={state === 'starting'} aria-label="Send voice message">
        <Send size={26} />
      </button>
    </div>
  );
}

let playing: HTMLAudioElement | null = null;
const SPEEDS = [1, 1.5, 2];

export function VoicePlayer(props: { url: string; voice: VoiceInfo; from: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [speed, setSpeed] = useState(0);
  const total = props.voice.duration;

  useEffect(() => {
    const a = audio.current!;
    // Browser recordings have no length in the file, which breaks seeking until the end has been visited once.
    const measure = () => {
      if (Number.isFinite(a.duration)) return;
      a.addEventListener('durationchange', () => (a.currentTime = 0), { once: true });
      a.currentTime = 1e7;
    };
    a.addEventListener('loadedmetadata', measure, { once: true });
    return () => {
      a.removeEventListener('loadedmetadata', measure);
      a.pause();
      if (playing === a) playing = null;
    };
  }, []);

  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setAt(Math.min(total, audio.current!.currentTime)), 100);
    return () => clearInterval(t);
  }, [on, total]);

  function toggle() {
    const a = audio.current!;
    if (!a.paused) return a.pause();
    if (playing && playing !== a) playing.pause();
    playing = a;
    a.playbackRate = SPEEDS[speed];
    void a.play().catch(() => setOn(false));
  }

  return (
    <div className="voice" role="group" aria-label={`Voice message from ${props.from}, ${duration(total)}`}>
      <audio
        ref={audio}
        src={props.url}
        preload="metadata"
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
        onEnded={() => {
          setOn(false);
          setAt(0);
          audio.current!.currentTime = 0;
        }}
      />
      <button className="voice-play" onClick={toggle} aria-label={on ? 'Pause' : 'Play'}>
        {on ? <Pause /> : <Play />}
      </button>
      <div className="voice-track">
        <svg viewBox={`0 0 ${VOICE_BARS * 4} 32`} preserveAspectRatio="none" aria-hidden="true">
          {props.voice.wave.map((v, i) => (
            <rect key={i} className={i / VOICE_BARS < at / total ? 'done' : ''} x={i * 4} y={14 - v * 0.9} width="2.6" height={4 + v * 1.8} />
          ))}
        </svg>
        <input
          type="range"
          min={0}
          max={total}
          step={0.1}
          value={at}
          aria-label="Position"
          aria-valuetext={`${duration(at)} of ${duration(total)}`}
          onChange={(e) => {
            const t = Number(e.target.value);
            audio.current!.currentTime = t;
            setAt(t);
          }}
        />
      </div>
      <span className="voice-time">{duration(on || at ? at : total)}</span>
      <button
        className="voice-speed"
        aria-label={`Speed ${SPEEDS[speed]} times`}
        onClick={() => {
          const next = (speed + 1) % SPEEDS.length;
          setSpeed(next);
          audio.current!.playbackRate = SPEEDS[next];
        }}
      >
        {SPEEDS[speed]}×
      </button>
    </div>
  );
}
