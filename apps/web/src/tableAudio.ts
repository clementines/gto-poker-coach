import type { TableSound } from "./tableSoundEvents";

let context: AudioContext | null = null;
let unlocked = false;
let unlockWaiters: Array<() => void> = [];

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) context = new Ctor();
  return context;
}

export function isTableAudioUnlocked(): boolean {
  return unlocked && context?.state === "running";
}

export async function unlockTableAudio(): Promise<void> {
  const ctx = audioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      return;
    }
  }
  unlocked = ctx.state === "running";
  if (unlocked) {
    const waiters = unlockWaiters;
    unlockWaiters = [];
    for (const waiter of waiters) waiter();
  }
}

function waitForUnlock(timeoutMs = 1500): Promise<void> {
  if (isTableAudioUnlocked()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      unlockWaiters = unlockWaiters.filter((waiter) => waiter !== onUnlock);
      resolve();
    }, timeoutMs);
    const onUnlock = () => {
      window.clearTimeout(timer);
      resolve();
    };
    unlockWaiters.push(onUnlock);
  });
}

function tone(
  ctx: AudioContext,
  frequency: number,
  duration: number,
  type: OscillatorType,
  gain: number,
  start = 0,
  endFrequency?: number,
): void {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  const t0 = ctx.currentTime + start;
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, t0);
  if (endFrequency) osc.frequency.exponentialRampToValueAtTime(endFrequency, t0 + duration);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function noiseBurst(
  ctx: AudioContext,
  duration: number,
  gain: number,
  filterFreq: number,
  start = 0,
  type: BiquadFilterType = "bandpass",
): void {
  const frames = Math.max(1, Math.floor(ctx.sampleRate * duration));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const amp = ctx.createGain();
  const t0 = ctx.currentTime + start;
  source.buffer = buffer;
  filter.type = type;
  filter.frequency.value = filterFreq;
  filter.Q.value = 0.8;
  amp.gain.setValueAtTime(gain, t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  source.connect(filter);
  filter.connect(amp);
  amp.connect(ctx.destination);
  source.start(t0);
  source.stop(t0 + duration + 0.02);
}

function render(ctx: AudioContext, sound: TableSound): void {
  switch (sound) {
    case "fold":
      tone(ctx, 280, 0.14, "triangle", 0.08, 0, 140);
      noiseBurst(ctx, 0.08, 0.03, 700, 0.01, "lowpass");
      break;
    case "check":
      tone(ctx, 920, 0.045, "sine", 0.07);
      tone(ctx, 920, 0.045, "sine", 0.07, 0.08);
      break;
    case "call":
      noiseBurst(ctx, 0.05, 0.09, 1800);
      tone(ctx, 540, 0.07, "square", 0.035);
      break;
    case "bet":
      noiseBurst(ctx, 0.045, 0.08, 1500);
      noiseBurst(ctx, 0.05, 0.08, 1700, 0.07);
      tone(ctx, 420, 0.08, "triangle", 0.04, 0.02);
      break;
    case "raise":
      noiseBurst(ctx, 0.05, 0.09, 2000);
      tone(ctx, 480, 0.12, "sawtooth", 0.04, 0.02, 760);
      break;
    case "allin":
      tone(ctx, 180, 0.28, "sawtooth", 0.05, 0, 640);
      noiseBurst(ctx, 0.12, 0.07, 400, 0.12, "lowpass");
      tone(ctx, 90, 0.16, "sine", 0.08, 0.14);
      break;
    case "deal":
      noiseBurst(ctx, 0.07, 0.07, 3200, 0, "highpass");
      tone(ctx, 1400, 0.04, "triangle", 0.03);
      break;
    case "handOver":
      tone(ctx, 523.25, 0.22, "sine", 0.06);
      tone(ctx, 659.25, 0.26, "sine", 0.05, 0.04);
      tone(ctx, 783.99, 0.32, "sine", 0.045, 0.08);
      break;
  }
}

export function playTableSound(sound: TableSound): boolean {
  if (!isTableAudioUnlocked()) return false;
  const ctx = audioContext();
  if (!ctx) return false;
  render(ctx, sound);
  return true;
}

export async function playTableSounds(sounds: TableSound[], gapMs = 160): Promise<TableSound[]> {
  await waitForUnlock();
  const played: TableSound[] = [];
  for (const sound of sounds) {
    if (playTableSound(sound)) played.push(sound);
    if (gapMs > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, gapMs));
    }
  }
  return played;
}
