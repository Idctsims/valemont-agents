import { LookbookNav } from "@/components/fitlab/lookbook-nav";
import { requireOwner } from "@/lib/auth";

// The Lookbook (Fit Lab): every page under /lookbook wears the Lookbook's
// palette (tokens.css, :has(.fitlab-theme)); a section carries its way back.

export default async function LookbookLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <div className="fitlab-theme">
      <LookbookNav />
      {children}
    </div>
  );
}
