// src/users/constants/users.constants.ts

export const USERS_MAX_BIO_LENGTH = 300;
export const USERS_MAX_DESCRIPTION_LENGTH = 1_000;
export const USERS_DEFAULT_PAGE_LIMIT = 20;
export const USERS_MAX_PAGE_LIMIT = 100;

/**
 * Reusable Prisma where-clause fragment for soft-delete filtering.
 * Since our tables currently do NOT have a deleted_at column, we use an empty object.
 * If you later add soft-delete, change this to { deleted_at: null } and adjust schema.
 */
export const NOT_DELETED = {} as const; // ← تغيير جوهري

/**
 * Minimal selects used only to verify ownership.
 * Never returned to callers — fed into ResourceOwnershipHelper.assertAccessible().
 */
export const WORK_OWNERSHIP_SELECT = {
  user_id: true,
} as const;

export const EDUCATION_OWNERSHIP_SELECT = {
  user_id: true,
} as const;

/**
 * Prisma select — safe user columns (no auth/security fields).
 */
export const USER_SAFE_SELECT = {
  id: true,
  first_name: true,
  last_name: true,
  username: true,
  slug: true,
  email: true,
  phone: true,
  profile_picture_url: true,
  short_bio: true,
  date_of_birth: true,
  gender: true,
  nationality_id: true,
  user_rank_id: true,
  account_status_id: true,
  is_suspended: true,
  email_verified_at: true,
  phone_verified_at: true,
  created_at: true,
  updated_at: true,
  edited_at: true,
} as const;

/**
 * Extended select used only for getMe — includes display relations.
 * Removed deleted_at from where, removed location and is_current from work_experiences.
 */
export const USER_ME_SELECT = {
  ...USER_SAFE_SELECT,
  nationalities: {
    select: { id: true, name: true, iso_code: true },
  },
  ranks: {
    select: { id: true, name: true, icon_url: true },
  },
  account_status: {
    select: { id: true, name: true, description: true },
  },
  educations: {
    // where: NOT_DELETED,   // الآن NOT_DELETED = {} لذا لا يؤثر
    orderBy: { start_date: 'desc' as const },
    select: {
      id: true,
      university_name: true,
      degree: true,
      field_of_study: true,
      start_date: true,
      end_date: true,
      description: true,
      created_at: true,
      updated_at: true,
    },
  },
  work_experiences: {
    // where: NOT_DELETED,
    orderBy: { start_date: 'desc' as const },
    select: {
      id: true,
      company_name: true,
      position: true,
      // location: true,      // ← غير موجود في الجدول
      start_date: true,
      end_date: true,
      // is_current: true,    // ← غير موجود في الجدول
      description: true,
      created_at: true,
      updated_at: true,
    },
  },
} as const;

export const EDUCATION_SAFE_SELECT = {
  id: true,
  user_id: true,
  university_name: true,
  degree: true,
  field_of_study: true,
  start_date: true,
  end_date: true,
  description: true,
  created_at: true,
  updated_at: true,
} as const;

export const WORK_SAFE_SELECT = {
  id: true,
  user_id: true,
  company_name: true,
  position: true,
  // location: true,      // ← غير موجود
  start_date: true,
  end_date: true,
  // is_current: true,    // ← غير موجود
  description: true,
  created_at: true,
  updated_at: true,
} as const;
