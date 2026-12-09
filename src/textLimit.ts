export interface FitTextOptions {
  prevValue: string;
  prevStart: number;
  prevEnd: number;
  nextValue: string;
  nextStart: number;
  measureHeight: (candidate: string) => number;
  maxHeight: number;
}

export interface FitTextResult {
  value: string;
  caretStart: number;
  caretEnd: number;
  clamped: boolean;
}

const HEIGHT_TOLERANCE_PX = 0.5;

/**
 * テキスト編集後の値が書き込み可能領域の高さ（maxHeight）を超える場合に、
 * 収まる最大範囲へ制限する純粋関数。
 *
 * - 範囲内ならそのまま受け入れる。
 * - ウィンドウ縮小等で編集前から既に上限を超えていた場合は、既存文字を勝手に削らず
 *   削除・短縮のみ許可し、さらなる追記・高さ増加だけを止める。
 * - 貼り付けやIME確定で複数文字が一気に入って溢れた場合は、サロゲートペアを壊さない単位で
 *   二分探索し、収まる最大の先頭部分まで切り詰めて挿入する。
 */
export function fitTextToLimit(options: FitTextOptions): FitTextResult {
  const { prevValue, prevStart, prevEnd, nextValue, nextStart, measureHeight, maxHeight } = options;

  if (nextValue === prevValue) {
    return { value: nextValue, caretStart: nextStart, caretEnd: nextStart, clamped: false };
  }

  const fits = (text: string): boolean => measureHeight(text) <= maxHeight + HEIGHT_TOLERANCE_PX;
  const nextHeight = measureHeight(nextValue);
  if (nextHeight <= maxHeight + HEIGHT_TOLERANCE_PX) {
    return { value: nextValue, caretStart: nextStart, caretEnd: nextStart, clamped: false };
  }

  const prevHeight = measureHeight(prevValue);
  if (prevHeight > maxHeight + HEIGHT_TOLERANCE_PX) {
    // 既存メモがリサイズ等で既に領域を超えている場合、削除・短縮（高さが増えない変更）は常に許可する。
    if (nextValue.length <= prevValue.length && nextHeight <= prevHeight + HEIGHT_TOLERANCE_PX) {
      return { value: nextValue, caretStart: nextStart, caretEnd: nextStart, clamped: false };
    }
    return { value: prevValue, caretStart: prevStart, caretEnd: prevEnd, clamped: true };
  }

  const minLen = Math.min(prevValue.length, nextValue.length);
  let head = 0;
  while (head < minLen && prevValue[head] === nextValue[head]) head++;
  let tail = 0;
  while (
    tail < minLen - head &&
    prevValue[prevValue.length - 1 - tail] === nextValue[nextValue.length - 1 - tail]
  ) {
    tail++;
  }

  const before = nextValue.slice(0, head);
  const after = nextValue.slice(nextValue.length - tail);
  const inserted = nextValue.slice(head, nextValue.length - tail);

  // 純粋な削除（文字追加ゼロ）は、Markdown記法の変化で偶然高さが増えたとしても止めない。
  if (inserted.length === 0 && nextValue.length < prevValue.length) {
    return { value: nextValue, caretStart: nextStart, caretEnd: nextStart, clamped: false };
  }

  const units = Array.from(inserted);
  if (units.length <= 1 || !fits(before + after)) {
    return { value: prevValue, caretStart: prevStart, caretEnd: prevEnd, clamped: true };
  }

  let lo = 0;
  let hi = units.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = before + units.slice(0, mid).join("") + after;
    if (fits(candidate)) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  // Markdownの非単調な高さ変化（例: "# " で急に見出し化する場合）でも確実に収まる長さを保証する。
  while (lo > 0 && !fits(before + units.slice(0, lo).join("") + after)) {
    lo--;
  }

  if (lo === 0) {
    return { value: prevValue, caretStart: prevStart, caretEnd: prevEnd, clamped: true };
  }

  const acceptedPrefix = units.slice(0, lo).join("");
  const value = before + acceptedPrefix + after;
  const caret = head + acceptedPrefix.length;
  return { value, caretStart: caret, caretEnd: caret, clamped: true };
}
