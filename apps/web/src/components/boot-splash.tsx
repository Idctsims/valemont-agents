import { CityLine, Mark } from "@/components/brand/mark";

/**
 * The opening of the installed app: the sun comes up between the two towers
 * of the V and the city's windows come on. iOS shows a still of its first
 * frame while the app starts (public/icons/splash), so nothing jumps.
 *
 * Pure CSS (styles/pages/brand.css, .boot-splash): hidden unless display-mode
 * is standalone, fades itself out, and pointer-events: none, so it never
 * blocks a tap or a navigation. Client-side navigations never re-render the
 * root layout, so it cannot reappear mid-session.
 */
export function BootSplash() {
  return (
    <div aria-hidden className="boot-splash">
      <Mark />
      <p className="font-display">Valemont</p>
      <CityLine />
    </div>
  );
}

/**
 * Runs before first paint. Marks <html data-booted> if this app session has
 * already shown the splash (sessionStorage is fresh on every cold start), so
 * a reload inside the running app skips it.
 */
export const BOOT_GATE_SCRIPT =
  "try{var s=sessionStorage;if(s.getItem('vm-booted'))document.documentElement.setAttribute('data-booted','');else s.setItem('vm-booted','1')}catch(e){}";
