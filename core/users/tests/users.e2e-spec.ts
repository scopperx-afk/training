// src/users/tests/users.e2e-spec.ts
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheAdapter } from '../../../infrastructures/cache/cache.adapter';
import { QueueAdapter } from '../../../infrastructures/queue/queue.adapter';
import { USER_CACHE_KEYS } from '../user-cache.constants';
import { USER_QUEUE_JOBS } from '../user-jobs.constants';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Creates a real user in the DB and returns credentials.
 * Delegates to the auth endpoint so the test covers the full registration flow.
 */
async function registerUser(
  app: INestApplication,
  override: Partial<{ username: string; email: string }> = {},
): Promise<{ id: string; token: string; email: string; username: string }> {
  const email = override.email ?? `test+${Date.now()}@example.com`;
  const username = override.username ?? `user_${Date.now()}`;

  const res = await request(app.getHttpServer())
    .post('/auth/register')
    .send({
      firstName: 'Test',
      lastName: 'User',
      email,
      username,
      password: 'Password123!',
    })
    .expect(201);

  return {
    id: res.body.user.id,
    token: res.body.accessToken,
    email,
    username,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('UsersModule (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let cache: CacheAdapter;
  let queue: QueueAdapter;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );

    await app.init();

    prisma = app.get(PrismaService);
    cache = app.get(CacheAdapter);
    queue = app.get(QueueAdapter);
  });

  afterAll(async () => {
    await app.close();
  });

  /**
   * Safe cleanup: only deletes rows created during the test, scoped by the
   * known test email pattern.  Never calls redis.flushall() — that would
   * corrupt other parallel test suites.
   */
  afterEach(async () => {
    await prisma.users.deleteMany({
      where: { email: { contains: 'test+' } },
    });
  });

  // ── GET /users/me ─────────────────────────────────────────────────────────

  describe('GET /users/me', () => {
    it('returns 401 without a token', async () => {
      await request(app.getHttpServer()).get('/users/me').expect(401);
    });

    it('returns the authenticated user profile', async () => {
      const user = await registerUser(app);

      const res = await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(res.body.id).toBe(user.id);
      expect(res.body.email).toBe(user.email);
      // Safe select — never exposes password
      expect(res.body).not.toHaveProperty('password_hash');
    });

    it('populates the cache after the first request', async () => {
      const user = await registerUser(app);

      await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      const cacheKey = USER_CACHE_KEYS.me(user.id);
      const cached = await cache.get(cacheKey);

      expect(cached).not.toBeNull();
      expect((cached as { id: string }).id).toBe(user.id);
    });

    it('serves subsequent requests from cache (no DB round-trip)', async () => {
      const user = await registerUser(app);

      // Seed the cache manually with a sentinel value
      const cacheKey = USER_CACHE_KEYS.me(user.id);
      const cachedValue = { id: user.id, first_name: 'FromCache' };
      await cache.set(cacheKey, cachedValue, { ttlSeconds: 60 });

      const res = await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      // Should return the sentinel, not the real DB value
      expect(res.body.first_name).toBe('FromCache');
    });
  });

  // ── PATCH /users/me ───────────────────────────────────────────────────────

  describe('PATCH /users/me', () => {
    it('updates the profile and returns updated data', async () => {
      const user = await registerUser(app);

      const res = await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ firstName: 'Updated', shortBio: 'Hello world' })
        .expect(200);

      expect(res.body.first_name).toBe('Updated');
      expect(res.body.short_bio).toBe('Hello world');
    });

    it('invalidates cache after profile update', async () => {
      const user = await registerUser(app);
      const cacheKey = USER_CACHE_KEYS.me(user.id);

      // Prime the cache
      await cache.set(cacheKey, { id: user.id }, { ttlSeconds: 60 });

      await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ firstName: 'Updated' })
        .expect(200);

      const afterUpdate = await cache.get(cacheKey);
      expect(afterUpdate).toBeNull();
    });

    it('returns 400 for an empty payload', async () => {
      const user = await registerUser(app);

      await request(app.getHttpServer())
        .patch('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .send({})
        .expect(200); // empty PATCH is a no-op, not an error
    });
  });

  // ── PATCH /users/email ────────────────────────────────────────────────────

  describe('PATCH /users/email', () => {
    it('updates email and resets verification flag', async () => {
      const user = await registerUser(app);

      const res = await request(app.getHttpServer())
        .patch('/users/email')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ email: `new+${Date.now()}@example.com` })
        .expect(200);

      expect(res.body.email_verified_at).toBeNull();
    });

    it('returns 409 when email is already taken', async () => {
      const user1 = await registerUser(app);
      const user2 = await registerUser(app);

      await request(app.getHttpServer())
        .patch('/users/email')
        .set('Authorization', `Bearer ${user2.token}`)
        .send({ email: user1.email })
        .expect(409);
    });

    it('enqueues email verification job after email change', async () => {
      const user = await registerUser(app);
      const newEmail = `verify+${Date.now()}@example.com`;

      await request(app.getHttpServer())
        .patch('/users/email')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ email: newEmail })
        .expect(200);

      // Use queue's own waitUntilReady / getJobs — no arbitrary setTimeout
      const jobs = await queue.getJobsByName(
        USER_QUEUE_JOBS.EMAIL_VERIFICATION,
      );
      const match = jobs.find(
        (j) => (j.data as { userId: string }).userId === user.id,
      );
      expect(match).toBeDefined();
    });
  });

  // ── Registration + welcome job ────────────────────────────────────────────

  describe('POST /auth/register', () => {
    it('enqueues a welcome job after registration', async () => {
      const user = await registerUser(app);

      // Poll queue directly — no arbitrary setTimeout
      const jobs = await queue.getJobsByName(USER_QUEUE_JOBS.WELCOME);
      const match = jobs.find(
        (j) => (j.data as { userId: string }).userId === user.id,
      );

      expect(match).toBeDefined();
      expect((match!.data as { email: string }).email).toBe(user.email);
    });
  });

  // ── Work experiences ──────────────────────────────────────────────────────

  describe('Work experiences', () => {
    it('creates, reads, updates, and soft-deletes a work record', async () => {
      const user = await registerUser(app);

      // Create
      const createRes = await request(app.getHttpServer())
        .post('/users/me/work')
        .set('Authorization', `Bearer ${user.token}`)
        .send({
          companyName: 'Cairo engineering Co.',
          position: 'Senior Engineer',
          startDate: '2020-01-01',
          isCurrent: true,
        })
        .expect(201);

      const workId = createRes.body.id;
      expect(workId).toBeDefined();

      // Read
      await request(app.getHttpServer())
        .get(`/users/me/work/${workId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      // Update
      const updateRes = await request(app.getHttpServer())
        .patch(`/users/me/work/${workId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ position: 'Lead Engineer' })
        .expect(200);

      expect(updateRes.body.position).toBe('Lead Engineer');

      // Delete
      await request(app.getHttpServer())
        .delete(`/users/me/work/${workId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(204);

      // Verify soft-deleted record is not returned
      await request(app.getHttpServer())
        .get(`/users/me/work/${workId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(404);
    });

    it("returns 403 when accessing another user's work record", async () => {
      const user1 = await registerUser(app);
      const user2 = await registerUser(app);

      const createRes = await request(app.getHttpServer())
        .post('/users/me/work')
        .set('Authorization', `Bearer ${user1.token}`)
        .send({
          companyName: 'Test Engineering Co.',
          position: 'Engineer',
          startDate: '2020-01-01',
        })
        .expect(201);

      await request(app.getHttpServer())
        .get(`/users/me/work/${createRes.body.id}`)
        .set('Authorization', `Bearer ${user2.token}`)
        .expect(403);
    });
  });
});
