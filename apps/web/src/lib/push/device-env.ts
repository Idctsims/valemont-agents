// What this browser is and whether it can take a push. Shared by the phone
// setup page (/onboarding) and the shell's "Notifications are off" banner.

export type Platform = "ios" | "android" | "desktop";
export type DeviceEnv = { platform: Platform; standalone: boolean; push: boolean };
export type PushPermission = NotificationPermission | "unsupported";

let cached: DeviceEnv | null = null;

/** Browser only. Fixed for the life of the page, so it is read once. */
export function readEnv(): DeviceEnv {
  if (!cached) {
    const ua = navigator.userAgent;
    // iPadOS reports itself as a Mac; touch support gives it away.
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    cached = {
      platform: ios ? "ios" : /Android/.test(ua) ? "android" : "desktop",
      standalone,
      push: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
    };
  }
  return cached;
}

export const readPermission = (): PushPermission =>
  "Notification" in window ? Notification.permission : "unsupported";

/** Only the installed phone app is warned: a browser tab or a desktop was
 *  never meant to receive the pushes. */
export const warnsWhenOff = (env: DeviceEnv): boolean =>
  env.push && env.standalone && env.platform !== "desktop";

type Checks = {
  permission: PushPermission;
  /** The phone's own sign-up address, or null when it has none. */
  endpoint: () => Promise<string | null>;
  /** Does the server hold that address as active? null: couldn't tell. */
  active: (endpoint: string) => Promise<boolean | null>;
};

/** true: this phone gets no notifications. false: it does. null: a check
 *  failed (offline, say), and an unknown is never reported as off. */
export async function notificationsOff(c: Checks): Promise<boolean | null> {
  if (c.permission !== "granted") return true;
  try {
    const endpoint = await c.endpoint();
    if (!endpoint) return true;
    const active = await c.active(endpoint);
    return active === null ? null : !active;
  } catch {
    return null;
  }
}
