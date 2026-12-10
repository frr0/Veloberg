import { asJson, requireSupabase } from './shared';

/**
 * Saves the rider settings kept in the account (`profiles.rider_settings`),
 * e.g. the bike weight. The whole object is written: pass the current one with
 * the change merged in.
 */
export async function saveRiderSettings(userId: string, riderSettings: Record<string, unknown>): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from('profiles').upsert({ id: userId, rider_settings: asJson(riderSettings) });
  if (error) throw new Error(error.message);
}

export async function saveUserUnits(userId: string, useImperial: boolean): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.from('profiles').upsert({ id: userId, use_imperial: useImperial });
  if (error) console.warn('Failed saving unit preference:', error.message);
}
