export interface EducationSnapshot {
  id: string;
  universityName: string;
  degree: string;
  fieldOfStudy: string;
  startDate: Date | null;
  endDate: Date | null;
  description: string | null;
}

export interface WorkSnapshot {
  id: string;
  companyName: string;
  position: string;
  startDate: Date | null;
  endDate: Date | null;
  description: string | null;
}

export interface UserSnapshot {
  userId: string;
  username: string;
  slug: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  profilePictureUrl: string | null;
  shortBio: string | null;
  gender: string | null;
  dateOfBirth: Date | null;
  nationalityId: number | null;
  rankId: number;
  rankName: string | null;
  rankIconUrl: string | null;
  accountStatusId: number;
  accountStatusName: string | null;
  isActive: boolean;
  isSuspended: boolean;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
  educations: EducationSnapshot[];
  workExperiences: WorkSnapshot[];
  createdAt: Date;
  updatedAt: Date;
  syncedAt: Date;
  version: number;
}
