/**
 * push-provider.interface.ts
 *
 * Contract shared by FCM, APNs, and Noop push providers.
 * PushChannel depends on this interface — not on concrete implementations.
 */

export interface IPushPayload {
  title:           string;
  body:            string;
  imageUrl?:       string;
  clickAction?:    string;
  icon?:           string;
  /** iOS badge count. */
  badge?:          number;
  /** Extra key-value data passed through to the app. Values must be strings. */
  data?:           Record<string, string>;
  /** Android: notification channel ID for grouping/sound control. */
  androidChannel?: string;
}

export interface IPushResult {
  successCount:  number;
  failureCount:  number;
  /**
   * Device tokens confirmed permanently invalid by the provider.
   * PushChannel removes these from the token store asynchronously.
   */
  invalidTokens: string[];
}

export interface IPushProvider {
  /** Provider name for logging and metrics labels. */
  readonly providerName: string;

  /**
   * Send a push notification to one or more device tokens.
   *
   * @param tokens   Device tokens. FCM: max 500 per call (chunked by FcmProvider).
   * @param payload  Notification content and metadata.
   * @returns        Aggregated success/failure counts and invalid tokens.
   *
   * This method MUST NOT throw — it should catch all errors internally
   * and return an appropriate IPushResult with failureCount > 0.
   */
  send(tokens: string[], payload: IPushPayload): Promise<IPushResult>;
}
