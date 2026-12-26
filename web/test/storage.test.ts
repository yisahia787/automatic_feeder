import { expect, test } from "vitest";
import { installHint } from "../src/storage.ts";

const IPHONE = { vendor: "Apple Computer, Inc.", maxTouchPoints: 5, standalone: false };
const MAC = { vendor: "Apple Computer, Inc.", maxTouchPoints: 0 };

test("WebKit のタブでは、追加を案内する", () => {
  expect(installHint(IPHONE, false)).toContain("ホーム画面に追加");
  expect(installHint(MAC, false)).toContain("Dock に追加");
});

test("追加したアプリと、ほかのブラウザーでは案内しない", () => {
  expect(installHint(IPHONE, true)).toBe("");
  expect(installHint({ ...IPHONE, standalone: true }, false)).toBe("");
  expect(installHint(MAC, true)).toBe("");
  expect(installHint({ vendor: "Google Inc.", maxTouchPoints: 5 }, false)).toBe("");
  expect(installHint({ vendor: "", maxTouchPoints: 0 }, false)).toBe("");
});
