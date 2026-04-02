/**
 * push-provider.interface.ts
 */

export interface IPushPayload {
  title:        string;
  body:         string;
  imageUrl?:    string;
  clickAction?: string;
  icon?:        string;
  badge?:       number;
  data?:        Record<string, string>;
  /** Android: notification channel for grouping. */
  androidChannel?: string;
}

export interface IPushResult {
  successCount: number;
  failureCount: number;
  /** Device tokens that are invalid and should be removed from DB. */
  invalidTokens: string[];
}

export interface IPushProvider {
  readonly providerName: string;
  /**
   * Send to multiple device tokens (batch).
   * @param tokens  Device tokens. FCM: max 500 per call.
   * @param payload Notification payload.
   */
  send(tokens: string[], payload: IPushPayload): Promise<IPushResult>;
}
