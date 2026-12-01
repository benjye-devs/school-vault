import { NextResponse } from 'next/server';
import { requireActor } from '@/server/auth/guards';
import { getPersonalTimetable } from '@/server/services/student-timetables';

export async function GET() {
  const actor = await requireActor();
  const data = await getPersonalTimetable(actor);
  return NextResponse.json({ ok: true, ...data });
}