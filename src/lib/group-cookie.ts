/**
 * The cookie that holds the selected wallet group's id (see docs/SPEC.md, "Wallet groups"). Until 2026-12-24 it was
 * `et_group`, which was `Secure` over HTTPS and kept for a year: a browser that holds such a one ignores a choice made over
 * plain HTTP on the same host, so the name is another one now.
 */
export const GROUP_COOKIE = "et_wallet_group";
