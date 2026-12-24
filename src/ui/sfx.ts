/**
 * 全合成的牌桌音效：不依赖任何外部音频文件（单文件版也要能出声）。
 * 一律用 WebAudio 现场合成，第一次用户手势后解锁 AudioContext。
 */
let ac: AudioContext | null = null;
let muted = false;

const ctx = (): AudioContext | null => {
  if (muted) return null;
  try {
    if (!ac) {
      const C = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!C) return null;
      ac = new C();
    }
    if (ac!.state === 'suspended') void ac!.resume();
    return ac;
  } catch {
    return null;
  }
};

/** 点一下屏幕就解锁，浏览器不允许无手势自动播放 */
export const unlockAudio = () => {
  ctx();
};

export const setMuted = (v: boolean) => {
  muted = v;
  try {
    localStorage.setItem('qipai.mute', v ? '1' : '0');
  } catch {}
};
export const isMuted = () => muted;
try {
  muted = localStorage.getItem('qipai.mute') === '1';
} catch {}

const env = (g: GainNode, t0: number, peak: number, dur: number) => {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
};

const tone = (freq: number, dur: number, peak = 0.18, type: OscillatorType = 'sine', delay = 0, slideTo?: number) => {
  const a = ctx();
  if (!a) return;
  const t0 = a.currentTime + delay;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  env(g, t0, peak, dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
};

const noise = (dur: number, peak = 0.12, delay = 0, lp = 2600) => {
  const a = ctx();
  if (!a) return;
  const t0 = a.currentTime + delay;
  const n = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, n, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lp;
  const g = a.createGain();
  env(g, t0, peak, dur);
  src.connect(f).connect(g).connect(a.destination);
  src.start(t0);
};

/** 出牌：纸张甩在绒布上的一下 */
export const sfxPlay = () => {
  noise(0.07, 0.13, 0, 3200);
  tone(190, 0.05, 0.05, 'triangle');
};

/** 过牌 / 要不起：轻轻一点 */
export const sfxPass = () => {
  tone(300, 0.06, 0.05, 'triangle', 0, 220);
};

/** 叫分、加倍：清亮一声 */
export const sfxChip = () => {
  tone(880, 0.09, 0.1, 'sine');
  tone(1320, 0.09, 0.06, 'sine', 0.05);
};

/** 炸弹 / 王炸：闷响加碎裂 */
export const sfxBomb = () => {
  tone(90, 0.32, 0.26, 'sawtooth', 0, 48);
  noise(0.3, 0.2, 0, 1400);
};

/** 赢了：上行三音 */
export const sfxWin = () => {
  [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.16, 0.14, 'sine', i * 0.085));
};

/** 输了：下行两音 */
export const sfxLose = () => {
  [392, 311].forEach((f, i) => tone(f, 0.22, 0.12, 'sine', i * 0.13));
};

/** 落子 / 碰杠：木头条敲在桌面 */
export const sfxClack = () => {
  tone(220, 0.045, 0.12, 'square');
  noise(0.04, 0.09, 0, 2400);
};

/** 吃子 / 同归于尽：比落子重 */
export const sfxCapture = () => {
  tone(140, 0.12, 0.2, 'triangle', 0, 90);
  noise(0.1, 0.12, 0, 1800);
};

/** 胡牌：明亮上行 */
export const sfxHu = () => {
  [659, 784, 988].forEach((f, i) => tone(f, 0.14, 0.13, 'triangle', i * 0.07));
};

/** 通用「状态变了才响一次」：每款游戏给一个 sig 快照，变了就回调 */
const seen = new Map<string, any>();
export const sfxStep = (key: string, sig: string, on: (prev: string | undefined) => void) => {
  const prev = seen.get(key);
  if (prev !== sig) {
    seen.set(key, sig);
    on(prev);
  }
};
