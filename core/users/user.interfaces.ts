// src/users/interfaces/user.interfaces.ts

/**
 * Lean type describing the minimal user shape returned by public queries.
 * Matches USER_SAFE_SELECT — no auth or security fields.
 */
export interface SafeUser {
  id: string;
  first_name: string;
  last_name: string;
  username: string;
  slug: string;
  email: string;
  phone: string | null;
  profile_picture_url: string | null;
  short_bio: string | null;
  date_of_birth: Date | null;
  gender: string | null;
  nationality_id: number | null;
  user_rank_id: number;
  account_status_id: number;
  is_suspended: boolean | null;
  email_verified_at: Date | null;
  phone_verified_at: Date | null;
  created_at: Date | null;
  updated_at: Date | null;
  edited_at: Date | null;
}

export interface EducationRecord {
  id: string;
  user_id: string;
  university_name: string;
  degree: string;
  field_of_study: string;
  start_date: Date | null;
  end_date: Date | null;
  description: string | null;
  created_at: Date | null;
  updated_at: Date | null;
}

export interface WorkRecord {
  id: string;
  user_id: string;
  company_name: string;
  position: string;
  location: string | null;
  start_date: Date;
  end_date: Date | null;
  is_current: boolean | null;
  description: string | null;
  created_at: Date | null;
  updated_at: Date | null;
}
