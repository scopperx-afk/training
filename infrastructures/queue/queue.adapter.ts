import { IQueueAdapter, IBaseJob } from './queue.interface';
import {
  QueueName,
  JobName,
  WorkerHandler,
  QueueStats,
  QueueHealthSnapshot,
  JobFilter,
} from './queue.types';

export abstract class QueueAdapter implements IQueueAdapter {
  abstract add<P>(job: IBaseJob<P>): Promise<void>;
  abstract addMany<P>(jobs: IBaseJob<P>[]): Promise<void>;
  abstract getJob<P>(jobId: string): Promise<IBaseJob<P> | undefined>;
  abstract listJobs<P>(filter: JobFilter): Promise<IBaseJob<P>[]>;
  abstract remove(jobId: string): Promise<boolean>;
  abstract cancel(jobId: string): Promise<boolean>;
  abstract retry(jobId: string): Promise<boolean>;
  abstract registerWorker<P>(
    queueName:  QueueName,
    jobName:    JobName | undefined,
    handler:    WorkerHandler<P>,
    handlerId:  string,
  ): void;
  abstract deregisterWorker(handlerId: string): void;
  abstract pause(queueName: QueueName): Promise<void>;
  abstract resume(queueName: QueueName): Promise<void>;
  abstract getQueueStats(queueName?: QueueName): Promise<QueueStats[]>;
  abstract getHealthSnapshot(): Promise<QueueHealthSnapshot>;

  /** Optional lifecycle hooks — override in adapters that require them. */
  onInit?():    void | Promise<void>;
  onDestroy?(): void | Promise<void>;
}
