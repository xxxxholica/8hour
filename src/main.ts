import "./style.css";
import { CircularCanvas } from "./canvasView";
import type { Rect } from "./geometry";
import { MemoStore } from "./memoStore";
import { shareSheet } from "./share";
import { playExplosionSound, playHoldBeep } from "./sound";
import { loadSheetStartedAt, saveSheetStartedAt, SHEET_DURATION_MS } from "./storage";
import { Toolbar } from "./toolbar";

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <header class="app-header">
    <div id="record-grid-trigger-slot" class="record-grid-trigger-card top-right-card" hidden></div>
  </header>
  <main class="app-main">
    <div id="canvas-panel" class="view-panel">
      <div id="canvas-wrap" class="fade-visible is-visible"></div>
    </div>
  </main>
  <footer class="app-footer">
    <div id="active-tools-panel" class="control-panel">
      <div class="control-panel-body">
        <div id="primary-slot"></div>
      </div>
    </div>
    <button type="button" id="new-sheet-btn" class="new-sheet-btn" hidden>新しい紙を始める</button>
    <div id="panel-swatch-slot" class="panel-swatches"></div>
  </footer>
  <p id="status-live-region" class="visually-hidden" role="status"></p>
`;

let sheetStartedAt: number | null = loadSheetStartedAt();
let rewindAnim: { fromMs: number; startTime: number; durationMs: number } | null = null;

function formatTimerHMS(remainingMs: number): string {
  if (remainingMs >= SHEET_DURATION_MS) return "08:00:00";
  if (remainingMs <= 0) return "00:00:00";
  const totalSec = Math.floor(remainingMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function getRemainingMs(now = Date.now()): number {
  if (sheetStartedAt === null) return SHEET_DURATION_MS;
  return Math.max(0, SHEET_DURATION_MS - (now - sheetStartedAt));
}

function startTimerRewind(fromMs: number): void {
  const clampedFrom = Math.max(0, Math.min(SHEET_DURATION_MS, fromMs));
  const elapsedSec = Math.ceil((SHEET_DURATION_MS - clampedFrom) / 1000);
  // 1秒以下の差（07:59:59 → 08:00:00）なら即座に08:00:00へ戻し、
  // canvasView側の文字ロールアニメーションで巻き戻りを表現する。
  if (elapsedSec <= 1) {
    rewindAnim = null;
    return;
  }
  const durationMs = Math.min(820, 220 + Math.log2(elapsedSec) * 85);
  rewindAnim = {
    fromMs: clampedFrom,
    startTime: performance.now(),
    durationMs,
  };
}

function getDisplayedTimerText(): string {
  if (sheetStartedAt !== null) {
    rewindAnim = null;
    return formatTimerHMS(getRemainingMs());
  }
  if (rewindAnim !== null) {
    const t = Math.min(1, Math.max(0, (performance.now() - rewindAnim.startTime) / rewindAnim.durationMs));
    if (t >= 1) {
      rewindAnim = null;
      return "08:00:00";
    }
    const eased = 1 - Math.pow(1 - t, 3);
    const fromSec = Math.floor(rewindAnim.fromMs / 1000);
    const targetSec = Math.floor(SHEET_DURATION_MS / 1000);
    const stepSec = Math.max(1, Math.ceil((targetSec - fromSec) * eased));
    const currentSec = Math.min(targetSec, fromSec + stepSec);
    return formatTimerHMS(currentSec * 1000);
  }
  return "08:00:00";
}

let toolbarRef: Toolbar | null = null;

const store = new MemoStore((memos) => {
  const activeCount = memos.filter((m) => m.status === "active").length;
  toolbarRef?.setHistoryState(store.canUndo(), store.canRedo());
  toolbarRef?.setShareVisible(activeCount > 0);
  if (activeCount > 0 && sheetStartedAt === null) {
    rewindAnim = null;
    sheetStartedAt = Date.now();
    saveSheetStartedAt(sheetStartedAt);
  } else if (activeCount === 0 && sheetStartedAt !== null) {
    startTimerRewind(getRemainingMs());
    sheetStartedAt = null;
    saveSheetStartedAt(null);
  }
});

// 起動時の整合性調整：白紙ならタイマー待機、既存メモがあって開始時刻が未保存なら最古のメモから復元する
const initialActive = store.getActive();
if (initialActive.length === 0) {
  if (sheetStartedAt !== null) {
    sheetStartedAt = null;
    saveSheetStartedAt(null);
  }
} else if (sheetStartedAt === null) {
  sheetStartedAt = Math.min(...initialActive.map((m) => m.createdAt));
  saveSheetStartedAt(sheetStartedAt);
}

const canvasWrap = document.querySelector<HTMLDivElement>("#canvas-wrap")!;
const primarySlot = document.querySelector<HTMLDivElement>("#primary-slot")!;
const activeToolsPanel = document.querySelector<HTMLDivElement>("#active-tools-panel")!;
const newSheetBtn = document.querySelector<HTMLButtonElement>("#new-sheet-btn")!;
const colorSwatchSlot = document.querySelector<HTMLDivElement>("#panel-swatch-slot")!;
const recordGridTriggerSlot = document.querySelector<HTMLDivElement>("#record-grid-trigger-slot")!;
const statusLiveRegion = document.querySelector<HTMLParagraphElement>("#status-live-region")!;

function announceStatus(message: string): void {
  statusLiveRegion.textContent = "";
  requestAnimationFrame(() => {
    statusLiveRegion.textContent = message;
  });
}

const onToolChange = (kind: "tool" | "color") => {
  canvasView.closeWritingSession();
  if (kind === "color") {
    canvasView.setEditingTextColor(toolbar.getColor());
  } else {
    canvasView.finishTextEditingIfOpen();
  }
};

const toolbar = new Toolbar(
  primarySlot,
  colorSwatchSlot,
  onToolChange,
  () => canvasView.undo(),
  () => canvasView.redo(),
  {
    container: recordGridTriggerSlot,
    onShare: () => {
      void handleShare();
    },
    onPrepareClearAll: () => {
      canvasView.finishTextEditingIfOpen();
    },
    onClearHoldBeep: (progress) => {
      playHoldBeep(progress);
    },
    onClearAll: () => {
      if (sheetLocked) return false;
      if (!canvasView.detonateClearAll()) return false;
      playExplosionSound();
      announceStatus("すべてのメモを消去しました");
      return true;
    },
  }
);
toolbarRef = toolbar;
toolbar.setHistoryState(store.canUndo(), store.canRedo());
toolbar.setShareVisible(initialActive.length > 0);

async function handleShare(): Promise<void> {
  canvasView.finishTextEditingIfOpen();
  toolbar.setShareBusy(true);
  try {
    const outcome = await shareSheet({
      hasMemos: () => store.getActive().length > 0,
      createShareImage: () => canvasView.createShareImage(),
    });
    if (outcome === "downloaded") {
      announceStatus("画像を保存しました");
    }
  } catch {
    announceStatus("共有に失敗しました");
  } finally {
    toolbar.setShareBusy(false);
  }
}

// OSのダーク／ライト設定が動的に切り替わったとき、スワッチやペン先色を即座に同期する。
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", () => {
  toolbar.syncThemeState();
});

// Escapeで、選んでいる道具を解除する（道具なしの状態へ戻る）。テキスト入力中のEscapeは
// 入力の確定に使われる（canvasView.openTextEditor。伝播を止めているので、ここへは来ない）。
// 日本語IMEの変換中のEscapeは、変換の取り消しなので無視する。
window.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || ev.isComposing || ev.keyCode === 229) return;
  toolbar.clearTool();
});

const getToolState = () => ({
  tool: toolbar.getTool(),
  color: toolbar.getColor(),
  fontSize: toolbar.getFontSize(),
  lineWidth: toolbar.getLineWidth(),
  eraserRadius: toolbar.getEraserRadius(),
});

// 行モードの書き込み領域から除く、画面の上端・下端のUI（ツールバー・カラーバー・
// 右上のカード）が占める高さ。各カードの中心がキャンバスの上半分／下半分のどちらに
// あるかで、上端側・下端側に振り分ける。
function measureChromeInsets(): { top: number; bottom: number } {
  const canvasRect = canvasWrap.getBoundingClientRect();
  let top = 0;
  let bottom = 0;
  for (const el of [activeToolsPanel, colorSwatchSlot, recordGridTriggerSlot]) {
    if (el.hidden) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if ((r.top + r.bottom) / 2 < canvasRect.top + canvasRect.height / 2) {
      top = Math.max(top, r.bottom - canvasRect.top);
    } else {
      bottom = Math.max(bottom, canvasRect.bottom - r.top);
    }
  }
  return { top, bottom };
}

// 現在画面上に表示されているUI要素の当たり判定矩形を返す。
// ペン・マーカー描画時にこれらの矩形範囲を描画対象から外すために使う。
function getVisibleUiRects(): Rect[] {
  const rects: Rect[] = [];
  for (const el of [activeToolsPanel, colorSwatchSlot, recordGridTriggerSlot, newSheetBtn]) {
    if (el.hidden) continue;
    if (el.dataset.visible === "false" || el.getAttribute("aria-hidden") === "true") continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return rects;
}

const canvasView = new CircularCanvas(canvasWrap, store, getToolState, {
  getTextAreaInsetsPx: measureChromeInsets,
  getUiExclusionRects: getVisibleUiRects,
  onAutoTextToolStart: () => toolbar.activateTextTool(),
  getBackgroundTimerText: () => getDisplayedTimerText(),
  onTextLimitHit: () => announceStatus("紙の下端に達したためこれ以上入力できません"),
});

let sheetLocked = false;
function syncSheetLockState(): void {
  const expired = sheetStartedAt !== null && getRemainingMs() <= 0;
  if (expired === sheetLocked) return;
  sheetLocked = expired;
  canvasView.setLocked(expired);
  toolbar.setToolsDisabled(expired);
  activeToolsPanel.hidden = expired;
  newSheetBtn.hidden = !expired;
}

newSheetBtn.addEventListener("click", () => {
  startTimerRewind(getRemainingMs());
  store.replaceAll([]);
  toolbar.setHistoryState(store.canUndo(), store.canRedo());
  toolbar.setShareVisible(false);
  sheetStartedAt = null;
  saveSheetStartedAt(null);
  syncSheetLockState();
});

syncSheetLockState();

function frame(): void {
  syncSheetLockState();
  canvasView.render();
  const zoomed = canvasView.isZoomed();
  app.classList.toggle("is-zoomed", zoomed);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
