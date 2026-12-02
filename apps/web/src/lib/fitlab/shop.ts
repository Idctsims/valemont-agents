// A shop's name from its domain (owner, Dec 2): "dxl.com" reads "dxl",
// "www.depop.com" reads "depop", "us.shein.com" reads "shein",
// "amazon.co.uk" reads "amazon". The Rack filters and labels by this name, so
// two domains of one shop are one shop.

const SUFFIX = new Set([
  "com", "net", "org", "co", "uk", "us", "ca", "au", "nz", "ie", "de", "fr", "it", "es", "nl", "jp",
  "io", "shop", "store", "online", "app", "eu",
]);

export function shopName(domain: string | null | undefined): string | null {
  if (!domain) return null;
  const labels = domain.trim().toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  while (labels.length > 1 && SUFFIX.has(labels[labels.length - 1])) labels.pop();
  return labels.length ? labels[labels.length - 1] : null;
}
