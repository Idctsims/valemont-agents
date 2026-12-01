// Uploading screenshots in the app (Fit Lab 6.1b, db/097). Pure helpers,
// shared by the client component and the server actions, unit-tested.

/** Every image is resized to this long edge before it uploads (the vision coordinates guide). */
export const LONG_EDGE = 1568;
/** At most this many screenshots in one batch (db/097 allows 40 in 10 minutes). */
export const MAX_BATCH = 20;
export const JPEG_QUALITY = 0.85;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** The size to draw at: never larger than the original, the long edge at most LONG_EDGE. */
export function fitWithin(width: number, height: number, longEdge = LONG_EDGE): { width: number; height: number } {
  if (!(width > 0 && height > 0)) throw new Error("an image needs a size");
  const scale = Math.min(1, longEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Where an app upload is stored (db/097's CHECK: uploads/, test rows under uploads/test/). */
export function uploadPath(isTest: boolean, uuid: string): string {
  return `uploads/${isTest ? "test/" : ""}${uuid}.jpg`;
}

/** Is this a path this request may register (its own kind: real or test)? */
export function isUploadPath(path: unknown, isTest: boolean): path is string {
  if (typeof path !== "string") return false;
  return new RegExp(`^uploads/${isTest ? "test/" : ""}${UUID}\\.jpg$`).test(path);
}
