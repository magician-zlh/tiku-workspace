import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createBackup, listBackups, restoreBackup } from './backup.mjs';

function fail(reply, code, message) {
  return reply.code(code).send({ error: message });
}

export function registerBackupRoutes(app, { db, requireAdmin, dataDir }) {
  const admin = requireAdmin(db);

  app.get('/api/backups', { preHandler: admin }, async () => ({
    backups: await listBackups(dataDir),
    dataDir,
    keep: 7,
    automatic: true,
  }));

  app.post('/api/backups', { preHandler: admin }, async (request, reply) => {
    try {
      const backup = await createBackup({ dataDir, db, reason: 'manual' });
      return { backup };
    } catch (error) {
      return fail(reply, 500, error.message || '创建备份失败');
    }
  });

  app.delete('/api/backups/:name', { preHandler: admin }, async (request, reply) => {
    const name = String(request.params.name || '');
    if (!/^backup-[\w.-]+\.zip$/.test(name) || path.basename(name) !== name) {
      return fail(reply, 404, '备份不存在');
    }
    const full = path.join(dataDir, 'backups', name);
    try {
      await fsp.access(full);
      await fsp.rm(full, { force: true });
      return { ok: true };
    } catch {
      return fail(reply, 404, '备份不存在');
    }
  });

  app.post('/api/backups/:name/restore', { preHandler: admin }, async (request, reply) => {
    const name = String(request.params.name || '');
    if (!/^backup-[\w.-]+\.zip$/.test(name) || path.basename(name) !== name) {
      return fail(reply, 404, '备份不存在');
    }
    try {
      const result = await restoreBackup({ dataDir, db, name });
      return { ok: true, safetyBackup: result.safetyBackup };
    } catch (error) {
      return fail(reply, 400, error.message || '恢复备份失败');
    }
  });

  app.get('/api/backups/:name/download', { preHandler: admin }, async (request, reply) => {
    const name = String(request.params.name || '');
    if (!/^backup-[\w.-]+\.zip$/.test(name) || path.basename(name) !== name) {
      return fail(reply, 404, '备份不存在');
    }
    const full = path.join(dataDir, 'backups', name);
    try {
      await fsp.access(full);
      const stat = await fsp.stat(full);
      reply.header('Content-Type', 'application/zip');
      reply.header('Content-Disposition', `attachment; filename="${name}"`);
      reply.header('Content-Length', String(stat.size));
      return reply.send(fs.createReadStream(full));
    } catch {
      return fail(reply, 404, '备份不存在');
    }
  });
}
