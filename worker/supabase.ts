/**
 * Minimal Supabase access for the Worker.
 *
 * Uses the service role key, which bypasses RLS, so every query here must
 * filter by the user id it was given. Never forward these responses to the
 * browser as they are.
 *
 * OAuth tokens are encrypted before they are written and decrypted after they
 * are read (see crypto.ts): callers only ever handle plaintext tokens, the
 * database only ever stores ciphertext.
 */
import { decryptToken, encryptToken, isEncrypted } from './crypto';
import type { ConfiguredEnv } from './env';
import { isPlausibleJwt, verifySupabaseJwt } from './jwt';

export interface StravaConnection {
  user_id: string;
  external_athlete_id: string | null;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
  scope?: string | null;
  last_synced_at?: string | null;
  /** Every activity older than the sync window has been imported. */
  history_complete?: boolean | null;
  /** When the Strava profile (weight, FTP) was last read. */
  profile_synced_at?: string | null;
}

const TOKEN_FIELDS = ['access_token', 'refresh_token'] as const;
const CONNECTION_COLUMNS =
  'user_id,external_athlete_id,access_token,refresh_token,token_expires_at,scope,last_synced_at,' +
  'history_complete,profile_synced_at';

export class SupabaseAdmin {
  constructor(private readonly env: ConfiguredEnv) {}

  /** Returns a copy of `fields` with token values encrypted for `userId`. */
  private async encryptTokens(
    userId: string,
    fields: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const out = { ...fields };
    for (const name of TOKEN_FIELDS) {
      const value = out[name];
      if (typeof value === 'string' && value) {
        out[name] = await encryptToken(value, this.env.STRAVA_TOKEN_KEY, userId);
      }
    }
    return out;
  }

  /** Decrypts a stored row; legacy plaintext tokens are re-encrypted in place. */
  private async decryptConnection(row: StravaConnection | undefined): Promise<StravaConnection | null> {
    if (!row) return null;
    const conn = { ...row };
    let legacy = false;
    for (const name of TOKEN_FIELDS) {
      const value = conn[name];
      if (!value) continue;
      if (!isEncrypted(value)) legacy = true;
      conn[name] = await decryptToken(value, this.env.STRAVA_TOKEN_KEY, conn.user_id);
    }
    if (legacy) {
      await this.patchStravaConnection(conn.user_id, {
        access_token: conn.access_token,
        refresh_token: conn.refresh_token,
      }).catch(() => undefined);
    }
    return conn;
  }

  private headers(extra: HeadersInit = {}): HeadersInit {
    return {
      'Content-Type': 'application/json',
      apikey: this.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${this.env.SUPABASE_SERVICE_ROLE_KEY}`,
      ...extra,
    };
  }

  private async rest(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${path}`, {
      ...init,
      headers: this.headers(init.headers),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Supabase ${init.method || 'GET'} ${path.split('?')[0]} failed (${res.status}) ${detail}`);
    }
    return res;
  }

  /**
   * Like userIdFromJwt, but checks the signature here when it can, without a
   * request to Supabase Auth. A token stays accepted until it expires even after
   * sign-out, so use it only for reading the user's own data.
   */
  async userIdFromJwtForRead(jwt: string): Promise<string | null> {
    const local = await verifySupabaseJwt(jwt, this.env.SUPABASE_URL);
    return local === undefined ? this.userIdFromJwt(jwt) : local;
  }

  /** Verifies a Supabase session JWT with Supabase Auth and returns the user id, or null. */
  async userIdFromJwt(jwt: string): Promise<string | null> {
    // A token that cannot be valid is refused here, without a request to Supabase Auth.
    if (!isPlausibleJwt(jwt)) return null;
    const res = await fetch(`${this.env.SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${jwt}`, apikey: this.env.SUPABASE_SERVICE_ROLE_KEY },
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id?: string };
    return user.id || null;
  }

  /** Deletes the Auth user; every table cascades from it. */
  async deleteUser(userId: string): Promise<void> {
    const res = await fetch(`${this.env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Supabase user deletion failed (${res.status})`);
  }

  async getStravaConnection(userId: string): Promise<StravaConnection | null> {
    const res = await this.rest(
      `provider_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.strava` +
        `&select=${CONNECTION_COLUMNS}`
    );
    const rows = (await res.json()) as StravaConnection[];
    return this.decryptConnection(rows[0]);
  }

  async getStravaConnectionByAthlete(athleteId: string): Promise<StravaConnection | null> {
    const res = await this.rest(
      `provider_connections?external_athlete_id=eq.${encodeURIComponent(athleteId)}&provider=eq.strava` +
        `&select=${CONNECTION_COLUMNS}`
    );
    const rows = (await res.json()) as StravaConnection[];
    return this.decryptConnection(rows[0]);
  }

  /** The user id a Strava athlete is linked to, or null. Does not touch the tokens. */
  async stravaAthleteOwner(athleteId: string): Promise<string | null> {
    const res = await this.rest(
      `provider_connections?external_athlete_id=eq.${encodeURIComponent(athleteId)}&provider=eq.strava` +
        `&select=user_id&limit=1`
    );
    const rows = (await res.json()) as Array<{ user_id: string }>;
    return rows[0]?.user_id ?? null;
  }

  async upsertStravaConnection(row: Record<string, unknown> & { user_id: string }): Promise<void> {
    const body = await this.encryptTokens(row.user_id, { ...row, provider: 'strava' });
    await this.rest('provider_connections?on_conflict=user_id,provider', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(body),
    });
  }

  async patchStravaConnection(userId: string, patch: Record<string, unknown>): Promise<void> {
    const body = await this.encryptTokens(userId, patch);
    await this.rest(
      `provider_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.strava`,
      { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(body) }
    );
  }

  /** The Garmin Connect connection; `api_key` as stored (always encrypted). */
  async getGarminConnection(userId: string): Promise<{ api_key: string | null; status: string } | null> {
    const res = await this.rest(
      `provider_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.garmin&select=api_key,status&limit=1`
    );
    const rows = (await res.json()) as Array<{ api_key: string | null; status: string }>;
    return rows[0] ?? null;
  }

  /** Writes the Garmin Connect connection. The caller encrypts `api_key`. */
  async upsertGarminConnection(row: Record<string, unknown> & { user_id: string }): Promise<void> {
    await this.rest('provider_connections?on_conflict=user_id,provider', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ ...row, provider: 'garmin' }),
    });
  }

  /** Patches the Garmin Connect connection; with `onlyIfKey`, only while it still holds that stored key. */
  async patchGarminConnection(userId: string, patch: Record<string, unknown>, onlyIfKey?: string): Promise<void> {
    const keyFilter = onlyIfKey === undefined ? '' : `&api_key=eq.${encodeURIComponent(onlyIfKey)}`;
    await this.rest(
      `provider_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.garmin${keyFilter}`,
      { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) }
    );
  }

  /** The Intervals.icu connection; `api_key` as stored (encrypted, or plain text from old versions). */
  async getIntervalsConnection(
    userId: string
  ): Promise<{ api_key: string | null; access_token: string | null; status: string } | null> {
    const res = await this.rest(
      `provider_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.intervals&select=api_key,access_token,status&limit=1`
    );
    const rows = (await res.json()) as Array<{ api_key: string | null; access_token: string | null; status: string }>;
    return rows[0] ?? null;
  }

  /** Writes the Intervals.icu connection. The caller encrypts `api_key` and `access_token`. */
  async upsertIntervalsConnection(row: Record<string, unknown> & { user_id: string }): Promise<void> {
    await this.rest('provider_connections?on_conflict=user_id,provider', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ ...row, provider: 'intervals' }),
    });
  }

  async patchIntervalsConnection(userId: string, patch: Record<string, unknown>): Promise<void> {
    await this.rest(
      `provider_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.intervals`,
      { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) }
    );
  }

  async activityExists(userId: string, provider: string, externalId: string): Promise<boolean> {
    const res = await this.rest(
      `activities?user_id=eq.${encodeURIComponent(userId)}&provider=eq.${encodeURIComponent(provider)}` +
        `&external_id=eq.${encodeURIComponent(externalId)}&select=id&limit=1`
    );
    return ((await res.json()) as unknown[]).length > 0;
  }

  async upsertActivities(rows: Record<string, unknown>[]): Promise<void> {
    if (rows.length === 0) return;
    await this.rest('activities?on_conflict=user_id,provider,external_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    });
  }

  /** External ids of the user's Strava activities that started on or after `sinceIso`. */
  async listStravaActivityIdsSince(userId: string, sinceIso: string): Promise<string[]> {
    const res = await this.rest(
      `activities?user_id=eq.${encodeURIComponent(userId)}&provider=eq.strava` +
        `&start_date_local=gte.${encodeURIComponent(sinceIso)}&select=external_id`
    );
    const rows = (await res.json()) as Array<{ external_id: string }>;
    return rows.map((r) => r.external_id);
  }

  /**
   * Up to `limit` Strava API rows of any user last written (fetched from
   * Strava) before `beforeIso`. Rows are written only by the sync and the
   * webhook, so `updated_at` is when Strava last sent them.
   */
  async listStravaActivitiesWrittenBefore(
    beforeIso: string,
    limit: number
  ): Promise<Array<{ id: string; user_id: string; external_id: string }>> {
    const res = await this.rest(
      `activities?provider=eq.strava&updated_at=lt.${encodeURIComponent(beforeIso)}` +
        `&select=id,user_id,external_id&order=id.asc&limit=${limit}`
    );
    return (await res.json()) as Array<{ id: string; user_id: string; external_id: string }>;
  }

  /** Deletes Strava API rows by row id. Returns how many. */
  async deleteStravaActivityRows(ids: string[]): Promise<number> {
    const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (valid.length === 0) return 0;
    const res = await this.rest(`activities?provider=eq.strava&id=in.(${valid.join(',')})&select=id`, {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' },
    });
    return ((await res.json()) as unknown[]).length;
  }

  /** Users with a Strava connection. */
  async listStravaUserIds(): Promise<string[]> {
    const res = await this.rest('provider_connections?provider=eq.strava&select=user_id');
    return ((await res.json()) as Array<{ user_id: string }>).map((r) => r.user_id);
  }

  /** Deletes some (or, without ids, all) of the user's Strava activity rows. Returns how many. */
  async deleteStravaActivities(userId: string, externalIds?: string[]): Promise<number> {
    if (externalIds && externalIds.length === 0) return 0;
    let path = `activities?user_id=eq.${encodeURIComponent(userId)}&provider=eq.strava`;
    if (externalIds) {
      // Strava ids are digits. Anything else is dropped, never trimmed into another id.
      const valid = externalIds.filter((id) => /^[0-9]{1,20}$/.test(id));
      if (valid.length === 0) return 0;
      path += `&external_id=in.(${valid.join(',')})`;
    }
    const res = await this.rest(`${path}&select=id`, {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' },
    });
    const deleted = (await res.json()) as unknown[];
    return deleted.length;
  }

  async deleteStravaConnection(userId: string): Promise<void> {
    await this.rest(
      `provider_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.strava`,
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
    );
  }
}
