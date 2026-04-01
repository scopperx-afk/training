
// ─── Interface ────────────────────────────────────────────────────────────────

export interface IVirusScanAdapter {

  scan(buffer: Buffer, mimeType: string, fileName?: string): Promise<VirusScanResult>;

  ping(): Promise<boolean>;

  readonly scannerName: string;
}

export interface VirusScanResult {
  /** true = file is clean, false = threat detected. */
  isClean:     boolean;
  /** Name of the detected threat (e.g. 'Win.Trojan.Agent-123'). */
  threat?:     string;
  /** Which scanner produced this result. */
  scannerName: string;
  /** ISO-8601 scan timestamp. */
  scannedAt:   string;
}

export const STORAGE_VIRUS_SCAN_TOKEN = 'STORAGE_VIRUS_SCAN_TOKEN';

// ─── 1. NoOp Adapter (default) ───────────────────────────────────────────────

import { Injectable } from '@nestjs/common';

@Injectable()
export class NoOpVirusScanAdapter implements IVirusScanAdapter {
  readonly scannerName = 'NoOp';

  async scan(_buffer: Buffer, _mimeType: string, _fileName?: string): Promise<VirusScanResult> {
    return {
      isClean:     true,
      scannerName: this.scannerName,
      scannedAt:   new Date().toISOString(),
    };
  }

  async ping(): Promise<boolean> { return true; }
}

// ─── 2. ClamAV Adapter ───────────────────────────────────────────────────────

import * as net from 'net';
import { Inject, Optional } from '@nestjs/common';
import { STORAGE_LOGGER_TOKEN } from '../storage.tokens';
import { IStorageLogger }       from '../storage.interface';

export interface ClamAvConfig {
  /**
   * ClamAV daemon host. Default: '127.0.0.1'
   * For Docker: use service name e.g. 'clamav'
   */
  host:    string;
  /**
   * ClamAV daemon port. Default: 3310
   */
  port:    number;
  /**
   * Connection timeout in ms. Default: 5000
   */
  timeoutMs?: number;
  /**
   * If true, a scan failure (ClamAV unavailable) returns clean (fail-open).
   * If false, a scan failure rejects the upload (fail-closed / secure).
   * Default: false (secure)
   */
  failOpen?: boolean;
}

export const CLAMAV_CONFIG = 'CLAMAV_CONFIG';

@Injectable()
export class ClamAvVirusScanAdapter implements IVirusScanAdapter {
  readonly scannerName = 'ClamAV';
  private readonly host:      string;
  private readonly port:      number;
  private readonly timeoutMs: number;
  private readonly failOpen:  boolean;
  private readonly logger:    IStorageLogger | null;

  constructor(
    @Inject(CLAMAV_CONFIG)
    config: ClamAvConfig,

    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger: IStorageLogger | null = null,
  ) {
    this.host      = config.host      ?? '127.0.0.1';
    this.port      = config.port      ?? 3310;
    this.timeoutMs = config.timeoutMs ?? 5_000;
    this.failOpen  = config.failOpen  ?? false;
    this.logger    = logger ? logger.child('ClamAvVirusScanAdapter') : null;
  }

  async scan(buffer: Buffer, mimeType: string, fileName?: string): Promise<VirusScanResult> {
    const scannedAt = new Date().toISOString();

    try {
      const response = await this.sendInstream(buffer);
      const isClean  = response.trim().endsWith('OK');
      const threat   = isClean ? undefined : this.extractThreat(response);

      if (!isClean) {
        this.logger?.warn('Virus detected', { threat, mimeType, fileName });
      } else {
        this.logger?.debug('Scan clean', { mimeType, fileName, size: buffer.byteLength });
      }

      return { isClean, threat, scannerName: this.scannerName, scannedAt };
    } catch (err) {
      this.logger?.error('ClamAV scan failed', err, { host: this.host, port: this.port });

      if (this.failOpen) {
        // Fail-open: treat as clean when scanner is unavailable
        this.logger?.warn('ClamAV unavailable — treating file as clean (failOpen=true)');
        return { isClean: true, scannerName: `${this.scannerName}(unavailable)`, scannedAt };
      }

      // Fail-closed: reject upload when scanner is unavailable
      throw new Error(`[ClamAV] Scanner unavailable: ${String(err)}`);
    }
  }

  async ping(): Promise<boolean> {
    try {
      await this.sendCommand('zPING\0');
      return true;
    } catch {
      return false;
    }
  }

  // ─── ClamAV INSTREAM protocol ─────────────────────────────────────────────

  private sendInstream(buffer: Buffer): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      const chunks: Buffer[] = [];

      socket.setTimeout(this.timeoutMs);

      socket.connect(this.port, this.host, () => {
        // Send INSTREAM command
        socket.write('zINSTREAM\0');

        // Chunk size: 4096 bytes
        const CHUNK_SIZE = 4096;
        for (let offset = 0; offset < buffer.length; offset += CHUNK_SIZE) {
          const chunk = buffer.subarray(offset, offset + CHUNK_SIZE);
          const header = Buffer.alloc(4);
          header.writeUInt32BE(chunk.length, 0);
          socket.write(header);
          socket.write(chunk);
        }

        // End-of-stream: 4-byte zero-length chunk
        socket.write(Buffer.alloc(4)); // 00 00 00 00
      });

      socket.on('data', (data) => chunks.push(data));

      socket.on('end', () => {
        socket.destroy();
        resolve(Buffer.concat(chunks).toString('utf8'));
      });

      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error(`ClamAV connection timed out after ${this.timeoutMs}ms`));
      });

      socket.on('error', (err) => {
        socket.destroy();
        reject(err);
      });
    });
  }

  private sendCommand(cmd: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      const chunks: Buffer[] = [];

      socket.setTimeout(this.timeoutMs);

      socket.connect(this.port, this.host, () => {
        socket.write(cmd);
      });

      socket.on('data', (data) => chunks.push(data));
      socket.on('end',  () => { socket.destroy(); resolve(Buffer.concat(chunks).toString()); });
      socket.on('timeout', () => { socket.destroy(); reject(new Error('Timeout')); });
      socket.on('error',   (e) => { socket.destroy(); reject(e); });
    });
  }

  private extractThreat(response: string): string {
    // Response format: 'stream: Eicar-Signature FOUND'
    const match = response.match(/stream:\s+(.+?)\s+FOUND/);
    return match?.[1] ?? 'Unknown threat';
  }
}
