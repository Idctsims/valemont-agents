import { LookbookNav } from "@/components/fitlab/lookbook-nav";
import { requireOwner } from "@/lib/auth";

// The Lookbook (Fit Lab): every page under /lookbook wears the approved mock's
// palette (tokens.css, :has(.fitlab-theme); apps/web/design-mocks/fitlab-mock.html)
// and carries the section tabs.

export default async function LookbookLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <div className="fitlab-theme">
      <LookbookNav />
      {children}
    </div>
  );
}
