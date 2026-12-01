import { expect, test } from "@playwright/test";

import { SHELF_LABEL, isThingKind, shelfFor, thingReturn } from "../src/lib/fitlab/things-kinds";

// Fit Lab Spaces & Gear (docs/fitlab_things.md): the pure parts.

test("a detected kind's shelf: furniture, lighting and decor are Spaces; electronics, vehicles and the rest are Gear", () => {
  expect(["furniture", "lighting", "decor"].map(shelfFor)).toEqual(["spaces", "spaces", "spaces"]);
  expect(["electronics", "vehicle", "other"].map(shelfFor)).toEqual(["gear", "gear", "gear"]);
  expect(SHELF_LABEL).toEqual({ spaces: "Spaces", gear: "Gear" });
});

test("only non-clothing kinds are things", () => {
  expect(["lighting", "vehicle", "other"].every(isThingKind)).toBe(true);
  expect(["clothing", "footwear", "accessory", "lamp", ""].some(isThingKind)).toBe(false);
});

test("a Find result handed to Spaces & Gear carries a thing kind, else nothing", () => {
  expect(thingReturn("lighting")).toEqual({ kind: "lighting", shelf: "spaces" });
  expect(thingReturn("clothing")).toBeNull();
  expect(thingReturn(["lighting"])).toBeNull();
  expect(thingReturn(undefined)).toBeNull();
});
