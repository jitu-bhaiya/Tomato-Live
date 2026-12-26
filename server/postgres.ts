import pg from 'pg';
import type { DatabaseState } from './db';

const { Pool } = pg;

export type ConnectionStatus = 'connected' | 'disabled' | 'error';

const SNAPSHOT_KEY = 'primary';

function normalizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function shouldUseSsl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') return false;
    if (sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full') {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === 'postgres') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export class PostgresAdapter {
  private pool: pg.Pool | null = null;
  private status: ConnectionStatus = 'disabled';
  private writeQueue: Promise<void> = Promise.resolve();
  private lastSavedAt: string | null = null;

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getLastSavedAt(): string | null {
    return this.lastSavedAt;
  }

  isConnected(): boolean {
    return this.status === 'connected' && this.pool !== null;
  }

  async connect(): Promise<boolean> {
    const rawUrl = normalizeEnvValue(process.env.DATABASE_URL);
    if (!rawUrl || (!rawUrl.startsWith('postgres://') && !rawUrl.startsWith('postgresql://'))) {
      this.status = 'disabled';
      return false;
    }

    try {
      // Validate URL shape without logging credentials
      const parsed = new URL(rawUrl);
      if (!parsed.hostname) {
        this.status = 'error';
        console.warn('Postgres: DATABASE_URL is missing a hostname; using local store.');
        return false;
      }

      const useSsl = shouldUseSsl(rawUrl);
      if (useSsl) {
        const currentMode = parsed.searchParams.get('sslmode')?.toLowerCase();
        if (currentMode === 'require' || currentMode === 'prefer' || currentMode === 'verify-ca') {
          parsed.searchParams.set('sslmode', 'verify-full');
        }
      }
      this.pool = new Pool({
        connectionString: parsed.toString(),
        ssl: useSsl ? { rejectUnauthorized: true } : undefined,
        max: 5,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
      });

      this.pool.on('error', () => {
        // Keep server alive on idle client disconnects (common with serverless Neon scale-to-zero)
        this.status = 'error';
      });

      await this.pool.query('SELECT 1');
      await this.ensureSchema();
      this.status = 'connected';
      console.log('Postgres: connected and schema verified.');
      return true;
    } catch (err) {
      this.status = 'error';
      const code = (err as { code?: string })?.code ?? 'CONNECT_FAILED';
      console.warn(`Postgres: unavailable (${code}); falling back to local store.`);
      if (this.pool) {
        await this.pool.end().catch(() => {});
        this.pool = null;
      }
      return false;
    }
  }

  private async ensureSchema(): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tomato_state_snapshot (
        id TEXT PRIMARY KEY,
        state JSONB NOT NULL,
        version BIGINT NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tl_users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL
      );
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tl_restaurants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        rating NUMERIC(3,2) NOT NULL,
        is_open BOOLEAN NOT NULL,
        address TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tl_riders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        availability TEXT NOT NULL,
        vehicle_type TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        active_order_count INT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tl_orders (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        restaurant_id TEXT NOT NULL,
        restaurant_name TEXT NOT NULL,
        status TEXT NOT NULL,
        payment_status TEXT NOT NULL,
        total NUMERIC(12,2) NOT NULL,
        assigned_rider_id TEXT,
        placed_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );
    `);
  }

  async loadState(): Promise<DatabaseState | null> {
    if (!this.pool) return null;
    try {
      const res = await this.pool.query<{ state: DatabaseState }>(
        'SELECT state FROM tomato_state_snapshot WHERE id = $1 LIMIT 1',
        [SNAPSHOT_KEY],
      );
      if (res.rowCount && res.rows[0]?.state) {
        this.status = 'connected';
        return res.rows[0].state;
      }
      return null;
    } catch (err) {
      this.status = 'error';
      const code = (err as { code?: string })?.code ?? 'LOAD_FAILED';
      console.warn(`Postgres: failed to load snapshot (${code}); using local seed.`);
      return null;
    }
  }

  enqueueSave(state: DatabaseState): Promise<void> {
    if (!this.pool) return Promise.resolve();
    // Capture a stable JSON snapshot immediately so queued writes never observe mutated objects
    const snapshotJson = JSON.stringify(state);
    const snapshot: DatabaseState = JSON.parse(snapshotJson) as DatabaseState;

    const run = async () => {
      await this.saveSnapshot(snapshot, snapshotJson);
    };

    this.writeQueue = this.writeQueue.then(run, run);
    return this.writeQueue;
  }

  private async saveSnapshot(state: DatabaseState, snapshotJson: string): Promise<void> {
    if (!this.pool) return;
    const client = await this.pool.connect().catch(() => null);
    if (!client) {
      this.status = 'error';
      return;
    }

    try {
      await client.query('BEGIN');

      await client.query(
        `
        INSERT INTO tomato_state_snapshot (id, state, version, updated_at)
        VALUES ($1, $2::jsonb, 1, NOW())
        ON CONFLICT (id)
        DO UPDATE SET
          state = EXCLUDED.state,
          version = tomato_state_snapshot.version + 1,
          updated_at = NOW()
        `,
        [SNAPSHOT_KEY, snapshotJson],
      );

      // Sync normalized directory/reporting tables (no password hashes stored in mirror tables)
      const userIds = state.users.map((u) => u.id);
      if (userIds.length > 0) {
        await client.query(
          `
          INSERT INTO tl_users (id, name, email, role, created_at)
          SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::timestamptz[])
          ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            email = EXCLUDED.email,
            role = EXCLUDED.role
          `,
          [
            userIds,
            state.users.map((u) => u.name),
            state.users.map((u) => u.email),
            state.users.map((u) => u.role),
            state.users.map((u) => u.createdAt),
          ],
        );
        await client.query('DELETE FROM tl_users WHERE NOT (id = ANY($1::text[]))', [userIds]);
      }

      const restIds = state.restaurants.map((r) => r.id);
      if (restIds.length > 0) {
        await client.query(
          `
          INSERT INTO tl_restaurants (id, name, rating, is_open, address, updated_at)
          SELECT * FROM UNNEST($1::text[], $2::text[], $3::numeric[], $4::boolean[], $5::text[], $6::timestamptz[])
          ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            rating = EXCLUDED.rating,
            is_open = EXCLUDED.is_open,
            address = EXCLUDED.address,
            updated_at = EXCLUDED.updated_at
          `,
          [
            restIds,
            state.restaurants.map((r) => r.name),
            state.restaurants.map((r) => r.rating),
            state.restaurants.map((r) => r.isOpen),
            state.restaurants.map((r) => r.address),
            state.restaurants.map(() => new Date().toISOString()),
          ],
        );
        await client.query('DELETE FROM tl_restaurants WHERE NOT (id = ANY($1::text[]))', [restIds]);
      }

      const riderIds = state.riders.map((r) => r.id);
      if (riderIds.length > 0) {
        await client.query(
          `
          INSERT INTO tl_riders (id, name, availability, vehicle_type, lat, lng, active_order_count, updated_at)
          SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::double precision[], $6::double precision[], $7::int[], $8::timestamptz[])
          ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            availability = EXCLUDED.availability,
            vehicle_type = EXCLUDED.vehicle_type,
            lat = EXCLUDED.lat,
            lng = EXCLUDED.lng,
            active_order_count = EXCLUDED.active_order_count,
            updated_at = EXCLUDED.updated_at
          `,
          [
            riderIds,
            state.riders.map((r) => r.name),
            state.riders.map((r) => r.availability),
            state.riders.map((r) => r.vehicleType),
            state.riders.map((r) => r.location.lat),
            state.riders.map((r) => r.location.lng),
            state.riders.map((r) => r.activeOrderIds.length),
            state.riders.map((r) => r.lastLocationAt || new Date().toISOString()),
          ],
        );
        await client.query('DELETE FROM tl_riders WHERE NOT (id = ANY($1::text[]))', [riderIds]);
      }

      const orderIds = state.orders.map((o) => o.id);
      if (orderIds.length > 0) {
        await client.query(
          `
          INSERT INTO tl_orders (id, customer_id, restaurant_id, restaurant_name, status, payment_status, total, assigned_rider_id, placed_at, updated_at)
          SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::numeric[], $8::text[], $9::timestamptz[], $10::timestamptz[])
          ON CONFLICT (id) DO UPDATE SET
            status = EXCLUDED.status,
            payment_status = EXCLUDED.payment_status,
            total = EXCLUDED.total,
            assigned_rider_id = EXCLUDED.assigned_rider_id,
            updated_at = EXCLUDED.updated_at
          `,
          [
            orderIds,
            state.orders.map((o) => o.customerId),
            state.orders.map((o) => o.restaurantId),
            state.orders.map((o) => o.restaurantName),
            state.orders.map((o) => o.status),
            state.orders.map((o) => o.paymentStatus),
            state.orders.map((o) => o.total),
            state.orders.map((o) => o.assignedRiderId ?? null),
            state.orders.map((o) => o.placedAt),
            state.orders.map((o) => o.updatedAt),
          ],
        );
        await client.query('DELETE FROM tl_orders WHERE NOT (id = ANY($1::text[]))', [orderIds]);
      } else {
        await client.query('DELETE FROM tl_orders');
      }

      await client.query('COMMIT');
      this.status = 'connected';
      this.lastSavedAt = new Date().toISOString();
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      this.status = 'error';
      const code = (err as { code?: string })?.code ?? 'SAVE_FAILED';
      console.warn(`Postgres: snapshot sync failed (${code}).`);
    } finally {
      client.release();
    }
  }

  async flush(): Promise<void> {
    await this.writeQueue.catch(() => {});
  }

  async close(): Promise<void> {
    await this.flush();
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
    }
    this.status = 'disabled';
  }
}

export const postgresAdapter = new PostgresAdapter();
