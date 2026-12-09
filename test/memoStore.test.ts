import { beforeEach, describe, expect, it } from "vitest";
import { MemoStore } from "../src/memoStore";
import type { MemoStyle } from "../src/types";

// jsdom を使わず、localStorage 相当の最小モックだけ用意する
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

beforeEach(() => {
  (globalThis as unknown as { localStorage: Storage }).localStorage = new MemoryStorage();
});

const STANDARD: MemoStyle = { tool: "pen", color: "#2f2a26", lineWidth: 4 };

describe("MemoStore", () => {
  it("作成したメモはlocalStorageから復元できる（リロード耐性）", () => {
    const store = new MemoStore();
    store.createMemo({ x: 1, y: 2 }, STANDARD, 1000);

    const reloaded = new MemoStore();
    expect(reloaded.getAll()).toHaveLength(1);
    expect(reloaded.getAll()[0].tool).toBe("pen");
    expect(reloaded.getAll()[0].color).toBe("#2f2a26");
  });

  describe("createTextMemo（テキストメモ）", () => {
    it("テキストメモを作成でき、リロード後も復元される", () => {
      const store = new MemoStore();
      const memo = store.createTextMemo(
        { x: 0, y: 0 },
        "こんにちは",
        ["こんにちは"],
        24,
        0.5,
        0.1,
        { color: "#2f2a26" },
        1000
      );
      expect(memo.kind).toBe("text");

      const reloaded = new MemoStore();
      const loaded = reloaded.getAll()[0];
      expect(loaded.kind).toBe("text");
      if (loaded.kind === "text") {
        expect(loaded.text).toBe("こんにちは");
        expect(loaded.textLines).toEqual(["こんにちは"]);
        expect(loaded.fontSize).toBe(24);
        expect(loaded.boxWidth).toBe(0.5);
        expect(loaded.boxHeight).toBe(0.1);
      }
    });

    it("layoutを指定して作成でき、updateTextMemoにpositionを渡すと中心座標も更新される", () => {
      const store = new MemoStore();
      const memo = store.createTextMemo(
        { x: 0.1, y: 0.1 },
        "a",
        ["a"],
        24,
        0.2,
        0.1,
        { color: "#000", align: "left", layout: "line" },
        0
      );
      expect(memo.layout).toBe("line");
      store.updateTextMemo(memo.id, "ab", ["ab"], 0.4, 0.1, { position: { x: 0.2, y: 0.15 } });
      const updated = new MemoStore().getAll()[0];
      expect(updated.x).toBe(0.2);
      expect(updated.y).toBe(0.15);
      expect(updated.kind === "text" && updated.boxWidth).toBe(0.4);
      expect(updated.kind === "text" && updated.layout).toBe("line");
    });

    it("updateTextMemoにpositionを渡さなければ中心座標は変わらない", () => {
      const store = new MemoStore();
      const memo = store.createTextMemo({ x: 0.1, y: 0.2 }, "a", ["a"], 24, 0.2, 0.1, { color: "#000" }, 0);
      store.updateTextMemo(memo.id, "ab", ["ab"], 0.4, 0.1);
      const updated = store.getAll()[0];
      expect([updated.x, updated.y]).toEqual([0.1, 0.2]);
    });

    it("updateTextMemoにlayout/align/colorを渡すと、配置や色を更新できる", () => {
      const store = new MemoStore();
      const memo = store.createTextMemo({ x: 0, y: 0 }, "a", ["a"], 24, 0.2, 0.1, { color: "#000" }, 0);
      store.updateTextMemo(memo.id, "a", ["a"], 0.2, 0.1, { layout: "line", align: "left", color: "#f00" });
      const updated = store.getAll()[0];
      expect(updated.kind === "text" && [updated.layout, updated.align, updated.color]).toEqual(["line", "left", "#f00"]);
    });

    it("eraseAtのskipLineTextを指定すると、行モードのテキストには触れず、旧バージョンのテキストは従来どおり消す", () => {
      const store = new MemoStore();
      const line = store.createTextMemo({ x: 0, y: 0 }, "a", ["a"], 24, 0.4, 0.1, { color: "#000", layout: "line" }, 0);
      const legacy = store.createTextMemo({ x: 0, y: 0.5 }, "b", ["b"], 24, 0.4, 0.1, { color: "#000" }, 0);
      const changed = store.eraseAt({ x: 0, y: 0 }, 0.05, undefined, true);
      expect(changed).toBe(false);
      expect(store.getAll().map((m) => m.id)).toEqual([line.id, legacy.id]);
      expect(store.eraseAt({ x: 0, y: 0.5 }, 0.05, undefined, true)).toBe(true);
      expect(store.getAll().map((m) => m.id)).toEqual([line.id]);
    });

    it("テキストメモにはstartStroke/addPointToLastStrokeが効かない（手描き専用の操作のため）", () => {
      const store = new MemoStore();
      const memo = store.createTextMemo({ x: 0, y: 0 }, "note", ["note"], 24, 0.5, 0.1, { color: "#000" }, 0);
      store.startStroke(memo.id, { x: 1, y: 1 });
      store.addPointToLastStroke(memo.id, { x: 2, y: 2 });
      const reloaded = store.getAll()[0];
      expect(reloaded.kind).toBe("text");
      if (reloaded.kind === "text") {
        expect(reloaded.text).toBe("note");
      }
    });

    it("消しゴムがテキストのボックスに触れるとメモごと削除される（部分削除はしない）", () => {
      const store = new MemoStore();
      store.createTextMemo({ x: 0, y: 0 }, "note", ["note"], 24, 0.4, 0.1, { color: "#000" }, 0);
      expect(store.getActive()).toHaveLength(1);

      const changed = store.eraseAt({ x: 0.05, y: 0 }, 0.02);
      expect(changed).toBe(true);
      expect(store.getActive()).toHaveLength(0);
    });

    it("消しゴムがテキストのボックスから離れていれば消えない", () => {
      const store = new MemoStore();
      store.createTextMemo({ x: 0, y: 0 }, "note", ["note"], 24, 0.4, 0.1, { color: "#000" }, 0);
      const changed = store.eraseAt({ x: 5, y: 5 }, 0.1);
      expect(changed).toBe(false);
      expect(store.getActive()).toHaveLength(1);
    });
  });

  describe("eraseAt（消しゴム: 本当の手動削除）", () => {
    it("消しゴムが触れた部分だけを取り除き、線を分断する", () => {
      const store = new MemoStore();
      const memo = store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      // x=0..20 の直線を1本のストロークとして積む
      for (let x = 2; x <= 20; x += 2) {
        store.addPointToLastStroke(memo.id, { x, y: 0 });
      }

      // 中央 (x=10) を消す → 左右2本に分断されるはず
      const changed = store.eraseAt({ x: 10, y: 0 }, 2);
      expect(changed).toBe(true);
      const updated = store.getActive()[0];
      expect(updated.strokes.length).toBeGreaterThanOrEqual(2);
      // 消した場所の近くに点が残っていないこと
      const anyPointNearCenter = updated.strokes.flat().some((p) => Math.abs(p.x - 10) < 2);
      expect(anyPointNearCenter).toBe(false);
    });

    it("メモの全ストロークを消すとメモごと削除される", () => {
      const store = new MemoStore();
      const memo = store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      store.addPointToLastStroke(memo.id, { x: 1, y: 0 });
      store.addPointToLastStroke(memo.id, { x: 2, y: 0 });

      store.eraseAt({ x: 1, y: 0 }, 100); // 十分大きい半径で全消し
      expect(store.getActive()).toHaveLength(0);
      expect(store.getAll()).toHaveLength(0);
    });

    it("何にも触れなければ何も変わらない", () => {
      const store = new MemoStore();
      store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      const changed = store.eraseAt({ x: 9999, y: 9999 }, 5);
      expect(changed).toBe(false);
      expect(store.getActive()).toHaveLength(1);
    });
  });

  describe("undo/redo（issue #89: PC版のCtrl+Z/Ctrl+Shift+Z）", () => {
    it("履歴が無ければundo/redoは何もせずfalseを返す", () => {
      const store = new MemoStore();
      expect(store.canUndo()).toBe(false);
      expect(store.canRedo()).toBe(false);
      expect(store.undo()).toBe(false);
      expect(store.redo()).toBe(false);
    });

    it("snapshotForUndoの直後の変更をundoで取り消せる", () => {
      const store = new MemoStore();
      store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      expect(store.getAll()).toHaveLength(1);

      store.snapshotForUndo();
      store.createMemo({ x: 1, y: 1 }, STANDARD, 0);
      expect(store.getAll()).toHaveLength(2);
      expect(store.canUndo()).toBe(true);
      expect(store.canRedo()).toBe(false);

      expect(store.undo()).toBe(true);
      expect(store.getAll()).toHaveLength(1);
      expect(store.getAll()[0].x).toBe(0);
      expect(store.canUndo()).toBe(false);
      expect(store.canRedo()).toBe(true);
    });

    it("undoで戻した内容はredoでやり直せる", () => {
      const store = new MemoStore();
      store.snapshotForUndo();
      const memo = store.createMemo({ x: 0, y: 0 }, STANDARD, 0);

      store.undo();
      expect(store.getAll()).toHaveLength(0);

      expect(store.redo()).toBe(true);
      expect(store.getAll()).toHaveLength(1);
      expect(store.getAll()[0].id).toBe(memo.id);
    });

    it("undoした後に新しい操作（snapshotForUndo）をすると、redo履歴は無効になる", () => {
      const store = new MemoStore();
      store.snapshotForUndo();
      store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      store.undo();
      expect(store.getAll()).toHaveLength(0);

      store.snapshotForUndo();
      store.createMemo({ x: 5, y: 5 }, STANDARD, 0);
      expect(store.redo()).toBe(false); // 新しい操作の後は、取り消したはずの内容には戻れない
      expect(store.getAll()).toHaveLength(1);
      expect(store.getAll()[0].x).toBe(5);
    });

    it("複数回のundo/redoを往復できる（スナップショットは複製で、参照を共有しない）", () => {
      const store = new MemoStore();
      store.snapshotForUndo();
      const memoA = store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      store.snapshotForUndo();
      store.createMemo({ x: 1, y: 1 }, STANDARD, 0);
      expect(store.getAll()).toHaveLength(2);

      expect(store.undo()).toBe(true);
      expect(store.getAll()).toHaveLength(1);
      expect(store.undo()).toBe(true);
      expect(store.getAll()).toHaveLength(0);
      expect(store.undo()).toBe(false); // これ以上は戻れない

      expect(store.redo()).toBe(true);
      expect(store.getAll()).toHaveLength(1);
      expect(store.getAll()[0].id).toBe(memoA.id);
      expect(store.redo()).toBe(true);
      expect(store.getAll()).toHaveLength(2);
    });

    it("ストアを作り直しても（リロード相当）、undo/redoの履歴を引き継げる", () => {
      const store = new MemoStore();
      store.snapshotForUndo();
      store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      store.snapshotForUndo();
      store.createMemo({ x: 1, y: 1 }, STANDARD, 0);
      store.undo(); // 1つ戻した状態（redoも1つ残っている）

      const reloaded = new MemoStore();
      expect(reloaded.getAll()).toHaveLength(1);
      expect(reloaded.undo()).toBe(true); // もう1つ戻せる
      expect(reloaded.getAll()).toHaveLength(0);
      expect(reloaded.redo()).toBe(true);
      expect(reloaded.redo()).toBe(true); // 先ほどundoした分もやり直せる
      expect(reloaded.getAll()).toHaveLength(2);
    });

    it("clearAllは全メモを消去しつつundo履歴に積み、undo/redoで復元・再消去できる", () => {
      const store = new MemoStore();
      expect(store.clearAll()).toBe(false);

      store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      store.createTextMemo({ x: 0.2, y: 0.2 }, "memo", ["memo"], 24, 0.4, 0.1, { color: "#000" }, 0);
      expect(store.getAll()).toHaveLength(2);

      expect(store.clearAll()).toBe(true);
      expect(store.getAll()).toHaveLength(0);
      expect(store.clearAll()).toBe(false);

      expect(store.undo()).toBe(true);
      expect(store.getAll()).toHaveLength(2);

      expect(store.redo()).toBe(true);
      expect(store.getAll()).toHaveLength(0);
    });

    it("replaceAllはメモリ上および保存済みの履歴も破棄する", () => {
      const b = new MemoStore();
      b.snapshotForUndo();
      b.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      b.replaceAll([]);
      expect(b.undo()).toBe(false);
      expect(b.getAll()).toHaveLength(0);
      expect(new MemoStore().undo()).toBe(false);
    });

    it("persistLocally=falseのストアは、履歴を保存も復元もしない", () => {
      const persistent = new MemoStore();
      persistent.snapshotForUndo();
      persistent.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      const transient = new MemoStore(undefined, false);
      expect(transient.undo()).toBe(false);
      transient.snapshotForUndo();
      expect(localStorage.getItem("memoHistory")).not.toBeNull(); // 上のpersistentが保存したぶんだけ
    });

    it("消しゴム操作もundoで元に戻せる", () => {
      const store = new MemoStore();
      const memo = store.createMemo({ x: 0, y: 0 }, STANDARD, 0);
      store.addPointToLastStroke(memo.id, { x: 0.1, y: 0 });

      store.snapshotForUndo();
      store.eraseAt({ x: 0, y: 0 }, 100);
      expect(store.getActive()).toHaveLength(0);
      store.undo();
      expect(store.getActive()).toHaveLength(1);
    });
  });
});
