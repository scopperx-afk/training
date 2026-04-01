
import { Injectable, Inject, Optional } from '@nestjs/common';
import { IDistributedInvalidationAdapter, InvalidationPayload } from '../../cache/cache.interface';
import { RedisAdapter }                from '../adapters/redis.adapter';
import { REDIS_MODULE_OPTIONS, REDIS_LOGGER_TOKEN } from '../redis.tokens';
import { RedisModuleOptions }          from '../redis.types';
import { IRedisLogger }                from '../redis.interface';
import { DEFAULT_CACHE_INVALIDATION_CHANNEL } from '../redis.constants';
import { buildChannel }                from '../redis.utils';

@Injectable()
export class RedisPubSubInvalidationAdapter implements IDistributedInvalidationAdapter {
  private readonly channel: string;
  private readonly logger:  IRedisLogger | null;

  constructor(
    private readonly redisAdapter: RedisAdapter,

    @Optional() @Inject(REDIS_MODULE_OPTIONS)
    options: RedisModuleOptions | null = null,

    @Optional() @Inject(REDIS_LOGGER_TOKEN)
    logger: IRedisLogger | null = null,
  ) {
    const name   = options?.cacheInvalidationChannel ?? DEFAULT_CACHE_INVALIDATION_CHANNEL;
    this.channel = buildChannel(options?.keyPrefix ?? '', name);
    this.logger  = logger ? logger.child('RedisPubSubInvalidationAdapter') : null;
  }

  async subscribeToInvalidations(handler: (payload: InvalidationPayload) => void): Promise<void> {
    await this.redisAdapter.subscribe(this.channel, (_ch, message) => {
      const payload = this.parse(message);
      if (!payload) return;
      try { handler(payload); }
      catch (err) { this.logger?.error('Invalidation handler threw', err, { payload }); }
    });

    this.logger?.info('Cache distributed invalidation: subscribed', { channel: this.channel });
  }

  async broadcastInvalidation(payload: InvalidationPayload): Promise<void> {
    await this.redisAdapter.publish(this.channel, JSON.stringify(payload));
    this.logger?.debug('Cache invalidation broadcast', { type: payload.type });
  }

  private parse(message: unknown): InvalidationPayload | null {
    let obj: unknown = message;
    if (typeof message === 'string') {
      try { obj = JSON.parse(message); } catch { return null; }
    }
    if (!obj || typeof obj !== 'object') return null;
    const p = obj as Record<string, unknown>;
    if (
      (p['type'] === 'key'     && typeof p['key']     === 'string') ||
      (p['type'] === 'tag'     && typeof p['tag']     === 'string') ||
      (p['type'] === 'pattern' && typeof p['pattern'] === 'string') ||
       p['type'] === 'clear'
    ) return obj as InvalidationPayload;
    this.logger?.warn('Invalid invalidation payload', { message: String(message).slice(0, 200) });
    return null;
  }
}
