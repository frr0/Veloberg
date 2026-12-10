import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { purgeLegacyStreamCache } from '../localWorkouts';
import type { Database } from '../../types/database';

// Free any legacy 1 Hz stream entries that could have filled localStorage and
// prevented Supabase Auth from writing sessions or OAuth PKCE verifiers.
purgeLegacyStreamCache();

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

/** True when the app is configured to use Supabase Auth + PostgreSQL. */
export const isSupabaseConfigured = Boolean(supabaseUrl) && Boolean(supabaseAnonKey);

export const supabase: SupabaseClient<Database> | null = isSupabaseConfigured
  ? createClient<Database>(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        // PKCE: OAuth returns a one-time `?code=` instead of tokens in the URL.
        // The phone app needs it to finish Google sign-in from its return link.
        flowType: 'pkce',
      },
    })
  : null;
