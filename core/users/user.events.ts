// src/users/events/user.events.ts

// ─── User Core Events ─────────────────────────────────────────────────────────

export class UserCreatedEvent {
  static readonly EVENT_NAME = 'user.created';
  readonly eventName = UserCreatedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly email: string,
    public readonly username: string,
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserProfileUpdatedEvent {
  static readonly EVENT_NAME = 'user.profile.updated';
  readonly eventName = UserProfileUpdatedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly changedFields: string[],
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserEmailChangedEvent {
  static readonly EVENT_NAME = 'user.email.changed';
  readonly eventName = UserEmailChangedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly newEmail: string,
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserPhoneChangedEvent {
  static readonly EVENT_NAME = 'user.phone.changed';
  readonly eventName = UserPhoneChangedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserProfilePictureUpdatedEvent {
  static readonly EVENT_NAME = 'user.profile-picture.updated';
  readonly eventName = UserProfilePictureUpdatedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly newUrl: string,
    public readonly occurredAt = new Date(),
  ) {}
}

// ─── Work Events ─────────────────────────────────────────────────────────────

export class UserWorkCreatedEvent {
  static readonly EVENT_NAME = 'user.work.created';
  readonly eventName = UserWorkCreatedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly workId: string,
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserWorkUpdatedEvent {
  static readonly EVENT_NAME = 'user.work.updated';
  readonly eventName = UserWorkUpdatedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly workId: string,
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserWorkDeletedEvent {
  static readonly EVENT_NAME = 'user.work.deleted';
  readonly eventName = UserWorkDeletedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly workId: string,
    public readonly occurredAt = new Date(),
  ) {}
}

// ─── Education Events ─────────────────────────────────────────────────────────

export class UserEducationCreatedEvent {
  static readonly EVENT_NAME = 'user.education.created';
  readonly eventName = UserEducationCreatedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly educationId: string,
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserEducationUpdatedEvent {
  static readonly EVENT_NAME = 'user.education.updated';
  readonly eventName = UserEducationUpdatedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly educationId: string,
    public readonly occurredAt = new Date(),
  ) {}
}

export class UserEducationDeletedEvent {
  static readonly EVENT_NAME = 'user.education.deleted';
  readonly eventName = UserEducationDeletedEvent.EVENT_NAME;

  constructor(
    public readonly userId: string,
    public readonly educationId: string,
    public readonly occurredAt = new Date(),
  ) {}
}
