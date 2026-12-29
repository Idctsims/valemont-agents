"use client";

import { BellSlash } from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { getDeviceState } from "@/app/(app)/onboarding/actions";
import { button } from "@/components/ui/button";
import { notificationsOff, readEnv, readPermission, warnsWhenOff } from "@/lib/push/device-env";

const SETUP = "/onboarding";

function check(): Promise<boolean | null> {
  return notificationsOff({
    permission: readPermission(),
    endpoint: async () => {
      const reg = await navigator.serviceWorker.ready;
      return (await reg.pushManager.getSubscription())?.endpoint ?? null;
    },
    active: async (endpoint) => {
      const r = await getDeviceState(endpoint);
      return r.ok ? r.state.subscribed : null;
    },
  });
}

/** Under the header in the installed phone app when this phone gets no
 *  notifications. Checked when the app opens, each time it comes back to the
 *  front, and on leaving the setup page. */
export function PushOffBanner() {
  const onSetup = usePathname() === SETUP;
  const [off, setOff] = useState(false);

  useEffect(() => {
    if (onSetup || !warnsWhenOff(readEnv())) return;
    let live = true;
    const run = async () => {
      const result = await check();
      // Couldn't tell: keep what was last known.
      if (live && result !== null) setOff(result);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    void run();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [onSetup]);

  if (!off || onSetup) return null;
  return (
    <div role="status" className="border-b border-border bg-danger-fill lg:pl-rail">
      <div className="flex items-center justify-between gap-3 px-safe py-2">
        <p className="flex items-center gap-2 text-sm text-danger">
          <BellSlash size={20} aria-hidden className="shrink-0" />
          Notifications are off
        </p>
        <Link href={SETUP} className={`${button.secondary} shrink-0`}>
          Turn on
        </Link>
      </div>
    </div>
  );
}
