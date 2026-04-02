/**
 * template.renderer.ts
 *
 * Lightweight variable substitution engine — no external dependencies.
 * Replaces {{key}} tokens in strings with values from a context object.
 *
 * Supports dot-notation for nested values:
 *   render("Hello {{user.name}}", { user: { name: "Ahmed" } }) → "Hello Ahmed"
 *
 * Safe: missing keys render as empty string, not crash.
 */

export interface TemplateContext {
  [key: string]: unknown;
}

export class TemplateRenderer {

  /**
   * Render a template string with context variables.
   * {{key}} or {{nested.key}} syntax.
   */
  render(template: string, context: TemplateContext): string {
    return template.replace(/\{\{([^}]+)\}\}/g, (_, path: string) => {
      const value = this.resolvePath(path.trim(), context);
      return value !== undefined && value !== null ? String(value) : '';
    });
  }

  /**
   * Render all string values in a template object.
   * Use for rendering full push or in-app templates at once.
   */
  renderObject<T extends Record<string, unknown>>(
    template: T,
    context:  TemplateContext,
  ): T {
    const result = { ...template };
    for (const [key, value] of Object.entries(result)) {
      if (typeof value === 'string') {
        (result as Record<string, unknown>)[key] = this.render(value, context);
      }
    }
    return result;
  }

  private resolvePath(path: string, context: TemplateContext): unknown {
    return path.split('.').reduce<unknown>((acc, segment) => {
      if (acc === null || acc === undefined) return undefined;
      return (acc as Record<string, unknown>)[segment];
    }, context);
  }
}
