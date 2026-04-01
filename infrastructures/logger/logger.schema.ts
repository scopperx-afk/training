import { z } from 'zod';


// ─── Primitive schemas ────────────────────────────────────────────────────────

export const logLevelSchema = z.enum(
  ['debug', 'info', 'audit', 'warn', 'error'] as const,
  { error: 'level must be one of: debug, info, audit, warn, error' },
);

export const logEnvironmentSchema = z.enum(
  ['development', 'production', 'test'] as const,
  { error: 'environment must be one of: development, production, test' },
);

/**
 * Accepts size strings like "20m", "1g", "500k", "1024".
 * Rejects anything else to prevent silent fallback to the 20 MB default.
 */
export const sizeStringSchema = z
  .string()
  .regex(/^\d+(k|m|g)?$/i, {
    message: 'maxSize must be a number with optional unit: k, m, g  (e.g. "20m", "1g")',
  });

// ─── Transport option schemas ─────────────────────────────────────────────────

export const transportOptionsSchema = z.object({
  level:  logLevelSchema.optional(),
  silent: z.boolean().optional(),
});

export const consoleTransportOptionsSchema = transportOptionsSchema.extend({
  prettyPrint: z.boolean().optional(),
  colorize:    z.boolean().optional(),
});

export const fileTransportOptionsSchema = transportOptionsSchema.extend({
  filename:       z.string().min(1, 'filename must not be empty'),
  dirname:        z.string().optional(),
  maxSize:        sizeStringSchema.optional(),
  maxFiles:       z.number().int().min(1).max(365).optional(),
  zippedArchive:  z.boolean().optional(),
});

// ─── Root schema ──────────────────────────────────────────────────────────────

export const loggerModuleOptionsSchema = z.object({
  environment:      logEnvironmentSchema.optional(),
  consoleTransport: consoleTransportOptionsSchema.optional(),
  fileTransport:    fileTransportOptionsSchema.optional(),
  globalContext:    z.string().optional(),
  silent:           z.boolean().optional(),
});

// ─── Exported inferred type ───────────────────────────────────────────────────

export type ValidatedLoggerModuleOptions = z.infer<typeof loggerModuleOptionsSchema>;

// ─── Validation helper ────────────────────────────────────────────────────────

/**
 * Validates raw options and returns the typed, parsed result.
 * Throws a descriptive Error listing ALL failures if validation fails.
 *
 * Usage in LoggerService constructor:
 *   this.validatedOptions = validateLoggerOptions(this.moduleOptions);
 */
export function validateLoggerOptions(options: unknown): ValidatedLoggerModuleOptions {
  const result = loggerModuleOptionsSchema.safeParse(options);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `  • ${path}${issue.message}`;
      })
      .join('\n');

    throw new Error(
      `LoggerModule — invalid configuration:\n${issues}\n` +
      `Received: ${JSON.stringify(options, null, 2)}`,
    );
  }

  return result.data;
}
