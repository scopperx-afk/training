// ─── Connection ───────────────────────────────────────────────────────────────

export interface RedisConnectionOptions {
  host?:              string;
  port?:              number;
  password?:          string;
  db?:                number;
  tls?:               Record<string, unknown>;
  connectionName?:    string;
  lazyConnect?:       boolean;
  connectTimeout?:    number;
  commandTimeout?:    number;
  sentinels?:         Array<{ host: string; port: number }>;
  sentinelMasterName?: string;
  cluster?:           boolean;
  clusterNodes?:      Array<{ host: string; port: number }>;
}

// ─── Retry ────────────────────────────────────────────────────────────────────

export interface RedisRetryOptions {
  maxRetries?:        number;   // default: 10
  retryDelayMs?:      number;   // default: 100
  maxRetryDelayMs?:   number;   // default: 3000
  exponentialBackoff?: boolean; // default: true
}

// ─── Module Options ───────────────────────────────────────────────────────────

export interface RedisModuleOptions {
  connection:                RedisConnectionOptions;
  retry?:                    RedisRetryOptions;
  keyPrefix?:                string;
  enableCacheIntegration?:   boolean;     // default: true
  cacheInvalidationChannel?: string;      // default: '__cache_invalidation__'
  safeMode?:                 boolean;     // default: true
  logConnectionEvents?:      boolean;     // default: true
  enableHealth?:             boolean;     // default: true
}

// ─── Health ───────────────────────────────────────────────────────────────────

export type RedisConnectionState =
  | 'connecting' | 'connect' | 'ready'
  | 'reconnecting' | 'close' | 'end' | 'error';

export interface RedisHealthSnapshot {
  status:           'healthy' | 'degraded' | 'unavailable';
  connectionState:  RedisConnectionState;
  pingMs?:          number;
  uptimeMs?:        number;
  connectedAt?:     string;
  disconnectedAt?:  string;
  reconnectCount:   number;
  errorCount:       number;
  capturedAt:       string;
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export interface RedisStats {
  commandsExecuted:   number;
  commandErrors:      number;
  subscribedChannels: number;
  publishedMessages:  number;
  receivedMessages:   number;
  reconnectCount:     number;
  connectedAt?:       string;
  capturedAt:         string;
}

// ─── Commands ────────────────────────────────────────────────────────────────

export interface RedisSetOptions {
  ttlSeconds?: number;
  ttlMs?:      number;
  nx?:         boolean;
  xx?:         boolean;
}

// ─── Pub/Sub ──────────────────────────────────────────────────────────────────

export type PubSubHandler = (channel: string, message: unknown) => void;

export interface PubSubSubscription {
  channel: string;
  unsubscribe(): Promise<void>;
}

// ─── Scan ─────────────────────────────────────────────────────────────────────

export interface RedisScanOptions {
  match?: string;
  count?: number;
}
