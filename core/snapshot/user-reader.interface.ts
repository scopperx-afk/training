import { UserSnapshot } from './user-snapshot.interface';

export interface IUserReader {
  findById(userId: string): Promise<UserSnapshot | null>;
  findByUsername(username: string): Promise<UserSnapshot | null>;
  findByEmail(email: string): Promise<UserSnapshot | null>;
  findManyByIds(userIds: string[]): Promise<UserSnapshot[]>;
  existsById(userId: string): Promise<boolean>;
}
