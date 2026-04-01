import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, HydratedDocument } from 'mongoose';

// ─── Sub-documents ────────────────────────────────────────────────────────────

@Schema({ _id: false, versionKey: false })
export class EducationSnapshotSchema {
  @Prop({ required: true }) id: string;
  @Prop({ required: true }) universityName: string;
  @Prop({ required: true }) degree: string;
  @Prop({ required: true }) fieldOfStudy: string;
  @Prop({ type: Date, default: null, nullable: true }) startDate: Date | null;
  @Prop({ type: Date, default: null, nullable: true }) endDate: Date | null;
  // ✅ إضافة type و nullable
  @Prop({ type: String, default: null, nullable: true }) description:
    | string
    | null;
}

@Schema({ _id: false, versionKey: false })
export class WorkSnapshotSchema {
  @Prop({ required: true }) id: string;
  @Prop({ required: true }) companyName: string;
  @Prop({ required: true }) position: string;
  @Prop({ type: Date, default: null, nullable: true }) startDate: Date | null;
  @Prop({ type: Date, default: null, nullable: true }) endDate: Date | null;
  // ✅ إضافة type و nullable
  @Prop({ type: String, default: null, nullable: true }) description:
    | string
    | null;
}

// ─── Main Document ─────────────────────────────────────────────────────────────

@Schema({
  collection: 'user_snapshots',
  timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  versionKey: false,
})
export class UserSnapshotDocument extends Document {
  @Prop({ required: true, unique: true, index: true }) userId: string;
  @Prop({ required: true, unique: true, index: true }) username: string;
  @Prop({ required: true, unique: true, index: true }) slug: string;
  @Prop({ required: true }) firstName: string;
  @Prop({ required: true }) lastName: string;
  @Prop({ required: true, unique: true, index: true }) email: string;
  // ✅ إضافة type و nullable للـ string|null
  @Prop({ type: String, default: null, nullable: true }) phone: string | null;
  @Prop({ type: String, default: null, nullable: true }) profilePictureUrl:
    | string
    | null;
  @Prop({ type: String, default: null, nullable: true }) shortBio:
    | string
    | null;
  @Prop({ type: String, default: null, nullable: true }) gender: string | null;
  @Prop({ type: Date, default: null, nullable: true }) dateOfBirth: Date | null;
  // ✅ إضافة type و nullable للـ number|null
  @Prop({ type: Number, default: null, nullable: true }) nationalityId:
    | number
    | null;
  @Prop({ required: true, default: 1 }) rankId: number;
  @Prop({ type: String, default: null, nullable: true }) rankName:
    | string
    | null;
  @Prop({ type: String, default: null, nullable: true }) rankIconUrl:
    | string
    | null;
  @Prop({ required: true, default: 1 }) accountStatusId: number;
  @Prop({ type: String, default: null, nullable: true }) accountStatusName:
    | string
    | null;
  @Prop({ required: true, default: true }) isActive: boolean;
  @Prop({ required: true, default: false }) isSuspended: boolean;
  @Prop({ type: Date, default: null, nullable: true })
  emailVerifiedAt: Date | null;
  @Prop({ type: Date, default: null, nullable: true })
  phoneVerifiedAt: Date | null;

  @Prop({ type: [EducationSnapshotSchema], default: [] })
  educations: EducationSnapshotSchema[];

  @Prop({ type: [WorkSnapshotSchema], default: [] })
  workExperiences: WorkSnapshotSchema[];

  @Prop({ type: Date, required: true }) syncedAt: Date;

  @Prop({ type: Number, required: true, default: 0 }) version: number;

  createdAt: Date;
  updatedAt: Date;
}

export type UserSnapshotHydratedDocument =
  HydratedDocument<UserSnapshotDocument>;

export const UserSnapshotSchema =
  SchemaFactory.createForClass(UserSnapshotDocument);

UserSnapshotSchema.index({ syncedAt: 1 });
UserSnapshotSchema.index({ accountStatusId: 1, isActive: 1 });
