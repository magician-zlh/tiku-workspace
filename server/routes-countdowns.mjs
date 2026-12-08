import crypto from 'node:crypto';

const COUNTDOWN_COLORS = new Set([
  '#c8785a',
  '#5b7f9c',
  '#6f8f6a',
  '#8a6b9b',
  '#b28a4e',
  '#4f8a84',
]);

function nowIso() {
  return new Date().toISOString();
}

function cleanText(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanExamDate(value) {
  const date = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('请选择有效的考试日期');
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('请选择有效的考试日期');
  }
  return date;
}

function countdownDto(row) {
  return {
    id: row.id,
    name: row.name,
    examDate: row.exam_date,
    note: row.note,
    color: row.color,
    includeExamDay: row.include_exam_day == null ? null : Boolean(row.include_exam_day),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function cleanPayload(body, current = null) {
  const name = cleanText(body.name ?? current?.name, 80);
  if (!name) throw new Error('请输入考试名称');
  const examDate = cleanExamDate(body.examDate ?? current?.exam_date);
  const note = cleanText(body.note ?? current?.note, 300);
  const requestedColor = String(body.color ?? current?.color ?? '').trim().toLowerCase();
  const color = COUNTDOWN_COLORS.has(requestedColor) ? requestedColor : '#c8785a';
  let includeExamDay = current?.include_exam_day ?? null;
  if (Object.prototype.hasOwnProperty.call(body, 'includeExamDay')) {
    const value = body.includeExamDay;
    includeExamDay = value == null ? null : value ? 1 : 0;
  }
  return { name, examDate, note, color, includeExamDay };
}

export function registerCountdownRoutes(app, { db, requireUser }) {
  const auth = requireUser(db);

  function ownCountdown(userId, id) {
    return db.prepare('SELECT * FROM exam_countdowns WHERE id = ? AND user_id = ?').get(id, userId);
  }

  app.get('/api/countdowns', { preHandler: auth }, async (request) => {
    const rows = db.prepare(`
      SELECT * FROM exam_countdowns
      WHERE user_id = ?
      ORDER BY exam_date ASC, created_at ASC
    `).all(request.user.id);
    return { countdowns: rows.map(countdownDto) };
  });

  app.post('/api/countdowns', { preHandler: auth }, async (request, reply) => {
    try {
      const payload = cleanPayload(request.body || {});
      const id = crypto.randomUUID();
      const now = nowIso();
      db.prepare(`
        INSERT INTO exam_countdowns (
          id, user_id, name, exam_date, note, color, include_exam_day, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        request.user.id,
        payload.name,
        payload.examDate,
        payload.note,
        payload.color,
        payload.includeExamDay,
        now,
        now,
      );
      return { countdown: countdownDto(ownCountdown(request.user.id, id)) };
    } catch (error) {
      return reply.code(400).send({ error: error.message || '添加考试倒计时失败' });
    }
  });

  app.patch('/api/countdowns/:id', { preHandler: auth }, async (request, reply) => {
    const current = ownCountdown(request.user.id, request.params.id);
    if (!current) return reply.code(404).send({ error: '考试倒计时不存在' });
    try {
      const payload = cleanPayload(request.body || {}, current);
      db.prepare(`
        UPDATE exam_countdowns SET
          name = ?, exam_date = ?, note = ?, color = ?, include_exam_day = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        payload.name,
        payload.examDate,
        payload.note,
        payload.color,
        payload.includeExamDay,
        nowIso(),
        current.id,
        request.user.id,
      );
      return { countdown: countdownDto(ownCountdown(request.user.id, current.id)) };
    } catch (error) {
      return reply.code(400).send({ error: error.message || '保存考试倒计时失败' });
    }
  });

  app.delete('/api/countdowns/:id', { preHandler: auth }, async (request, reply) => {
    const current = ownCountdown(request.user.id, request.params.id);
    if (!current) return reply.code(404).send({ error: '考试倒计时不存在' });
    db.prepare('DELETE FROM exam_countdowns WHERE id = ? AND user_id = ?').run(current.id, request.user.id);
    return { ok: true };
  });
}
