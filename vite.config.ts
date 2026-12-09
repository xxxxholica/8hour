import { resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * dev / preview サーバーで `/canvas`（末尾スラッシュなし）へ直接アクセスしたとき、
 * リダイレクトを挟まず `canvas/index.html` をそのまま返すプラグイン。
 */
function canvasRoutePlugin(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url === "/canvas" || req.url?.startsWith("/canvas?")) {
      const q = req.url.indexOf("?");
      const query = q >= 0 ? req.url.slice(q) : "";
      req.url = `/canvas/index.html${query}`;
    }
    next();
  };
  return {
    name: "canvas-route-rewrite",
    configureServer(server) {
      server.middlewares.use(rewrite);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite);
    },
  };
}

export default defineConfig({
  plugins: [canvasRoutePlugin()],
  server: {
    // cloudflared のクイックトンネル経由でモバイル実機から動作確認するために許可
    allowedHosts: [".trycloudflare.com"],
  },
  build: {
    // 警告の閾値を 2000kB (2MB) に設定して警告を非表示にする
    chunkSizeWarningLimit: 2000,

    // ファイル名にハッシュを含めない。dist/ を配布先へ上書きコピーするだけで
    // 更新できるようにするため（ハッシュ付きだとビルドの度にファイル名が変わり、
    // 古いファイルを消せない環境では配布先にゴミが溜まってしまう）。
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        canvas: resolve(import.meta.dirname, "canvas/index.html"),
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
