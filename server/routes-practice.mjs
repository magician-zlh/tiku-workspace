import crypto from 'node:crypto';
import { materialDto, questionDto } from './routes-banks.mjs';

function nowIso() {
  return new Date().toISOString();
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseJson(value, fallback) {
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}

function stateDto(row) {
  return {
    wrongCount: Number(row.wrong_count || 0),
    favorite: Boolean(row.favorite),
    note: row.note || '',
    correctCount: Number(row.correct_count || 0),
    attemptCount: Number(row.attempt_count || 0),
    lastCorrect: row.last_correct == null ? null : Boolean(row.last_correct),
    lastAnswer: parseJson(row.last_answer_json, null),
    lastAnsweredAt: row.last_answered_at || null,
  };
}

function dailyGoal(db, userId) {
  const row = db.prepare('SELECT json FROM user_settings WHERE user_id = ?').get(userId);
  const settings = row ? parseJson(row.json, {}) : {};
  return clamp(settings.dailyGoal || 20, 1, 2000);
}

function checkinDto(row) {
  if (!row) return null;
  return {
    date: row.date,
    done: Boolean(row.done),
    accuracy: Number(row.accuracy || 0),
    minutes: Number(row.minutes || 0),
    goal: Number(row.goal || 0),
    source: row.source,
    checkedAt: row.checked_at,
  };
}

function attemptTodaySummary(db, userId) {
  const today = localDate();
  const rows = db.prepare(`
    SELECT total, correct, payload_json FROM attempts
    WHERE user_id = ? AND substr(datetime(finished_at, 'localtime'), 1, 10) = ?
  `).all(userId, today);
  let answered = 0;
  let correct = 0;
  let seconds = 0;
  for (const row of rows) {
    answered += Number(row.total || 0);
    correct += Number(row.correct || 0);
    seconds += Number(parseJson(row.payload_json, {}).durationSeconds || 0);
  }
  return {
    date: today,
    sessions: rows.length,
    answered,
    correct,
    accuracy: answered ? Math.round((correct / answered) * 100) : 0,
    minutes: Math.round(seconds / 60),
  };
}

function upsertCheckin(db, userId, { done = true, accuracy = 0, minutes = 0, goal = 0, source = 'manual' }) {
  const date = localDate();
  const now = nowIso();
  db.prepare(`
    INSERT INTO checkins (user_id, date, done, accuracy, minutes, goal, source, checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date) DO UPDATE SET
      done = excluded.done,
      accuracy = excluded.accuracy,
      minutes = excluded.minutes,
      goal = excluded.goal,
      source = CASE WHEN checkins.source = 'manual' THEN 'manual' ELSE excluded.source END,
      checked_at = excluded.checked_at
  `).run(userId, date, done ? 1 : 0, Math.round(accuracy), Math.round(minutes), Math.round(goal), source, now);
  return db.prepare('SELECT * FROM checkins WHERE user_id = ? AND date = ?').get(userId, date);
}

function questionSelect() {
  return `
    SELECT q.*, b.name AS bank_name, b.subject AS bank_subject,
      qs.wrong_count, qs.favorite, qs.note, qs.correct_count, qs.attempt_count,
      qs.last_correct, qs.last_answer_json, qs.last_answered_at
    FROM questions q
    JOIN banks b ON b.id = q.bank_id
    LEFT JOIN question_state qs ON qs.question_id = q.id AND qs.user_id = q.user_id
  `;
}

function materialsFor(db, rows, userId) {
  const ids = [...new Set(rows.map((row) => row.material_id).filter(Boolean))];
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  return db.prepare(`
    SELECT * FROM materials WHERE user_id = ? AND external_id IN (${placeholders})
  `).all(userId, ...ids).map(materialDto);
}

function buildQuestionWhere({ userId, bankId, scope, ids = [], filters = {} }) {
  const where = ['q.user_id = ?', 'b.deleted_at IS NULL'];
  const params = [userId];
  if (bankId) {
    where.push('q.bank_id = ?');
    params.push(bankId);
  }
  if (ids.length) {
    where.push(`q.id IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
  if (scope === 'wrong') where.push('qs.wrong_count > 0');
  if (scope === 'favorites') where.push('qs.favorite = 1');
  if (filters.chapter) {
    where.push('q.chapter = ?');
    params.push(filters.chapter);
  }
  if (filters.section) {
    where.push('q.section = ?');
    params.push(filters.section);
  }
  if (filters.type) {
    where.push('q.type = ?');
    params.push(filters.type);
  }
  if (filters.format) {
    where.push('q.format = ?');
    params.push(filters.format);
  }
  if (filters.difficulty) {
    where.push('q.difficulty = ?');
    params.push(filters.difficulty);
  }
  if (filters.materialOnly) where.push('q.material_id IS NOT NULL');
  if (filters.excludeToday) {
    where.push("(qs.last_answered_at IS NULL OR substr(datetime(qs.last_answered_at, 'localtime'), 1, 10) <> ?)");
    params.push(localDate());
  }
  if (filters.excludeDone) where.push('COALESCE(qs.attempt_count, 0) = 0');
  return { where: where.join(' AND '), params };
}

const MARKDOWN_FORMAT_LABEL = {
  single: '单选',
  multiple: '多选',
  truefalse: '判断',
  fill: '填空',
  matching: '匹配',
  sorting: '排序',
  subjective: '主观',
};

function markdownInline(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').trim();
}

function markdownParagraph(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/\n/g, '  \n');
}

function markdownAnswer(question) {
  if (question.format === 'subjective') return markdownInline(question.referenceAnswer) || '见参考答案';
  if (question.format === 'fill') {
    return question.blanks
      .map((blank) => `第【${blank.id}】空：${blank.answers.join(' / ') || '未设置'}`)
      .join('；');
  }
  if (question.format === 'matching') {
    const answer = question.answer && typeof question.answer === 'object' ? question.answer : {};
    return Object.entries(answer).map(([left, right]) => `${left} → ${right}`).join('；') || '未设置';
  }
  if (question.format === 'sorting') {
    const itemText = new Map(question.items.map((item) => [item.id, item.text]));
    return (Array.isArray(question.answer) ? question.answer : [])
      .map((id) => markdownInline(itemText.get(id)) || id)
      .join(' → ');
  }
  if (question.format === 'truefalse') return question.answer === true ? '正确' : '错误';
  if (question.format === 'multiple') return Array.isArray(question.answer) ? question.answer.join('、') : '';
  return markdownInline(question.answer);
}

function markdownOptions(question) {
  if (question.format === 'single' || question.format === 'multiple') {
    return question.options
      .map((option) => {
        const text = markdownInline(option.text);
        const imageNote = option.images?.length ? '（含图片）' : '';
        return `- [ ] ${option.key}. ${[text, imageNote].filter(Boolean).join(' ')}`;
      })
      .join('\n');
  }
  if (question.format === 'truefalse') return '- [ ] 正确\n- [ ] 错误';
  if (question.format === 'fill') {
    return question.blanks
      .map((blank, index) => `${index + 1}. ${blank.label || `第 ${blank.id} 空`}：________`)
      .join('\n');
  }
  if (question.format === 'matching') {
    return [
      '**左侧**',
      ...question.left.map((item) => `- ${item.id}. ${markdownInline(item.text)}`),
      '',
      '**右侧**',
      ...question.right.map((item) => `- ${item.id}. ${markdownInline(item.text)}`),
    ].join('\n');
  }
  if (question.format === 'sorting') {
    return question.items.map((item, index) => `${index + 1}. ${markdownInline(item.text)}`).join('\n');
  }
  return '';
}

function questionToMarkdown(question, material, index, kind = 'wrong') {
  const lines = [];
  const formatLabel = MARKDOWN_FORMAT_LABEL[question.format] || question.format;
  lines.push(`## 第 ${index} 题 · ${markdownInline(question.type) || '未分类'}`);
  lines.push('');
  lines.push(
    `> ${[
      question.bankName,
      question.externalId,
      formatLabel,
      kind === 'wrong' ? `错 ${question.state.wrongCount} 次` : '已收藏',
    ]
      .filter(Boolean)
      .join(' · ')}`,
  );
  const chapter = [question.chapter, question.section].filter(Boolean).join(' / ');
  if (chapter) lines.push(`> 章节：${markdownInline(chapter)}`);
  lines.push('');
  if (material) {
    lines.push(`### 材料${material.title ? ` · ${markdownInline(material.title)}` : ''}`);
    lines.push('');
    if (material.text) lines.push(markdownParagraph(material.text), '');
    if (material.images?.length) lines.push('> 材料包含图片，请在应用内查看。', '');
  }
  if (question.images?.length) lines.push('> 本题包含图片，请在应用内查看。', '');
  lines.push(markdownParagraph(question.stem), '');
  const options = markdownOptions(question);
  if (options) lines.push(options, '');
  if (question.format === 'subjective' && question.wordLimit) {
    lines.push(`> 建议字数：不超过 ${question.wordLimit} 字`, '');
  }
  lines.push(`**答案：** ${markdownAnswer(question)}`, '');
  if (question.referenceAnswer && question.format !== 'subjective') {
    lines.push('**参考答案：**', '', markdownParagraph(question.referenceAnswer), '');
  }
  if (question.analysis) {
    lines.push('**解析：**', '', markdownParagraph(question.analysis), '');
  }
  if (question.state.note) {
    lines.push('**我的笔记：**', '', markdownParagraph(question.state.note), '');
  }
  lines.push('---');
  return lines.join('\n');
}

function questionsToMarkdown(questions, materials, kind) {
  const materialById = new Map(materials.map((material) => [material.externalId, material]));
  const title = kind === 'wrong' ? '错题本' : '收藏夹';
  const countLabel = kind === 'wrong' ? '错题' : '收藏题目';
  const lines = [
    `# ${title}`,
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `> 共 ${questions.length} 道${countLabel}`,
    '',
    '---',
    '',
  ];
  if (!questions.length) {
    lines.push(`_当前${title}为空。_`, '');
  } else {
    questions.forEach((question, index) => {
      lines.push(questionToMarkdown(question, materialById.get(question.materialId), index + 1, kind), '');
    });
  }
  return `${lines.join('\n').trim()}\n`;
}

export function registerPracticeRoutes(app, { db, requireUser }) {
  const auth = requireUser(db);

  function ownQuestion(userId, id) {
    return db.prepare(`
      SELECT q.* FROM questions q JOIN banks b ON b.id = q.bank_id
      WHERE q.id = ? AND q.user_id = ? AND b.deleted_at IS NULL
    `).get(id, userId);
  }

  app.get('/api/practice/questions', { preHandler: auth }, async (request, reply) => {
    const bankId = String(request.query.bankId || '').trim();
    const scope = ['bank', 'wrong', 'favorites', 'all'].includes(String(request.query.scope))
      ? String(request.query.scope)
      : 'bank';
    const limit = clamp(request.query.limit ?? 0, 0, 500);
    const offset = clamp(request.query.offset ?? 0, 0, 100000);
    const order = String(request.query.order) === 'sequence' ? 'sequence' : 'random';
    const ids = String(request.query.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 500);
    const filters = {
      chapter: String(request.query.chapter || '').trim(),
      section: String(request.query.section || '').trim(),
      type: String(request.query.type || '').trim(),
      format: String(request.query.format || '').trim(),
      difficulty: String(request.query.difficulty || '').trim(),
      materialOnly: String(request.query.materialOnly || '') === '1',
      excludeToday: String(request.query.excludeToday || '') === '1',
      excludeDone: String(request.query.excludeDone || '') === '1',
    };
    const { where, params } = buildQuestionWhere({ userId: request.user.id, bankId, scope, ids, filters });
    const from = `
      FROM questions q
      JOIN banks b ON b.id = q.bank_id
      LEFT JOIN question_state qs ON qs.question_id = q.id AND qs.user_id = q.user_id
      WHERE ${where}
    `;
    const total = Number(db.prepare(`SELECT COUNT(*) AS count ${from}`).get(...params).count);
    const orderSql = order === 'sequence'
      ? 'q.sort_order ASC, q.created_at ASC'
      : 'RANDOM()';
    const limitSql = limit ? ` LIMIT ${limit} OFFSET ${offset}` : '';
    const rows = db.prepare(`${questionSelect()} WHERE ${where} ORDER BY ${orderSql}${limitSql}`).all(...params);
    return {
      questions: rows.map((row) => ({
        ...questionDto(row),
        bankName: row.bank_name,
        bankSubject: row.bank_subject,
        state: stateDto(row),
      })),
      total,
      materials: materialsFor(db, rows, request.user.id),
    };
  });

  app.get('/api/practice/wrong/export.md', { preHandler: auth }, async (request, reply) => {
    const { where, params } = buildQuestionWhere({ userId: request.user.id, scope: 'wrong' });
    const rows = db.prepare(`
      ${questionSelect()}
      WHERE ${where}
      ORDER BY COALESCE(qs.last_wrong_at, q.updated_at) DESC, q.created_at DESC
    `).all(...params);
    const questions = rows.map((row) => ({
      ...questionDto(row),
      bankName: row.bank_name,
      bankSubject: row.bank_subject,
      state: stateDto(row),
    }));
    const markdown = questionsToMarkdown(questions, materialsFor(db, rows, request.user.id), 'wrong');
    reply.header('Content-Type', 'text/markdown; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="wrong-questions-${localDate()}.md"`);
    return markdown;
  });

  app.get('/api/practice/favorites/export.md', { preHandler: auth }, async (request, reply) => {
    const { where, params } = buildQuestionWhere({ userId: request.user.id, scope: 'favorites' });
    const rows = db.prepare(`
      ${questionSelect()}
      WHERE ${where}
      ORDER BY COALESCE(qs.updated_at, q.updated_at) DESC, q.updated_at DESC
    `).all(...params);
    const questions = rows.map((row) => ({
      ...questionDto(row),
      bankName: row.bank_name,
      bankSubject: row.bank_subject,
      state: stateDto(row),
    }));
    const markdown = questionsToMarkdown(questions, materialsFor(db, rows, request.user.id), 'favorites');
    reply.header('Content-Type', 'text/markdown; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="favorite-questions-${localDate()}.md"`);
    return markdown;
  });

  app.post('/api/practice/answer', { preHandler: auth }, async (request, reply) => {
    const question = ownQuestion(request.user.id, String(request.body?.questionId || ''));
    if (!question) return reply.code(404).send({ error: '题目不存在' });
    const correct = Boolean(request.body?.correct);
    const answer = request.body?.answer ?? null;
    const now = nowIso();
    db.prepare(`
      INSERT INTO question_state (
        user_id, question_id, wrong_count, last_wrong_at, favorite, note,
        correct_count, attempt_count, last_correct, last_answer_json, last_answered_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, '', ?, 1, ?, ?, ?, ?)
      ON CONFLICT(user_id, question_id) DO UPDATE SET
        wrong_count = question_state.wrong_count + excluded.wrong_count,
        last_wrong_at = COALESCE(excluded.last_wrong_at, question_state.last_wrong_at),
        correct_count = question_state.correct_count + excluded.correct_count,
        attempt_count = question_state.attempt_count + 1,
        last_correct = excluded.last_correct,
        last_answer_json = excluded.last_answer_json,
        last_answered_at = excluded.last_answered_at,
        updated_at = excluded.updated_at
    `).run(
      request.user.id,
      question.id,
      correct ? 0 : 1,
      correct ? null : now,
      correct ? 1 : 0,
      correct ? 1 : 0,
      JSON.stringify(answer),
      now,
      now,
    );
    const row = db.prepare('SELECT * FROM question_state WHERE user_id = ? AND question_id = ?').get(request.user.id, question.id);
    return { state: stateDto(row) };
  });

  app.post('/api/questions/:id/favorite', { preHandler: auth }, async (request, reply) => {
    const question = ownQuestion(request.user.id, request.params.id);
    if (!question) return reply.code(404).send({ error: '题目不存在' });
    const current = db.prepare('SELECT favorite FROM question_state WHERE user_id = ? AND question_id = ?').get(request.user.id, question.id);
    const favorite = typeof request.body?.favorite === 'boolean' ? request.body.favorite : !current?.favorite;
    const now = nowIso();
    db.prepare(`
      INSERT INTO question_state (user_id, question_id, favorite, note, updated_at)
      VALUES (?, ?, ?, '', ?)
      ON CONFLICT(user_id, question_id) DO UPDATE SET favorite = excluded.favorite, updated_at = excluded.updated_at
    `).run(request.user.id, question.id, favorite ? 1 : 0, now);
    return { favorite };
  });

  app.patch('/api/questions/:id/state', { preHandler: auth }, async (request, reply) => {
    const question = ownQuestion(request.user.id, request.params.id);
    if (!question) return reply.code(404).send({ error: '题目不存在' });
    const note = typeof request.body?.note === 'string' ? request.body.note.slice(0, 4000) : null;
    const favorite = typeof request.body?.favorite === 'boolean' ? request.body.favorite : null;
    const now = nowIso();
    db.prepare(`
      INSERT INTO question_state (user_id, question_id, favorite, note, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, question_id) DO UPDATE SET
        favorite = COALESCE(?, question_state.favorite),
        note = COALESCE(?, question_state.note),
        updated_at = excluded.updated_at
    `).run(request.user.id, question.id, favorite ? 1 : 0, note || '', now, favorite == null ? null : favorite ? 1 : 0, note);
    const row = db.prepare('SELECT * FROM question_state WHERE user_id = ? AND question_id = ?').get(request.user.id, question.id);
    return { state: stateDto(row) };
  });

  app.post('/api/practice/remove', { preHandler: auth }, async (request, reply) => {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(String).filter(Boolean).slice(0, 1000) : [];
    const kind = String(request.body?.kind || '');
    if (!ids.length) return reply.code(400).send({ error: '请选择要移除的题目' });
    if (!['wrong', 'favorite'].includes(kind)) return reply.code(400).send({ error: '移除类型不正确' });
    const placeholders = ids.map(() => '?').join(',');
    if (kind === 'wrong') {
      db.prepare(`
        UPDATE question_state SET wrong_count = 0, last_wrong_at = NULL, updated_at = ?
        WHERE user_id = ? AND question_id IN (${placeholders})
      `).run(nowIso(), request.user.id, ...ids);
    } else {
      db.prepare(`
        UPDATE question_state SET favorite = 0, updated_at = ?
        WHERE user_id = ? AND question_id IN (${placeholders})
      `).run(nowIso(), request.user.id, ...ids);
    }
    return { ok: true, removed: ids.length };
  });

  app.post('/api/practice/finish', { preHandler: auth }, async (request) => {
    const body = request.body || {};
    const id = crypto.randomUUID();
    const now = nowIso();
    const total = clamp(body.total || 0, 0, 100000);
    const correct = clamp(body.correct || 0, 0, total || 100000);
    const durationSeconds = clamp(body.durationSeconds || 0, 0, 86400 * 7);
    const bankId = body.bankId ? String(body.bankId) : null;
    db.prepare(`
      INSERT INTO attempts (id, user_id, bank_id, mode, started_at, finished_at, correct, total, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      request.user.id,
      bankId,
      String(body.mode || 'practice').slice(0, 30),
      String(body.startedAt || now),
      now,
      correct,
      total,
      JSON.stringify({
        scope: body.scope || 'bank',
        bankName: body.bankName || '',
        answered: body.answered || total,
        durationSeconds,
        wrongIds: Array.isArray(body.wrongIds) ? body.wrongIds.slice(0, 2000) : [],
      }),
    );
    db.prepare('DELETE FROM quiz_sessions WHERE user_id = ?').run(request.user.id);
    const goal = dailyGoal(db, request.user.id);
    let checkin = null;
    if (total >= goal) {
      const summary = attemptTodaySummary(db, request.user.id);
      checkin = checkinDto(upsertCheckin(db, request.user.id, {
        done: true,
        accuracy: summary.accuracy,
        minutes: summary.minutes,
        goal,
        source: 'auto',
      }));
    }
    return { attemptId: id, checkin, goal };
  });

  app.post('/api/reset/records', { preHandler: auth }, async (request, reply) => {
    if (request.body?.confirm !== true) return reply.code(400).send({ error: '请确认清空学习记录' });
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM question_state WHERE user_id = ?').run(request.user.id);
      db.prepare('DELETE FROM attempts WHERE user_id = ?').run(request.user.id);
      db.prepare('DELETE FROM checkins WHERE user_id = ?').run(request.user.id);
      db.prepare('DELETE FROM quiz_sessions WHERE user_id = ?').run(request.user.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      return reply.code(400).send({ error: '清空学习记录失败' });
    }
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.exec('VACUUM;');
    } catch {
      // Records are already cleared; compaction can be retried later.
    }
    return { ok: true };
  });

  app.get('/api/practice/session', { preHandler: auth }, async (request) => {
    const row = db.prepare('SELECT payload_json, updated_at FROM quiz_sessions WHERE user_id = ?').get(request.user.id);
    return { session: row ? parseJson(row.payload_json, null) : null, updatedAt: row?.updated_at || null };
  });

  app.put('/api/practice/session', { preHandler: auth }, async (request, reply) => {
    const session = request.body?.session;
    if (!session || typeof session !== 'object' || Array.isArray(session)) {
      return reply.code(400).send({ error: '答题进度格式不正确' });
    }
    const serialized = JSON.stringify(session);
    if (serialized.length > 2 * 1024 * 1024) return reply.code(413).send({ error: '答题进度过大' });
    db.prepare(`
      INSERT INTO quiz_sessions (user_id, payload_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(request.user.id, serialized, nowIso());
    return { ok: true };
  });

  app.delete('/api/practice/session', { preHandler: auth }, async (request) => {
    db.prepare('DELETE FROM quiz_sessions WHERE user_id = ?').run(request.user.id);
    return { ok: true };
  });

  app.get('/api/checkins', { preHandler: auth }, async (request) => {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(request.query.from || ''))
      ? String(request.query.from)
      : localDate(new Date(Date.now() - 365 * 86400000));
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(request.query.to || ''))
      ? String(request.query.to)
      : localDate();
    const rows = db.prepare(`
      SELECT * FROM checkins WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC
    `).all(request.user.id, from, to);
    return { checkins: rows.map(checkinDto) };
  });

  app.post('/api/checkins', { preHandler: auth }, async (request) => {
    const summary = attemptTodaySummary(db, request.user.id);
    const goal = dailyGoal(db, request.user.id);
    const row = upsertCheckin(db, request.user.id, {
      done: true,
      accuracy: summary.accuracy,
      minutes: summary.minutes,
      goal,
      source: 'manual',
    });
    return { checkin: checkinDto(row) };
  });

  app.get('/api/stats', { preHandler: auth }, async (request) => {
    const userId = request.user.id;
    const bankRows = db.prepare(`
      SELECT b.id, b.name, b.subject, b.module, b.accent,
        COUNT(q.id) AS question_count,
        SUM(CASE WHEN qs.attempt_count > 0 THEN 1 ELSE 0 END) AS done_count,
        SUM(CASE WHEN qs.last_answered_at IS NOT NULL
          AND substr(datetime(qs.last_answered_at, 'localtime'), 1, 10) = ? THEN 1 ELSE 0 END) AS today_done_count,
        SUM(CASE WHEN qs.wrong_count > 0 THEN 1 ELSE 0 END) AS wrong_count,
        SUM(CASE WHEN qs.favorite = 1 THEN 1 ELSE 0 END) AS favorite_count,
        COALESCE(SUM(qs.correct_count), 0) AS correct_count,
        COALESCE(SUM(qs.attempt_count), 0) AS attempt_count
      FROM banks b
      LEFT JOIN questions q ON q.bank_id = b.id
      LEFT JOIN question_state qs ON qs.question_id = q.id AND qs.user_id = b.user_id
      WHERE b.user_id = ? AND b.deleted_at IS NULL
      GROUP BY b.id
      ORDER BY b.sort_order ASC, b.created_at ASC
    `).all(localDate(), userId);
    const bankProgress = bankRows.map((row) => {
      const attempts = Number(row.attempt_count || 0);
      const correct = Number(row.correct_count || 0);
      return {
        bankId: row.id,
        name: row.name,
        subject: row.subject,
        module: row.module,
        accent: row.accent,
        questionCount: Number(row.question_count || 0),
        doneCount: Number(row.done_count || 0),
        todayDoneCount: Number(row.today_done_count || 0),
        wrongCount: Number(row.wrong_count || 0),
        favoriteCount: Number(row.favorite_count || 0),
        attemptCount: attempts,
        accuracy: attempts ? Math.round((correct / attempts) * 100) : 0,
      };
    });
    const totals = bankProgress.reduce(
      (sum, bank) => ({
        banks: sum.banks + 1,
        questions: sum.questions + bank.questionCount,
        done: sum.done + bank.doneCount,
        wrong: sum.wrong + bank.wrongCount,
        favorites: sum.favorites + bank.favoriteCount,
        attempts: sum.attempts + bank.attemptCount,
      }),
      { banks: 0, questions: 0, done: 0, wrong: 0, favorites: 0, attempts: 0 },
    );
    const attemptRow = db.prepare(`
      SELECT COALESCE(SUM(correct), 0) AS correct, COALESCE(SUM(total), 0) AS total, COUNT(*) AS sessions
      FROM attempts WHERE user_id = ?
    `).get(userId);
    const correct = Number(attemptRow.correct || 0);
    const answered = Number(attemptRow.total || 0);
    const today = attemptTodaySummary(db, userId);
    const todayRow = db.prepare('SELECT * FROM checkins WHERE user_id = ? AND date = ?').get(userId, today.date);
    const goal = dailyGoal(db, userId);
    const userRow = db.prepare('SELECT created_at FROM users WHERE id = ?').get(userId);
    const firstAttempt = db.prepare('SELECT MIN(finished_at) AS value FROM attempts WHERE user_id = ?').get(userId);
    const firstCheckin = db.prepare('SELECT MIN(date) AS value FROM checkins WHERE user_id = ? AND done = 1').get(userId);
    const usedCandidates = [userRow?.created_at, firstAttempt?.value, firstCheckin?.value].filter(Boolean);
    const firstUsed = usedCandidates.sort()[0];
    const usedSince = firstUsed
      ? /^\d{4}-\d{2}-\d{2}$/.test(String(firstUsed))
        ? String(firstUsed)
        : localDate(new Date(firstUsed))
      : localDate();

    const heatRows = db.prepare(`
      SELECT substr(datetime(finished_at, 'localtime'), 1, 10) AS date,
        COUNT(*) AS sessions, COALESCE(SUM(total), 0) AS answered,
        COALESCE(SUM(correct), 0) AS correct_total
      FROM attempts
      WHERE user_id = ? AND finished_at >= ?
      GROUP BY date ORDER BY date ASC
    `).all(userId, new Date(Date.now() - 365 * 86400000).toISOString());
    const checkinRows = db.prepare(`
      SELECT * FROM checkins WHERE user_id = ? AND done = 1 AND date >= ? ORDER BY date ASC
    `).all(userId, localDate(new Date(Date.now() - 365 * 86400000)));
    const map = new Map();
    for (const row of heatRows) {
      map.set(row.date, {
        date: row.date,
        answered: Number(row.answered || 0),
        correct: Number(row.correct_total || 0),
        sessions: Number(row.sessions || 0),
        checkedIn: false,
        minutes: 0,
      });
    }
    for (const row of checkinRows) {
      const entry = map.get(row.date) || { date: row.date, answered: 0, correct: 0, sessions: 0, minutes: 0 };
      entry.checkedIn = true;
      entry.minutes = Number(row.minutes || 0);
      entry.accuracy = Number(row.accuracy || 0);
      map.set(row.date, entry);
    }
    const heatmap = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));

    const checkDates = new Set(checkinRows.map((row) => row.date));
    let streak = 0;
    const cursor = new Date();
    if (!checkDates.has(localDate(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (checkDates.has(localDate(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    return {
      totals: {
        ...totals,
        answered,
        correct,
        accuracy: answered ? Math.round((correct / answered) * 100) : 0,
        sessions: Number(attemptRow.sessions || 0),
      },
      today: {
        ...today,
        checkedIn: Boolean(todayRow?.done),
        goal,
        source: todayRow?.source || null,
      },
      streak,
      usedSince,
      heatmap,
      bankProgress,
    };
  });

  app.get('/api/dashboard', { preHandler: auth }, async (request) => {
    const sessionRow = db.prepare('SELECT updated_at FROM quiz_sessions WHERE user_id = ?').get(request.user.id);
    const today = localDate();
    const checkin = db.prepare('SELECT * FROM checkins WHERE user_id = ? AND date = ?').get(request.user.id, today);
    return {
      checkedIn: Boolean(checkin?.done),
      hasSession: Boolean(sessionRow),
      sessionUpdatedAt: sessionRow?.updated_at || null,
    };
  });
}
