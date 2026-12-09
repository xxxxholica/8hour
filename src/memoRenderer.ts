import { renderMarkdownToCanvas } from "./markdown";
import { isDarkThemeActive, resolveInkColor } from "./theme";
import { toolRenderStyle } from "./toolStyle";
import type { Memo } from "./types";

/**
 * 1つのメモをローカル座標系（中心が原点、基準1単位がradius px）に描画する。
 * 呼び出し側であらかじめ中心へtranslate済みのコンテキストに対して呼ぶこと。
 * 既定の黒インクはダークモード時に自動で白系インクへ切り替えて視認性を保つ。
 */
export function renderMemoAt(
  ctx: CanvasRenderingContext2D,
  memo: Memo,
  radius: number,
  opacity: number
): void {
  const dark = isDarkThemeActive();
  const resolvedColor = resolveInkColor(memo.color, dark);

  if (memo.kind === "stroke") {
    const style = toolRenderStyle(memo.tool, radius, memo.lineWidth);
    ctx.globalAlpha = opacity * style.alphaMultiplier;
    ctx.globalCompositeOperation = dark && memo.tool === "marker" ? "source-over" : style.composite;
    ctx.strokeStyle = resolvedColor;
    ctx.lineWidth = style.lineWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const stroke of memo.strokes) {
      if (stroke.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x * radius, stroke[0].y * radius);
      for (let i = 1; i < stroke.length; i++) {
        ctx.lineTo(stroke[i].x * radius, stroke[i].y * radius);
      }
      ctx.stroke();
    }
    return;
  }

  renderMarkdownToCanvas(ctx, memo, radius, opacity);
}
