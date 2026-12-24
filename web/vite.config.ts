import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";
import { type Plugin, defineConfig, loadEnv } from "vite";

const root = import.meta.dirname;

/** 画面のソースに出てくる文字だけを、日本語フォントから抜き出す */
function subsetFonts(): Plugin {
  return {
    name: "subset-fonts",
    async buildStart() {
      const sources = (await readdir(`${root}/src`)).filter((name) => name.endsWith(".ts")).map((name) => `src/${name}`);
      const text = (await Promise.all(["index.html", ...sources].map((name) => readFile(`${root}/${name}`, "utf8")))).join("");
      await mkdir(`${root}/src/generated`, { recursive: true });
      for (const weight of [500, 800]) {
        const file = fileURLToPath(import.meta.resolve(`@fontsource/m-plus-rounded-1c/files/m-plus-rounded-1c-japanese-${weight}-normal.woff2`));
        const font = await subsetFont(await readFile(file), text, { targetFormat: "woff2" });
        await writeFile(`${root}/src/generated/rounded-${weight}.woff2`, font);
      }
    },
  };
}

/** 通信先を device-hub だけに限る */
function csp(hubUrl: string): Plugin {
  const { origin } = new URL(hubUrl);
  return {
    name: "csp",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: {
          "http-equiv": "Content-Security-Policy",
          content: `default-src 'self'; connect-src ${origin} ${origin.replace("http", "ws")}; object-src 'none'; base-uri 'none'; form-action 'none'`,
        },
        injectTo: "head-prepend",
      },
    ],
  };
}

export default defineConfig(({ mode }) => {
  // テストでは画面を組み立てない
  if (mode === "test") return {};
  const hubUrl = loadEnv(mode, root).VITE_HUB_URL;
  if (!hubUrl) {
    throw new Error("VITE_HUB_URL がありません。.env.example を .env.production.local に複写して設定してください");
  }
  return {
    server: { fs: { allow: [".."] } },
    // CSP で data: を許可しないため、小さいフォントも埋め込まない
    build: { assetsInlineLimit: 0 },
    plugins: [subsetFonts(), csp(hubUrl)],
  };
});
