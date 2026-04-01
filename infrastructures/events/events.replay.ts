
import { Injectable } from '@nestjs/common';
import { EventsService } from './events.service';
import { IBaseEvent }    from './events.interface';
import { REPLAY_SOURCE } from './events.constants';

// ─── Options ──────────────────────────────────────────────────────────────────

export interface ReplayOptions {
  /**
   * Milliseconds to wait between each replayed event.
   * Set to 0 for maximum speed (use only in dev / test).
   * @default 0
   */
  throttleMs?: number;

  /**
   * Maximum number of events to replay (useful for pagination / sampling).
   * Defaults to Infinity (replay all).
   */
  limit?: number;

  /**
   * Called after each event is replayed. Use for progress bars / logging.
   * `total` is undefined when replaying from a generator (unknown total).
   */
  onProgress?: (replayed: number, total?: number) => void;

  /**
   * Source tag injected into replayed events (overrides event.source).
   * Lets downstream handlers distinguish live events from replayed ones.
   * @default REPLAY_SOURCE ('event-replay')
   */
  sourceTag?: string;

  /**
   * When true, handler errors during replay are thrown immediately.
   * When false (default), they are accumulated in the result.
   */
  failFast?: boolean;

  /**
   * Called on each handler error during replay.
   * Use for logging / alerting without aborting the entire replay.
   */
  onError?: (event: IBaseEvent<unknown>, error: unknown) => void;
}

// ─── Result ───────────────────────────────────────────────────────────────────

export interface ReplayResult {
  replayed:     number;
  failed:       number;
  durationMs:   number;
  failedEvents: Array<{ event: IBaseEvent<unknown>; errors: unknown[] }>;
}

// ─── Replayer ─────────────────────────────────────────────────────────────────

@Injectable()
export class EventReplayer {
  constructor(private readonly eventsService: EventsService) {}

  /**
   * Replays events from an array.
   * All events are known upfront — `total` is reported to onProgress.
   */
  async replay(
    events:  IBaseEvent<unknown>[],
    options: ReplayOptions = {},
  ): Promise<ReplayResult> {
    return this.replayIterable(events, options, events.length);
  }

  /**
   * Replays events from an async generator (database cursor, file stream, etc.).
   * Total is unknown — `onProgress` receives undefined for `total`.
   *
   * Example with TypeORM query cursor:
   *   const cursor = repo.createQueryBuilder().stream();
   *   await replayer.replayFromGenerator(asyncGeneratorFromCursor(cursor));
   */
  async replayFromGenerator(
    source:  AsyncIterable<IBaseEvent<unknown>>,
    options: ReplayOptions = {},
  ): Promise<ReplayResult> {
    return this.replayIterable(source, options, undefined);
  }

  // ─── Core engine ─────────────────────────────────────────────────────────

  private async replayIterable(
    source:  Iterable<IBaseEvent<unknown>> | AsyncIterable<IBaseEvent<unknown>>,
    options: ReplayOptions,
    total?:  number,
  ): Promise<ReplayResult> {
    const {
      throttleMs = 0,
      limit      = Infinity,
      sourceTag  = REPLAY_SOURCE,
      failFast   = false,
      onProgress,
      onError,
    } = options;

    const failedEvents: ReplayResult['failedEvents'] = [];
    const startMs = Date.now();
    let replayed = 0;
    let failed   = 0;

    for await (const raw of source) {
      if (replayed >= limit) break;

      // Tag the event as a replay so handlers can distinguish it
      const event = sourceTag !== raw.source
        ? { ...raw, source: sourceTag }
        : raw;

      const results = await this.eventsService.publishAsync(event);

const errors = results
  .filter((r): r is Extract<typeof r, { status: 'rejected' }> => r.status === 'rejected')
  .map((r) => r.reason);

      if (errors.length > 0) {
        failed += 1;
        failedEvents.push({ event, errors });

        try { onError?.(event, errors[0]); } catch { /* observer must not crash */ }

        if (failFast) {
          throw new Error(
            `[EventReplayer] failFast: handler error on event "${event.eventId}" ` +
            `(${event.eventName}): ${String(errors[0])}`,
          );
        }
      }

      replayed += 1;

      try { onProgress?.(replayed, total); } catch { /* observer must not crash */ }

      if (throttleMs > 0) {
        await sleep(throttleMs);
      }
    }

    return {
      replayed,
      failed,
      durationMs:   Date.now() - startMs,
      failedEvents,
    };
  }
}

// ─── Utility ─────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
