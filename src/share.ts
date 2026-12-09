export interface ShareSource {
  hasMemos(): boolean;
  createShareImage(): Promise<Blob>;
}

export interface ShareEnvironment {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
  downloadBlob?: (blob: Blob, filename: string) => void;
  now?: () => Date;
}

export type ShareOutcome = "shared" | "downloaded" | "cancelled" | "unsupported";

function formatShareFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `8hour-${stamp}.png`;
}

function isAbortError(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError";
}

function defaultDownloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function createBrowserShareEnv(): ShareEnvironment {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  return {
    share: typeof nav?.share === "function" ? (data) => nav.share(data) : undefined,
    canShare: typeof nav?.canShare === "function" ? (data) => nav.canShare(data) : undefined,
    downloadBlob: typeof document !== "undefined" ? defaultDownloadBlob : undefined,
  };
}

/**
 * 紙面のメモをPNG画像としてOS標準の共有シート（Web Share API）へ渡すか、
 * 画像ファイル共有非対応の環境ではPNGとしてダウンロードする。
 * - 白紙のときは何もしない（ボタン自体も非表示）。
 * - ユーザーが共有シートをキャンセルした場合（AbortError）は静かに終了する。
 */
export async function shareSheet(
  source: ShareSource,
  env: ShareEnvironment = createBrowserShareEnv()
): Promise<ShareOutcome> {
  if (!source.hasMemos()) {
    return "unsupported";
  }

  try {
    const blob = await source.createShareImage();
    const filename = formatShareFilename((env.now ?? (() => new Date()))());

    if (env.share && typeof File !== "undefined") {
      const file = new File([blob], filename, { type: "image/png" });
      const fileData: ShareData = { files: [file] };
      if (env.canShare?.(fileData)) {
        await env.share(fileData);
        return "shared";
      }
    }

    if (env.downloadBlob) {
      env.downloadBlob(blob, filename);
      return "downloaded";
    }

    return "unsupported";
  } catch (err) {
    if (isAbortError(err)) return "cancelled";
    throw err;
  }
}
