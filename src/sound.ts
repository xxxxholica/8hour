let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

function resolveAudioContext(ctxOverride?: AudioContext | null): AudioContext | null {
  const ctx = ctxOverride === undefined ? getAudioContext() : ctxOverride;
  if (!ctx) return null;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

/**
 * ツール切替・カラー切替・Redoで共通して使う柔らかな切替音（約55ms・単一音程）。
 */
export function playSwitchSound(ctxOverride?: AudioContext | null): boolean {
  try {
    const ctx = resolveAudioContext(ctxOverride);
    if (!ctx) return false;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(830, now + 0.04);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
    return true;
  } catch {
    return false;
  }
}

/**
 * Undo（戻る）時の控えめな下降音（D5 → A4、約90ms）。
 */
export function playUndoSound(ctxOverride?: AudioContext | null): boolean {
  try {
    const ctx = resolveAudioContext(ctxOverride);
    if (!ctx) return false;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.075);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
    return true;
  } catch {
    return false;
  }
}

/**
 * 紙の書き込み上限（画面下端）に到達したときの控えめな突き当たり音（約65ms）。
 * 耳障りにならない柔らかな低〜中域の「コッ」という感触で上限到達を伝える。
 */
export function playLimitSound(ctxOverride?: AudioContext | null): boolean {
  try {
    const ctx = resolveAudioContext(ctxOverride);
    if (!ctx) return false;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(155, now + 0.055);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.068);
    return true;
  } catch {
    return false;
  }
}

/**
 * 全消去の長押しカウントダウン中に鳴らす軽快な「ピッ」音（約50ms）。
 * progress（0〜1）に応じて少しずつ音程を上げ、残り時間が迫る感覚を控えめな音量で伝える。
 */
export function playHoldBeep(progress: number = 0, ctxOverride?: AudioContext | null): boolean {
  try {
    const ctx = resolveAudioContext(ctxOverride);
    if (!ctx) return false;

    const now = ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, progress));
    const freq = 740 + clamped * 306;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.052);
    return true;
  } catch {
    return false;
  }
}

/**
 * 全消去時の軽快でポップな小さめの爆破効果音（約180ms）をWeb Audio APIで合成して鳴らす。
 * 外部音声ファイルに依存せずオフラインでも動作し、AudioContext非対応環境では静かに無視する。
 */
export function playExplosionSound(ctxOverride?: AudioContext | null): boolean {
  try {
    const ctx = resolveAudioContext(ctxOverride);
    if (!ctx) return false;

    const now = ctx.currentTime;
    const noiseDuration = 0.17;

    // 1) 弾むような「ポンッ」の本体（三角波で一瞬跳ね上げてから落とすピッチスウィープ）
    const popOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    popOsc.type = "triangle";
    popOsc.frequency.setValueAtTime(220, now);
    popOsc.frequency.exponentialRampToValueAtTime(520, now + 0.022);
    popOsc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.linearRampToValueAtTime(0.11, now + 0.01);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    popOsc.connect(popGain);
    popGain.connect(ctx.destination);
    popOsc.start(now);
    popOsc.stop(now + 0.16);

    // 2) クラッカーのように軽く弾けるパチッとした破裂ノイズ（バンドパスで明るめに抜く）
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * noiseDuration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      const env = Math.pow(1 - i / sampleCount, 2.2);
      channel[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.setValueAtTime(1.4, now);
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(900, now + noiseDuration);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.075, now + 0.008);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + noiseDuration);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + noiseDuration);

    // 3) 火花に合わせた極小のきらめき音（控えめな高域サイン波の上昇）
    const sparkleOsc = ctx.createOscillator();
    const sparkleGain = ctx.createGain();
    sparkleOsc.type = "sine";
    sparkleOsc.frequency.setValueAtTime(880, now + 0.015);
    sparkleOsc.frequency.exponentialRampToValueAtTime(1320, now + 0.11);
    sparkleGain.gain.setValueAtTime(0.0001, now + 0.015);
    sparkleGain.gain.linearRampToValueAtTime(0.04, now + 0.025);
    sparkleGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    sparkleOsc.connect(sparkleGain);
    sparkleGain.connect(ctx.destination);
    sparkleOsc.start(now + 0.015);
    sparkleOsc.stop(now + 0.13);

    return true;
  } catch {
    return false;
  }
}
