import { Marked, type Token, type Tokens } from "marked";
import { fontPxForRender, LINE_HEIGHT_MULTIPLIER, TEXT_FONT_FAMILY } from "./textLayout";
import { isDarkThemeActive, resolveInkColor } from "./theme";
import type { TextMemo } from "./types";

/** Sanitizer API / DOMPurify の両方で許可する最小限の Markdown 要素ホワイトリスト。 */
export const MARKDOWN_ALLOWED_ELEMENTS = [
  "p",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
  "del",
  "code",
  "pre",
  "blockquote",
  "hr",
  "a",
  "span",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
] as const;

/** Sanitizer API / DOMPurify の両方で許可する最小限の属性ホワイトリスト。 */
export const MARKDOWN_ALLOWED_ATTRIBUTES = ["href", "class", "rel", "target", "start"] as const;

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const MONOSPACE_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

interface SanitizerConfigLike {
  elements?: string[];
  attributes?: string[];
}

interface ElementWithSetHTML extends Element {
  setHTML(input: string, options?: { sanitizer?: SanitizerConfigLike }): void;
}

type DOMPurifyModule = typeof import("dompurify").default;

let domPurifyPromise: Promise<DOMPurifyModule> | undefined;
let cachedDomPurify: DOMPurifyModule | null = null;
let renderSeq = 0;
const latestRenderToken = new WeakMap<Element, number>();

function loadDOMPurify(): Promise<DOMPurifyModule> {
  // Code-split with Vite so DOMPurify is only downloaded when native setHTML() is missing.
  domPurifyPromise ??= import("dompurify").then((mod) => {
    const resolved = (mod.default ?? mod) as DOMPurifyModule;
    cachedDomPurify = resolved;
    return resolved;
  });
  return domPurifyPromise;
}

/** HTML特殊文字をエスケープしてプレーンテキスト化する。 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * リンク先URLを検証し、安全なスキーム（http / https / mailto）のみを返す。
 * javascript: / data: / vbscript: / 制御文字入りURL等はすべて null として無効化する。
 */
export function sanitizeUrl(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * 既存データ互換のため、コードフェンス外の「・ 項目」「　・ 子項目」などの日本語リスト記法を
 * レンダリング時のみ標準Markdownリスト記法へ正規化する（保存済みの memo.text 自体は書き換えない）。
 */
export function normalizeMarkdownSource(source: string): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let fenceChar: string | null = null;
  let fenceLen = 0;
  const out: string[] = [];

  for (const line of lines) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^ {0,3}(`{3,}|~{3,})\s*$/.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      out.push(line);
      continue;
    }

    if (fenceChar) {
      out.push(line);
      continue;
    }

    const bulletMatch = /^([ 　]*)・[ 　](.*)$/.exec(line);
    if (bulletMatch) {
      const indent = bulletMatch[1].replace(/　/g, "  ");
      out.push(`${indent}- ${bulletMatch[2]}`);
      continue;
    }

    const orderedMatch = /^([ 　]*　[ 　]*)(\d{1,3})\.[ 　](.*)$/.exec(line);
    if (orderedMatch) {
      const indent = orderedMatch[1].replace(/　/g, "  ");
      out.push(`${indent}${orderedMatch[2]}. ${orderedMatch[3]}`);
      continue;
    }

    out.push(line);
  }

  return out.join("\n");
}

function createSafeMarked(): Marked {
  const instance = new Marked({
    gfm: true,
    breaks: true,
  });

  instance.use({
    tokenizer: {
      // ブロック生HTMLのトークン化自体を無効化し、後続のMarkdown（見出し・リスト等）を
      // HTMLブロックが飲み込まないようにする。インラインタグは下の renderer.html でエスケープする。
      html() {
        return undefined;
      },
    },
    renderer: {
      // 生HTMLは完全に無効化し、リテラルテキストとしてエスケープ表示する。
      html({ text, block }: Tokens.HTML | Tokens.Tag): string {
        const trimmed = block ? text.replace(/\n+$/, "") : text;
        if (!trimmed) return "";
        const escaped = escapeHtml(trimmed);
        return block ? `<p>${escaped.replace(/\n/g, "<br>")}</p>\n` : escaped;
      },
      code({ text }: Tokens.Code): string {
        return `<pre><code>${escapeHtml(text)}</code></pre>\n`;
      },
      listitem(item: Tokens.ListItem): string {
        const body = this.parser.parse(item.tokens);
        return item.task ? `<li class="md-task-item">${body}</li>\n` : `<li>${body}</li>\n`;
      },
      checkbox({ checked }: Tokens.Checkbox): string {
        return `<span class="md-checkbox">${checked ? "☑" : "☐"}</span> `;
      },
      link({ href, text, tokens, autolink }: Tokens.Link): string {
        const label = autolink ? escapeHtml(text) : this.parser.parseInline(tokens);
        const safeHref = sanitizeUrl(href);
        if (!safeHref) return label;
        return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      },
      image({ text }: Tokens.Image): string {
        return text ? `<span class="md-image-alt">${escapeHtml(text)}</span>` : "";
      },
      tablecell(cell: Tokens.TableCell): string {
        const content = this.parser.parseInline(cell.tokens);
        const tag = cell.header ? "th" : "td";
        const alignClass =
          cell.align === "center"
            ? ' class="md-align-center"'
            : cell.align === "right"
              ? ' class="md-align-right"'
              : "";
        return `<${tag}${alignClass}>${content}</${tag}>\n`;
      },
    },
  });

  return instance;
}

const safeMarked = createSafeMarked();

/**
 * MarkdownソースをHTML文字列へ変換する。
 * 変換時点で生HTMLをエスケープして無効化し、安全でないURLスキームと<img>も除外する。
 */
export function renderMarkdownToHtml(source: string): string {
  const normalized = normalizeMarkdownSource(source);
  if (!normalized.trim()) return "";
  return safeMarked.parse(normalized, { async: false }) as string;
}

function scrubUnsafeLinksInElement(el: Element): void {
  const anchors = el.querySelectorAll?.("a[href]");
  if (!anchors) return;
  for (const a of anchors) {
    const href = a.getAttribute("href");
    const safeHref = href ? sanitizeUrl(href) : null;
    if (!safeHref) {
      a.removeAttribute("href");
      a.removeAttribute("target");
      a.removeAttribute("rel");
    } else {
      a.setAttribute("href", safeHref);
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    }
  }
}

function supportsNativeSetHTML(): boolean {
  return typeof Element !== "undefined" && "setHTML" in Element.prototype;
}

function applyDomPurify(el: Element, html: string, DOMPurify: DOMPurifyModule): void {
  el.innerHTML = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...MARKDOWN_ALLOWED_ELEMENTS, "#text"],
    ALLOWED_ATTR: [...MARKDOWN_ALLOWED_ATTRIBUTES],
    ALLOWED_URI_REGEXP: /^(?:https?|mailto):/i,
    // ネイティブ Sanitizer API と挙動を一致させる（aria-*/data-* や禁止要素内テキストを除去）
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: false,
  });
  scrubUnsafeLinksInElement(el);
}

function tryApplySanitizedHtmlSync(el: Element, html: string): boolean {
  if (supportsNativeSetHTML() && typeof (el as Partial<ElementWithSetHTML>).setHTML === "function") {
    (el as ElementWithSetHTML).setHTML(html, {
      sanitizer: {
        elements: [...MARKDOWN_ALLOWED_ELEMENTS],
        attributes: [...MARKDOWN_ALLOWED_ATTRIBUTES],
      },
    });
    scrubUnsafeLinksInElement(el);
    return true;
  }

  if (cachedDomPurify) {
    applyDomPurify(el, html, cachedDomPurify);
    return true;
  }

  return false;
}

/**
 * 信頼できないHTML文字列をサニタイズした上で要素へ安全に挿入する。
 * ネイティブ Sanitizer API（Element.prototype.setHTML）を優先し、非対応ブラウザでは
 * 遅延読み込みした DOMPurify へフォールバックする。
 */
export async function safeSetSanitizedHtml(el: Element, html: string): Promise<void> {
  const token = ++renderSeq;
  latestRenderToken.set(el, token);

  if (tryApplySanitizedHtmlSync(el, html)) return;

  const DOMPurify = await loadDOMPurify();
  if (latestRenderToken.get(el) !== token) return;
  applyDomPurify(el, html, DOMPurify);
}

/**
 * Sanitizer API 非対応ブラウザでのみ DOMPurify を事前読み込みする。
 * テキスト編集開始時に呼んでおくことで、入力中の Markdown 高さ計測を同期的に行える。
 */
export function preloadMarkdownSanitizer(): void {
  if (supportsNativeSetHTML()) return;
  if (!cachedDomPurify) {
    void loadDOMPurify();
  }
}

/**
 * Markdownソースをサニタイズして DOM 要素へ同期反映する（編集中オフスクリーン高さ計測用）。
 * ネイティブ setHTML またはキャッシュ済み DOMPurify が使える場合は true を返し、
 * 初回の遅延読み込み完了前は DOM を書き換えず false を返す。
 */
export function safeSetMarkdownHtmlSync(el: Element, source: string): boolean {
  const html = renderMarkdownToHtml(source);
  if (tryApplySanitizedHtmlSync(el, html)) return true;
  void loadDOMPurify();
  return false;
}

/** Markdownソースを変換・サニタイズして DOM 要素へ安全に反映する。 */
export async function safeSetMarkdownHtml(el: Element, source: string): Promise<void> {
  const html = renderMarkdownToHtml(source);
  await safeSetSanitizedHtml(el, html);
}

// --- Canvas2D 向け Markdown レンダラ（共有用PNG書き出し createShareImage で使用） ---

interface StyledRun {
  text: string;
  bold: boolean;
  italic: boolean;
  code: boolean;
  mono?: boolean;
  strike: boolean;
  link: boolean;
}

const PLAIN_RUN_STYLE: Omit<StyledRun, "text"> = {
  bold: false,
  italic: false,
  code: false,
  strike: false,
  link: false,
};

function collectInlineRuns(
  tokens: readonly Token[] | undefined,
  style: Omit<StyledRun, "text">,
  out: StyledRun[]
): void {
  if (!tokens) return;
  for (const token of tokens) {
    switch (token.type) {
      case "strong":
        collectInlineRuns((token as Tokens.Strong).tokens, { ...style, bold: true }, out);
        break;
      case "em":
        collectInlineRuns((token as Tokens.Em).tokens, { ...style, italic: true }, out);
        break;
      case "del":
        collectInlineRuns((token as Tokens.Del).tokens, { ...style, strike: true }, out);
        break;
      case "codespan":
        out.push({ text: (token as Tokens.Codespan).text, ...style, code: true });
        break;
      case "link": {
        const linkToken = token as Tokens.Link;
        const safe = sanitizeUrl(linkToken.href) !== null;
        if (linkToken.autolink) {
          out.push({ text: linkToken.text, ...style, link: safe });
        } else {
          collectInlineRuns(linkToken.tokens, { ...style, link: safe }, out);
        }
        break;
      }
      case "image": {
        const alt = (token as Tokens.Image).text;
        if (alt) out.push({ text: alt, ...style });
        break;
      }
      case "br":
        out.push({ text: "\n", ...style });
        break;
      case "checkbox":
        out.push({ text: (token as Tokens.Checkbox).checked ? "☑ " : "☐ ", ...style });
        break;
      case "html":
        out.push({ text: (token as Tokens.HTML | Tokens.Tag).text, ...style });
        break;
      case "escape":
        out.push({ text: (token as Tokens.Escape).text, ...style });
        break;
      case "text": {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) {
          collectInlineRuns(t.tokens, style, out);
        } else {
          out.push({ text: t.text, ...style });
        }
        break;
      }
      default: {
        const raw = "text" in token && typeof token.text === "string" ? token.text : token.raw;
        if (raw) out.push({ text: raw, ...style });
        break;
      }
    }
  }
}

function runFont(run: StyledRun, fontPx: number): string {
  const weight = run.bold ? "700" : "400";
  const italic = run.italic ? "italic " : "";
  const size = run.code ? fontPx * 0.88 : fontPx;
  const family = run.code || run.mono ? MONOSPACE_FONT_FAMILY : TEXT_FONT_FAMILY;
  return `${italic}${weight} ${size}px ${family}`;
}

interface WrappedRunSegment {
  run: StyledRun;
  text: string;
  width: number;
}

function wrapRunsToLines(
  ctx: CanvasRenderingContext2D,
  runs: readonly StyledRun[],
  fontPx: number,
  maxWidth: number
): WrappedRunSegment[][] {
  const lines: WrappedRunSegment[][] = [[]];
  let currentLineWidth = 0;

  for (const run of runs) {
    if (run.text === "\n") {
      lines.push([]);
      currentLineWidth = 0;
      continue;
    }
    const parts = run.text.split("\n");
    ctx.font = runFont(run, fontPx);
    const padX = run.code ? fontPx * 0.24 : 0;

    for (let pi = 0; pi < parts.length; pi++) {
      if (pi > 0) {
        lines.push([]);
        currentLineWidth = 0;
      }
      const part = parts[pi];
      let chunk = "";
      let chunkWidth = 0;
      for (const ch of part) {
        const chW = ctx.measureText(ch).width;
        if (chunk.length > 0 && currentLineWidth + chunkWidth + chW + padX * 2 > maxWidth) {
          lines[lines.length - 1].push({ run, text: chunk, width: chunkWidth + padX * 2 });
          lines.push([]);
          currentLineWidth = 0;
          chunk = ch;
          chunkWidth = chW;
        } else if (chunk.length === 0 && lines[lines.length - 1].length > 0 && currentLineWidth + chW + padX * 2 > maxWidth) {
          lines.push([]);
          currentLineWidth = 0;
          chunk = ch;
          chunkWidth = chW;
        } else {
          chunk += ch;
          chunkWidth += chW;
        }
      }
      if (chunk.length > 0) {
        const segW = chunkWidth + padX * 2;
        lines[lines.length - 1].push({ run, text: chunk, width: segW });
        currentLineWidth += segW;
      }
    }
  }

  return lines;
}

/**
 * 共有用PNG書き出し（renderMemoAt）向けに、Markdown記法を Canvas2D 上へ直接描画する。
 * 生HTMLは常にリテラルテキストとして描画し、foreignObject を使わないため canvas の汚染も起きない。
 */
export function renderMarkdownToCanvas(
  ctx: CanvasRenderingContext2D,
  memo: TextMemo,
  radius: number,
  opacity: number
): void {
  const dark = isDarkThemeActive();
  const resolvedColor = resolveInkColor(memo.color, dark);
  const subtleBg = dark ? "oklch(92% 0.006 75 / 0.08)" : "oklch(22% 0.012 55 / 0.08)";
  const subtleBorder = dark ? "oklch(92% 0.006 75 / 0.2)" : "oklch(22% 0.012 55 / 0.2)";

  const baseFontPx = fontPxForRender(memo.fontSize, radius);
  const baseLineRatio = memo.lineHeight ?? LINE_HEIGHT_MULTIPLIER;
  const maxWidth = Math.max(baseFontPx * 4, memo.boxWidth * radius);
  const baseLeft = (memo.x - memo.boxWidth / 2) * radius;
  const isCentered = memo.align !== "left";
  let cursorY = (memo.y - memo.boxHeight / 2) * radius;

  const normalized = normalizeMarkdownSource(memo.text);
  const tokens = safeMarked.lexer(normalized);

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.globalCompositeOperation = "source-over";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  const drawWrappedRuns = (
    runs: readonly StyledRun[],
    leftX: number,
    availWidth: number,
    fontPx: number,
    lineRatio: number,
    extraAlpha = 1
  ): void => {
    const lineHeightPx = fontPx * lineRatio;
    const lines = wrapRunsToLines(ctx, runs, fontPx, Math.max(fontPx * 2, availWidth));
    for (const line of lines) {
      const lineTotalW = line.reduce((sum, seg) => sum + seg.width, 0);
      let x = isCentered ? memo.x * radius - lineTotalW / 2 : leftX;
      const textTopY = cursorY + (lineHeightPx - fontPx) * 0.45;
      for (const seg of line) {
        ctx.save();
        ctx.globalAlpha = opacity * extraAlpha * (seg.run.strike ? 0.72 : 1);
        ctx.font = runFont(seg.run, fontPx);
        const padX = seg.run.code ? fontPx * 0.24 : 0;
        if (seg.run.code) {
          ctx.fillStyle = subtleBg;
          ctx.fillRect(x, textTopY - fontPx * 0.06, seg.width, fontPx * 1.12);
        }
        ctx.fillStyle = resolvedColor;
        ctx.fillText(seg.text, x + padX, textTopY);
        if (seg.run.strike) {
          ctx.strokeStyle = resolvedColor;
          ctx.lineWidth = Math.max(1, fontPx * 0.06);
          ctx.beginPath();
          ctx.moveTo(x, textTopY + fontPx * 0.55);
          ctx.lineTo(x + seg.width, textTopY + fontPx * 0.55);
          ctx.stroke();
        }
        if (seg.run.link) {
          ctx.strokeStyle = subtleBorder;
          ctx.lineWidth = Math.max(1, fontPx * 0.06);
          ctx.beginPath();
          ctx.moveTo(x, textTopY + fontPx * 1.05);
          ctx.lineTo(x + seg.width, textTopY + fontPx * 1.05);
          ctx.stroke();
        }
        ctx.restore();
        x += seg.width;
      }
      cursorY += lineHeightPx;
    }
  };

  const renderBlocks = (blockTokens: readonly Token[], leftX: number, availWidth: number, alpha = 1): void => {
    for (let idx = 0; idx < blockTokens.length; idx++) {
      const tok = blockTokens[idx];
      switch (tok.type) {
        case "space":
          break;
        case "heading": {
          const h = tok as Tokens.Heading;
          const scales = [1.55, 1.32, 1.15, 1.04, 1.0, 0.96];
          const hFont = baseFontPx * (scales[Math.min(h.depth, 6) - 1] ?? 1);
          if (idx > 0) cursorY += baseFontPx * 0.25;
          const runs: StyledRun[] = [];
          collectInlineRuns(h.tokens, { ...PLAIN_RUN_STYLE, bold: true }, runs);
          drawWrappedRuns(runs, leftX, availWidth, hFont, 1.3, alpha);
          if (h.depth === 1) {
            ctx.save();
            ctx.strokeStyle = subtleBorder;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(leftX, cursorY);
            ctx.lineTo(leftX + availWidth, cursorY);
            ctx.stroke();
            ctx.restore();
            cursorY += baseFontPx * 0.18;
          }
          cursorY += baseFontPx * 0.2;
          break;
        }
        case "paragraph": {
          const p = tok as Tokens.Paragraph;
          const runs: StyledRun[] = [];
          collectInlineRuns(p.tokens, PLAIN_RUN_STYLE, runs);
          drawWrappedRuns(runs, leftX, availWidth, baseFontPx, baseLineRatio, alpha);
          cursorY += baseFontPx * 0.3;
          break;
        }
        case "text": {
          const t = tok as Tokens.Text;
          const runs: StyledRun[] = [];
          if (t.tokens) {
            collectInlineRuns(t.tokens, PLAIN_RUN_STYLE, runs);
          } else {
            runs.push({ ...PLAIN_RUN_STYLE, text: t.text });
          }
          drawWrappedRuns(runs, leftX, availWidth, baseFontPx, baseLineRatio, alpha);
          break;
        }
        case "list": {
          const list = tok as Tokens.List;
          const indent = baseFontPx * 1.25;
          let num = typeof list.start === "number" ? list.start : 1;
          for (const item of list.items) {
            const itemStartY = cursorY;
            if (!item.task) {
              const marker = list.ordered ? `${num}.` : "•";
              ctx.save();
              ctx.globalAlpha = opacity * alpha;
              ctx.fillStyle = resolvedColor;
              ctx.font = `400 ${baseFontPx}px ${TEXT_FONT_FAMILY}`;
              const textTopY = itemStartY + (baseFontPx * baseLineRatio - baseFontPx) * 0.45;
              ctx.fillText(marker, leftX + baseFontPx * 0.2, textTopY);
              ctx.restore();
            }
            num++;
            const itemLeft = item.task ? leftX + baseFontPx * 0.15 : leftX + indent;
            const itemWidth = Math.max(baseFontPx * 3, availWidth - (itemLeft - leftX));
            renderBlocks(item.tokens, itemLeft, itemWidth, alpha);
          }
          cursorY += baseFontPx * 0.22;
          break;
        }
        case "blockquote": {
          const bq = tok as Tokens.Blockquote;
          const startY = cursorY;
          const pad = baseFontPx * 0.75;
          renderBlocks(bq.tokens, leftX + pad, Math.max(baseFontPx * 3, availWidth - pad), alpha * 0.85);
          ctx.save();
          ctx.fillStyle = subtleBorder;
          ctx.fillRect(leftX, startY + baseFontPx * 0.1, 3, Math.max(baseFontPx, cursorY - startY - baseFontPx * 0.3));
          ctx.restore();
          break;
        }
        case "code": {
          const c = tok as Tokens.Code;
          const codeFont = baseFontPx * 0.86;
          const padX = baseFontPx * 0.6;
          const padY = baseFontPx * 0.45;
          const startY = cursorY;
          const runs: StyledRun[] = [{ ...PLAIN_RUN_STYLE, text: c.text, mono: true }];
          const codeLines = wrapRunsToLines(ctx, runs, codeFont, Math.max(codeFont * 4, availWidth - padX * 2));
          const boxH = codeLines.length * (codeFont * 1.45) + padY * 2;
          ctx.save();
          ctx.fillStyle = subtleBg;
          ctx.strokeStyle = subtleBorder;
          ctx.lineWidth = 1;
          ctx.fillRect(leftX, startY, availWidth, boxH);
          ctx.strokeRect(leftX, startY, availWidth, boxH);
          ctx.restore();
          cursorY = startY + padY;
          drawWrappedRuns(runs, leftX + padX, availWidth - padX * 2, codeFont, 1.45, alpha);
          cursorY = startY + boxH + baseFontPx * 0.35;
          break;
        }
        case "hr": {
          cursorY += baseFontPx * 0.35;
          ctx.save();
          ctx.strokeStyle = subtleBorder;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(leftX, cursorY);
          ctx.lineTo(leftX + availWidth, cursorY);
          ctx.stroke();
          ctx.restore();
          cursorY += baseFontPx * 0.45;
          break;
        }
        case "table": {
          const table = tok as Tokens.Table;
          const allRows = [table.header, ...table.rows];
          for (let rIdx = 0; rIdx < allRows.length; rIdx++) {
            const rowText = allRows[rIdx].map((cell) => cell.text).join("  |  ");
            drawWrappedRuns(
              [{ ...PLAIN_RUN_STYLE, text: rowText, bold: rIdx === 0 }],
              leftX,
              availWidth,
              baseFontPx * 0.92,
              baseLineRatio,
              alpha
            );
          }
          cursorY += baseFontPx * 0.3;
          break;
        }
        case "html": {
          const h = tok as Tokens.HTML;
          const trimmed = h.text.replace(/\n+$/, "");
          if (trimmed) {
            drawWrappedRuns(
              [{ ...PLAIN_RUN_STYLE, text: trimmed }],
              leftX,
              availWidth,
              baseFontPx,
              baseLineRatio,
              alpha
            );
            cursorY += baseFontPx * 0.25;
          }
          break;
        }
        default: {
          if ("text" in tok && typeof tok.text === "string" && tok.text.trim()) {
            drawWrappedRuns(
              [{ ...PLAIN_RUN_STYLE, text: tok.text }],
              leftX,
              availWidth,
              baseFontPx,
              baseLineRatio,
              alpha
            );
          }
          break;
        }
      }
    }
  };

  renderBlocks(tokens, baseLeft, maxWidth);
  ctx.restore();
}
