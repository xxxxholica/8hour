import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MARKDOWN_ALLOWED_ATTRIBUTES,
  MARKDOWN_ALLOWED_ELEMENTS,
  normalizeMarkdownSource,
  renderMarkdownToHtml,
  safeSetSanitizedHtml,
  sanitizeUrl,
} from "../src/markdown";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sanitizeUrl", () => {
  it("http / https / mailto の安全なURLのみ許可する", () => {
    expect(sanitizeUrl("https://example.com/path?a=1")).toBe("https://example.com/path?a=1");
    expect(sanitizeUrl("http://localhost:5173")).toBe("http://localhost:5173/");
    expect(sanitizeUrl("mailto:test@example.com")).toBe("mailto:test@example.com");
  });

  it("javascript / data / vbscript / 制御文字入り / 相対URLは拒否する", () => {
    expect(sanitizeUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeUrl("  JaVaScRiPt:alert(1)")).toBeNull();
    expect(sanitizeUrl("java\tscript:alert(1)")).toBeNull();
    expect(sanitizeUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeUrl("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeUrl("//evil.example/x")).toBeNull();
    expect(sanitizeUrl("/relative/path")).toBeNull();
    expect(sanitizeUrl("")).toBeNull();
  });
});

describe("normalizeMarkdownSource", () => {
  it("既存の「・ 」箇条書きと全角スペースインデントをMarkdownリストに変換し、コードブロック内は触らない", () => {
    const src = [
      "・ 親項目",
      "　・ 子項目",
      "```",
      "・ コード内はそのまま",
      "```",
    ].join("\n");
    expect(normalizeMarkdownSource(src)).toBe(
      ["- 親項目", "  - 子項目", "```", "・ コード内はそのまま", "```"].join("\n")
    );
  });
});

describe("renderMarkdownToHtml（Markdown記法と生HTMLの無効化）", () => {
  it("見出し・リスト・太字・斜体・打ち消し・インラインコード・引用・区切り線を変換する", () => {
    const md = [
      "# 見出し1",
      "## 見出し2",
      "",
      "- リストA",
      "- **太字** と *斜体* と ~~取消~~ と `code`",
      "",
      "> 引用文",
      "",
      "---",
    ].join("\n");
    const html = renderMarkdownToHtml(md);
    expect(html).toContain("<h1>見出し1</h1>");
    expect(html).toContain("<h2>見出し2</h2>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>リストA</li>");
    expect(html).toContain("<strong>太字</strong>");
    expect(html).toContain("<em>斜体</em>");
    expect(html).toContain("<del>取消</del>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("<hr>");
  });

  it("タスクリストは<input>を出さず安全な<span>チェック記号に変換する", () => {
    const html = renderMarkdownToHtml("- [ ] 未完了\n- [x] 完了");
    expect(html).not.toContain("<input");
    expect(html).toContain('class="md-task-item"');
    expect(html).toContain("☐");
    expect(html).toContain("☑");
  });

  it("安全なリンクにはrelとtargetを付与し、危険なスキームのリンクは<a>タグを出さない", () => {
    const safe = renderMarkdownToHtml("[Example](https://example.com)");
    expect(safe).toContain('<a href="https://example.com/" target="_blank" rel="noopener noreferrer">Example</a>');

    const unsafeJs = renderMarkdownToHtml("[危険](javascript:alert(1))");
    expect(unsafeJs).not.toContain("<a ");
    expect(unsafeJs).not.toContain("javascript:");
    expect(unsafeJs).toContain("危険");

    const unsafeData = renderMarkdownToHtml("[データ](data:text/html,<script>alert(1)</script>)");
    expect(unsafeData).not.toContain("<a ");
    expect(unsafeData).not.toContain("data:");
  });

  it("Markdown画像記法は<img>タグを出力せず代替テキストのみ表示する", () => {
    const html = renderMarkdownToHtml("![猫の画像](https://example.com/cat.png)");
    expect(html).not.toContain("<img");
    expect(html).toContain("猫の画像");
  });

  it("ブロック・インラインの生HTMLを完全に無効化しエスケープされたテキストにする", () => {
    const payloads = [
      "<script>alert('xss')</script>",
      '<img src="x" onerror="alert(1)">',
      '<div onclick="evil()">クリック</div>',
      "<svg onload=alert(1)></svg>",
      '<iframe src="https://evil.example"></iframe>',
      "<style>body{display:none}</style>",
      "# <img src=x onerror=alert(1)> タイトル",
      "**太字** <a href=\"javascript:alert(1)\">生リンク</a>",
    ];
    for (const payload of payloads) {
      const html = renderMarkdownToHtml(payload);
      expect(html).not.toMatch(/<(script|img|div|svg|iframe|style|a)\b/i);
      const actualTags = html.match(/<[^>]+>/g) ?? [];
      for (const tag of actualTags) {
        expect(tag).not.toMatch(/\son[a-z]+\s*=/i);
        expect(tag).not.toMatch(/javascript:/i);
      }
    }
    expect(renderMarkdownToHtml("<script>alert(1)</script>")).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(renderMarkdownToHtml("# <img src=x onerror=alert(1)> タイトル")).toContain(
      "<h1>&lt;img src=x onerror=alert(1)&gt; タイトル</h1>"
    );
    const divFollowedByList = renderMarkdownToHtml('<div onclick="evil()">生HTML</div>\n- 追記リスト');
    expect(divFollowedByList).not.toMatch(/<div\b/i);
    expect(divFollowedByList).toContain("<ul>");
    expect(divFollowedByList).toContain("<li>追記リスト</li>");
  });
});

describe("safeSetSanitizedHtml（Sanitizer API優先＋リンク属性の正規化・危険リンク除去）", () => {
  it("Element.prototype.setHTMLが存在する場合は許可リスト付きでsetHTMLを呼び出し、危険なhref除去と安全なリンクへのrel/target強制を行う", async () => {
    const setHTMLSpy = vi.fn();
    const removedAttrs: string[] = [];
    const safeAttrs: Record<string, string> = {};
    const badAnchor = {
      getAttribute: (name: string) => (name === "href" ? "javascript:alert(1)" : null),
      removeAttribute: (name: string) => {
        removedAttrs.push(name);
      },
      setAttribute: vi.fn(),
    };
    const goodAnchor = {
      getAttribute: (name: string) => (name === "href" ? "https://example.com" : null),
      removeAttribute: vi.fn(),
      setAttribute: (name: string, val: string) => {
        safeAttrs[name] = val;
      },
    };
    const fakeEl = {
      setHTML: setHTMLSpy,
      querySelectorAll: () => [badAnchor, goodAnchor],
    } as unknown as Element;

    vi.stubGlobal("Element", { prototype: { setHTML: () => undefined } });

    await safeSetSanitizedHtml(fakeEl, "<p>hello</p>");

    expect(setHTMLSpy).toHaveBeenCalledTimes(1);
    expect(setHTMLSpy).toHaveBeenCalledWith("<p>hello</p>", {
      sanitizer: {
        elements: [...MARKDOWN_ALLOWED_ELEMENTS],
        attributes: [...MARKDOWN_ALLOWED_ATTRIBUTES],
      },
    });
    expect(removedAttrs).toEqual(["href", "target", "rel"]);
    expect(safeAttrs).toEqual({
      href: "https://example.com/",
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });
});
