import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

function parseJson(value, fallback) {
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function safeSlug(value) {
  return (
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'bank'
  );
}

function rewriteImages(images) {
  if (!Array.isArray(images)) return [];
  return images.map((image) => {
    if (!image || typeof image !== 'object') return image;
    const match = String(image.src || '').match(/^\/api\/assets\/[^/]+\/([^/?#]+)$/);
    if (!match) return image;
    return { ...image, src: `assets/${decodeURIComponent(match[1])}` };
  });
}

function exportQuestion(row, slug) {
  const options = parseJson(row.options_json, []).map((option) => ({
    ...option,
    images: rewriteImages(option.images),
  }));
  return {
    id: row.external_id,
    bank_id: slug,
    type: row.type,
    subtype: row.subtype || null,
    format: row.format,
    chapter: row.chapter,
    section: row.section || null,
    point: row.point || null,
    difficulty: row.difficulty || null,
    source: parseJson(row.source_json, {}),
    tags: parseJson(row.tags_json, []),
    stem: row.stem,
    images: rewriteImages(parseJson(row.images_json, [])),
    options,
    answer: parseJson(row.answer_json, null),
    analysis: row.analysis || '',
    analysis_images: rewriteImages(parseJson(row.analysis_images_json, [])),
    reference_answer: row.reference_answer || null,
    word_limit: row.word_limit == null ? null : Number(row.word_limit),
    rubric: parseJson(row.rubric_json, []),
    dimensions: parseJson(row.dimensions_json, []),
    blanks: parseJson(row.blanks_json, []),
    left: parseJson(row.left_json, []),
    right: parseJson(row.right_json, []),
    items: parseJson(row.items_json, []),
    material_id: row.material_id || null,
    stats: parseJson(row.stats_json, {}),
    flags: parseJson(row.flags_json, []),
  };
}

function exportMaterial(row, slug) {
  return {
    material_id: row.external_id,
    bank_id: slug,
    title: row.title || '',
    text: row.text || '',
    images: rewriteImages(parseJson(row.images_json, [])),
    source: row.source || null,
    tags: parseJson(row.tags_json, []),
  };
}

export function registerExportRoutes(app, { db, requireUser, assetsDir, appRoot }) {
  const auth = requireUser(db);

  app.get('/api/banks/:id/export', { preHandler: auth }, async (request, reply) => {
    const bank = db.prepare('SELECT * FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(request.params.id, request.user.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    const questions = db.prepare('SELECT * FROM questions WHERE bank_id = ? ORDER BY sort_order ASC, created_at ASC').all(bank.id);
    const materials = db.prepare('SELECT * FROM materials WHERE bank_id = ? ORDER BY created_at ASC').all(bank.id);
    const assets = db.prepare('SELECT * FROM assets WHERE bank_id = ? AND user_id = ?').all(bank.id, request.user.id);
    const slug = safeSlug(bank.prefix || bank.id);
    const zip = new JSZip();
    const folder = slug;
    const formats = [...new Set(questions.map((question) => question.format))];
    const manifest = {
      schema_version: '2.0',
      generated_at: new Date().toISOString().slice(0, 10),
      banks: [
        {
          bank_id: slug,
          name: bank.name,
          subject: bank.subject,
          module: bank.module,
          prefix: bank.prefix,
          file: `${folder}/bank.jsonl`,
          materials: materials.length ? `${folder}/materials.jsonl` : null,
          assets: `${folder}/assets`,
          count: questions.length,
          source_total: questions.length,
          formats,
          description: bank.description,
          enabled: true,
        },
      ],
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    zip.file(
      `${folder}/bank.jsonl`,
      questions.map((row) => JSON.stringify(exportQuestion(row, slug))).join('\n') + (questions.length ? '\n' : ''),
    );
    if (materials.length) {
      zip.file(
        `${folder}/materials.jsonl`,
        materials.map((row) => JSON.stringify(exportMaterial(row, slug))).join('\n') + '\n',
      );
    }
    const seen = new Set();
    for (const asset of assets) {
      if (!asset.path || seen.has(asset.filename)) continue;
      seen.add(asset.filename);
      const full = path.resolve(assetsDir, asset.path);
      const root = path.resolve(assetsDir);
      if (!full.startsWith(`${root}${path.sep}`)) continue;
      try {
        const data = await fsp.readFile(full);
        zip.file(`${folder}/assets/${asset.filename}`, data);
      } catch {
        // Missing asset files are skipped; JSON still exports.
      }
    }
    try {
      const schema = await fsp.readFile(path.join(appRoot, 'templates', 'Schema-v2.md'), 'utf8');
      zip.file('Schema-v2.md', schema);
    } catch {
      // Schema is optional in the export.
    }
    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    reply.header('Content-Type', 'application/zip');
    reply.header(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`${bank.name || '题库'}.zip`)}`,
    );
    reply.header('Content-Length', String(buffer.length));
    return reply.send(buffer);
  });
}
