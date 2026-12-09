export interface ShareSource {
  hasMemos(): boolean;
  createShareImage(): Promise<Blob>;
  getShareText(): string;
}

export interface ShareEnvironment {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
  copyText?: (text: string) => Promise<void>;
  downloadBlob?: (blob: Blob, filename: string) => void;
  title: string;
  url: string;
  now?: () => Date;
}

export type ShareOutcome = "shared" | "downloaded" | "copied" | "cancelled" | "unsupported";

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
    copyText:
      typeof nav?.clipboard?.writeText === "function" ? (text) => nav.clipboard.writeText(text) : undefined,
    downloadBlob: typeof document !== "undefined" ? defaultDownloadBlob : undefined,
    title: typeof document !== "undefined" ? document.title : "8HOUR",
    url: typeof location !== "undefined" ? location.href : "",
  };
}

/**
 * OS標準の共有シート（Web Share API）を呼び出す。
 * - メモがある場合：紙面のPNG画像を生成し、ファイル共有に対応していれば画像ファイルとして共有する。
 *   ファイル共有非対応の環境ではテキスト共有（テキストがある場合）→ PNGダウンロードの順にフォールバックする。
 * - 白紙の場合：ページタイトルとURLをOS標準の共有シートへ渡す（非対応環境ではURLをクリップボードへコピー）。
 * - ユーザーが共有シートをキャンセルした場合（AbortError）は静かに終了する。
 */
export async function shareSheet(
  source: ShareSource,
  env: ShareEnvironment = createBrowserShareEnv()
): Promise<ShareOutcome> {
  try {
    if (!source.hasMemos()) {
      if (env.share) {
        await env.share({ title: env.title, url: env.url });
        return "shared";
      }
      if (env.copyText && env.url) {
        await env.copyText(env.url);
        return "copied";
      }
      return "unsupported";
    }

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

    if (env.share) {
      const text = source.getShareText();
      if (text.length > 0) {
        await env.share({ title: env.title, text });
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
