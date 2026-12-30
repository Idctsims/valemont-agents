import { Mark } from "@/components/brand/mark";

/**
 * Shown the moment a page inside the shell is tapped, while the server builds
 * it. Without it the old page stayed up, unchanged, until the new one was
 * complete, so a tap looked ignored on a phone (web polish audit,
 * 2026-11-20). It also gives <Link> a boundary to prefetch up to, so the shell
 * part of a navigation is already on the device.
 */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" data-testid="page-loading" className="loader">
      <span className="brand-sky"><Mark /></span>
    </div>
  );
}
