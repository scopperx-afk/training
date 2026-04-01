
import * as fs   from 'fs';
import * as path from 'path';
import { ITransport } from './logger.interface';
import { LogEntry, LogLevel, FileTransportOptions } from './logger.types';
import { formatAsJson, isLevelEnabled } from './logger.utils';
import {
  DEFAULT_LOG_DIR,
  DEFAULT_LOG_FILE,
  DEFAULT_ERROR_LOG_FILE,
  MAX_LOG_FILE_SIZE,
  MAX_LOG_FILES,
} from './logger.constants';

export class FileTransport implements ITransport {
  readonly name = 'FileTransport';
  readonly options: FileTransportOptions;

  private readonly minLevel:      LogLevel;
  private readonly logDir:        string;
  private readonly appLogPath:    string;
  private readonly errorLogPath:  string;
  private readonly maxBytes:      number;
  private readonly maxFiles:      number;

  private appStream!:     fs.WriteStream;
  private errorStream!:   fs.WriteStream;
  private currentAppSize   = 0;
  private currentErrorSize = 0;

  constructor(options: FileTransportOptions) {
    this.options  = options;
    this.minLevel = options.level ?? 'info';
    this.logDir   = options.dirname ?? DEFAULT_LOG_DIR;
    this.maxFiles = options.maxFiles ?? MAX_LOG_FILES;
    this.maxBytes = this.parseSize(options.maxSize ?? MAX_LOG_FILE_SIZE);

    this.appLogPath   = path.join(this.logDir, options.filename ?? DEFAULT_LOG_FILE);
    this.errorLogPath = path.join(this.logDir, DEFAULT_ERROR_LOG_FILE);

    this.ensureLogDir();
    this.openStreams();
  }

  // ─── ITransport ─────────────────────────────────────────────────────────

  write(entry: LogEntry): void {
    if (this.options.silent) return;
    if (!isLevelEnabled(entry.level, this.minLevel)) return;

    const line  = formatAsJson(entry) + '\n';
    const bytes = Buffer.byteLength(line, 'utf8');

    this.writeToStream(this.appLogPath, line, bytes, 'app');

    if (entry.level === 'error') {
      this.writeToStream(this.errorLogPath, line, bytes, 'error');
    }
  }

  close(): void {
    this.appStream.end();
    this.errorStream.end();
  }

  // ─── Private ─────────────────────────────────────────────────────────────

  private writeToStream(
    filePath: string,
    line:     string,
    bytes:    number,
    type:     'app' | 'error',
  ): void {
    const currentSize = type === 'app' ? this.currentAppSize : this.currentErrorSize;

    if (currentSize + bytes > this.maxBytes) {
      this.rotate(filePath, type);
    }

    // Optimistic counter increment before async write (prevents rotation race)
    if (type === 'app') this.currentAppSize   += bytes;
    else                this.currentErrorSize += bytes;

    const activeStream = type === 'app' ? this.appStream : this.errorStream;

    activeStream.write(line, (err) => {
      if (err) {
        if (type === 'app') this.currentAppSize   = Math.max(0, this.currentAppSize   - bytes);
        else                this.currentErrorSize = Math.max(0, this.currentErrorSize - bytes);
        process.stderr.write(`[FileTransport] Write error: ${err.message}\n`);
      }
    });
  }

  private rotate(filePath: string, type: 'app' | 'error'): void {
    try {
      if (type === 'app')   this.appStream.end();
      else                  this.errorStream.end();

      // Step 2: Explicitly delete the oldest rotation before shifting
      const oldestRotation = `${filePath}.${this.maxFiles}`;
      try {
        if (fs.existsSync(oldestRotation)) {
          fs.unlinkSync(oldestRotation);
        }
      } catch (unlinkErr) {
        process.stderr.write(`[FileTransport] Failed to delete oldest rotation: ${String(unlinkErr)}\n`);
      }

      // Step 3: Shift rotations
      for (let i = this.maxFiles - 1; i >= 1; i--) {
        const from = `${filePath}.${i}`;
        const to   = `${filePath}.${i + 1}`;
        if (fs.existsSync(from)) {
          fs.renameSync(from, to);
        }
      }

      // Step 4: Rename current log → .1
      if (fs.existsSync(filePath)) {
        fs.renameSync(filePath, `${filePath}.1`);
      }

      // Step 5: Clean up stale rotations
      this.cleanupStaleRotations(filePath);

      // Step 6: Reset counter and open new stream
      if (type === 'app') {
        this.currentAppSize = 0;
        this.appStream = this.createStream(this.appLogPath);
      } else {
        this.currentErrorSize = 0;
        this.errorStream = this.createStream(this.errorLogPath);
      }
    } catch (err) {
      process.stderr.write(`[FileTransport] Rotation error: ${String(err)}\n`);
    }
  }

  private cleanupStaleRotations(filePath: string): void {
    for (let i = this.maxFiles + 1; i <= this.maxFiles + 10; i++) {
      const stale = `${filePath}.${i}`;
      try {
        if (fs.existsSync(stale)) {
          fs.unlinkSync(stale);
          // H7 FIX: do NOT break here — continue checking higher indices
          // to handle non-contiguous stale files from multiple config changes.
        }
        // If file doesn't exist, continue to next index (no break).
      } catch (err) {
        // Non-fatal — log and continue to next index.
        process.stderr.write(`[FileTransport] Failed to delete stale rotation ${stale}: ${String(err)}\n`);
      }
    }
  }

  private ensureLogDir(): void {
    if (!fs.existsSync(this.logDir)) {
      fs.mkdirSync(this.logDir, { recursive: true });
    }
  }

  private openStreams(): void {
    this.appStream   = this.createStream(this.appLogPath);
    this.errorStream = this.createStream(this.errorLogPath);

    this.currentAppSize   = this.getFileSize(this.appLogPath);
    this.currentErrorSize = this.getFileSize(this.errorLogPath);
  }

  private createStream(filePath: string): fs.WriteStream {
    return fs.createWriteStream(filePath, { flags: 'a', encoding: 'utf8' });
  }

  private getFileSize(filePath: string): number {
    try {
      return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
    } catch {
      return 0;
    }
  }

  private parseSize(size: string): number {
    const match = /^(\d+)(k|m|g)?$/i.exec(size.trim());
    if (!match) return 20 * 1024 * 1024;

    const value = parseInt(match[1], 10);
    const unit  = (match[2] ?? '').toLowerCase();

    switch (unit) {
      case 'k': return value * 1024;
      case 'm': return value * 1024 * 1024;
      case 'g': return value * 1024 * 1024 * 1024;
      default:  return value;
    }
  }
}
