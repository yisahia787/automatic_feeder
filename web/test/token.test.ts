import { expect, test } from "vitest";
import { readToken } from "../src/token.ts";

const TOKEN = "dh1.eyJwIjoiZmVlZGVyIn0.a-b_C9";

test("トークンを取り出す", () => {
  expect(readToken(TOKEN)).toBe(TOKEN);
  expect(readToken(` ${TOKEN}\n`)).toBe(TOKEN);
  expect(readToken(`https://example.com/#token=${TOKEN}`)).toBe(TOKEN);
});

test("トークンでないものは受け付けない", () => {
  for (const text of ["", "https://example.com/", "dh1.abc", `${TOKEN}.x`, `${TOKEN} x`, "WIFI:S:home;P:secret;;"]) {
    expect(readToken(text)).toBeUndefined();
  }
});
