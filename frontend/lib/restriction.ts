/**
 * Customer-facing wording for account restrictions (Admin TD §6.4, ADR-0029).
 * One place for the texts: ApiError (lib/api.ts) applies `restrictionText` to
 * every non-admin response, so every flow shows plain words, never a raw code.
 */

export const SUPPORT_PHONE = "1800 266 0055";

export type Restriction = "DEBIT_FROZEN" | "TOTAL_FROZEN";

const TEXTS: Record<string, string> = {
  DEBIT_FROZEN: "Payments from your account are on hold. Please contact NEXUS support.",
  ACCOUNT_FROZEN: "Your account is frozen. Please contact NEXUS support.",
  CUSTOMER_RESTRICTED: "This isn't available while your account has a restriction. Please contact NEXUS support.",
  ACCOUNT_CLOSED: `This account is closed. Please call us on ${SUPPORT_PHONE}.`,
  ACCOUNT_RESTRICTED: "Account restricted",
};

/** Plain text for a restriction error code, or undefined when the code isn't one of ours. */
export function restrictionText(code: string | undefined | null): string | undefined {
  return code ? TEXTS[code] : undefined;
}

export const BANNER_TEXT: Record<Restriction, string> = {
  DEBIT_FROZEN: "Some payments from your account are on hold. Please contact NEXUS support.",
  TOTAL_FROZEN: "Your account is frozen. Please contact NEXUS support.",
};

/** Card purchase decline text; the restriction decline reads the same everywhere. */
export function cardDeclineText(code: string | null, serverText: string | null): string {
  if (code === "ACCOUNT_RESTRICTED") return "Card declined: account restricted";
  return serverText ?? "The purchase was declined.";
}

const NOTIFICATION_TITLES: Record<string, string> = {
  ACCOUNT_RESTRICTED: "Your account has a restriction",
  ACCOUNT_RESTORED: "Your account restriction was lifted",
};

export function notificationTitle(kind: string, title: string): string {
  return NOTIFICATION_TITLES[kind] ?? title;
}
