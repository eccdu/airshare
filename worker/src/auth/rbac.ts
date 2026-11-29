import type { D1Repo } from "../repositories/d1Repo";
import type { IndexedItem, UserRole } from "../types/domain";

export function isAdminRole(role: UserRole): boolean {
  return role === "admin" || role === "super_admin";
}

export function isSuperAdminRole(role: UserRole): boolean {
  return role === "super_admin";
}

export function isItemOwner(item: IndexedItem, actorEmail: string): boolean {
  if (!item.uploadedBy) return false;
  return item.uploadedBy.toLowerCase() === actorEmail.toLowerCase();
}

/**
 * Determines whether actor may mutate an active item (rename, move, overwrite,
 * restore older revision, create/revoke public share link).
 * Pre-existing Drive files (uploadedBy === null) and other users' uploads
 * are strictly read-only (+ copy) for regular users.
 */
export function canMutateItem(
  item: IndexedItem,
  actorEmail: string,
  actorRole: UserRole
): boolean {
  if (isAdminRole(actorRole)) return true;
  return isItemOwner(item, actorEmail);
}

export async function canSoftDeleteItem(
  item: IndexedItem,
  actorEmail: string,
  actorRole: UserRole,
  d1: D1Repo
): Promise<{ allowed: boolean; status: number; message: string }> {
  if (!canMutateItem(item, actorEmail, actorRole)) {
    return {
      allowed: false,
      status: 403,
      message:
        "Permission denied: regular users can only delete files or folders they uploaded themselves.",
    };
  }

  if (item.isFolder && !isAdminRole(actorRole)) {
    const check = await d1.hasMixedActiveDescendants(item.driveId, actorEmail);
    if (check.hasMixed) {
      const preview = check.sampleNames.length ? ` (${check.sampleNames.join(", ")})` : "";
      return {
        allowed: false,
        status: 409,
        message: `Folder deletion blocked: contains ${check.blockingCount} active item(s) uploaded by other users or pre-existing in Drive${preview}. Only an Admin or Super Admin can delete this folder.`,
      };
    }
  }

  return { allowed: true, status: 200, message: "OK" };
}

export function canRestoreFromTrash(
  item: IndexedItem,
  actorEmail: string,
  actorRole: UserRole
): boolean {
  if (isAdminRole(actorRole)) return true;
  if (!item.trashedBy) return false;
  return item.trashedBy.toLowerCase() === actorEmail.toLowerCase();
}

export function canPermanentlyDelete(actorRole: UserRole): boolean {
  return isAdminRole(actorRole);
}
