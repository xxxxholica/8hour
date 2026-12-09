import { describe, expect, it, vi } from "vitest";
import { playExplosionSound, playHoldBeep, playLimitSound, playSwitchSound, playUndoSound } from "../src/sound";

function createMockAudioContext() {
  const param = () => ({
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });
  const oscs: Array<{
    type: string;
    frequency: ReturnType<typeof param>;
    connect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  const noise = {
    buffer: null as AudioBuffer | null,
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const filter = {
    type: "lowpass",
    Q: param(),
    frequency: param(),
    connect: vi.fn(),
  };
  const gains: Array<{ gain: ReturnType<typeof param>; connect: ReturnType<typeof vi.fn> }> = [];
  const ctx = {
    state: "suspended",
    currentTime: 1,
    sampleRate: 44100,
    destination: {},
    resume: vi.fn(async () => {}),
    createOscillator: vi.fn(() => {
      const o = {
        type: "sine",
        frequency: param(),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscs.push(o);
      return o;
    }),
    createGain: vi.fn(() => {
      const g = { gain: param(), connect: vi.fn() };
      gains.push(g);
      return g;
    }),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => noise),
    createBiquadFilter: vi.fn(() => filter),
  };
  return { ctx: ctx as unknown as AudioContext, oscs, noise, filter, gains };
}

describe("playExplosionSound", () => {
  it("AudioContextが無い環境では例外を投げずfalseを返す", () => {
    expect(playExplosionSound(null)).toBe(false);
  });

  it("モックAudioContextに対してポップな弾み音・バンドパスノイズ・きらめき音を小さめの音量でスケジュールする", () => {
    const { ctx, oscs, noise, filter, gains } = createMockAudioContext();

    expect(playExplosionSound(ctx)).toBe(true);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(oscs).toHaveLength(2);
    expect(oscs[0].type).toBe("triangle");
    expect(oscs[0].start).toHaveBeenCalledWith(1);
    expect(oscs[0].stop).toHaveBeenCalledWith(1.16);
    expect(oscs[1].type).toBe("sine");
    expect(noise.start).toHaveBeenCalledWith(1);
    expect(noise.stop).toHaveBeenCalledWith(1.17);
    expect(filter.type).toBe("bandpass");
    expect(gains).toHaveLength(3);
    // すべてのレイヤーが小さめの音量に抑えられていること
    for (const g of gains) {
      expect(g.gain.linearRampToValueAtTime.mock.calls[0][0]).toBeLessThanOrEqual(0.15);
    }
  });
});

describe("playHoldBeep", () => {
  it("AudioContextが無い環境では例外を投げずfalseを返す", () => {
    expect(playHoldBeep(0, null)).toBe(false);
  });

  it("進捗に応じて音程が少しずつ上がる控えめなビープ音を鳴らす", () => {
    const first = createMockAudioContext();
    const last = createMockAudioContext();

    expect(playHoldBeep(0, first.ctx)).toBe(true);
    expect(playHoldBeep(1, last.ctx)).toBe(true);

    const freqStart = first.oscs[0].frequency.setValueAtTime.mock.calls[0][0] as number;
    const freqEnd = last.oscs[0].frequency.setValueAtTime.mock.calls[0][0] as number;
    expect(freqEnd).toBeGreaterThan(freqStart);
    expect(first.gains[0].gain.linearRampToValueAtTime.mock.calls[0][0]).toBeLessThanOrEqual(0.08);
  });
});

describe("UI操作の効果音（共通切替・Undo）", () => {
  it("AudioContextが無い環境ではいずれも例外を投げずfalseを返す", () => {
    expect(playSwitchSound(null)).toBe(false);
    expect(playUndoSound(null)).toBe(false);
  });

  it("ツール・カラー・Redo共通の切替音は音階を持たない単一の柔らかなサイン波を鳴らす", () => {
    const c = createMockAudioContext();
    expect(playSwitchSound(c.ctx)).toBe(true);

    expect(c.oscs[0].type).toBe("sine");
    const startFreq = c.oscs[0].frequency.setValueAtTime.mock.calls[0][0] as number;
    const endFreq = c.oscs[0].frequency.exponentialRampToValueAtTime.mock.calls[0][0] as number;
    expect(startFreq).toBe(740);
    expect(endFreq).toBeGreaterThan(startFreq);
  });

  it("Undoは控えめな下降音を鳴らす", () => {
    const undo = createMockAudioContext();
    expect(playUndoSound(undo.ctx)).toBe(true);

    const uStart = undo.oscs[0].frequency.setValueAtTime.mock.calls[0][0] as number;
    const uEnd = undo.oscs[0].frequency.exponentialRampToValueAtTime.mock.calls[0][0] as number;
    expect(uEnd).toBeLessThan(uStart);
  });

  it("入力上限到達時の突き当たり音は控えめな低域三角波を鳴らし、AudioContext無しではfalseを返す", () => {
    expect(playLimitSound(null)).toBe(false);
    const lim = createMockAudioContext();
    expect(playLimitSound(lim.ctx)).toBe(true);
    expect(lim.oscs[0].type).toBe("triangle");
    const lStart = lim.oscs[0].frequency.setValueAtTime.mock.calls[0][0] as number;
    const lEnd = lim.oscs[0].frequency.exponentialRampToValueAtTime.mock.calls[0][0] as number;
    expect(lEnd).toBeLessThan(lStart);
    expect(lim.gains[0].gain.linearRampToValueAtTime.mock.calls[0][0]).toBeLessThanOrEqual(0.06);
  });
});
