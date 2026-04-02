/**
 * base.push.template.ts
 *
 * Base interface for push notification templates.
 * Domain modules create typed templates by implementing this.
 *
 * Example:
 *   export const LIKE_PUSH_TEMPLATE: IPushTemplate = {
 *     title: 'New like',
 *     body:  '{{actorName}} liked your post',
 *     icon:  'ic_like',
 *   };
 */

export interface IPushTemplate {
  /** Short notification title — keep under 50 chars. */
  title: string;
  /** Notification body — keep under 100 chars for best UX. */
  body: string;
  /** Optional image URL shown in expanded notification. */
  imageUrl?: string;
  /** Optional deep-link URL opened when notification is tapped. */
  clickAction?: string;
  /** Android notification icon resource name. */
  icon?: string;
  /** Android notification channel ID for grouping. */
  androidChannel?: string;
  /** Badge count override (iOS). */
  badge?: number;
  /** Extra data passed through to the app. */
  data?: Record<string, string>;
}
