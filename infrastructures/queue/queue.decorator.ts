import { QueueName, JobName } from './queue.types';
import { PROCESS_JOB_METADATA_KEY } from './queue.constants';

// Re-export so consumers that import from this file get the key too,
// without creating a separate import line.
export { PROCESS_JOB_METADATA_KEY };

// ─── @ProcessJob ──────────────────────────────────────────────────────────────

export function ProcessJob(
  queueName: QueueName,
  options:   ProcessJobOptions = {},
): MethodDecorator {
  return (
    target:      object,
    propertyKey: string | symbol,
    descriptor:  PropertyDescriptor,
  ): PropertyDescriptor => {
    const existing: ProcessJobMetadata[] =
      Reflect.getMetadata(PROCESS_JOB_METADATA_KEY, target.constructor) ?? [];

    existing.push({
      queueName,
      jobName:    options.jobName,
      methodName: String(propertyKey),
      label:
        options.label ??
        `${target.constructor.name}.${String(propertyKey)}`,
    });

    Reflect.defineMetadata(PROCESS_JOB_METADATA_KEY, existing, target.constructor);
    return descriptor;
  };
}

export interface ProcessJobOptions {
  /**
   * If provided, only processes jobs with this exact jobName.
   * If omitted, processes ALL jobs in the queue.
   */
  jobName?: JobName;
  /**
   * Human-readable label for QueueService.listWorkers().
   * Defaults to 'ClassName.methodName'.
   */
  label?: string;
}

export interface ProcessJobMetadata {
  queueName:  QueueName;
  jobName?:   JobName;
  methodName: string;
  label:      string;
}

// ─── @QueueSource ─────────────────────────────────────────────────────────────

export function QueueSource(queueName: QueueName): ClassDecorator {
  return (target: Function): void => {
    Reflect.defineMetadata('queue:source', queueName, target);
  };
}

export function getQueueSource(target: Function): QueueName | undefined {
  return Reflect.getMetadata('queue:source', target) as QueueName | undefined;
}
