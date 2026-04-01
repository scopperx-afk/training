
import { Injectable, Inject, Optional }  from '@nestjs/common';
import { ProcessJob }                     from '../../queue/queue.decorator';
import { ProcessingJob }                  from '../../queue/queue.types';
import { createQueueName, createJobName } from '../../queue/queue.utils';

import { CacheService }                   from '../cache/cache.service';
import { CacheKey, CacheTag }             from '../cache/cache.types';

import { CACHE_MANAGER_OPTIONS }          from '../cache-manager.tokens';
import { CACHE_WRITE_JOB }               from '../cache-manager.constants';
import { CACHE_WRITE_QUEUE_NAME }         from '../cache-manager.service';
import {
  CacheManagerOptions,
  CacheWriteJobDto,
} from '../cache-manager.types';

@Injectable()
export class CacheWriteWorker {
  private readonly invalidationChannel: string;

  constructor(

    private readonly cacheService: CacheService,

    @Optional()
    @Inject(CACHE_MANAGER_OPTIONS)
    options: CacheManagerOptions = {},
  ) {
    this.invalidationChannel = options.invalidationChannel ?? '__cache_invalidation__';
  }


  @ProcessJob(
    CACHE_WRITE_QUEUE_NAME as unknown as ReturnType<typeof createQueueName>,
    { jobName: CACHE_WRITE_JOB as unknown as ReturnType<typeof createJobName> },
  )
  async process(job: ProcessingJob<CacheWriteJobDto>): Promise<void> {
    const { key, value, ttlSeconds, tags } = job.payload;


    await this.cacheService.set(
      key as CacheKey,
      value,
      {
        ttlSeconds,
        tags:   tags?.map((t) => t as CacheTag),
        skipL1: true, // L1 was already written in CacheManagerService.set(async)
      },
    );
  }
}
