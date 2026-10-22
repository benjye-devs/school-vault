import { destroySession, readSessionToken } from '@/server/auth/session';
import { env } from '@/lib/env';
import { errorResponse, json } from '@/server/http';

export async function POST(): Promise<Response> {
  try {
    const token = await readSessionToken();
    if (token) {
      await destroySession(token);
    }

    const response = json({ ok: true });
    response.cookies.set(env.sessionCookieName, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.isProduction,
      path: '/',
      maxAge: 0,
    });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
