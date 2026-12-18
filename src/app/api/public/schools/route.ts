import { json, errorResponse } from '@/server/http';
import { listPublicSchools } from '@/server/services/schools';

export async function GET(): Promise<Response> {
  try {
    const schools = await listPublicSchools();
    return json({ ok: true, schools });
  } catch (error) {
    return errorResponse(error);
  }
}
