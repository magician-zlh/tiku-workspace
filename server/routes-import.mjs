import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_FILES,
  analyzeImportJob,
  cleanupImportJobs,
  commitImportJob,
  discardImportJob,
} from './importer.mjs';
import { ensureSvgIntrinsicSize } from './svg.mjs';

function safeRelPath(value) {
  const raw = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = raw.split('/').filter((part) => part && part !== '.');
  if (!parts.length) return '';
  if (parts.some((part) => part === '..' || part.includes('\u0000'))) throw new Error('文件路径不合法');
  return parts.join('/');
}

function safeJoin(root, rel) {
  const full = path.resolve(root, safeRelPath(rel));
  const resolvedRoot = path.resolve(root);
  if (full !== resolvedRoot && !full.startsWith(`${resolvedRoot}${path.sep}`)) throw new Error('文件路径不合法');
  return full;
}

function safeName(value, fallback = 'file') {
  return (
    String(value || '')
      .normalize('NFKC')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 180) || fallback
  );
}

function fail(reply, code, message) {
  return reply.code(code).send({ error: message });
}


const IMAGE_TYPES = {
  png: { mime: 'image/png', ext: '.png' },
  jpg: { mime: 'image/jpeg', ext: '.jpg' },
  gif: { mime: 'image/gif', ext: '.gif' },
  webp: { mime: 'image/webp', ext: '.webp' },
  bmp: { mime: 'image/bmp', ext: '.bmp' },
  svg: { mime: 'image/svg+xml', ext: '.svg' },
};

function detectImage(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') return IMAGE_TYPES.png;
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return IMAGE_TYPES.jpg;
  if (buffer.toString('ascii', 0, 4) === 'GIF8') return IMAGE_TYPES.gif;
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return IMAGE_TYPES.webp;
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return IMAGE_TYPES.bmp;
  const head = buffer.toString('utf8', 0, Math.min(buffer.length, 4096)).replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(head)) return IMAGE_TYPES.svg;
  return null;
}

function sanitizeSvg(text) {
  return String(text)
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(?:href|xlink:href)\s*=\s*("[^"]*"|'[^']*')/gi, (match, value) =>
      /javascript:|^\s*["']https?:/i.test(value) ? '' : match,
    )
    .replace(/javascript:/gi, '');
}

function imageUrl(bankId, filename) {
  return `/api/assets/${encodeURIComponent(bankId)}/${encodeURIComponent(filename)}`;
}

async function removeJob(dataDir, jobId) {
  if (!jobId) return;
  await fsp.rm(path.join(dataDir, 'imports', jobId), { recursive: true, force: true }).catch(() => undefined);
}

export function registerImportRoutes(app, { db, requireUser, dataDir, assetsDir }) {
  const auth = requireUser(db);
  void cleanupImportJobs(dataDir).catch(() => undefined);

  app.post('/api/import/analyze', { preHandler: auth }, async (request, reply) => {
    const jobId = crypto.randomUUID();
    const jobDir = path.join(dataDir, 'imports', jobId);
    let targetBankId = '';
    let relPaths = [];
    let uploadedCount = 0;
    let uploadedBytes = 0;
    try {
      await fsp.mkdir(jobDir, { recursive: true });
      const filePaths = [];
      for await (const part of request.parts()) {
        if (part.type === 'field') {
          if (part.fieldname === 'targetBankId') targetBankId = String(part.value || '').trim();
          if (part.fieldname === 'relPaths') {
            try {
              const parsed = JSON.parse(String(part.value || '[]'));
              if (Array.isArray(parsed)) relPaths = parsed.map((item) => String(item || ''));
            } catch {
              relPaths = [];
            }
          }
          continue;
        }
        if (part.fieldname !== 'files') {
          part.file.resume();
          continue;
        }
        uploadedCount += 1;
        if (uploadedCount > MAX_IMPORT_FILES) throw new Error('一次最多导入 2000 个文件');
        const fallback = safeName(part.filename || `file-${uploadedCount}`);
        const rel = safeRelPath(relPaths[uploadedCount - 1] || fallback) || fallback;
        const destination = safeJoin(jobDir, rel);
        await fsp.mkdir(path.dirname(destination), { recursive: true });
        await pipeline(part.file, fs.createWriteStream(destination));
        if (part.file.truncated) throw new Error(`${rel} 超过单个文件大小限制`);
        const stat = await fsp.stat(destination);
        uploadedBytes += stat.size;
        if (uploadedBytes > MAX_IMPORT_BYTES) throw new Error('本次导入文件总大小超过 260MB');
        filePaths.push(rel);
      }
      if (!uploadedCount) throw new Error('请先选择题库文件或文件夹');
      if (targetBankId) {
        const bank = db.prepare('SELECT id FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(targetBankId, request.user.id);
        if (!bank) throw new Error('要追加的题库不存在');
      }
      const preview = await analyzeImportJob({
        dataDir,
        jobDir,
        userId: request.user.id,
        targetBankId,
        db,
      });
      return { ...preview, fileCount: uploadedCount, files: filePaths.slice(0, 20) };
    } catch (error) {
      await removeJob(dataDir, jobId);
      return fail(reply, 400, error.message || '无法读取题库文件');
    }
  });

  app.post('/api/import/:jobId/commit', { preHandler: auth }, async (request, reply) => {
    try {
      const summary = await commitImportJob({
        dataDir,
        assetsDir,
        db,
        userId: request.user.id,
        jobId: request.params.jobId,
        overrides: request.body?.groups,
      });
      return { ok: true, ...summary };
    } catch (error) {
      return fail(reply, 400, error.message || '导入失败');
    }
  });

  app.delete('/api/import/:jobId', { preHandler: auth }, async (request) => {
    await discardImportJob(dataDir, request.params.jobId, request.user.id);
    return { ok: true };
  });

  app.post('/api/banks/:id/assets', { preHandler: auth }, async (request, reply) => {
    const bank = db.prepare('SELECT id FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(request.params.id, request.user.id);
    if (!bank) return fail(reply, 404, '题库不存在');
    const uploaded = [];
    let total = 0;
    try {
      for await (const part of request.parts()) {
        if (part.type !== 'file' || part.fieldname !== 'files') {
          if (part.type === 'file') part.file.resume();
          continue;
        }
        if (uploaded.length >= 20) throw new Error('一次最多上传 20 张图片');
        const chunks = [];
        let size = 0;
        for await (const chunk of part.file) {
          size += chunk.length;
          total += chunk.length;
          if (size > 10 * 1024 * 1024) throw new Error(`${part.filename || '图片'} 超过 10MB`);
          if (total > 60 * 1024 * 1024) throw new Error('本次上传图片总大小超过 60MB');
          chunks.push(chunk);
        }
        const buffer = Buffer.concat(chunks);
        const type = detectImage(buffer);
        if (!type) throw new Error(`${part.filename || '文件'} 不是支持的图片格式`);
        let data = buffer;
        if (type === IMAGE_TYPES.svg) data = Buffer.from(sanitizeSvg(buffer.toString('utf8')), 'utf8');
        const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 12);
        const base = safeName(path.basename(part.filename || 'image', path.extname(part.filename || '')), 'image').replace(/\.[^.]+$/, '');
        const filename = `${hash}-${base}${type.ext}`;
        const relativePath = `${bank.id}/${filename}`;
        const targetDir = path.join(assetsDir, bank.id);
        const target = path.join(targetDir, filename);
        await fsp.mkdir(targetDir, { recursive: true });
        if (!fs.existsSync(target)) await fsp.writeFile(target, data);
        let row = db.prepare('SELECT * FROM assets WHERE bank_id = ? AND path = ? LIMIT 1').get(bank.id, relativePath);
        if (!row) {
          const now = new Date().toISOString();
          const id = crypto.randomUUID();
          db.prepare(`
            INSERT INTO assets (id, user_id, bank_id, filename, mime, path, size, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(id, request.user.id, bank.id, filename, type.mime, relativePath, data.length, now);
          row = db.prepare('SELECT * FROM assets WHERE id = ?').get(id);
        }
        uploaded.push({
          url: imageUrl(bank.id, filename),
          name: String(part.filename || filename),
          filename,
          mime: type.mime,
          size: data.length,
        });
      }
      if (!uploaded.length) throw new Error('请选择要上传的图片');
      return { assets: uploaded };
    } catch (error) {
      return fail(reply, 400, error.message || '上传图片失败');
    }
  });

  app.get('/api/assets/:bankId/:filename', { preHandler: auth }, async (request, reply) => {
    const bankId = String(request.params.bankId || '');
    const filename = path.basename(String(request.params.filename || ''));
    if (!bankId || !filename || filename !== String(request.params.filename || '')) {
      return fail(reply, 404, '图片不存在');
    }
    const bank = db.prepare('SELECT id FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(bankId, request.user.id);
    if (!bank) return fail(reply, 404, '图片不存在');
    const row = db.prepare('SELECT * FROM assets WHERE bank_id = ? AND filename = ? AND user_id = ?').get(bankId, filename, request.user.id);
    if (!row) return fail(reply, 404, '图片不存在');
    const full = path.resolve(assetsDir, row.path);
    const root = path.resolve(assetsDir);
    if (!full.startsWith(`${root}${path.sep}`)) return fail(reply, 404, '图片不存在');
    try {
      await fsp.access(full);
    } catch {
      return fail(reply, 404, '图片文件缺失');
    }
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    reply.header('X-Content-Type-Options', 'nosniff');
    const isSvg = String(row.mime).includes('svg');
    if (isSvg) {
      reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    }
    reply.type(row.mime || 'application/octet-stream');
    if (!isSvg) return reply.send(fs.createReadStream(full));
    try {
      const svg = await fsp.readFile(full, 'utf8');
      return reply.send(ensureSvgIntrinsicSize(svg));
    } catch {
      return fail(reply, 404, '图片文件缺失');
    }
  });
}
