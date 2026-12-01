import { cookies } from 'next/headers';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnv, type AppEnv } from '@/lib/env';

/**
 * Creates a stateless service-role Supabase client for privileged server operations.
 */
export function createSupabaseAdminClient(env: AppEnv = getEnv()): SupabaseClient {
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Creates a stateless anon-key Supabase client for user credential verification.
 */
export function createSupabaseAnonClient(env: AppEnv = getEnv()): SupabaseClient {
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Creates a Next.js App Router cookie-backed Supabase SSR client using async `cookies()`.
 */
export async function createSupabaseServerClient(
  env: AppEnv = getEnv(),
): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(
          cookiesToSet: Array<{
            name: string;
            value: string;
            options: CookieOptions;
          }>,
        ) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Server Components cannot mutate response cookies directly.
          }
        },
      },
    },
  );
}
