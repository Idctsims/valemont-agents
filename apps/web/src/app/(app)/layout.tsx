import { cookies } from "next/headers";

import { AppShell } from "@/components/shell/app-shell";
import { requireOwner } from "@/lib/auth";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";
import { BAR_COOKIE, parseBar } from "@/lib/trays";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await requireOwner();
  const jar = await cookies();
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const bar = parseBar(jar.get(BAR_COOKIE)?.value);

  return <AppShell theme={theme} bar={bar}>{children}</AppShell>;
}
