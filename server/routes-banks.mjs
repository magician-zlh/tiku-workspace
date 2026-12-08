import crypto from 'node:crypto';
import { clearBank, hardDeleteBank } from './cleanup.mjs';

const FORMATS = new Set(['single', 'multiple', 'truefalse', 'fill', 'matching', 'sorting', 'subjective']);

function nowIso() {
  return new Date().toISOString();
}

function parseJson(value, fallback) {
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function stringify(value, fallback = null) {
  return JSON.stringify(value == null ? fallback : value);
}

function bankDto(row, formats = []) {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    module: row.module,
    description: row.description,
    prefix: row.prefix,
    accent: row.accent,
    icon: row.icon,
    questionCount: Number(row.question_count || 0),
    formats,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function materialDto(row) {
  return {
    id: row.id,
    externalId: row.external_id,
    bankId: row.bank_id,
    title: row.title,
    text: row.text,
    images: parseJson(row.images_json, []),
    source: row.source,
    tags: parseJson(row.tags_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function questionDto(row) {
  return {
    id: row.id,
    externalId: row.external_id,
    bankId: row.bank_id,
    type: row.type,
    subtype: row.subtype,
    format: row.format,
    chapter: row.chapter,
    section: row.section,
    point: row.point,
    difficulty: row.difficulty,
    source: parseJson(row.source_json, {}),
    tags: parseJson(row.tags_json, []),
    stem: row.stem,
    images: parseJson(row.images_json, []),
    options: parseJson(row.options_json, []),
    answer: parseJson(row.answer_json, null),
    analysis: row.analysis,
    analysisImages: parseJson(row.analysis_images_json, []),
    referenceAnswer: row.reference_answer,
    wordLimit: row.word_limit == null ? null : Number(row.word_limit),
    rubric: parseJson(row.rubric_json, []),
    dimensions: parseJson(row.dimensions_json, []),
    blanks: parseJson(row.blanks_json, []),
    left: parseJson(row.left_json, []),
    right: parseJson(row.right_json, []),
    items: parseJson(row.items_json, []),
    materialId: row.material_id,
    stats: parseJson(row.stats_json, {}),
    flags: parseJson(row.flags_json, []),
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function cleanText(value, max = 20000) {
  return String(value ?? '').slice(0, max);
}

function cleanBankPayload(body, current = {}) {
  const name = cleanText(body.name ?? current.name, 100).trim();
  if (!name) throw new Error('题库名称不能为空');
  return {
    name,
    subject: cleanText(body.subject ?? current.subject, 60).trim(),
    module: cleanText(body.module ?? current.module, 60).trim(),
    description: cleanText(body.description ?? current.description, 500).trim(),
    prefix: cleanText(body.prefix ?? current.prefix, 16).trim() || 'Q',
    accent: /^#[0-9a-f]{6}$/i.test(String((body.accent ?? current.accent) || ''))
      ? String(body.accent ?? current.accent)
      : '#8f3b2c',
    icon: cleanText((body.icon ?? current.icon) || 'book', 40) || 'book',
  };
}

function nextExternalId(db, bank) {
  const rows = db.prepare('SELECT external_id FROM questions WHERE bank_id = ?').all(bank.id);
  let max = 0;
  for (const row of rows) {
    const match = String(row.external_id || '').match(/(\d+)$/);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${bank.prefix || 'Q'}-${String(max + 1).padStart(4, '0')}`;
}

function questionPayload(body, bank, existing = null, db = null) {
  const format = String(body.format ?? existing?.format ?? 'single');
  if (!FORMATS.has(format)) throw new Error('作答形式不正确');
  const stem = cleanText(body.stem ?? existing?.stem, 30000).trim();
  if (!stem) throw new Error('题干不能为空');
  const options = Array.isArray(body.options) ? body.options : existing?.options ?? [];
  const answer = body.answer !== undefined ? body.answer : existing?.answer ?? null;
  if (['single', 'multiple'].includes(format) && !options.length) throw new Error('选择题至少需要一个选项');
  if (format === 'single' && !options.some((item) => item.key === answer)) throw new Error('单选答案必须对应一个选项');
  if (format === 'multiple') {
    const keys = new Set(options.map((item) => item.key));
    const answerList = Array.isArray(answer) ? answer : [];
    if (!answerList.length || answerList.some((key) => !keys.has(key))) throw new Error('多选答案必须对应选项');
  }
  if (format === 'truefalse' && typeof answer !== 'boolean') throw new Error('判断题答案必须为 true 或 false');
  if (format === 'fill') {
    const blanks = Array.isArray(body.blanks) ? body.blanks : existing?.blanks ?? [];
    if (!blanks.length) throw new Error('填空题至少需要一个空');
  }
  return {
    externalId: cleanText(body.externalId ?? existing?.externalId, 80).trim() || nextExternalId(db, bank),
    type: cleanText((body.type ?? existing?.type) || '未分类', 80).trim() || '未分类',
    subtype: body.subtype ?? existing?.subtype ?? null,
    format,
    chapter: cleanText((body.chapter ?? existing?.chapter) || '未分类', 100).trim() || '未分类',
    section: cleanText(body.section ?? existing?.section, 100).trim() || null,
    point: cleanText(body.point ?? existing?.point, 100).trim() || null,
    difficulty: cleanText(body.difficulty ?? existing?.difficulty, 40).trim() || null,
    source: body.source ?? existing?.source ?? {},
    tags: Array.isArray(body.tags)
      ? body.tags.map((item) => cleanText(item, 80)).filter(Boolean).slice(0, 40)
      : existing?.tags ?? [],
    stem,
    images: Array.isArray(body.images) ? body.images : existing?.images ?? [],
    options,
    answer,
    analysis: cleanText(body.analysis ?? existing?.analysis, 30000),
    analysisImages: Array.isArray(body.analysisImages) ? body.analysisImages : existing?.analysisImages ?? [],
    referenceAnswer: body.referenceAnswer ?? existing?.referenceAnswer ?? null,
    wordLimit: Number(body.wordLimit ?? existing?.wordLimit) > 0 ? Number(body.wordLimit ?? existing?.wordLimit) : null,
    rubric: Array.isArray(body.rubric) ? body.rubric : existing?.rubric ?? [],
    dimensions: Array.isArray(body.dimensions) ? body.dimensions : existing?.dimensions ?? [],
    blanks: Array.isArray(body.blanks) ? body.blanks : existing?.blanks ?? [],
    left: Array.isArray(body.left) ? body.left : existing?.left ?? [],
    right: Array.isArray(body.right) ? body.right : existing?.right ?? [],
    items: Array.isArray(body.items) ? body.items : existing?.items ?? [],
    materialId: body.materialId ?? existing?.materialId ?? null,
    stats: body.stats ?? existing?.stats ?? {},
    flags: Array.isArray(body.flags) ? body.flags : existing?.flags ?? [],
  };
}

export function registerBankRoutes(app, { db, requireUser, assetsDir }) {
  const auth = requireUser(db);

  function ownBank(userId, id, includeDeleted = false) {
    return db.prepare(`
      SELECT * FROM banks
      WHERE id = ? AND user_id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
    `).get(id, userId);
  }

  function bankFormats(bankId) {
    return db.prepare('SELECT DISTINCT format FROM questions WHERE bank_id = ? ORDER BY format').all(bankId).map((row) => row.format);
  }

  app.get('/api/banks', { preHandler: auth }, async (request) => {
    const rows = db.prepare(`
      SELECT b.*, COUNT(q.id) AS question_count
      FROM banks b
      LEFT JOIN questions q ON q.bank_id = b.id
      WHERE b.user_id = ? AND b.deleted_at IS NULL
      GROUP BY b.id
      ORDER BY b.sort_order ASC, b.created_at ASC
    `).all(request.user.id);
    return { banks: rows.map((row) => bankDto(row, bankFormats(row.id))) };
  });

  app.post('/api/banks/reorder', { preHandler: auth }, async (request, reply) => {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map((id) => String(id || '')) : [];
    const rows = db.prepare('SELECT id FROM banks WHERE user_id = ? AND deleted_at IS NULL').all(request.user.id);
    const owned = new Set(rows.map((row) => row.id));
    if (
      !ids.length ||
      ids.length !== owned.size ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !owned.has(id))
    ) {
      return reply.code(400).send({ error: '题库顺序数据无效，请刷新后重试' });
    }
    const now = nowIso();
    db.exec('BEGIN IMMEDIATE');
    try {
      ids.forEach((id, index) => {
        db.prepare('UPDATE banks SET sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
          (index + 1) * 10,
          now,
          id,
          request.user.id,
        );
      });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      return reply.code(400).send({ error: '保存题库顺序失败，请稍后重试' });
    }
    return { ok: true };
  });

  app.post('/api/banks', { preHandler: auth }, async (request, reply) => {
    try {
      const payload = cleanBankPayload(request.body || {});
      const id = crypto.randomUUID();
      const now = nowIso();
      db.prepare(`
        INSERT INTO banks (id, user_id, name, subject, module, description, prefix, accent, icon, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        request.user.id,
        payload.name,
        payload.subject,
        payload.module,
        payload.description,
        payload.prefix,
        payload.accent,
        payload.icon,
        Date.now(),
        now,
        now,
      );
      return { bank: bankDto(ownBank(request.user.id, id), []) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return reply.code(409).send({ error: '同名题库已存在' });
      return reply.code(400).send({ error: error.message || '创建题库失败' });
    }
  });

  app.get('/api/banks/:id', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    const questions = db.prepare(`
      SELECT q.*, COALESCE(qs.attempt_count, 0) AS user_attempt_count
      FROM questions q
      LEFT JOIN question_state qs ON qs.question_id = q.id AND qs.user_id = q.user_id
      WHERE q.bank_id = ?
      ORDER BY q.sort_order ASC, q.created_at ASC
    `).all(bank.id);
    const materials = db.prepare('SELECT * FROM materials WHERE bank_id = ? ORDER BY created_at ASC').all(bank.id);
    return {
      bank: bankDto({ ...bank, question_count: questions.length }, bankFormats(bank.id)),
      questions: questions.map((row) => ({
        ...questionDto(row),
        attemptCount: Number(row.user_attempt_count || 0),
      })),
      materials: materials.map(materialDto),
    };
  });

  app.get('/api/banks/:id/overview', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    const chapterRows = db.prepare(`
      SELECT COALESCE(NULLIF(TRIM(q.chapter), ''), '未分类') AS chapter,
        COUNT(*) AS total,
        SUM(CASE WHEN qs.attempt_count > 0 THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN qs.wrong_count > 0 THEN 1 ELSE 0 END) AS wrong,
        COALESCE(SUM(qs.correct_count), 0) AS correct,
        COALESCE(SUM(qs.attempt_count), 0) AS attempts
      FROM questions q
      LEFT JOIN question_state qs ON qs.question_id = q.id AND qs.user_id = q.user_id
      WHERE q.bank_id = ? AND q.user_id = ?
      GROUP BY chapter
      ORDER BY MIN(q.sort_order) ASC, chapter ASC
    `).all(bank.id, request.user.id);
    const chapters = chapterRows.map((row) => {
      const total = Number(row.total || 0);
      const done = Number(row.done || 0);
      const attempts = Number(row.attempts || 0);
      return {
        chapter: row.chapter,
        total,
        done,
        wrong: Number(row.wrong || 0),
        completion: total ? Math.round((done / total) * 100) : 0,
        accuracy: attempts ? Math.round((Number(row.correct || 0) / attempts) * 100) : 0,
      };
    });
    const questionCount = chapters.reduce((sum, chapter) => sum + chapter.total, 0);
    const doneCount = chapters.reduce((sum, chapter) => sum + chapter.done, 0);
    const totalAttempts = chapterRows.reduce((sum, row) => sum + Number(row.attempts || 0), 0);
    const totalCorrect = chapterRows.reduce((sum, row) => sum + Number(row.correct || 0), 0);
    const wrongCount = db.prepare(`
      SELECT COUNT(*) AS count FROM question_state qs
      JOIN questions q ON q.id = qs.question_id
      WHERE q.bank_id = ? AND q.user_id = ? AND qs.wrong_count > 0
    `).get(bank.id, request.user.id)?.count || 0;
    const favoriteCount = db.prepare(`
      SELECT COUNT(*) AS count FROM question_state qs
      JOIN questions q ON q.id = qs.question_id
      WHERE q.bank_id = ? AND q.user_id = ? AND qs.favorite = 1
    `).get(bank.id, request.user.id)?.count || 0;
    const noteCount = db.prepare(`
      SELECT COUNT(*) AS count FROM question_state qs
      JOIN questions q ON q.id = qs.question_id
      WHERE q.bank_id = ? AND q.user_id = ? AND TRIM(qs.note) <> ''
    `).get(bank.id, request.user.id)?.count || 0;
    const recentRows = db.prepare(`
      SELECT id, mode, started_at, finished_at, correct, total, payload_json
      FROM attempts
      WHERE user_id = ? AND bank_id = ?
      ORDER BY finished_at DESC
      LIMIT 5
    `).all(request.user.id, bank.id);
    const recent = recentRows.map((row) => {
      const payload = parseJson(row.payload_json, {});
      const total = Number(row.total || 0);
      return {
        id: row.id,
        mode: row.mode,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        correct: Number(row.correct || 0),
        total,
        accuracy: total ? Math.round((Number(row.correct || 0) / total) * 100) : 0,
        durationSeconds: Number(payload.durationSeconds || 0),
        scope: payload.scope || 'bank',
      };
    });
    const incompleteChapters = chapters
      .filter((chapter) => chapter.total > chapter.done)
      .sort((a, b) => a.completion - b.completion || b.total - a.total);
    const suggestion = incompleteChapters[0] || null;
    return {
      bank: bankDto({ ...bank, question_count: questionCount }, bankFormats(bank.id)),
      summary: {
        questionCount,
        doneCount,
        wrongCount: Number(wrongCount),
        favoriteCount: Number(favoriteCount),
        noteCount: Number(noteCount),
        chapterCount: chapters.length,
        attemptCount: totalAttempts,
        accuracy: totalAttempts ? Math.round((totalCorrect / totalAttempts) * 100) : 0,
        completion: questionCount ? Math.round((doneCount / questionCount) * 100) : 0,
        unanswered: Math.max(0, questionCount - doneCount),
      },
      chapters,
      recent,
      suggestion,
    };
  });

  app.post('/api/banks/:id/reset-progress', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    const ids = db.prepare('SELECT id FROM questions WHERE bank_id = ? AND user_id = ?').all(bank.id, request.user.id).map((row) => row.id);
    const idSet = new Set(ids);
    let clearedSession = false;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(',');
        db.prepare(`
          UPDATE question_state SET attempt_count = 0, correct_count = 0,
            last_correct = NULL, last_answer_json = NULL, last_answered_at = NULL, updated_at = ?
          WHERE user_id = ? AND question_id IN (${placeholders})
        `).run(nowIso(), request.user.id, ...ids);
      }
      db.prepare('DELETE FROM attempts WHERE user_id = ? AND bank_id = ?').run(request.user.id, bank.id);
      const sessionRow = db.prepare('SELECT payload_json FROM quiz_sessions WHERE user_id = ?').get(request.user.id);
      if (sessionRow) {
        const session = parseJson(sessionRow.payload_json, null);
        const touchesBank = session
          && (session.bankId === bank.id
            || (Array.isArray(session.ids) && session.ids.some((id) => idSet.has(id))));
        if (touchesBank) {
          db.prepare('DELETE FROM quiz_sessions WHERE user_id = ?').run(request.user.id);
          clearedSession = true;
        }
      }
      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
      return reply.code(400).send({ error: '重置题库进度失败，请稍后重试' });
    }
    return { ok: true, clearedQuestions: ids.length, clearedSession };
  });

  app.patch('/api/banks/:id', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    try {
      const payload = cleanBankPayload(request.body || {}, bank);
      db.prepare(`
        UPDATE banks SET name = ?, subject = ?, module = ?, description = ?, prefix = ?, accent = ?, icon = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        payload.name,
        payload.subject,
        payload.module,
        payload.description,
        payload.prefix,
        payload.accent,
        payload.icon,
        nowIso(),
        bank.id,
        request.user.id,
      );
      return { bank: bankDto(ownBank(request.user.id, bank.id), bankFormats(bank.id)) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return reply.code(409).send({ error: '同名题库已存在' });
      return reply.code(400).send({ error: error.message || '更新题库失败' });
    }
  });

  app.delete('/api/banks/:id', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    try {
      await hardDeleteBank({
        db,
        assetsDir,
        bankId: bank.id,
        userId: request.user.id,
      });
      return { ok: true };
    } catch {
      return reply.code(400).send({ error: '删除题库失败，请稍后重试' });
    }
  });

  app.post('/api/banks/:id/clear', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    try {
      await clearBank({ db, assetsDir, bankId: bank.id, userId: request.user.id });
      return { ok: true };
    } catch {
      return reply.code(400).send({ error: '清空题库失败，请稍后重试' });
    }
  });

  function selectedBankIds(request) {
    const raw = Array.isArray(request.body?.ids) ? request.body.ids : [];
    return [...new Set(raw.map((id) => String(id || '').trim()).filter(Boolean))];
  }

  function validateSelectedBanks(userId, ids) {
    const owned = new Set(
      db.prepare('SELECT id FROM banks WHERE user_id = ? AND deleted_at IS NULL').all(userId).map((row) => row.id),
    );
    return ids.length > 0 && ids.every((id) => owned.has(id));
  }

  app.post('/api/banks/batch-delete', { preHandler: auth }, async (request, reply) => {
    const ids = selectedBankIds(request);
    if (!validateSelectedBanks(request.user.id, ids)) {
      return reply.code(400).send({ error: '请选择题库后再操作，或刷新页面后重试' });
    }
    try {
      for (const id of ids) {
        await hardDeleteBank({ db, assetsDir, bankId: id, userId: request.user.id });
      }
      return { ok: true, count: ids.length };
    } catch {
      return reply.code(400).send({ error: '批量删除题库失败，请刷新后检查结果' });
    }
  });

  app.post('/api/banks/batch-clear', { preHandler: auth }, async (request, reply) => {
    const ids = selectedBankIds(request);
    if (!validateSelectedBanks(request.user.id, ids)) {
      return reply.code(400).send({ error: '请选择题库后再操作，或刷新页面后重试' });
    }
    try {
      for (const id of ids) {
        await clearBank({ db, assetsDir, bankId: id, userId: request.user.id });
      }
      return { ok: true, count: ids.length };
    } catch {
      return reply.code(400).send({ error: '批量清空题库失败，请刷新后检查结果' });
    }
  });

  app.post('/api/banks/:id/questions', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    try {
      const q = questionPayload(request.body || {}, bank, null, db);
      const id = crypto.randomUUID();
      const now = nowIso();
      const maxOrder = Number(db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM questions WHERE bank_id = ?').get(bank.id).n);
      db.prepare(`
        INSERT INTO questions (
          id, user_id, bank_id, external_id, type, subtype, format, chapter, section, point, difficulty,
          source_json, tags_json, stem, images_json, options_json, answer_json, analysis, analysis_images_json, reference_answer, word_limit,
          rubric_json, dimensions_json, blanks_json, left_json, right_json, items_json,
          material_id, stats_json, flags_json, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, request.user.id, bank.id, q.externalId, q.type, q.subtype, q.format, q.chapter, q.section, q.point, q.difficulty,
        stringify(q.source, {}), stringify(q.tags, []), q.stem, stringify(q.images, []), stringify(q.options, []), stringify(q.answer, null), q.analysis, stringify(q.analysisImages, []), q.referenceAnswer, q.wordLimit,
        stringify(q.rubric, []), stringify(q.dimensions, []), stringify(q.blanks, []), stringify(q.left, []), stringify(q.right, []), stringify(q.items, []),
        q.materialId, stringify(q.stats, {}), stringify(q.flags, []),
        maxOrder + 10, now, now,
      );
      return { question: questionDto(db.prepare('SELECT * FROM questions WHERE id = ?').get(id)) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return reply.code(409).send({ error: '题号已存在' });
      return reply.code(400).send({ error: error.message || '创建题目失败' });
    }
  });

  app.patch('/api/questions/:id', { preHandler: auth }, async (request, reply) => {
    const row = db.prepare('SELECT q.* FROM questions q JOIN banks b ON b.id = q.bank_id WHERE q.id = ? AND q.user_id = ? AND b.deleted_at IS NULL').get(request.params.id, request.user.id);
    if (!row) return reply.code(404).send({ error: '题目不存在' });
    const bank = ownBank(request.user.id, row.bank_id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    try {
      const q = questionPayload(request.body || {}, bank, questionDto(row), db);
      db.prepare(`
        UPDATE questions SET
          external_id = ?, type = ?, subtype = ?, format = ?, chapter = ?, section = ?, point = ?, difficulty = ?,
          source_json = ?, tags_json = ?, stem = ?, images_json = ?, options_json = ?, answer_json = ?, analysis = ?, analysis_images_json = ?, reference_answer = ?, word_limit = ?,
          rubric_json = ?, dimensions_json = ?, blanks_json = ?, left_json = ?, right_json = ?, items_json = ?,
          material_id = ?, stats_json = ?, flags_json = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        q.externalId, q.type, q.subtype, q.format, q.chapter, q.section, q.point, q.difficulty,
        stringify(q.source, {}), stringify(q.tags, []), q.stem, stringify(q.images, []), stringify(q.options, []), stringify(q.answer, null), q.analysis, stringify(q.analysisImages, []), q.referenceAnswer, q.wordLimit,
        stringify(q.rubric, []), stringify(q.dimensions, []), stringify(q.blanks, []), stringify(q.left, []), stringify(q.right, []), stringify(q.items, []),
        q.materialId, stringify(q.stats, {}), stringify(q.flags, []),
        nowIso(), row.id, request.user.id,
      );
      return { question: questionDto(db.prepare('SELECT * FROM questions WHERE id = ?').get(row.id)) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return reply.code(409).send({ error: '题号已存在' });
      return reply.code(400).send({ error: error.message || '更新题目失败' });
    }
  });

  app.delete('/api/questions/:id', { preHandler: auth }, async (request, reply) => {
    const row = db.prepare('SELECT q.id FROM questions q JOIN banks b ON b.id = q.bank_id WHERE q.id = ? AND q.user_id = ? AND b.deleted_at IS NULL').get(request.params.id, request.user.id);
    if (!row) return reply.code(404).send({ error: '题目不存在' });
    db.prepare('DELETE FROM questions WHERE id = ? AND user_id = ?').run(row.id, request.user.id);
    return { ok: true };
  });

  app.patch('/api/materials/:id', { preHandler: auth }, async (request, reply) => {
    const row = db.prepare(`
      SELECT m.*
      FROM materials m
      JOIN banks b ON b.id = m.bank_id
      WHERE m.id = ? AND m.user_id = ? AND b.user_id = ? AND b.deleted_at IS NULL
    `).get(request.params.id, request.user.id, request.user.id);
    if (!row) return reply.code(404).send({ error: '材料不存在' });
    try {
      const body = request.body || {};
      const title = cleanText(body.title ?? row.title, 200).trim();
      const text = cleanText(body.text ?? row.text, 100000);
      const images = Array.isArray(body.images) ? body.images : parseJson(row.images_json, []);
      const source = body.source === undefined ? row.source : cleanText(body.source, 500).trim() || null;
      const tags = Array.isArray(body.tags)
        ? body.tags.map((item) => cleanText(item, 80)).filter(Boolean).slice(0, 40)
        : parseJson(row.tags_json, []);
      db.prepare(`
        UPDATE materials
        SET title = ?, text = ?, images_json = ?, source = ?, tags_json = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(title, text, stringify(images, []), source, stringify(tags, []), nowIso(), row.id, request.user.id);
      return { material: materialDto(db.prepare('SELECT * FROM materials WHERE id = ?').get(row.id)) };
    } catch (error) {
      return reply.code(400).send({ error: error.message || '更新材料失败' });
    }
  });

  app.delete('/api/attempts/:id', { preHandler: auth }, async (request, reply) => {
    const row = db.prepare(`
      SELECT a.id
      FROM attempts a
      JOIN banks b ON b.id = a.bank_id
      WHERE a.id = ? AND a.user_id = ? AND b.user_id = ? AND b.deleted_at IS NULL
    `).get(request.params.id, request.user.id, request.user.id);
    if (!row) return reply.code(404).send({ error: '练习记录不存在' });
    db.prepare('DELETE FROM attempts WHERE id = ? AND user_id = ?').run(row.id, request.user.id);
    return { ok: true };
  });

  app.post('/api/banks/:id/reorder', { preHandler: auth }, async (request, reply) => {
    const bank = ownBank(request.user.id, request.params.id);
    if (!bank) return reply.code(404).send({ error: '题库不存在' });
    const ids = Array.isArray(request.body?.ids) ? request.body.ids : [];
    if (!ids.length) return reply.code(400).send({ error: '题目顺序不能为空' });
    const owned = new Set(db.prepare('SELECT id FROM questions WHERE bank_id = ?').all(bank.id).map((row) => row.id));
    if (ids.some((id) => !owned.has(id))) return reply.code(400).send({ error: '题目顺序包含无效题目' });
    db.exec('BEGIN');
    try {
      ids.forEach((id, index) => {
        db.prepare('UPDATE questions SET sort_order = ?, updated_at = ? WHERE id = ? AND bank_id = ?').run((index + 1) * 10, nowIso(), id, bank.id);
      });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      return reply.code(400).send({ error: '保存顺序失败' });
    }
    return { ok: true };
  });
}
