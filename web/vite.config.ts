import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode, command }) => {
  const hubUrl = loadEnv(mode, import.meta.dirname).VITE_HUB_URL;
  if (command === "build" && !hubUrl) {
    throw new Error("VITE_HUB_URL がありません。.env.example を .env.production.local に複写して設定してください");
  }
  return {
    server: { fs: { allow: [".."] } },
    plugins: [
      {
        name: "csp",
        apply: "build",
        transformIndexHtml: () => [
          {
            tag: "meta",
            attrs: {
              "http-equiv": "Content-Security-Policy",
              content: `default-src 'self'; connect-src ${new URL(hubUrl!).origin} ${new URL(hubUrl!).origin.replace("http", "ws")}; object-src 'none'; base-uri 'none'; form-action 'none'`,
            },
            injectTo: "head-prepend",
          },
        ],
      },
    ],
  };
});
