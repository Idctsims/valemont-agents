import { expect, test } from "@playwright/test";

import { shopName } from "../src/lib/fitlab/shop";

// The Rack's shop names (owner, Dec 2): a name, never a link or a URL.

test("a shop reads as its name, not its domain", () => {
  expect(shopName("dxl.com")).toBe("dxl");
  expect(shopName("www.depop.com")).toBe("depop");
  expect(shopName("us.shein.com")).toBe("shein");
  expect(shopName("www2.hm.com")).toBe("hm");
  expect(shopName("amazon.co.uk")).toBe("amazon");
  expect(shopName("Nordstrom.com.")).toBe("nordstrom");
  expect(shopName("goat.app")).toBe("goat");
});

test("no domain, no name", () => {
  expect(shopName(null)).toBeNull();
  expect(shopName("")).toBeNull();
  expect(shopName("com")).toBe("com");
});
