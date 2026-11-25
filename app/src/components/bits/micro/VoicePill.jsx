import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Mic, Loader2 } from 'lucide-react';
import { transcribeAudio } from '../../../lib/api.js';

import './VoicePill.css';

const LOOP = 4.8;
const SYLLABLES = [
  [0.1, 0.16, 0.9],
  [0.3, 0.12, 0.7],
  [0.5, 0.2, 1],
  [0.95, 0.14, 0.8],
  [1.15, 0.1, 0.6],
  [1.3, 0.22, 0.95],
  [1.9, 0.16, 0.85],
  [2.12, 0.12, 0.7],
  [2.3, 0.18, 0.9],
  [2.55, 0.1, 0.5],
  [3.05, 0.24, 1],
  [3.4, 0.12, 0.75],
  [3.6, 0.16, 0.9]
];
const MIC_BINS = [
  [1, 4],
  [4, 11],
  [11, 33]
];
const MIC_GAIN = 2.2;
const DT_MAX = 0.05;
const SLIDE_MIN = 4;
const WAVE_EVERY = 4;
const WAVE_MAX = 80;

const simulatedLevel = t => {
  const u = t % LOOP;
  let a = 0.06;
  for (const [s, d, p] of SYLLABLES) {
    const x = (u - s) / d;
    if (x >= 0 && x <= 1) a = Math.max(a, p * 0.5 * (1 - Math.cos(2 * Math.PI * x)));
  }
  return a * (0.7 + 0.3 * Math.abs(Math.sin(2 * Math.PI * 7.1 * u)));
};
const micLevel = (analyser, buf) => {
  analyser.getByteFrequencyData(buf);
  let total = 0;
  for (const [lo, hi] of MIC_BINS) {
    let s = 0;
    for (let i = lo; i < hi; i += 1) s += buf[i];
    total += s / ((hi - lo) * 255);
  }
  return (total / MIC_BINS.length) * MIC_GAIN;
};
const drawWave = (s, canvas, level, color, floor) => {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(1, Math.round(rect.width * dpr));
  const H = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  s.acc = Math.max(s.acc, level);
  s.tick = (s.tick + 1) % WAVE_EVERY;
  if (s.tick === 0) {
    s.hist.push(s.acc);
    s.acc = 0;
    if (s.hist.length > WAVE_MAX) s.hist.shift();
  }
  const bw = 2 * dpr;
  const step = 3 * dpr;
  const shift = (s.tick / WAVE_EVERY) * step;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = color;
  for (let i = 0; i < s.hist.length; i += 1) {
    const v = s.hist[s.hist.length - 1 - i];
    const x = W - (i + 1) * step - shift;
    if (x + bw < 0) break;
    const h = Math.max(bw, (floor + (1 - floor) * v) * H);
    const t = Math.min(1, Math.max(0, (x + bw / 2) / (W * 0.55)));
    const fade = t * t * (3 - 2 * t);
    ctx.globalAlpha = (0.35 + 0.65 * v) * fade;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, (H - h) / 2, bw, h, bw / 2);
    else ctx.rect(x, (H - h) / 2, bw, h);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
};
const clock = ms => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const openMic = async s => {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
  s.audio ??= { ctx: new Ctx() };
  const a = s.audio;
  if (a.ctx.state === 'suspended') a.ctx.resume();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  if (!s.listening) {
    stream.getTracks().forEach(t => t.stop());
    return;
  }
  a.stream = stream;
  a.src = a.ctx.createMediaStreamSource(stream);
  a.analyser = a.ctx.createAnalyser();
  a.analyser.fftSize = 256;
  a.analyser.smoothingTimeConstant = 0;
  a.src.connect(a.analyser);
  a.buf = new Uint8Array(a.analyser.frequencyBinCount);
  if (s.capture === 'speech' && typeof window.MediaRecorder !== 'undefined') {
    try {
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
        .find(type => window.MediaRecorder.isTypeSupported?.(type));
      const recorder = new window.MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      a.recorder = recorder;
      a.mime = recorder.mimeType || mime || 'audio/webm';
      a.chunks = [];
      a.recorderDone = new Promise(resolve => {
        recorder.onstop = () => resolve();
      });
      recorder.ondataavailable = event => {
        if (event.data && event.data.size > 0) a.chunks.push(event.data);
      };
      recorder.start(200);
    } catch {
      a.recorder = null;
    }
  }
};
const closeMic = s => {
  const a = s.audio;
  if (!a) return;
  if (a.recorder?.state === 'recording') {
    try { a.recorder.stop(); } catch { /* ignore */ }
  }
  a.stream?.getTracks().forEach(t => t.stop());
  a.src?.disconnect();
  a.stream = null;
  a.src = null;
  a.analyser = null;
  a.buf = null;
};
const takeMicRecording = async s => {
  const a = s.audio;
  if (!a?.chunks?.length && !a?.recorder) return null;
  if (a.recorder?.state === 'recording') {
    try { a.recorder.stop(); } catch { /* ignore */ }
  }
  if (a.recorderDone) await Promise.race([a.recorderDone, new Promise(r => setTimeout(r, 1200))]);
  const chunks = a.chunks || [];
  const mime = a.mime || 'audio/webm';
  a.chunks = [];
  a.recorder = null;
  a.recorderDone = null;
  const blob = new Blob(chunks, { type: mime });
  return blob.size >= 700 ? { blob, mime } : null;
};

const blobToBase64 = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]+,/, ''));
  reader.onerror = () => reject(new Error('无法读取录音'));
  reader.readAsDataURL(blob);
});

export default function VoicePill({
  accentColor = '#f5f5f5',
  iconColor = '#a1a1aa',
  background = '#27272a',
  size = 28,
  shape = 'pill',
  reach = 8,
  showTime = true,
  waveform = true,
  slideToCancel = true,
  cancelDistance = 64,
  attack = 40,
  release = 240,
  sensitivity = 1,
  floor = 0.1,
  openDuration = 200,
  pressScale = 0.95,
  mode = 'auto',
  holdAfter = 300,
  reactive = 'simulated',
  disabled = false,
  ariaLabel = '语音输入',
  language = 'zh-CN',
  profileId = '',
  model = '',
  preferServer = false,
  onStart,
  onStop,
  onTranscript,
  onError,
  className = ''
}) {
  const [listening, setListening] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [input, setInput] = useState('pointer');
  const [phase, setPhase] = useState('idle');
  const timeRef = useRef(null);
  const rootRef = useRef(null);
  const waveRef = useRef(null);
  const st = useRef({
    listening: false,
    pointerId: null,
    ownPress: false,
    downX: 0,
    sliding: false,
    hist: [],
    tick: 0,
    acc: 0,
    capture: '',
    downAt: 0,
    startedAt: 0,
    raf: 0,
    last: 0,
    env: 0,
    t0: 0,
    audio: null
  });
  const cap = useRef({
    mode: '',
    recognition: null,
    recorder: null,
    stream: null,
    chunks: [],
    final: '',
    interim: '',
    cancelled: false,
    delivered: false,
    timer: 0
  });
  const cfg = useRef({});
  cfg.current = {
    attack,
    release,
    sensitivity,
    floor,
    mode,
    holdAfter,
    reactive,
    showTime,
    waveform,
    slideToCancel,
    cancelDistance,
    accentColor,
    onStart,
    onStop,
    onTranscript,
    onError,
    language,
    profileId,
    model,
    preferServer
  };

  const frame = now => {
    const s = st.current;
    const c = cfg.current;
    const dt = Math.min((now - s.last) / 1000, DT_MAX);
    s.last = now;
    let target = 0;
    if (s.listening) {
      if (s.audio?.analyser) target = micLevel(s.audio.analyser, s.audio.buf);
      else if (c.reactive !== 'mic') target = simulatedLevel((now - s.t0) / 1000);
    }
    target = Math.min(1, target * c.sensitivity);
    const tau = Math.max(1, target > s.env ? c.attack : c.release) / 1000;
    s.env += (target - s.env) * (1 - Math.exp(-dt / tau));
    if (s.listening && c.showTime && timeRef.current) {
      const text = clock(now - s.startedAt);
      if (timeRef.current.textContent !== text) timeRef.current.textContent = text;
    }
    if (s.listening && c.waveform && waveRef.current) drawWave(s, waveRef.current, s.env, c.accentColor, c.floor);
    s.raf = s.listening ? requestAnimationFrame(frame) : 0;
  };

  const settleListening = reason => {
    const s = st.current;
    if (!s.listening) return;
    s.listening = false;
    closeMic(s);
    setListening(false);
    setInput('pointer');
    cfg.current.onStop?.({ reason, duration: Math.round(performance.now() - s.startedAt) });
  };

  const fail = message => {
    setPhase('idle');
    settleListening('error');
    cfg.current.onError?.(message);
  };

  const transcribeBlob = async (blob, mime) => {
    const audio = await blobToBase64(blob);
    return transcribeAudio({
      audio,
      mimeType: mime,
      language,
      profileId: cfg.current.profileId || undefined,
      model: cfg.current.model || undefined,
    });
  };

  const deliver = async text => {
    const c = cap.current;
    if (c.delivered) return;
    c.delivered = true;
    if (c.cancelled) return;
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    setPhase('idle');
    settleListening('auto');
    if (clean) {
      cfg.current.onTranscript?.(clean);
      return;
    }
    const recording = c.mode === 'speech' ? await takeMicRecording(st.current) : null;
    if (!recording) {
      fail('没有听清。国内网络下浏览器识别常不可用；可在 设置 → 模型与 API → 语音转写 绑定 OpenAI 兼容的 whisper 模型后重试。');
      return;
    }
    setPhase('transcribing');
    try {
      const res = await transcribeBlob(recording.blob, recording.mime);
      const fallback = String(res?.text || '').replace(/\s+/g, ' ').trim();
      if (!fallback) throw new Error('语音服务没有返回文字');
      setPhase('idle');
      cfg.current.onTranscript?.(fallback);
    } catch (err) {
      fail(`${err?.message || '语音转写失败'}。可在 设置 → 模型与 API → 语音转写 检查或更换 whisper 配置。`);
    }
  };

  const stopStream = () => {
    const c = cap.current;
    c.stream?.getTracks?.().forEach(track => track.stop());
    c.stream = null;
  };

  const stopCapture = reason => {
    const c = cap.current;
    if (!c.mode) return;
    if (reason === 'cancel' || reason === 'escape' || reason === 'unmount' || reason === 'disabled') c.cancelled = true;
    if (c.mode === 'speech') {
      setPhase('transcribing');
      try { c.recognition?.stop?.(); } catch { /* ignore */ }
      window.clearTimeout(c.timer);
      c.timer = window.setTimeout(() => {
        if (!c.delivered) deliver(c.final || c.interim);
      }, 1200);
    } else if (c.mode === 'media') {
      setPhase('transcribing');
      try {
        if (c.recorder?.state === 'recording') c.recorder.stop();
      } catch { /* ignore */ }
    }
  };

  const startMedia = async () => {
    const c = cap.current;
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === 'undefined') {
      fail('当前浏览器不支持录音；请用 Chrome / Edge，或通过 HTTPS 访问');
      return;
    }
    st.current.capture = 'media';
    c.mode = 'media';
    setPhase('recording');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      if (c.cancelled || !st.current.listening) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      c.stream = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
        .find(type => window.MediaRecorder.isTypeSupported?.(type));
      const recorder = new window.MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      c.recorder = recorder;
      c.chunks = [];
      recorder.ondataavailable = event => {
        if (event.data && event.data.size > 0) c.chunks.push(event.data);
      };
      recorder.onstop = async () => {
        const mime = recorder.mimeType || preferred || 'audio/webm';
        const blob = new Blob(c.chunks, { type: mime });
        c.chunks = [];
        stopStream();
        if (c.cancelled) return;
        if (blob.size < 700) {
          fail('录音太短，请按住说完再松开');
          return;
        }
        try {
          const res = await transcribeBlob(blob, mime);
          deliver(res?.text);
        } catch (err) {
          fail(`${err?.message || '语音转写失败'}。可在 设置 → 模型与 API → 语音转写 检查或更换 whisper 配置。`);
        }
      };
      recorder.onerror = () => fail('录音失败，请检查麦克风权限');
      recorder.start(200);
    } catch (err) {
      stopStream();
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') fail('麦克风权限被拒绝；请在浏览器设置中允许');
      else if (name === 'NotFoundError') fail('没有找到可用的麦克风');
      else fail(err?.message || '无法启动麦克风');
    }
  };

  const startCapture = () => {
    const c = cap.current;
    Object.assign(c, {
      mode: '', recognition: null, recorder: null, stream: null, chunks: [],
      final: '', interim: '', cancelled: false, delivered: false
    });
    st.current.capture = '';
    window.clearTimeout(c.timer);
    if (!window.isSecureContext) {
      fail('语音输入需要 HTTPS 或 localhost；部署到网站时请启用 HTTPS');
      return;
    }
    if (preferServer) {
      startMedia();
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      startMedia();
      return;
    }
    c.mode = 'speech';
    st.current.capture = 'speech';
    setPhase('recording');
    try {
      const rec = new SpeechRecognition();
      c.recognition = rec;
      rec.lang = language;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      let fellBack = false;
      rec.onresult = event => {
        let finalText = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result.isFinal) finalText += text;
          else interim += text;
        }
        if (finalText) c.final += finalText;
        c.interim = interim;
      };
      rec.onerror = event => {
        const code = event?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
          fail(code === 'not-allowed' ? '麦克风权限被拒绝；请在浏览器设置中允许' : '麦克风不可用，请检查设备');
          return;
        }
        if (code === 'network' || code === 'language-not-supported') {
          try { rec.abort(); } catch { /* ignore */ }
          if (st.current.listening && !fellBack) {
            fellBack = true;
            startMedia();
          }
          return;
        }
        if (code !== 'no-speech' && code !== 'aborted') fail('语音识别失败，请重试');
      };
      rec.onend = () => {
        if (c.mode !== 'speech') return;
        deliver(c.final || c.interim);
      };
      rec.start();
    } catch (err) {
      fail(err?.message || '无法启动语音识别');
    }
  };

  const begin = kind => {
    const s = st.current;
    const c = cfg.current;
    if (s.listening || disabled) return;
    s.listening = true;
    s.hist = [];
    s.tick = 0;
    s.acc = 0;
    s.env = 0;
    s.startedAt = performance.now();
    s.t0 = s.startedAt;
    s.last = s.startedAt;
    if (timeRef.current) timeRef.current.textContent = '0:00';
    setListening(true);
    setInput(kind);
    if (!s.raf) s.raf = requestAnimationFrame(frame);
    c.onStart?.({ source: c.reactive });
    startCapture();
    if (c.reactive === 'mic') openMic(s).catch(() => end('mic-denied'));
  };
  const end = reason => {
    const s = st.current;
    const c = cfg.current;
    if (!s.listening) return;
    s.listening = false;
    closeMic(s);
    setListening(false);
    setInput(reason === 'key' || reason === 'escape' ? 'key' : 'pointer');
    stopCapture(reason);
    c.onStop?.({ reason, duration: Math.round(performance.now() - s.startedAt) });
  };

  const settleSlide = () => {
    const s = st.current;
    const root = rootRef.current;
    s.sliding = false;
    if (!root) return;
    delete root.dataset.sliding;
    root.style.setProperty('--vp-slide', '0px');
    root.style.setProperty('--vp-cancel', '0');
  };
  const onPointerMove = e => {
    const s = st.current;
    const c = cfg.current;
    const root = rootRef.current;
    if (!root || s.pointerId !== e.pointerId || !c.slideToCancel || !s.listening || !s.ownPress) return;
    const dx = e.clientX - s.downX;
    if (!s.sliding && dx > -SLIDE_MIN) return;
    s.sliding = true;
    root.dataset.sliding = '';
    const pull = Math.min(c.cancelDistance + 24, Math.max(0, -dx));
    root.style.setProperty('--vp-slide', `${-pull}px`);
    const progress = Math.min(1, pull / c.cancelDistance);
    root.style.setProperty('--vp-cancel', progress.toFixed(3));
    if (progress >= 1) {
      settleSlide();
      end('cancel');
    }
  };
  const onPointerDown = e => {
    const s = st.current;
    if (disabled || e.button !== 0 || !e.isPrimary || s.pointerId !== null) return;
    s.pointerId = e.pointerId;
    s.downX = e.clientX;
    s.downAt = performance.now();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setPressed(true);
    s.ownPress = !s.listening;
    if (!s.listening) begin('pointer');
  };
  const onPointerUp = e => {
    const s = st.current;
    const c = cfg.current;
    if (e.pointerId !== s.pointerId) return;
    s.pointerId = null;
    setPressed(false);
    if (s.sliding) settleSlide();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (!s.listening) return;
    const held = performance.now() - s.downAt;
    const isHold = c.mode === 'hold' || (c.mode === 'auto' && held >= c.holdAfter);
    if (s.ownPress) {
      if (isHold) end('release');
    } else {
      end(held < c.holdAfter ? 'tap' : 'release');
    }
  };
  const onKeyDown = e => {
    if (e.key === 'Escape') {
      end('escape');
      return;
    }
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      if (st.current.listening) end('key');
      else begin('key');
    }
  };
  const onClick = e => {
    if (e.detail === 0 && st.current.pointerId === null && !e.nativeEvent.pointerType) {
      if (st.current.listening) end('key');
      else begin('key');
    }
  };

  useEffect(() => {
    if (!pressed) return undefined;
    const stop = () => end('blur');
    const onVis = () => {
      if (document.hidden) stop();
    };
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressed]);
  useEffect(() => {
    if (disabled) end('disabled');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);
  useEffect(() => {
    const s = st.current;
    const c = cap.current;
    return () => {
      end('unmount');
      cancelAnimationFrame(s.raf);
      window.clearTimeout(c.timer);
      s.audio?.ctx.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const radius = shape === 'rounded' ? Math.round(size * 0.29) : size / 2;
  const hit = Math.max(0, Math.min(10, (44 - size) / 2));
  const timeSize = Math.max(10, Math.round(size * 0.36));
  const clockW = showTime ? Math.round(timeSize * 2.5) + 4 : 0;
  const waveW = waveform ? Math.round(size * 1.9) : 0;
  const extra = clockW + waveW;

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={phase === 'transcribing' ? '正在转写' : listening ? '松开结束语音输入' : ariaLabel}
      aria-pressed={listening}
      className={`voice-pill${className ? ` ${className}` : ''}`}
      data-state={listening ? 'listening' : 'idle'}
      data-pressed={pressed ? '' : undefined}
      data-input={input}
      data-time={showTime ? '' : undefined}
      ref={rootRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={onPointerUp}
      onKeyDown={onKeyDown}
      onClick={onClick}
      onContextMenu={e => e.preventDefault()}
      style={{
        '--vp-accent': accentColor,
        '--vp-icon': iconColor,
        '--vp-bg': background,
        '--vp-size': `${size}px`,
        '--vp-radius': `${radius}px`,
        '--vp-reach': `${reach}px`,
        '--vp-extra': `${extra}px`,
        '--vp-clock-w': `${clockW}px`,
        '--vp-wave-w': `${waveW}px`,
        '--vp-stop': `${Math.round(size * 0.32)}px`,
        '--vp-icon-size': `${Math.round(size * 0.54)}px`,
        '--vp-time-size': `${timeSize}px`,
        '--vp-open': `${openDuration}ms`,
        '--vp-press': pressScale,
        '--vp-hit': `${hit}px`
      }}
    >
      <span className="voice-pill__capsule" aria-hidden="true" />
      {waveform ? <canvas ref={waveRef} className="voice-pill__wave" aria-hidden="true" /> : null}
      {slideToCancel ? (
        <span className="voice-pill__cancel" aria-hidden="true">
          <ArrowLeft size={12} />
          <span>取消</span>
        </span>
      ) : null}
      {showTime ? (
        <span ref={timeRef} className="voice-pill__time" aria-hidden="true">
          0:00
        </span>
      ) : null}
      <span className="voice-pill__glyph">
        <span className="voice-pill__mic">
          {phase === 'transcribing' ? <Loader2 size={Math.round(size * 0.5)} className="voice-spin" /> : <Mic size={Math.round(size * 0.54)} />}
        </span>
        <span className="voice-pill__stop" aria-hidden="true" />
      </span>
    </button>
  );
}