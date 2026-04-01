import { z } from 'zod';

// ─── Primitive schemas ────────────────────────────────────────────────────────

export const dispatchModeSchema = z.enum(['sync', 'async'] as const, {
  error: 'dispatchMode must be "sync" or "async"',
});

// ─── Root schema ──────────────────────────────────────────────────────────────

export const eventBusOptionsSchema = z.object({
  dispatchMode:  dispatchModeSchema.optional(),
  safeHandlers:  z.boolean().optional(),
  maxListeners:  z
    .number()
    .int()
    .min(1, 'maxListeners must be at least 1')
    .max(10_000, 'maxListeners must not exceed 10,000')
    .optional(),
  onHandlerError: z.function().optional(),
  middleware:     z.array(z.object({
    before: z.function().optional(),
    after:  z.function().optional(),
  })).optional(),
  onPublish: z.function().optional(),
});

export type ValidatedEventBusOptions = z.infer<typeof eventBusOptionsSchema>;

// ─── Validation helper ────────────────────────────────────────────────────────

/**
 * Validates raw options and returns the parsed result.
 * Throws a descriptive Error listing ALL failures if validation fails.
 */
export function validateEventBusOptions(options: unknown): ValidatedEventBusOptions {
  const result = eventBusOptionsSchema.safeParse(options);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `  • ${path}${issue.message}`;
      })
      .join('\n');

    throw new Error(
      `EventsModule — invalid configuration:\n${issues}\n` +
      `Received: ${JSON.stringify(options, null, 2)}`,
    );
  }

  return result.data;
}
