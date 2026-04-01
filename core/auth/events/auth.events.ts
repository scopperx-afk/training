import { BaseEvent, createEventName } from '../../../infrastructures/events';

// ─── Event Names ─────────────────────────────────────────────────────────────

export const AUTH_EVENT_NAMES = {
  USER_REGISTERED: createEventName('auth', 'user', 'registered'),
  USER_LOGGED_IN: createEventName('auth', 'user', 'logged-in'),
  PASSWORD_CHANGED: createEventName('auth', 'password', 'changed'),
  USER_LOGGED_OUT: createEventName('auth', 'user', 'logged-out'),
  PASSWORD_RESET: createEventName('auth', 'password', 'reset'),
  PHONE_VERIFIED: createEventName('auth', 'phone', 'verified'),
  ACCOUNT_LOCKED: createEventName('auth', 'account', 'locked'),
  ACCOUNT_UNLOCKED: createEventName('auth', 'account', 'unlocked'),
  SESSION_REVOKED: createEventName('auth', 'session', 'revoked'),
  APPLE_LINKED: createEventName('auth', 'social', 'apple-linked'),
} as const;

const SOURCE = 'auth-module';

// ─── Payloads ─────────────────────────────────────────────────────────────────

export interface UserRegisteredPayload {
  userId: string;
  username: string;
  email: string;
  phone: string;
  ip?: string;
  userAgent?: string;
}

export interface UserLoggedInPayload {
  userId: string;
  username: string;
  ip?: string;
  deviceId?: string;
  userAgent?: string;
}

export interface UserLoggedOutPayload {
  userId: string;
  logoutAll: boolean;
}

export interface PasswordChangedPayload {
  userId: string;
  ip?: string;
}

export interface PasswordResetPayload {
  userId: string;
  phone: string;
  ip?: string;
}

export interface PhoneVerifiedPayload {
  userId: string;
  phone: string;
}

export interface AccountLockedPayload {
  userId: string;
  reason: string;
  lockUntil: string;
  ip?: string;
}

export interface AccountUnlockedPayload {
  userId: string;
}

export interface SessionRevokedPayload {
  userId: string;
  sessionId: string;
  reason: string;
}

export interface AppleLinkedPayload {
  userId: string;
  appleId: string;
}

// ─── Event Classes ────────────────────────────────────────────────────────────

export class UserRegisteredEvent extends BaseEvent<UserRegisteredPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.USER_REGISTERED;

  constructor(payload: UserRegisteredPayload, actorId?: string) {
    super({
      eventName: UserRegisteredEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId,
    });
  }
}

export class UserLoggedInEvent extends BaseEvent<UserLoggedInPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.USER_LOGGED_IN;

  constructor(payload: UserLoggedInPayload) {
    super({
      eventName: UserLoggedInEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class UserLoggedOutEvent extends BaseEvent<UserLoggedOutPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.USER_LOGGED_OUT;

  constructor(payload: UserLoggedOutPayload) {
    super({
      eventName: UserLoggedOutEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class PasswordChangedEvent extends BaseEvent<PasswordChangedPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.PASSWORD_CHANGED;

  constructor(payload: PasswordChangedPayload) {
    super({
      eventName: PasswordChangedEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class PasswordResetEvent extends BaseEvent<PasswordResetPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.PASSWORD_RESET;

  constructor(payload: PasswordResetPayload) {
    super({
      eventName: PasswordResetEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class PhoneVerifiedEvent extends BaseEvent<PhoneVerifiedPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.PHONE_VERIFIED;

  constructor(payload: PhoneVerifiedPayload) {
    super({
      eventName: PhoneVerifiedEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class AccountLockedEvent extends BaseEvent<AccountLockedPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.ACCOUNT_LOCKED;

  constructor(payload: AccountLockedPayload) {
    super({
      eventName: AccountLockedEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class AccountUnlockedEvent extends BaseEvent<AccountUnlockedPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.ACCOUNT_UNLOCKED;

  constructor(payload: AccountUnlockedPayload) {
    super({
      eventName: AccountUnlockedEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class SessionRevokedEvent extends BaseEvent<SessionRevokedPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.SESSION_REVOKED;

  constructor(payload: SessionRevokedPayload) {
    super({
      eventName: SessionRevokedEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}

export class AppleLinkedEvent extends BaseEvent<AppleLinkedPayload> {
  static readonly EVENT_NAME = AUTH_EVENT_NAMES.APPLE_LINKED;

  constructor(payload: AppleLinkedPayload) {
    super({
      eventName: AppleLinkedEvent.EVENT_NAME,
      source: SOURCE,
      payload,
      actorId: payload.userId,
    });
  }
}
