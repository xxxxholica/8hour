import { describe, expect, it } from "vitest";
import { fitTextToLimit } from "../src/textLimit";

describe("fitTextToLimit（環境に応じた書き込み領域の高さ上限ガード）", () => {
  // 1行あたり20px（改行数+1）のシンプルな高さモデル
  const lineHeightMeasure = (text: string): number => text.split("\n").length * 20;

  it("上限高さ以内なら入力をそのまま受け入れる", () => {
    const res = fitTextToLimit({
      prevValue: "1行目",
      prevStart: 3,
      prevEnd: 3,
      nextValue: "1行目\n2行目",
      nextStart: 7,
      measureHeight: lineHeightMeasure,
      maxHeight: 60,
    });
    expect(res).toEqual({ value: "1行目\n2行目", caretStart: 7, caretEnd: 7, clamped: false });
  });

  it("1文字または改行で上限を超えた場合は直前の状態へ戻しclamped=trueにする", () => {
    const res = fitTextToLimit({
      prevValue: "1\n2\n3",
      prevStart: 5,
      prevEnd: 5,
      nextValue: "1\n2\n3\n",
      nextStart: 6,
      measureHeight: lineHeightMeasure,
      maxHeight: 60,
    });
    expect(res).toEqual({ value: "1\n2\n3", caretStart: 5, caretEnd: 5, clamped: true });
  });

  it("長文ペーストで溢れた場合は収まる最大の先頭部分まで切り詰めて挿入する", () => {
    // 1文字10pxで折り返し幅50px（5文字で1行20px）、上限40px（最大10文字）
    const charWrapMeasure = (text: string): number => Math.max(1, Math.ceil(text.length / 5)) * 20;
    const res = fitTextToLimit({
      prevValue: "abc",
      prevStart: 3,
      prevEnd: 3,
      nextValue: "abc" + "1234567890XYZ",
      nextStart: 16,
      measureHeight: charWrapMeasure,
      maxHeight: 40,
    });
    expect(res.clamped).toBe(true);
    expect(res.value).toBe("abc1234567");
    expect(res.caretStart).toBe(10);
    expect(res.caretEnd).toBe(10);
  });

  it("絵文字（サロゲートペア）を含むペーストを切り詰めても文字化け（半端な分割）を起こさない", () => {
    const codePointMeasure = (text: string): number => Array.from(text).length * 20;
    const res = fitTextToLimit({
      prevValue: "A",
      prevStart: 1,
      prevEnd: 1,
      nextValue: "A😀🎉🚀✨",
      nextStart: 9,
      measureHeight: codePointMeasure,
      maxHeight: 60, // 最大3コードポイント（A + 😀 + 🎉）
    });
    expect(res.clamped).toBe(true);
    expect(res.value).toBe("A😀🎉");
    expect(res.caretStart).toBe("A😀🎉".length);
  });

  it("Markdown見出し化による高さ増加（非単調な変化）も確実に上限内へ収める", () => {
    // 通常行は20px、行頭 "# " 付き見出しは50pxになるMarkdownモデル
    const markdownMeasure = (text: string): number =>
      text
        .split("\n")
        .reduce((sum, line) => sum + (/^#\s+\S/.test(line) ? 50 : 20), 0);

    const res = fitTextToLimit({
      prevValue: "1行目\n2行目\n",
      prevStart: 8,
      prevEnd: 8,
      nextValue: "1行目\n2行目\n# 見出し",
      nextStart: 13,
      measureHeight: markdownMeasure,
      maxHeight: 70, // 20 + 20 + 50 = 90 > 70 だが、"# " だけなら 20 + 20 + 20 = 60 <= 70
    });
    expect(res.clamped).toBe(true);
    expect(markdownMeasure(res.value)).toBeLessThanOrEqual(70);
    expect(res.value).toBe("1行目\n2行目\n# ");
  });

  it("画面縮小等で編集前から既に上限を超えていた場合、削除は許可し追記のみ止める", () => {
    const deleteRes = fitTextToLimit({
      prevValue: "1\n2\n3\n4\n5",
      prevStart: 9,
      prevEnd: 9,
      nextValue: "1\n2\n3\n4",
      nextStart: 7,
      measureHeight: lineHeightMeasure,
      maxHeight: 60,
    });
    expect(deleteRes).toEqual({ value: "1\n2\n3\n4", caretStart: 7, caretEnd: 7, clamped: false });

    const addRes = fitTextToLimit({
      prevValue: "1\n2\n3\n4\n5",
      prevStart: 9,
      prevEnd: 9,
      nextValue: "1\n2\n3\n4\n5\n6",
      nextStart: 11,
      measureHeight: lineHeightMeasure,
      maxHeight: 60,
    });
    expect(addRes).toEqual({ value: "1\n2\n3\n4\n5", caretStart: 9, caretEnd: 9, clamped: true });
  });

  it("純粋な削除（Backspace等）でMarkdown解釈が変わって高さが増えても削除自体は止めない", () => {
    const weirdMeasure = (text: string): number => (text === "タイトル\n---" ? 90 : 40);
    const res = fitTextToLimit({
      prevValue: "タイトル\n\n---",
      prevStart: 6,
      prevEnd: 6,
      nextValue: "タイトル\n---",
      nextStart: 5,
      measureHeight: weirdMeasure,
      maxHeight: 60,
    });
    expect(res).toEqual({ value: "タイトル\n---", caretStart: 5, caretEnd: 5, clamped: false });
  });
});
