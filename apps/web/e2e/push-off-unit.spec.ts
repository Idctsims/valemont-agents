import { expect, test } from "@playwright/test";

import { notificationsOff, warnsWhenOff } from "../src/lib/push/device-env";

const env = { platform: "ios", standalone: true, push: true } as const;
const checks = (over: Partial<Parameters<typeof notificationsOff>[0]> = {}) => ({
  permission: "granted" as const,
  endpoint: async () => "https://push.example/a",
  active: async () => true,
  ...over,
});

test("only the installed phone app is warned", () => {
  expect(warnsWhenOff(env)).toBe(true);
  expect(warnsWhenOff({ ...env, platform: "desktop" })).toBe(false);
  expect(warnsWhenOff({ ...env, standalone: false })).toBe(false);
  expect(warnsWhenOff({ ...env, push: false })).toBe(false);
});

test("on: allowed, signed up, and the server holds the sign-up", async () => {
  expect(await notificationsOff(checks())).toBe(false);
});

test("off: not allowed, no sign-up on the phone, or a sign-up the server dropped", async () => {
  expect(await notificationsOff(checks({ permission: "denied" as never }))).toBe(true);
  expect(await notificationsOff(checks({ permission: "default" as never }))).toBe(true);
  expect(await notificationsOff(checks({ endpoint: async () => null }))).toBe(true);
  expect(await notificationsOff(checks({ active: async () => false }))).toBe(true);
});

test("a check that failed is never reported as off", async () => {
  expect(await notificationsOff(checks({ active: async () => null }))).toBeNull();
  expect(await notificationsOff(checks({ active: async () => Promise.reject(new Error("offline")) }))).toBeNull();
  expect(await notificationsOff(checks({ endpoint: async () => Promise.reject(new Error("x")) }))).toBeNull();
});
