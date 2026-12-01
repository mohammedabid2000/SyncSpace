/**
 * Only ever redirect inside this app: `?next=` comes from the URL bar, so an
 * absolute or protocol-relative value would make the sign-in page an open
 * redirect — somewhere to send people that looks like our own domain.
 */
export function safeNext(next: string | null): string {
  if (!next) return "/home";
  if (!next.startsWith("/") || next.startsWith("//")) return "/home";
  return next;
}
