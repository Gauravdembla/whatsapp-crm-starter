import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { courses, enrolments } from '@aoe/db';
import { newId } from '../../lib/ids.js';
import { conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import type { CourseDto } from './schemas.js';

type Row = typeof courses.$inferSelect;

export function coursesService(app: FastifyInstance) {
  const db = app.db;
  const toDto = (r: Row, enrolmentCount: number): CourseDto => ({ id: r.id, name: r.name, code: r.code, active: r.active, enrolmentCount, createdAt: r.createdAt, updatedAt: r.updatedAt });
  const usageOf = async (id: string) => {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(enrolments).where(eq(enrolments.courseId, id));
    return r?.n ?? 0;
  };
  async function getRow(id: string): Promise<Row> {
    const [r] = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
    if (!r) throw notFound('Course');
    return r;
  }
  async function assertNameFree(name: string, exceptId?: string) {
    const [dupe] = await db.select({ id: courses.id }).from(courses).where(sql`lower(${courses.name}) = ${name.toLowerCase()}`).limit(1);
    if (dupe && dupe.id !== exceptId) throw conflict('course_exists', 'A course with this name already exists', { existingId: dupe.id });
  }

  return {
    async list(includeInactive: boolean): Promise<CourseDto[]> {
      const rows = await db.select({ course: courses, n: sql<number>`(select count(*) from ${enrolments} where ${enrolments.courseId} = ${courses.id})::int` })
        .from(courses).where(includeInactive ? undefined : eq(courses.active, true)).orderBy(courses.name);
      return rows.map(r => toDto(r.course, r.n));
    },
    async get(id: string): Promise<CourseDto> { return toDto(await getRow(id), await usageOf(id)); },

    async create(input: { name: string; code?: string | null; active: boolean }, req: FastifyRequest): Promise<CourseDto> {
      await assertNameFree(input.name);
      const [row] = await db.insert(courses).values({ id: newId(), name: input.name, code: input.code ?? null, active: input.active }).returning();
      await audit(db, req, { action: 'course.create', entityType: 'course', entityId: row!.id, changes: { after: { name: row!.name } } });
      return toDto(row!, 0);
    },

    async patch(id: string, input: { name?: string; code?: string | null; active?: boolean }, req: FastifyRequest): Promise<CourseDto> {
      const cur = await getRow(id);
      if (input.name !== undefined) await assertNameFree(input.name, id);
      const [row] = await db.update(courses).set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      }).where(eq(courses.id, id)).returning();
      await audit(db, req, { action: 'course.update', entityType: 'course', entityId: id, changes: { before: { name: cur.name, active: cur.active }, after: input } });
      return toDto(row!, await usageOf(id));
    },

    /** Courses with enrolments cannot be deleted; deactivate them instead. */
    async remove(id: string, req: FastifyRequest) {
      await getRow(id);
      const usage = await usageOf(id);
      if (usage > 0) throw conflict('course_in_use', `Course has ${usage} enrolments; set active=false instead`, { usage });
      await db.delete(courses).where(eq(courses.id, id));
      await audit(db, req, { action: 'course.delete', entityType: 'course', entityId: id });
    },
  };
}
