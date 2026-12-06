import { z } from 'zod';
import { requireActor } from '@/server/auth/guards';
import { forbidden, notFound } from '@/server/errors';
import { errorResponse, json } from '@/server/http';
import { getMyCourse } from '@/server/services/catalog';
import { listMaterials } from '@/server/services/materials';

const querySchema = z.object({
  courseId: z.string().uuid('Choose a valid course.'),
  q: z.string().trim().max(120).optional(),
  fileType: z.enum(['all', 'pdf', 'pptx', 'ppt', 'docx', 'xlsx']).optional().default('all'),
});

const FILE_TYPE_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/**
 * List approved materials in an authorized course for the AI Study Hub selector.
 * Never returns pending, rejected, or cross-course materials, and never exposes
 * private storage paths.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const parsed = querySchema.parse(Object.fromEntries(url.searchParams.entries()));

    const course = await getMyCourse(actor, parsed.courseId);
    if (!course) throw notFound('That course is not available to your account.');
    if (course.status !== 'active') throw forbidden('This course is archived.');

    const page = await listMaterials(actor, {
      courseId: course.id,
      status: 'approved',
      q: parsed.q || undefined,
      fileType: parsed.fileType !== 'all' ? FILE_TYPE_MIME[parsed.fileType] : undefined,
      page: 1,
      pageSize: 50,
    });

    const materials = page.items.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description,
      courseId: item.courseId,
      courseName: item.courseName,
      courseCode: item.courseCode,
      originalFilename: item.originalFilename,
      fileType: item.fileType,
      fileSize: item.fileSize,
      topic: item.topic,
      createdAt: item.createdAt,
      approvedAt: item.approvedAt,
    }));

    return json({ ok: true, materials, total: page.total });
  } catch (error) {
    return errorResponse(error);
  }
}
