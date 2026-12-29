import { DeviceMobile, Heartbeat, Palette } from "@phosphor-icons/react/ssr";
import Link from "next/link";

import { AskWagsButton } from "@/components/wags/ask-wags-button";
import { WagsProvider } from "@/components/wags/wags-provider";
import type { Theme } from "@/lib/theme";

import { LogoutButton } from "./logout-button";
import { RailNav } from "./rail-nav";
import { Dock } from "./dock";
import { PushOffBanner } from "./push-off-banner";
import { ThemeToggle } from "./theme-toggle";

/**
 * Phone: the bar under the thumb; the theme, the system pages and log out are
 * under More, Settings. Desktop (lg+): a fixed left rail with every page by
 * its picture, theme and log out.
 */
const SYSTEM_LINKS = [
  { href: "/settings/health", label: "System health", Icon: Heartbeat },
  { href: "/onboarding", label: "Phone setup", Icon: DeviceMobile },
  { href: "/design", label: "Design tokens", Icon: Palette },
];

export function AppShell({ theme, bar, children }: { theme: Theme; bar: string[]; children: React.ReactNode }) {
  return (
    <WagsProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-pill focus:bg-accent focus:px-4 focus:py-2 focus:text-on-accent"
      >
        Skip to content
      </a>

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-rail flex-col border-r border-border bg-surface lg:flex">
        <div className="px-5 pt-6 pb-4">
          <Link href="/" className="font-display text-3xl text-text">
            Valemont
          </Link>
        </div>
        <div className="px-3 pb-4">
          <AskWagsButton />
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-6">
          <RailNav />
        </div>
        <div className="border-t border-border px-3 py-2">
          <div className="flex items-center gap-1 pb-1">
            {SYSTEM_LINKS.map(({ href, label, Icon }) => (
              <Link
                key={href}
                href={href}
                aria-label={label}
                title={label}
                className="tap flex items-center justify-center rounded-pill text-text-muted transition-colors hover:bg-surface-2 hover:text-text"
              >
                <Icon size={20} aria-hidden />
              </Link>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <ThemeToggle initial={theme} withLabel />
            <LogoutButton />
          </div>
        </div>
      </aside>

      {/* Phones: no top bar (the approved redesign, Dec 29). The clock's strip
          is dark green, so iOS's white status text reads in both themes. */}
      <div aria-hidden className="h-notch notch fixed inset-x-0 top-0 z-30 bg-bar lg:hidden" />

      <PushOffBanner />

      <main id="main" className="overflow-x-clip pt-safe pb-tabbar lg:pt-0 lg:pb-20 lg:pl-rail">
        <div className="mx-auto max-w-shell px-safe pt-6 lg:px-10 lg:pt-10">{children}</div>
      </main>

      <Dock bar={bar}>
        <ThemeToggle initial={theme} withLabel />
        <LogoutButton />
      </Dock>
    </WagsProvider>
  );
}
