/**
 * notification.repository.interface.ts
 */

import { INotification } from '../entities/notification.entity';
import { NotificationStatus } from '../enums/notification-status.enum';

export interface INotificationFilters {
  userId?:     string;
  type?:       string;
  status?:     NotificationStatus;
  unreadOnly?: boolean;
  limit?:      number;
  cursor?:     string;   // last id for cursor pagination (no OFFSET)
}

export interface INotificationRepository {
  create(notification: Omit<INotification, 'id' | 'createdAt' | 'updatedAt'>): Promise<INotification>;
  findById(id: string): Promise<INotification | null>;
  findByUser(filters: INotificationFilters): Promise<INotification[]>;
  countUnread(userId: string): Promise<number>;
  markRead(id: string, userId: string): Promise<INotification | null>;
  markAllRead(userId: string): Promise<number>;
  archive(id: string, userId: string): Promise<INotification | null>;
  updateStatus(id: string, status: NotificationStatus): Promise<void>;
}
