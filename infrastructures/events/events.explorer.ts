import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { EventsService }    from './events.service';
import { EventSubscription } from './events.types';
// Key from constants — single source of truth, avoids circular import
import { ON_EVENT_METADATA_KEY } from './events.constants';
// Metadata type from decorator — that's where the interface lives
import { OnEventMetadata } from './events.decorator';

@Injectable()
export class EventsExplorer implements OnApplicationBootstrap {
  private readonly subscriptions: EventSubscription[] = [];

  private explored = false;

  constructor(
    private readonly eventsService:    EventsService,
    private readonly modulesContainer: ModulesContainer,
  ) {}

  onApplicationBootstrap(): void {
    if (this.explored) return;
    this.explored = true;
    this.explore();
  }

  // ─── Core scan ────────────────────────────────────────────────────────────

  private explore(): void {
    for (const wrapper of this.collectProviders()) {
      this.registerHandlers(wrapper);
    }
  }

  private registerHandlers(wrapper: InstanceWrapper): void {
    const { instance } = wrapper;
    if (!instance || typeof instance !== 'object') return;

    const { constructor } = instance;
    if (!constructor) return;

    const metadata: OnEventMetadata[] =
      Reflect.getMetadata(ON_EVENT_METADATA_KEY, constructor) ?? [];

    if (metadata.length === 0) return;

    for (const entry of metadata) {
      const method = (instance as Record<string, unknown>)[entry.methodName];
      if (typeof method !== 'function') continue;

      // Bind to instance so `this` resolves correctly inside the handler.
      const boundHandler = (method as Function).bind(instance);

      const subscription = entry.once
        ? this.eventsService.once(entry.eventName, boundHandler, entry.label)
        : this.eventsService.subscribe(entry.eventName, boundHandler, entry.label);

      this.subscriptions.push(subscription);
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

  /**
   * Returns the number of @OnEvent subscriptions registered by this explorer.
   * Useful for health checks and bootstrap verification.
   */
  getSubscriptionCount(): number {
    return this.subscriptions.length;
  }
}
