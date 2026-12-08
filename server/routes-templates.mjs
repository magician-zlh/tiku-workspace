import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

function fail(reply, code, message) {
  return reply.code(code).send({ error: message });
}

export function registerTemplateRoutes(app, { appRoot, requireUser }) {
  const auth = requireUser;

  async function sendFile(reply, filename, contentType, downloadName) {
    const full = path.join(appRoot, 'templates', filename);
    try {
      await fsp.access(full);
      const stat = await fsp.stat(full);
      reply.header('Content-Type', contentType);
      reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);
      reply.header('Content-Length', String(stat.size));
      return reply.send(fs.createReadStream(full));
    } catch {
      return fail(reply, 404, '模板文件不存在');
    }
  }

  app.get('/api/templates/package', { preHandler: auth }, async (request, reply) =>
    sendFile(reply, '模板.zip', 'application/zip', '模板.zip'),
  );

  app.get('/api/templates/schema', { preHandler: auth }, async (request, reply) =>
    sendFile(reply, 'Schema-v2.md', 'text/markdown; charset=utf-8', 'Schema-v2.md'),
  );
}
