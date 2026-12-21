import { z } from 'zod';
import {
  createAttendanceSession,
  listAttendanceSessions,
} from '@/server/services/attendance';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const querySchema = z.object({
  courseId: z.string().optional(),
  status: z.enum(['draft', 'finalized']).optional(),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const parsed = querySchema.parse(Object.fromEntries(url.searchParams));
    const sessions = await listAttendanceSessions(actor, {
      courseId: parsed.courseId,
      status: parsed.status,
    });
    return json({ ok: true, sessions });
  } catch (error) {
    return errorResponse(error);
  }
}

const createSchema = z.object({
  courseId: z.string().min(1, 'Please select a course.'),
  sessionDate: z
    .string()
    .min(1, 'Please select a date.')
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.'),
  startTime: z
    .string()
    .min(1, 'Please provide a start time.')
    .regex(/^\d{1,2}:\d{2}(:\d{2})?$/, 'Time must be HH:mm.'),
  endTime: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/, 'Time must be HH:mm.').optional().nullable(),
  topic: z.string().max(300, 'Topic must be 300 characters or fewer.').optional().nullable(),
  programme: z.string().max(160).optional().nullable(),
  level: z.string().max(60).optional().nullable(),
  allowDuplicate: z.boolean().optional(),
  // A confirmed classroom fix from the representative. The permitted radius
  // is always set server-side to the fixed 50m default.
  location: z.object({
    latitude: z.number().finite(),
    longitude: z.number().finite(),
    accuracyMeters: z.number().finite(),
  }).optional().nullable(),
  codeCheckIn: z.object({
    durationMinutes: z.union([
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(30),
    ]),
    lateMinutes: z.union([
      z.literal(0),
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(30),
    ]),
  }).optional(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, createSchema);
    const session = await createAttendanceSession(actor, body);
    return json({ ok: true, session }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
