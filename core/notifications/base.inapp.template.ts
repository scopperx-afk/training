/**
 * base.inapp.template.ts
 *
 * Base interface for in-app notification templates.
 */

export interface IInAppTemplate {
  title:     string;
  body:      string;
  /** Icon name / URL shown in the notification bell. */
  icon?:     string;
  /** Deep-link URL opened when the notification is clicked. */
  actionUrl?: string;
  /** Color accent (hex) for the notification badge/icon. */
  accentColor?: string;
}
