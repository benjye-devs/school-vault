import { z } from 'zod';
import { registerStudent } from '@/server/services/auth';
import { clientIp, errorResponse, json, parseBody } from '@/server/http';
import { RATE_LIMITS, rateLimit } from '@/server/rate-limit';

const schema = z.object({
  indexNumber: z.string().min(1, 'Enter your index number.'),
  password: z.string().min(1, 'Choose a password.'),
  confirmPassword: z.string().min(1, 'Confirm your password.'),
  displayName: z.string().min(2, 'Enter your full name.').max(120),
  email: z.string().min(1, 'Enter your e-mail address.').max(254),
  programme: z.string().max(120).optional().nullable(),
  level: z.string().max(40).optional().nullable(),
  schoolId: z.string().uuid().optional().nullable(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const ip = clientIp(request);
    const limit = await rateLimit(`register:${ip ?? 'unknown'}`, RATE_LIMITS.register.limit, RATE_LIMITS.register.windowSeconds);
    if (!limit.allowed) {
      return json(
        { ok: false, error: 'Too many attempts. Please try again later.' },
        { status: 429 },
      );
    }

    const body = await parseBody(request, schema);
    const account = await registerStudent({
      indexNumber: body.indexNumber,
      password: body.password,
      confirmPassword: body.confirmPassword,
      displayName: body.displayName,
      email: body.email,
      programme: body.programme ?? null,
      level: body.level ?? null,
      schoolId: body.schoolId ?? null,
      ip,
    });

    const autoApproved = account.registrationStatus === 'approved';

    return json(
      {
        ok: true,
        registrationStatus: account.registrationStatus,
        message: autoApproved
          ? 'Your account is ready.'
          : 'Your account has been created. An administrator must approve it and assign your courses before you can use the library.',
      },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
