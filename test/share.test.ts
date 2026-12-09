import { describe, expect, it, vi } from "vitest";
import { shareSheet, type ShareSource } from "../src/share";

function makeSource(opts: { hasMemos?: boolean; text?: string } = {}): ShareSource {
  return {
    hasMemos: () => opts.hasMemos ?? true,
    createShareImage: vi.fn(async () => new Blob(["png-bytes"], { type: "image/png" })),
    getShareText: () => opts.text ?? "",
  };
}

const FIXED_DATE = new Date(2026, 11, 9, 11, 20, 30);

describe("shareSheet（OS標準共有）", () => {
  it("メモがありファイル共有に対応している場合はPNG画像をWeb Share APIへ渡す", async () => {
    const share = vi.fn(async () => {});
    const canShare = vi.fn(() => true);
    const downloadBlob = vi.fn();
    const source = makeSource({ hasMemos: true });

    const outcome = await shareSheet(source, {
      share,
      canShare,
      downloadBlob,
      title: "8HOUR",
      url: "https://example.com/",
      now: () => FIXED_DATE,
    });

    expect(outcome).toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
    const arg = share.mock.calls[0][0] as ShareData;
    expect(arg.files).toHaveLength(1);
    expect(arg.files![0].name).toBe("8hour-20261209-112030.png");
    expect(arg.files![0].type).toBe("image/png");
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("ファイル共有非対応だがテキストがある場合はテキストをWeb Share APIへ渡す", async () => {
    const share = vi.fn(async () => {});
    const canShare = vi.fn(() => false);
    const source = makeSource({ hasMemos: true, text: "テストメモ" });

    const outcome = await shareSheet(source, {
      share,
      canShare,
      title: "8HOUR",
      url: "https://example.com/",
      now: () => FIXED_DATE,
    });

    expect(outcome).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "8HOUR", text: "テストメモ" });
  });

  it("Web Share API非対応でメモがある場合はPNGダウンロードへフォールバックする", async () => {
    const downloadBlob = vi.fn();
    const source = makeSource({ hasMemos: true });

    const outcome = await shareSheet(source, {
      downloadBlob,
      title: "8HOUR",
      url: "https://example.com/",
      now: () => FIXED_DATE,
    });

    expect(outcome).toBe("downloaded");
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(downloadBlob.mock.calls[0][1]).toBe("8hour-20261209-112030.png");
  });

  it("白紙の場合はタイトルとURLをOS標準共有へ渡す", async () => {
    const share = vi.fn(async () => {});
    const source = makeSource({ hasMemos: false });

    const outcome = await shareSheet(source, {
      share,
      title: "8HOUR",
      url: "https://example.com/",
    });

    expect(outcome).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "8HOUR", url: "https://example.com/" });
    expect(source.createShareImage).not.toHaveBeenCalled();
  });

  it("白紙かつWeb Share API非対応の場合はURLをクリップボードへコピーする", async () => {
    const copyText = vi.fn(async () => {});
    const source = makeSource({ hasMemos: false });

    const outcome = await shareSheet(source, {
      copyText,
      title: "8HOUR",
      url: "https://example.com/",
    });

    expect(outcome).toBe("copied");
    expect(copyText).toHaveBeenCalledWith("https://example.com/");
  });

  it("ユーザーが共有シートをキャンセルした場合（AbortError）は例外を投げずcancelledを返す", async () => {
    const abortErr = Object.assign(new Error("User cancelled"), { name: "AbortError" });
    const share = vi.fn(async () => {
      throw abortErr;
    });
    const canShare = vi.fn(() => true);
    const downloadBlob = vi.fn();
    const source = makeSource({ hasMemos: true });

    const outcome = await shareSheet(source, {
      share,
      canShare,
      downloadBlob,
      title: "8HOUR",
      url: "https://example.com/",
      now: () => FIXED_DATE,
    });

    expect(outcome).toBe("cancelled");
    expect(downloadBlob).not.toHaveBeenCalled();
  });
});
