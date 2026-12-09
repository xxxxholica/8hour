import { createFadeVisibility } from "./fadeVisibility";
import { ICONS } from "./icons";
import { playSwitchSound } from "./sound";
import { DEFAULT_FONT_SIZE_STEP, FONT_SIZE_STEPS } from "./textLayout";
import { DEFAULT_LIGHT_INK, resolveInkColor } from "./theme";
import { PEN_LINE_WIDTH } from "./toolStyle";
import type { DrawTool } from "./types";

interface ToolbarActionOptions {
  container: HTMLElement;
  onShare?: () => void;
  onPrepareClearAll?: () => void;
  onClearHoldBeep?: (progress: number) => void;
  onClearAll?: () => boolean;
}

export type ToolbarTool = DrawTool | "eraser" | "text" | "none";
type SelectableTool = Exclude<ToolbarTool, "none">;

const DEFAULT_ERASER_RADIUS = 16;
const CLEAR_HOLD_DURATION_MS = 1500;
const CLEAR_HOLD_BEEP_TIMES_MS = [0, 300, 580, 820, 1020, 1190, 1340];
const CLEAR_HOLD_CANCEL_MARGIN_PX = 16;
const CLEAR_ALL_LABEL = "全消去";

function formatHoldRemaining(remainingMs: number): string {
  const clamped = Math.max(0, Math.min(CLEAR_HOLD_DURATION_MS, remainingMs));
  return `${(clamped / 1000).toFixed(1)}s`;
}

interface InkPreset {
  id: string;
  label: string;
  color: string;
}

const PEN_PRESET_INKS: InkPreset[] = [
  { id: "black", label: "黒", color: DEFAULT_LIGHT_INK },
  { id: "red", label: "赤", color: "oklch(52% 0.2 25)" },
  { id: "blue", label: "青", color: "oklch(48% 0.16 258)" },
];

const MARKER_PRESET_INKS: InkPreset[] = [
  { id: "cyan", label: "シアン", color: "oklch(85% 0.08 210)" },
  { id: "magenta", label: "マゼンタ", color: "oklch(82% 0.11 340)" },
  { id: "yellow", label: "イエロー", color: "oklch(90% 0.1 95)" },
];

const TOOL_ORDER: SelectableTool[] = ["pen", "marker", "eraser", "text"];
const TOOL_LABEL: Record<ToolbarTool, string> = {
  pen: "ペン",
  marker: "マーカー",
  text: "テキスト",
  eraser: "消しゴム",
  none: "道具なし",
};

/**
 * 左下の道具バー: ペン／マーカー／消しゴム／テキストの切り替えと
 * 戻る・やり直す・全削除（爆弾）を1列のピルにまとめて扱う。
 *
 * 右上の独立ピル（#record-grid-trigger-slot）には、OS標準の共有を呼び出す
 * 共有ボタンを配置する。
 *
 * カラーバー（colorSwatchContainer、#panel-swatch-slot）は、
 * 色を使う道具（ペン・マーカー・テキスト）を選択した時にアニメーション付きで
 * 表示し、それ以外の時は非表示にする。PCでは右下、モバイルでは左上に配置する。
 */
export class Toolbar {
  private el: HTMLElement;
  private container: HTMLElement;
  private colorSwatchContainer: HTMLElement;
  private onChange?: (kind: "tool" | "color") => void;
  private onUndo?: () => void;
  private onRedo?: () => void;
  private onShare?: () => void;
  private onPrepareClearAll?: () => void;
  private onClearHoldBeep?: (progress: number) => void;
  private onClearAll?: () => boolean;
  private tool: ToolbarTool = "none";
  private drawColor: string = DEFAULT_LIGHT_INK;
  private markerColor: string = MARKER_PRESET_INKS[0].color;

  private toolButtons = new Map<ToolbarTool, HTMLButtonElement>();
  private clearAllBtn!: HTMLButtonElement;
  private clearAllTooltip!: HTMLSpanElement;
  private setClearAllTooltipVisible!: (show: boolean) => void;
  private clearAllMouseHovered = false;
  private clearHoldActive = false;
  private clearHoldPointerId: number | null = null;
  private clearHoldStartTime = 0;
  private clearHoldNextBeepIdx = 0;
  private clearHoldRaf: number | null = null;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private shareContainer: HTMLElement | null = null;
  private shareBtn: HTMLButtonElement | null = null;
  private shareBusy = false;
  private toolsDisabled = false;
  private canUndoHistory = false;
  private canRedoHistory = false;
  private bombMotionTimer: number | null = null;

  private presetButtons: HTMLButtonElement[] = [];
  private lastSwatchPaletteMode: "pen" | "marker" | null = null;
  constructor(
    container: HTMLElement,
    colorSwatchContainer: HTMLElement,
    onChange?: (kind: "tool" | "color") => void,
    onUndo?: () => void,
    onRedo?: () => void,
    options?: ToolbarActionOptions
  ) {
    this.container = container;
    this.colorSwatchContainer = colorSwatchContainer;
    this.onChange = onChange;
    this.onUndo = onUndo;
    this.onRedo = onRedo;
    this.onShare = options?.onShare;
    this.onPrepareClearAll = options?.onPrepareClearAll;
    this.onClearHoldBeep = options?.onClearHoldBeep;
    this.onClearAll = options?.onClearAll;

    this.el = document.createElement("div");
    this.el.className = "toolbar";
    this.container.appendChild(this.el);

    this.buildTools();
    if (options) this.buildTopRightBar(options);
    this.buildSwatch(this.colorSwatchContainer);
    this.syncAll();
  }

  getTool(): ToolbarTool {
    return this.tool;
  }

  getColor(): string {
    return this.tool === "marker" ? this.markerColor : this.drawColor;
  }

  private activePresetInks(): InkPreset[] {
    return this.tool === "marker" ? MARKER_PRESET_INKS : PEN_PRESET_INKS;
  }

  private setActiveColor(color: string): void {
    if (this.tool === "marker") this.markerColor = color;
    else this.drawColor = color;
  }

  getFontSize(): number {
    return FONT_SIZE_STEPS[DEFAULT_FONT_SIZE_STEP];
  }

  getLineWidth(): number {
    return PEN_LINE_WIDTH;
  }

  getEraserRadius(): number {
    return DEFAULT_ERASER_RADIUS;
  }

  private setTool(tool: ToolbarTool): void {
    this.tool = tool;
    this.syncAll();
    this.onChange?.("tool");
  }

  private buildTools(): void {
    const tools = document.createElement("div");
    tools.className = "toolbar-tools";
    this.el.appendChild(tools);

    const pill = document.createElement("div");
    pill.className = "toolbar-pill";
    for (const tool of TOOL_ORDER) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toolbar-btn";
      btn.setAttribute("aria-label", TOOL_LABEL[tool]);
      btn.innerHTML = ICONS[tool];
      btn.addEventListener("click", () => {
        const nextTool = this.tool === tool ? "none" : tool;
        this.setTool(nextTool);
        playSwitchSound();
      });
      this.attachToolTooltip(btn, TOOL_LABEL[tool]);
      this.toolButtons.set(tool, btn);
      pill.appendChild(btn);
    }

    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "toolbar-btn";
    undoBtn.setAttribute("aria-label", "戻る");
    undoBtn.innerHTML = ICONS.undo;
    undoBtn.addEventListener("click", () => this.onUndo?.());
    this.attachToolTooltip(undoBtn, "戻る");
    this.undoBtn = undoBtn;
    pill.appendChild(undoBtn);

    const redoBtn = document.createElement("button");
    redoBtn.type = "button";
    redoBtn.className = "toolbar-btn";
    redoBtn.setAttribute("aria-label", "やり直す");
    redoBtn.innerHTML = ICONS.redo;
    redoBtn.addEventListener("click", () => this.onRedo?.());
    this.attachToolTooltip(redoBtn, "やり直す");
    this.redoBtn = redoBtn;
    pill.appendChild(redoBtn);

    const clearAllBtn = document.createElement("button");
    clearAllBtn.type = "button";
    clearAllBtn.className = "toolbar-btn toolbar-btn--bomb";
    clearAllBtn.setAttribute("aria-label", CLEAR_ALL_LABEL);
    clearAllBtn.setAttribute("aria-description", "1.5秒間長押しするとすべてのメモを消去します");
    clearAllBtn.innerHTML = ICONS.bomb;
    this.clearAllBtn = clearAllBtn;
    this.setupClearAllButton(clearAllBtn);
    pill.appendChild(clearAllBtn);

    tools.appendChild(pill);
  }

  /** OSのカラースキーム変化時に呼び出し、黒インクのスワッチ・ペン先表示色を
   *  現在のモードに合わせて更新する。 */
  syncThemeState(): void {
    this.syncSwatch();
  }

  private syncPill(): void {
    for (const [tool, btn] of this.toolButtons) {
      const active = this.tool === tool;
      btn.setAttribute("aria-pressed", String(active));
      btn.dataset.active = String(active);
    }
  }

  private buildTopRightBar(options: ToolbarActionOptions): void {
    this.shareContainer = options.container;
    this.shareContainer.hidden = true;
    const row = document.createElement("div");
    row.className = "record-grid-trigger-row";

    // OS標準の共有シートを呼び出す共有ボタン。
    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "toolbar-btn";
    shareBtn.setAttribute("aria-label", "共有");
    shareBtn.innerHTML = ICONS.share;
    shareBtn.addEventListener("click", () => {
      if (this.shareBusy) return;
      this.onShare?.();
    });
    this.attachToolTooltip(shareBtn, "共有");
    this.shareBtn = shareBtn;
    row.appendChild(shareBtn);

    options.container.appendChild(row);
  }

  private attachToolTooltip(btn: HTMLButtonElement, label: string): void {
    const tooltip = document.createElement("span");
    tooltip.className = "icon-popover tool-tooltip";
    tooltip.textContent = label;
    tooltip.hidden = true;
    btn.appendChild(tooltip);
    const setVisible = createFadeVisibility(tooltip);
    btn.addEventListener("pointerenter", (ev) => {
      if (ev.pointerType === "mouse") setVisible(true);
    });
    btn.addEventListener("pointerleave", () => setVisible(false));
  }

  private buildSwatch(container: HTMLElement): void {
    const row = document.createElement("div");
    row.className = "toolbar-swatches panel-swatches-row";

    for (let i = 0; i < 3; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toolbar-swatch";
      // テキスト入力中に色スワッチを押しても、<textarea>のフォーカスが外れて入力が
      // 閉じてしまわないようにする（編集中はその場で色だけ切り替える）。
      const keepFocus = (ev: Event) => ev.preventDefault();
      btn.addEventListener("pointerdown", keepFocus);
      btn.addEventListener("mousedown", keepFocus);
      btn.addEventListener("click", () => {
        const nextColor = this.activePresetInks()[i].color;
        if (nextColor !== this.getColor()) {
          playSwitchSound();
        }
        this.setActiveColor(nextColor);
        this.syncSwatch();
        this.onChange?.("color");
      });
      this.presetButtons.push(btn);
      row.appendChild(btn);
    }

    container.appendChild(row);
  }

  private syncSwatch(): void {
    const paletteMode: "pen" | "marker" = this.tool === "marker" ? "marker" : "pen";
    const paletteChanged =
      this.lastSwatchPaletteMode !== null &&
      this.lastSwatchPaletteMode !== paletteMode &&
      (this.tool === "pen" || this.tool === "marker" || this.tool === "text");
    this.lastSwatchPaletteMode = paletteMode;

    const presets = this.activePresetInks();
    const color = this.getColor();
    presets.forEach((preset, i) => {
      const btn = this.presetButtons[i];
      btn.style.backgroundColor = resolveInkColor(preset.color);
      btn.setAttribute("aria-label", `インクの色: ${preset.label}`);
      const active = preset.color === color;
      btn.dataset.active = String(active);
      if (paletteChanged && typeof btn.animate === "function") {
        btn.animate(
          [
            { transform: "scale(1)" },
            { transform: "scale(0.8)", offset: 0.4 },
            { transform: "scale(1)" },
          ],
          {
            duration: 240,
            delay: i * 25,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          }
        );
      }
    });
    this.syncToolIcons();
  }

  private syncFollowerCard(): void {
    const isColorActive = this.tool === "pen" || this.tool === "marker" || this.tool === "text";
    this.colorSwatchContainer.dataset.visible = String(isColorActive);
    this.colorSwatchContainer.setAttribute("aria-hidden", String(!isColorActive));
    for (const btn of this.presetButtons) {
      btn.disabled = !isColorActive;
      btn.tabIndex = isColorActive ? 0 : -1;
    }
  }

  private syncToolIcons(): void {
    const penBtn = this.toolButtons.get("pen");
    penBtn?.style.setProperty("--pen-tip-color", resolveInkColor(this.drawColor));
    const markerBtn = this.toolButtons.get("marker");
    markerBtn?.style.setProperty("--marker-tip-color", this.markerColor);
  }

  private setupClearAllButton(btn: HTMLButtonElement): void {
    const tooltip = document.createElement("span");
    tooltip.className = "icon-popover tool-tooltip";
    tooltip.textContent = CLEAR_ALL_LABEL;
    tooltip.hidden = true;
    btn.appendChild(tooltip);
    const setVisible = createFadeVisibility(tooltip);
    this.clearAllTooltip = tooltip;
    this.setClearAllTooltipVisible = setVisible;

    btn.addEventListener("pointerenter", (ev) => {
      if (ev.pointerType !== "mouse") return;
      this.clearAllMouseHovered = true;
      if (!this.clearHoldActive) {
        tooltip.textContent = CLEAR_ALL_LABEL;
        setVisible(true);
      }
    });
    btn.addEventListener("pointerleave", () => {
      this.clearAllMouseHovered = false;
      if (!this.clearHoldActive) {
        setVisible(false);
      }
    });
    btn.addEventListener("contextmenu", (ev) => ev.preventDefault());

    btn.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      this.onPrepareClearAll?.();
      if (this.toolsDisabled) return;
      try {
        btn.setPointerCapture(ev.pointerId);
      } catch {
        // Synthetic events or unsupported environments may reject pointer capture.
      }
      this.startClearHold(ev.pointerId);
    });
    btn.addEventListener("pointermove", (ev) => {
      if (!this.clearHoldActive || this.clearHoldPointerId !== ev.pointerId) return;
      const r = btn.getBoundingClientRect();
      const outside =
        ev.clientX < r.left - CLEAR_HOLD_CANCEL_MARGIN_PX ||
        ev.clientX > r.right + CLEAR_HOLD_CANCEL_MARGIN_PX ||
        ev.clientY < r.top - CLEAR_HOLD_CANCEL_MARGIN_PX ||
        ev.clientY > r.bottom + CLEAR_HOLD_CANCEL_MARGIN_PX;
      if (outside) this.cancelClearHold();
    });
    const endPointerHold = (ev: PointerEvent) => {
      if (!this.clearHoldActive || this.clearHoldPointerId !== ev.pointerId) return;
      this.cancelClearHold();
    };
    btn.addEventListener("pointerup", endPointerHold);
    btn.addEventListener("pointercancel", endPointerHold);
    btn.addEventListener("lostpointercapture", endPointerHold);

    btn.addEventListener("keydown", (ev) => {
      if (ev.key !== " " && ev.key !== "Enter") return;
      ev.preventDefault();
      if (ev.repeat || this.clearHoldActive) return;
      this.onPrepareClearAll?.();
      if (this.toolsDisabled) return;
      this.startClearHold(null);
    });
    btn.addEventListener("keyup", (ev) => {
      if ((ev.key === " " || ev.key === "Enter") && this.clearHoldActive && this.clearHoldPointerId === null) {
        this.cancelClearHold();
      }
    });
    btn.addEventListener("blur", () => {
      if (this.clearHoldActive) this.cancelClearHold();
    });

    window.addEventListener("blur", () => {
      if (this.clearHoldActive) this.cancelClearHold();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && this.clearHoldActive) {
        this.cancelClearHold();
      }
    });
  }

  private startClearHold(pointerId: number | null): void {
    if (this.clearHoldActive) this.cancelClearHold();
    this.clearHoldActive = true;
    this.clearHoldPointerId = pointerId;
    this.clearHoldStartTime = performance.now();
    this.clearHoldNextBeepIdx = 1;
    this.clearAllBtn.classList.add("is-holding");
    this.clearAllBtn.style.setProperty("--hold-progress", "0");
    this.clearAllTooltip.textContent = formatHoldRemaining(CLEAR_HOLD_DURATION_MS);
    this.setClearAllTooltipVisible(true);
    // 押下直後（ユーザー操作イベント内）に最初のビープを鳴らし、iOS Safari等のAudioContextも同時に解放する。
    this.onClearHoldBeep?.(0);

    const tick = () => {
      if (!this.clearHoldActive) return;
      const elapsed = performance.now() - this.clearHoldStartTime;
      const remaining = CLEAR_HOLD_DURATION_MS - elapsed;
      if (remaining <= 0) {
        this.completeClearHold();
        return;
      }
      while (
        this.clearHoldNextBeepIdx < CLEAR_HOLD_BEEP_TIMES_MS.length &&
        elapsed >= CLEAR_HOLD_BEEP_TIMES_MS[this.clearHoldNextBeepIdx]
      ) {
        const progress = CLEAR_HOLD_BEEP_TIMES_MS[this.clearHoldNextBeepIdx] / CLEAR_HOLD_DURATION_MS;
        this.onClearHoldBeep?.(progress);
        this.clearHoldNextBeepIdx++;
      }
      this.clearAllBtn.style.setProperty("--hold-progress", String(Math.min(1, elapsed / CLEAR_HOLD_DURATION_MS)));
      this.clearAllTooltip.textContent = formatHoldRemaining(remaining);
      this.clearHoldRaf = requestAnimationFrame(tick);
    };
    this.clearHoldRaf = requestAnimationFrame(tick);
  }

  private resetClearHoldState(): void {
    const pointerId = this.clearHoldPointerId;
    this.clearHoldActive = false;
    this.clearHoldPointerId = null;
    this.clearHoldNextBeepIdx = 0;
    if (this.clearHoldRaf !== null) {
      cancelAnimationFrame(this.clearHoldRaf);
      this.clearHoldRaf = null;
    }
    this.clearAllBtn.classList.remove("is-holding");
    this.clearAllBtn.style.removeProperty("--hold-progress");
    if (pointerId !== null) {
      try {
        if (this.clearAllBtn.hasPointerCapture?.(pointerId)) {
          this.clearAllBtn.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore if capture was already released.
      }
    }
  }

  private cancelClearHold(): void {
    if (!this.clearHoldActive) return;
    this.resetClearHoldState();
    if (this.clearAllMouseHovered) {
      this.clearAllTooltip.textContent = CLEAR_ALL_LABEL;
      this.setClearAllTooltipVisible(true);
    } else {
      this.setClearAllTooltipVisible(false);
    }
  }

  private completeClearHold(): void {
    if (!this.clearHoldActive) return;
    this.resetClearHoldState();
    this.setClearAllTooltipVisible(false);
    if (this.toolsDisabled) return;
    if (this.onClearAll?.()) {
      this.triggerBombMotion();
    }
  }

  private triggerBombMotion(): void {
    if (this.bombMotionTimer !== null) {
      window.clearTimeout(this.bombMotionTimer);
      this.bombMotionTimer = null;
    }
    this.clearAllBtn.classList.remove("is-exploding");
    // 連続押下でもCSSアニメーションを先頭から再生するためリフローを挟む。
    void this.clearAllBtn.offsetWidth;
    this.clearAllBtn.classList.add("is-exploding");
    this.bombMotionTimer = window.setTimeout(() => {
      this.clearAllBtn.classList.remove("is-exploding");
      this.bombMotionTimer = null;
    }, 380);
  }

  private syncClearAllButton(): void {
    if (this.toolsDisabled) {
      this.clearAllBtn.setAttribute("aria-disabled", "true");
    } else {
      this.clearAllBtn.removeAttribute("aria-disabled");
    }
  }

  private syncHistoryButtons(): void {
    if (this.toolsDisabled || !this.canUndoHistory) {
      this.undoBtn.setAttribute("aria-disabled", "true");
    } else {
      this.undoBtn.removeAttribute("aria-disabled");
    }
    if (this.toolsDisabled || !this.canRedoHistory) {
      this.redoBtn.setAttribute("aria-disabled", "true");
    } else {
      this.redoBtn.removeAttribute("aria-disabled");
    }
  }

  private syncAll(): void {
    this.syncPill();
    this.syncThemeState();
    this.syncFollowerCard();
    this.syncClearAllButton();
    this.syncHistoryButtons();
  }

  setHistoryState(canUndo: boolean, canRedo: boolean): void {
    this.canUndoHistory = canUndo;
    this.canRedoHistory = canRedo;
    this.syncHistoryButtons();
  }

  setShareVisible(visible: boolean): void {
    if (!this.shareContainer) return;
    this.shareContainer.hidden = !visible;
  }

  setShareBusy(busy: boolean): void {
    this.shareBusy = busy;
    if (!this.shareBtn) return;
    if (busy) {
      this.shareBtn.setAttribute("aria-disabled", "true");
    } else {
      this.shareBtn.removeAttribute("aria-disabled");
    }
  }

  setToolsDisabled(disabled: boolean): void {
    this.toolsDisabled = disabled;
    if (disabled) {
      this.cancelClearHold();
      this.setTool("none");
    }
    for (const btn of this.toolButtons.values()) {
      btn.disabled = disabled;
    }
    this.undoBtn.disabled = disabled;
    this.redoBtn.disabled = disabled;
    this.syncClearAllButton();
    this.syncHistoryButtons();
  }

  activateTextTool(): void {
    this.setTool("text");
  }

  /** 選んでいる道具を解除する（道具なしの状態へ戻す）。Escapeキー用。 */
  clearTool(): void {
    if (this.tool !== "none") {
      this.setTool("none");
      playSwitchSound();
    }
  }
}
