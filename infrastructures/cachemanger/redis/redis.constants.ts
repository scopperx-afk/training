/**
 * redis.constants.ts
 * Runtime defaults, Lua scripts, and metric names.
 * DI tokens live in redis.tokens.ts.
 */

// ─── Connection Defaults ──────────────────────────────────────────────────────

export const DEFAULT_REDIS_HOST          = 'localhost';
export const DEFAULT_REDIS_PORT          = 6379;
export const DEFAULT_REDIS_DB            = 0;
export const DEFAULT_CONNECT_TIMEOUT_MS  = 5_000;
export const DEFAULT_COMMAND_TIMEOUT_MS  = 0;
export const DEFAULT_CONNECTION_NAME     = 'nestjs-app';

// ─── Retry Defaults ───────────────────────────────────────────────────────────

export const DEFAULT_MAX_RETRIES         = 10;
export const DEFAULT_RETRY_DELAY_MS      = 100;
export const DEFAULT_MAX_RETRY_DELAY_MS  = 3_000;
export const DEFAULT_RETRY_BACKOFF       = true;

// ─── Scan Defaults ────────────────────────────────────────────────────────────

export const DEFAULT_SCAN_COUNT = 100;

export const MAX_SCAN_KEYS = 100_000;

// ─── Key Conventions ──────────────────────────────────────────────────────────

export const INTERNAL_KEY_PREFIX = '__redis__' as const;
export const TAG_INDEX_PREFIX    = '__tag__'   as const;
export const DEFAULT_CACHE_INVALIDATION_CHANNEL = '__cache_invalidation__' as const;

// ─── Lua Scripts ──────────────────────────────────────────────────────────────


export const LUA_DELETE_BY_TAG = `
local members = redis.call('SMEMBERS', KEYS[1])
if #members == 0 then return 0 end
local prefix = ARGV[1]
local count = 0
for _, member in ipairs(members) do
  local deleted = redis.call('DEL', prefix .. member)
  count = count + deleted
end
redis.call('DEL', KEYS[1])
return count
` as const;


export const LUA_SET_WITH_TAGS = `
local key    = KEYS[1]
local value  = ARGV[1]
local ttl    = tonumber(ARGV[2])
local rawKey = ARGV[3]
local nx     = ARGV[4] == '1'

if nx and redis.call('EXISTS', key) == 1 then
  return nil
end

if ttl and ttl > 0 then
  redis.call('SET', key, value, 'EX', ttl)
else
  redis.call('SET', key, value)
end

for i = 2, #KEYS do
  redis.call('SADD', KEYS[i], rawKey)
end

return 'OK'
` as const;

// ─── Metric Names ─────────────────────────────────────────────────────────────

export const REDIS_METRIC_NAMES = {
  COMMANDS_TOTAL:   'redis_commands_total',
  COMMAND_ERRORS:   'redis_command_errors_total',
  COMMAND_DURATION: 'redis_command_duration_ms',
  PUBLISH_TOTAL:    'redis_publish_total',
  SUBSCRIBE_TOTAL:  'redis_subscribe_total',
  RECONNECT_TOTAL:  'redis_reconnect_total',
  PING_DURATION:    'redis_ping_duration_ms',
  CONNECTION_STATE: 'redis_connection_state',
} as const;
