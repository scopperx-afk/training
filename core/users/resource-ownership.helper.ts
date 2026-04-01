// src/users/helpers/resource-ownership.helper.ts
import { ForbiddenException, NotFoundException } from '@nestjs/common';

/**
 * ResourceOwnershipHelper
 *
 * Centralises the two ownership checks that every sub-service in the users
 * domain repeats.  Lives in users/helpers — not shared/ — because ownership
 * semantics (ForbiddenException vs NotFoundException) are a users-domain
 * concern.  Generic pagination/sanitize utilities stay in shared/.
 */
export class ResourceOwnershipHelper {
  /**
   * Throws NotFoundException when the record is null/undefined or soft-deleted,
   * then throws ForbiddenException when the record belongs to a different user.
   *
   * @param record  — the DB row, or null/undefined if not found
   * @param ownerId — the user_id stored on the record
   * @param requesterId — the authenticated user making the request
   * @param label — human-readable resource name used in the error message
   */
  static assertAccessible(
    record: { user_id: string } | null | undefined,
    requesterId: string,
    label: string,
  ): void {
    if (!record) {
      throw new NotFoundException(`${label} not found`);
    }

    if (record.user_id !== requesterId) {
      throw new ForbiddenException('You do not have access to this resource');
    }
  }

  /**
   * Same as assertAccessible but for records that have no deleted_at column
   * (i.e., hard-delete-only tables or records already filtered by the query).
   */
  static assertOwnership(ownerId: string, requesterId: string): void {
    if (ownerId !== requesterId) {
      throw new ForbiddenException('You do not have access to this resource');
    }
  }
}
