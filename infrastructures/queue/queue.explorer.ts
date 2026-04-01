import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { ModulesContainer }   from '@nestjs/core';
import { InstanceWrapper }    from '@nestjs/core/injector/instance-wrapper';
import { QueueService }       from './queue.service';
import { PROCESS_JOB_METADATA_KEY } from './queue.constants';
import { ProcessJobMetadata }  from './queue.decorator';

@Injectable()
export class QueueProcessorExplorer implements OnApplicationBootstrap {
  private readonly logger     = new Logger('QueueProcessorExplorer');
  private explored            = false;
  private registeredWorkers   = 0;

  constructor(
    private readonly queueService:       QueueService,
    private readonly modulesContainer:   ModulesContainer,
  ) {}

  onApplicationBootstrap(): void {
    if (this.explored) return;
    this.explored = true;
    this.explore();
    this.logger.log(`Queue processors registered: ${this.registeredWorkers}`);
  }

  // ─── Core scan ────────────────────────────────────────────────────────────

  private explore(): void {
    for (const wrapper of this.collectProviders()) {
      this.registerProcessors(wrapper);
    }
  }

  private registerProcessors(wrapper: InstanceWrapper): void {
    const { instance } = wrapper;
    if (!instance || typeof instance !== 'object') return;

    const { constructor } = instance;
    if (!constructor) return;

    const metadata: ProcessJobMetadata[] =
      Reflect.getMetadata(PROCESS_JOB_METADATA_KEY, constructor) ?? [];

    if (metadata.length === 0) return;

    for (const entry of metadata) {
      const method = (instance as Record<string, unknown>)[entry.methodName];
      if (typeof method !== 'function') continue;

      const boundHandler = (method as Function).bind(instance);

      try {
        this.queueService.process(
          entry.queueName,
          boundHandler,
          { jobName: entry.jobName, label: entry.label },
        );

        this.registeredWorkers++;
        this.logger.debug(
          `Registered processor: ${entry.queueName}/${entry.jobName ?? '*'} ` +
          `→ ${constructor.name}.${entry.methodName}`,
        );
      } catch (err) {
        // Duplicate registration errors are fatal — surface them clearly
        throw new Error(
          `[QueueModule] Failed to register @ProcessJob handler ` +
          `${constructor.name}.${entry.methodName}: ${String(err)}`,
        );
      }
    }
  }

  // ─── Provider collection ──────────────────────────────────────────────────
  private collectProviders(): InstanceWrapper[] {
    const seen     = new Set<object>();
    const wrappers: InstanceWrapper[] = [];

    for (const module of this.modulesContainer.values()) {
      for (const wrapper of module.providers.values()) {
        if (!wrapper.instance || typeof wrapper.instance !== 'object') continue;
        if (seen.has(wrapper.instance)) continue;
        seen.add(wrapper.instance);
        wrappers.push(wrapper);
      }
    }

    return wrappers;
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  getRegisteredWorkerCount(): number {
    return this.registeredWorkers;
  }
}
