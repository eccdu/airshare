import type { AccessControlConfig } from "../types/domain";

export type AccessDecisionReason =
  | "super_admin"
  | "user_blocklist"
  | "domain_blocklist"
  | "user_whitelist"
  | "domain_whitelist"
  | "not_whitelisted"
  | "invalid_email";

export interface AccessDecision {
  allowed: boolean;
  reason: AccessDecisionReason;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeDomain(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return "";
  if (cleaned.includes("@") && !cleaned.startsWith("@")) {
    const [, dom] = cleaned.split("@");
    return dom ? `@${dom}` : "";
  }
  return cleaned.startsWith("@") ? cleaned : `@${cleaned}`;
}

export function extractDomain(email: string): string {
  const normalized = normalizeEmail(email);
  const parts = normalized.split("@");
  if (parts.length !== 2 || !parts[0] || !parts[1] || !parts[1].includes(".")) {
    return "";
  }
  return `@${parts[1]}`;
}

/**
 * Evaluates whether an email may sign into AirShare.
 * Blocklists ALWAYS take priority over whitelists.
 * The configured Super Admin cannot be locked out via misconfigured lists.
 */
export function evaluateEmailAccess(
  rawEmail: string,
  config: AccessControlConfig,
  superAdminEmail: string
): AccessDecision {
  const email = normalizeEmail(rawEmail);
  const domain = extractDomain(email);
  if (!domain) {
    return { allowed: false, reason: "invalid_email" };
  }

  if (email === normalizeEmail(superAdminEmail)) {
    return { allowed: true, reason: "super_admin" };
  }

  const blockedUsers = new Set(config.userBlocklist.map(normalizeEmail).filter(Boolean));
  if (blockedUsers.has(email)) {
    return { allowed: false, reason: "user_blocklist" };
  }

  const blockedDomains = new Set(config.domainBlocklist.map(normalizeDomain).filter(Boolean));
  if (blockedDomains.has(domain)) {
    return { allowed: false, reason: "domain_blocklist" };
  }

  const allowedUsers = new Set(config.userWhitelist.map(normalizeEmail).filter(Boolean));
  if (allowedUsers.has(email)) {
    return { allowed: true, reason: "user_whitelist" };
  }

  const allowedDomains = new Set(config.domainWhitelist.map(normalizeDomain).filter(Boolean));
  if (allowedDomains.has(domain)) {
    return { allowed: true, reason: "domain_whitelist" };
  }

  return { allowed: false, reason: "not_whitelisted" };
}
