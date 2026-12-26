import Redis from 'ioredis';
import type { LatLng } from '../shared/types';
import type { ConnectionStatus } from './postgres';

const GEO_KEY = 'tomato:riders:geo';
const HEARTBEAT_KEY = 'tomato:health:heartbeat';

function normalizeRedisUrl(raw: string | undefined): string {
  if (!raw) return '';
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  // Support users who accidentally pasted `redis-cli --tls -u redis://...`
  const cliMatch = value.match(/\b(rediss?:\/\/\S+)/i);
  if (cliMatch) {
    value = cliMatch[1];
  }
  // Upstash requires TLS; ensure rediss:// scheme is used
  if (value.startsWith('redis://') && value.toLowerCase().includes('.upstash.io')) {
    value = `rediss://${value.slice('redis://'.length)}`;
  }
  return value;
}

export class RedisAdapter {
  private client: Redis | null = null;
  private status: ConnectionStatus = 'disabled';
  private lastPingAt: string | null = null;

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getLastPingAt(): string | null {
    return this.lastPingAt;
  }

  isConnected(): boolean {
    return this.status === 'connected' && this.client !== null;
  }

  async connect(): Promise<boolean> {
    const url = normalizeRedisUrl(process.env.REDIS_URL);
    if (!url || (!url.startsWith('redis://') && !url.startsWith('rediss://'))) {
      this.status = 'disabled';
      return false;
    }

    try {
      const parsed = new URL(url);
      if (!parsed.hostname) {
        this.status = 'error';
        console.warn('Redis: REDIS_URL is missing a hostname; using in-memory GeoIndex.');
        return false;
      }

      const useTls = url.startsWith('rediss://');
      const client = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        connectTimeout: 8_000,
        tls: useTls ? { servername: parsed.hostname } : undefined,
        retryStrategy: (times) => (times > 5 ? null : Math.min(times * 500, 3_000)),
      });

      client.on('error', () => {
        // Never crash the server or leak connection strings on transient Redis errors
        this.status = 'error';
      });
      client.on('ready', () => {
        this.status = 'connected';
      });
      client.on('end', () => {
        if (this.status === 'connected') this.status = 'error';
      });

      await client.connect();
      const pong = await client.ping();
      if (pong !== 'PONG') {
        throw new Error('UNEXPECTED_PING');
      }

      this.client = client;
      this.status = 'connected';
      this.lastPingAt = new Date().toISOString();
      await client.set(HEARTBEAT_KEY, this.lastPingAt, 'EX', 3600).catch(() => {});
      console.log('Redis: connected and GEO index ready.');
      return true;
    } catch (err) {
      this.status = 'error';
      const code = (err as { code?: string })?.code ?? 'CONNECT_FAILED';
      console.warn(`Redis: unavailable (${code}); continuing with in-memory GeoIndex.`);
      if (this.client) {
        this.client.disconnect();
        this.client = null;
      }
      return false;
    }
  }

  geoAdd(member: string, location: LatLng): void {
    if (!this.client || this.status !== 'connected') return;
    // Redis GEOADD takes (longitude, latitude, member)
    this.client
      .geoadd(GEO_KEY, location.lng, location.lat, member)
      .catch(() => {
        this.status = 'error';
      });
  }

  geoRemove(member: string): void {
    if (!this.client || this.status !== 'connected') return;
    this.client
      .zrem(GEO_KEY, member)
      .catch(() => {
        this.status = 'error';
      });
  }

  clearGeo(): void {
    if (!this.client || this.status !== 'connected') return;
    this.client
      .del(GEO_KEY)
      .catch(() => {
        this.status = 'error';
      });
  }

  async syncAllRiders(entries: Array<{ id: string; location: LatLng }>): Promise<void> {
    if (!this.client || this.status !== 'connected') return;
    try {
      const pipeline = this.client.pipeline();
      pipeline.del(GEO_KEY);
      for (const entry of entries) {
        pipeline.geoadd(GEO_KEY, entry.location.lng, entry.location.lat, entry.id);
      }
      pipeline.set(HEARTBEAT_KEY, new Date().toISOString(), 'EX', 3600);
      await pipeline.exec();
      this.lastPingAt = new Date().toISOString();
    } catch {
      this.status = 'error';
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.quit().catch(() => {
        this.client?.disconnect();
      });
      this.client = null;
    }
    this.status = 'disabled';
  }
}

export const redisAdapter = new RedisAdapter();
