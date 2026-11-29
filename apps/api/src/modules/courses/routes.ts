import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../auth/schemas.js';
import { coursesService } from './service.js';
import { courseDto, createCourseBody, listCoursesQuery, patchCourseBody } from './schemas.js';

const idParam = z.object({ id: z.string().uuid() });

const courseRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = coursesService(app);
  const T = ['courses'];
  const write = app.requireUser(['admin', 'manager']);

  app.get('/courses', { preHandler: app.requireAuth, schema: { tags: T, querystring: listCoursesQuery, response: { 200: z.array(courseDto) } } },
    async (req) => svc.list(req.query.includeInactive));
  app.get('/courses/:id', { preHandler: app.requireAuth, schema: { tags: T, params: idParam, response: { 200: courseDto } } }, async (req) => svc.get(req.params.id));

  app.post('/courses', { preHandler: write, schema: { tags: T, body: createCourseBody, response: { 201: courseDto } } }, async (req, reply) => {
    reply.status(201);
    return svc.create(req.body, req);
  });
  app.patch('/courses/:id', { preHandler: write, schema: { tags: T, params: idParam, body: patchCourseBody, response: { 200: courseDto } } },
    async (req) => svc.patch(req.params.id, req.body, req));
  app.delete('/courses/:id', { preHandler: write, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    await svc.remove(req.params.id, req);
    return { ok: true as const };
  });
};
export default courseRoutes;
