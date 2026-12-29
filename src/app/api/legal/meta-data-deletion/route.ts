import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createSupabaseAdminClient } from '@/lib/db/supabase-server';
import { getEnv } from '@/lib/env';
import { parseAndVerifyMetaSignedRequest } from '@/lib/social/meta-signed-request';

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const env = getEnv();
    const appSecret = env.META_APP_SECRET?.trim() || env.THREADS_APP_SECRET?.trim();
    if (!appSecret) {
      return NextResponse.json(
        { error: 'META_APP_SECRET belum dikonfigurasi di server.' },
        { status: 503 },
      );
    }

    const contentType = req.headers.get('content-type') || '';
    let signedRequest = '';
    if (contentType.includes('application/json')) {
      const json = (await req.json().catch(() => ({}))) as {
        signed_request?: unknown;
      };
      signedRequest =
        typeof json.signed_request === 'string' ? json.signed_request : '';
    } else {
      const formText = await req.text();
      const params = new URLSearchParams(formText);
      signedRequest = params.get('signed_request') || '';
    }

    const payload = parseAndVerifyMetaSignedRequest(signedRequest, appSecret);
    if (!payload) {
      return NextResponse.json(
        { error: 'Invalid signed_request signature.' },
        { status: 403 },
      );
    }

    const confirmationCode = createHash('sha256')
      .update(`${payload.user_id || 'unknown'}:${Date.now()}`)
      .digest('hex')
      .slice(0, 16)
      .toUpperCase();

    if (payload.user_id) {
      try {
        const admin = createSupabaseAdminClient(env);
        await admin
          .from('social_connections')
          .delete()
          .in('platform', ['instagram', 'facebook', 'threads'])
          .eq('platform_user_id', payload.user_id);
      } catch {
        // Keep Meta callback resilient if migration 0003 isn't applied yet
      }
    }

    const statusUrl = new URL('/legal/data-deletion', env.NEXT_PUBLIC_APP_URL);
    statusUrl.searchParams.set('code', confirmationCode);

    return NextResponse.json(
      {
        url: statusUrl.toString(),
        confirmation_code: confirmationCode,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { error: 'Data deletion callback error.' },
      { status: 500 },
    );
  }
}
