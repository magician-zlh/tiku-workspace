import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_TEMPLATE,
  FLASHCARD_RATINGS,
  buildQueue,
  cardBeforeSnapshot,
  cardDto,
  clamp,
  clearSessionsForDeck,
  clearSessionsForTemplate,
  createDeckRow,
  createTemplateRow,
  deckDto,
  deckStats,
  ensureSession,
  fsrsCardFields,
  fsrsCardFromRow,
  getSessionRow,
  localDayStart,
  makeFsrs,
  normalizeDeckSettings,
  normalizeTemplatePayload,
  noteCardSummary,
  noteDto,
  parseJson,
  ratingCounts,
  sessionDto,
  sessionSummary,
  syncCardsForDeck,
  flashcardUpcoming,
  deckUpcoming,
  deckRecentReviews,
  templateDto,
  validateNoteFields,
  flashcardAssetUrl,
  safeAssetName,
  nowIso,
} from './flashcards.mjs';
import { ensureSvgIntrinsicSize } from './svg.mjs';
import { exportFlashcardDeck, importFlashcardCsv, importFlashcardPack } from './flashcard-io.mjs';

const IMAGE_TYPES = {
  png: { mime: 'image/png', ext: '.png' },
  jpg: { mime: 'image/jpeg', ext: '.jpg' },
  gif: { mime: 'image/gif', ext: '.gif' },
  webp: { mime: 'image/webp', ext: '.webp' },
  bmp: { mime: 'image/bmp', ext: '.bmp' },
  svg: { mime: 'image/svg+xml', ext: '.svg' },
};

const AUDIO_TYPES = {
  mp3: { mime: 'audio/mpeg', ext: '.mp3' },
  wav: { mime: 'audio/wav', ext: '.wav' },
  ogg: { mime: 'audio/ogg', ext: '.ogg' },
  m4a: { mime: 'audio/mp4', ext: '.m4a' },
  aac: { mime: 'audio/aac', ext: '.aac' },
};

function fail(reply, code, message) {
  return reply.code(code).send({ error: message });
}

function cleanText(value, max = 200) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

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

function detectAudio(part, buffer) {
  const mime = String(part?.mimetype || '').toLowerCase();
  const name = String(part?.filename || '').toLowerCase();
  const ext = path.extname(name).replace('.', '');
  const byName = AUDIO_TYPES[ext];
  if (byName && (mime.startsWith('audio/') || mime === 'application/octet-stream' || !mime)) return byName;
  if (mime.startsWith('audio/')) {
    if (mime.includes('mpeg') || mime.includes('mp3')) return AUDIO_TYPES.mp3;
    if (mime.includes('wav')) return AUDIO_TYPES.wav;
    if (mime.includes('ogg')) return AUDIO_TYPES.ogg;
    if (mime.includes('mp4') || mime.includes('m4a')) return AUDIO_TYPES.m4a;
    if (mime.includes('aac')) return AUDIO_TYPES.aac;
  }
  if (buffer && buffer.length > 4) {
    if (buffer.toString('ascii', 0, 3) === 'ID3') return AUDIO_TYPES.mp3;
    if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return AUDIO_TYPES.mp3;
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') return AUDIO_TYPES.wav;
    if (buffer.toString('ascii', 0, 4) === 'OggS') return AUDIO_TYPES.ogg;
    if (buffer.toString('ascii', 4, 8) === 'ftyp') return AUDIO_TYPES.m4a;
  }
  return null;
}

export function registerFlashcardRoutes(app, { db, requireUser, dataDir, appRoot }) {
  const auth = requireUser(db);
  const flashcardAssetsRoot = path.join(dataDir, 'flashcard-assets');

  function ownDeck(userId, id) {
    return db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(id, userId);
  }

  function ownTemplate(userId, id) {
    return db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(id, userId);
  }

  function ownNote(userId, id) {
    return db.prepare('SELECT * FROM flashcard_notes WHERE id = ? AND user_id = ?').get(id, userId);
  }

  function deckNoteDto(row) {
    const note = noteDto(row);
    return { ...note, ...noteCardSummary(db, row.id) };
  }

  function deckPayload(deck) {
    return {
      deck: deckDto(deck, deckStats(db, deck.user_id, deck.id)),
      template: templateDto(ownTemplate(deck.user_id, deck.template_id)),
    };
  }

  app.get('/api/flashcards/templates', { preHandler: auth }, async (request) => {
    const rows = db.prepare(`
      SELECT t.*, COUNT(d.id) AS deck_count
      FROM flashcard_templates t
      LEFT JOIN flashcard_decks d ON d.template_id = t.id AND d.user_id = t.user_id
      WHERE t.user_id = ?
      GROUP BY t.id
      ORDER BY t.updated_at DESC
    `).all(request.user.id);
    return {
      templates: rows.map((row) => ({ ...templateDto(row), deckCount: Number(row.deck_count || 0) })),
    };
  });

  app.post('/api/flashcards/templates', { preHandler: auth }, async (request, reply) => {
    try {
      const row = createTemplateRow(db, request.user.id, request.body || {});
      return { template: templateDto(row) };
    } catch (error) {
      return fail(reply, 400, error.message || '创建模板失败');
    }
  });

  app.get('/api/flashcards/templates/:id', { preHandler: auth }, async (request, reply) => {
    const row = ownTemplate(request.user.id, request.params.id);
    if (!row) return fail(reply, 404, '模板不存在');
    return { template: templateDto(row) };
  });

  app.patch('/api/flashcards/templates/:id', { preHandler: auth }, async (request, reply) => {
    const row = ownTemplate(request.user.id, request.params.id);
    if (!row) return fail(reply, 404, '模板不存在');
    try {
      const template = normalizeTemplatePayload(request.body || {});
      const stamp = nowIso();
      db.prepare(`
        UPDATE flashcard_templates
        SET name = ?, fields_json = ?, card_templates_json = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(template.name, JSON.stringify(template.fields), JSON.stringify(template.cardTemplates), stamp, row.id, request.user.id);
      const decks = db.prepare('SELECT id FROM flashcard_decks WHERE template_id = ? AND user_id = ?').all(row.id, request.user.id);
      for (const deck of decks) syncCardsForDeck(db, request.user.id, deck.id, template);
      clearSessionsForTemplate(db, request.user.id, row.id);
      return { template: templateDto(ownTemplate(request.user.id, row.id)) };
    } catch (error) {
      return fail(reply, 400, error.message || '保存模板失败');
    }
  });

  app.delete('/api/flashcards/templates/:id', { preHandler: auth }, async (request, reply) => {
    const row = ownTemplate(request.user.id, request.params.id);
    if (!row) return fail(reply, 404, '模板不存在');
    const used = Number(
      db.prepare('SELECT COUNT(*) AS count FROM flashcard_decks WHERE template_id = ? AND user_id = ?')
        .get(row.id, request.user.id).count || 0,
    );
    if (used) return fail(reply, 409, '该模板仍被词书使用，请先修改或删除相关词书');
    db.prepare('DELETE FROM flashcard_templates WHERE id = ? AND user_id = ?').run(row.id, request.user.id);
    return { ok: true };
  });

  app.get('/api/flashcards/decks', { preHandler: auth }, async (request) => {
    const rows = db.prepare('SELECT * FROM flashcard_decks WHERE user_id = ? ORDER BY created_at DESC').all(request.user.id);
    const decks = rows.map((row) => deckDto(row, deckStats(db, request.user.id, row.id)));
    return {
      decks,
      summary: flashcardGlobalSummary(db, request.user.id),
      upcoming: flashcardUpcoming(db, request.user.id),
    };
  });

  app.post('/api/flashcards/decks', { preHandler: auth }, async (request, reply) => {
    try {
      const body = request.body || {};
      const row = createDeckRow(db, request.user.id, {
        name: body.name,
        description: body.description,
        templateId: body.templateId,
        template: body.template || DEFAULT_TEMPLATE,
        settings: body.settings,
        tags: body.tags,
      });
      return { ...deckPayload(row) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return fail(reply, 409, '同名词书已存在');
      return fail(reply, 400, error.message || '创建词书失败');
    }
  });

  app.get('/api/flashcards/decks/:id', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const notes = db.prepare(`
      SELECT * FROM flashcard_notes WHERE deck_id = ? AND user_id = ?
      ORDER BY sort_order ASC, created_at ASC LIMIT 200
    `).all(deck.id, request.user.id);
    return {
      ...deckPayload(deck),
      notes: notes.map(deckNoteDto),
      upcoming: deckUpcoming(db, request.user.id, deck.id),
      recent: deckRecentReviews(db, request.user.id, deck.id, 3),
      sessionActive: Boolean(getSessionRow(db, request.user.id, deck.id)),
    };
  });

  app.patch('/api/flashcards/decks/:id', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const body = request.body || {};
    if (body.templateId && body.templateId !== deck.template_id) {
      return fail(reply, 400, '已有词书不能直接切换模板');
    }
    const name = cleanText(body.name ?? deck.name, 80);
    if (!name) return fail(reply, 400, '词书名称不能为空');
    try {
      db.prepare(`
        UPDATE flashcard_decks
        SET name = ?, description = ?, settings_json = ?, tags_json = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        name,
        cleanText(body.description ?? deck.description, 500),
        JSON.stringify(normalizeDeckSettings(body.settings ?? parseJson(deck.settings_json, {}))),
        JSON.stringify(
          Array.isArray(body.tags)
            ? body.tags.map((tag) => cleanText(tag, 30)).filter(Boolean)
            : parseJson(deck.tags_json, []),
        ),
        nowIso(),
        deck.id,
        request.user.id,
      );
      return deckPayload(ownDeck(request.user.id, deck.id));
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return fail(reply, 409, '同名词书已存在');
      return fail(reply, 400, error.message || '保存词书失败');
    }
  });

  app.delete('/api/flashcards/decks/:id', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    clearSessionsForDeck(db, request.user.id, deck.id);
    db.prepare('DELETE FROM flashcard_decks WHERE id = ? AND user_id = ?').run(deck.id, request.user.id);
    await fsp.rm(path.join(flashcardAssetsRoot, request.user.id, deck.id), { recursive: true, force: true }).catch(() => undefined);
    return { ok: true };
  });

  app.get('/api/flashcards/decks/:id/notes', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const limit = Math.round(clamp(request.query?.limit, 1, 500, 200));
    const offset = Math.round(clamp(request.query?.offset, 0, 100000, 0));
    const rows = db.prepare(`
      SELECT * FROM flashcard_notes WHERE deck_id = ? AND user_id = ?
      ORDER BY sort_order ASC, created_at ASC LIMIT ? OFFSET ?
    `).all(deck.id, request.user.id, limit, offset);
    return { notes: rows.map(deckNoteDto) };
  });

  app.post('/api/flashcards/decks/:id/notes', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const template = templateDto(ownTemplate(request.user.id, deck.template_id));
    if (!template) return fail(reply, 404, '词书模板不存在');
    try {
      const fields = validateNoteFields(template, request.body?.fields);
      const externalId = cleanText(request.body?.externalId, 120) || `note-${crypto.randomUUID()}`;
      const now = nowIso();
      const maxOrder = Number(
        db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS value FROM flashcard_notes WHERE deck_id = ?').get(deck.id).value || 0,
      );
      const id = crypto.randomUUID();
      db.prepare(`
        INSERT INTO flashcard_notes (id, user_id, deck_id, external_id, fields_json, tags_json, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        request.user.id,
        deck.id,
        externalId,
        JSON.stringify(fields),
        JSON.stringify(Array.isArray(request.body?.tags) ? request.body.tags.map((tag) => cleanText(tag, 30)).filter(Boolean) : []),
        maxOrder + 10,
        now,
        now,
      );
      syncCardsForDeck(db, request.user.id, deck.id, template);
      clearSessionsForDeck(db, request.user.id, deck.id);
      return { note: deckNoteDto(ownNote(request.user.id, id)), deck: deckPayload(ownDeck(request.user.id, deck.id)) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return fail(reply, 409, '笔记外部 ID 重复');
      return fail(reply, 400, error.message || '添加笔记失败');
    }
  });

  app.patch('/api/flashcards/notes/:id', { preHandler: auth }, async (request, reply) => {
    const note = ownNote(request.user.id, request.params.id);
    if (!note) return fail(reply, 404, '笔记不存在');
    const deck = ownDeck(request.user.id, note.deck_id);
    const template = deck ? templateDto(ownTemplate(request.user.id, deck.template_id)) : null;
    if (!deck || !template) return fail(reply, 404, '词书不存在');
    try {
      const fields = validateNoteFields(template, request.body?.fields ?? parseJson(note.fields_json, {}));
      db.prepare(`
        UPDATE flashcard_notes SET fields_json = ?, tags_json = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        JSON.stringify(fields),
        JSON.stringify(
          Array.isArray(request.body?.tags)
            ? request.body.tags.map((tag) => cleanText(tag, 30)).filter(Boolean)
            : parseJson(note.tags_json, []),
        ),
        nowIso(),
        note.id,
        request.user.id,
      );
      clearSessionsForDeck(db, request.user.id, deck.id);
      return { note: deckNoteDto(ownNote(request.user.id, note.id)) };
    } catch (error) {
      return fail(reply, 400, error.message || '保存笔记失败');
    }
  });

  app.delete('/api/flashcards/notes/:id', { preHandler: auth }, async (request, reply) => {
    const note = ownNote(request.user.id, request.params.id);
    if (!note) return fail(reply, 404, '笔记不存在');
    clearSessionsForDeck(db, request.user.id, note.deck_id);
    db.prepare('DELETE FROM flashcard_notes WHERE id = ? AND user_id = ?').run(note.id, request.user.id);
    return { ok: true };
  });

  app.get('/api/flashcards/decks/:id/stats', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    return { stats: deckStats(db, request.user.id, deck.id) };
  });

  app.get('/api/flashcards/decks/:id/session', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const row = getSessionRow(db, request.user.id, deck.id);
    return { session: row ? sessionDto(db, request.user.id, deck.id, row) : null };
  });

  app.post('/api/flashcards/decks/:id/session', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const row = ensureSession(db, request.user.id, deck.id, new Date());
    if (!row) return { empty: true, session: null };
    return { empty: false, session: sessionDto(db, request.user.id, deck.id, row) };
  });

  app.delete('/api/flashcards/decks/:id/session', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    clearSessionsForDeck(db, request.user.id, deck.id);
    return { ok: true };
  });

  app.post('/api/flashcards/decks/:id/review', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const session = getSessionRow(db, request.user.id, deck.id);
    if (!session) return fail(reply, 409, '复习会话不存在，请重新开始');
    const queue = parseJson(session.queue_json, []);
    const position = Number(session.position || 0);
    if (position >= queue.length) return fail(reply, 409, '本次会话已经完成');
    const cardId = String(request.body?.cardId || '');
    if (!cardId || queue[position] !== cardId) return fail(reply, 409, '当前卡片与队列不一致，请刷新后重试');
    const rating = Number(request.body?.rating);
    if (![1, 2, 3, 4].includes(rating)) return fail(reply, 400, '评分必须为 1–4');
    const card = db.prepare('SELECT * FROM flashcard_cards WHERE id = ? AND user_id = ? AND deck_id = ?').get(
      cardId,
      request.user.id,
      deck.id,
    );
    if (!card || card.suspended) return fail(reply, 409, '卡片不可复习，请重新开始会话');
    const now = new Date();
    const before = cardBeforeSnapshot(card);
    const fsrs = makeFsrs(parseJson(deck.settings_json, {}));
    const result = fsrs.next(fsrsCardFromRow(card), now, rating);
    const fields = fsrsCardFields(result.card);
    const reviewId = crypto.randomUUID();
    const ratings = parseJson(session.ratings_json, []);
    ratings.push({ cardId, rating, reviewId, before });
    const wasNew = Number(before.state) === 0;
    const nextPosition = position + 1;
    const completed = nextPosition >= queue.length;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`
        UPDATE flashcard_cards SET state = ?, due = ?, stability = ?, difficulty = ?, elapsed_days = ?,
          scheduled_days = ?, reps = ?, lapses = ?, learning_steps = ?, last_review = ?,
          introduced_at = COALESCE(introduced_at, ?), updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        fields.state,
        fields.due,
        fields.stability,
        fields.difficulty,
        fields.elapsed_days,
        fields.scheduled_days,
        fields.reps,
        fields.lapses,
        fields.learning_steps,
        fields.last_review,
        wasNew ? now.toISOString() : card.introduced_at || null,
        now.toISOString(),
        card.id,
        request.user.id,
      );
      db.prepare(`
        INSERT INTO flashcard_reviews (
          id, user_id, deck_id, card_id, rating, reviewed_at, elapsed_days, scheduled_days,
          review_duration_ms, was_new, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        reviewId,
        request.user.id,
        deck.id,
        card.id,
        rating,
        now.toISOString(),
        Math.max(0, Math.floor((now.getTime() - (before.last_review ? new Date(before.last_review).getTime() : now.getTime())) / 86_400_000)),
        fields.scheduled_days,
        Number(request.body?.durationMs) > 0 ? Math.round(Number(request.body.durationMs)) : null,
        wasNew ? 1 : 0,
        JSON.stringify({ cardTemplateId: card.card_template_id, beforeState: before.state }),
      );
      if (completed) {
        db.prepare('DELETE FROM flashcard_sessions WHERE user_id = ? AND deck_id = ?').run(request.user.id, deck.id);
      } else {
        db.prepare(`
          UPDATE flashcard_sessions SET position = ?, ratings_json = ?, updated_at = ?
          WHERE user_id = ? AND deck_id = ?
        `).run(nextPosition, JSON.stringify(ratings), now.toISOString(), request.user.id, deck.id);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    if (completed) {
      return {
        completed: true,
        summary: sessionSummary(ratings, session.started_at, now),
        session: null,
      };
    }
    return {
      completed: false,
      summary: null,
      session: sessionDto(db, request.user.id, deck.id, getSessionRow(db, request.user.id, deck.id)),
    };
  });

  app.post('/api/flashcards/decks/:id/undo', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const session = getSessionRow(db, request.user.id, deck.id);
    if (!session) return fail(reply, 409, '复习会话不存在');
    const position = Number(session.position || 0);
    const ratings = parseJson(session.ratings_json, []);
    if (position <= 0 || !ratings.length) return fail(reply, 409, '已经是第一张');
    const last = ratings[position - 1];
    const card = db.prepare('SELECT * FROM flashcard_cards WHERE id = ? AND user_id = ?').get(last.cardId, request.user.id);
    if (!card || !last.before) return fail(reply, 409, '无法返回上一张');
    const before = last.before;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`
        UPDATE flashcard_cards SET due = ?, stability = ?, difficulty = ?, elapsed_days = ?, scheduled_days = ?,
          reps = ?, lapses = ?, learning_steps = ?, state = ?, last_review = ?, introduced_at = ?,
          suspended = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        before.due ?? null,
        Number(before.stability || 0),
        Number(before.difficulty || 0),
        Number(before.elapsed_days || 0),
        Number(before.scheduled_days || 0),
        Number(before.reps || 0),
        Number(before.lapses || 0),
        Number(before.learning_steps || 0),
        Number(before.state || 0),
        before.last_review ?? null,
        before.introduced_at ?? null,
        Number(before.suspended || 0),
        nowIso(),
        card.id,
        request.user.id,
      );
      if (last.reviewId) db.prepare('DELETE FROM flashcard_reviews WHERE id = ? AND user_id = ?').run(last.reviewId, request.user.id);
      ratings.pop();
      db.prepare(`
        UPDATE flashcard_sessions SET position = ?, ratings_json = ?, updated_at = ?
        WHERE user_id = ? AND deck_id = ?
      `).run(position - 1, JSON.stringify(ratings), nowIso(), request.user.id, deck.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { session: sessionDto(db, request.user.id, deck.id, getSessionRow(db, request.user.id, deck.id)) };
  });

  app.get('/api/flashcards/stats', { preHandler: auth }, async (request) => {
    return { stats: flashcardGlobalStats(db, request.user.id) };
  });

  app.post('/api/flashcards/import', { preHandler: auth }, async (request, reply) => {
    let buffer = null;
    let filename = '';
    let requestedName = '';
    try {
      for await (const part of request.parts()) {
        if (part.type === 'file' && part.fieldname === 'file') {
          if (buffer) throw new Error('一次只能导入一个词书包');
          const chunks = [];
          let size = 0;
          for await (const chunk of part.file) {
            size += chunk.length;
            if (size > 50 * 1024 * 1024) throw new Error('词书包不能超过 50MB');
            chunks.push(chunk);
          }
          buffer = Buffer.concat(chunks);
          filename = String(part.filename || 'flashcards');
        } else if (part.type === 'field' && part.fieldname === 'name') {
          requestedName = String(part.value || '');
        } else if (part.type === 'file') {
          part.file.resume();
        }
      }
      if (!buffer) throw new Error('请选择词书包或 CSV 文件');
      const summary = /\.csv$/i.test(filename)
        ? await importFlashcardCsv({ db, userId: request.user.id, dataDir, buffer, filename: requestedName || filename })
        : await importFlashcardPack({ db, userId: request.user.id, dataDir, buffer });
      return { ok: true, summary };
    } catch (error) {
      return fail(reply, 400, error.message || '导入词书本失败');
    }
  });

  app.get('/api/flashcards/decks/:id/export', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    try {
      const result = await exportFlashcardDeck({
        db,
        userId: request.user.id,
        dataDir,
        deckId: deck.id,
        includeProgress: String(request.query?.includeProgress || '') === '1',
      });
      reply.header('Content-Type', 'application/zip');
      reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(result.filename)}"`);
      return reply.send(result.buffer);
    } catch (error) {
      return fail(reply, 400, error.message || '导出词书失败');
    }
  });

  app.get('/api/flashcards/import-template.csv', { preHandler: auth }, async (request, reply) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="flashcard-import.csv"');
    return reply.send('\uFEFFnote_id,front,back,tags\n');
  });

  app.get('/api/flashcards/template-pack', { preHandler: auth }, async (request, reply) => {
    const full = path.join(appRoot, 'templates', 'flashcards', '词书模板包.zip');
    try {
      const stat = await fsp.stat(full);
      reply.header('Content-Type', 'application/zip');
      reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent('词书模板包.zip')}`);
      reply.header('Content-Length', String(stat.size));
      return reply.send(fs.createReadStream(full));
    } catch {
      return fail(reply, 404, '词书模板包不存在');
    }
  });

  app.post('/api/flashcards/decks/:id/assets', { preHandler: auth }, async (request, reply) => {
    const deck = ownDeck(request.user.id, request.params.id);
    if (!deck) return fail(reply, 404, '词书不存在');
    const uploaded = [];
    let total = 0;
    try {
      for await (const part of request.parts()) {
        if (part.type !== 'file' || part.fieldname !== 'files') {
          if (part.type === 'file') part.file.resume();
          continue;
        }
        if (uploaded.length >= 20) throw new Error('一次最多上传 20 个资源');
        const chunks = [];
        let size = 0;
        for await (const chunk of part.file) {
          size += chunk.length;
          total += chunk.length;
          if (size > 20 * 1024 * 1024) throw new Error(`${part.filename || '文件'} 超过 20MB`);
          if (total > 80 * 1024 * 1024) throw new Error('本次上传资源总大小超过 80MB');
          chunks.push(chunk);
        }
        const buffer = Buffer.concat(chunks);
        const imageType = detectImage(buffer);
        const audioType = imageType ? null : detectAudio(part, buffer);
        const type = imageType || audioType;
        if (!type) throw new Error(`${part.filename || '文件'} 不是支持的图片或音频格式`);
        let data = buffer;
        if (imageType && type === IMAGE_TYPES.svg) data = Buffer.from(sanitizeSvg(buffer.toString('utf8')), 'utf8');
        const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 12);
        const base = safeAssetName(
          path.basename(part.filename || 'asset', path.extname(part.filename || '')),
          'asset',
        ).replace(/\.[^.]+$/, '');
        const filename = `${hash}-${base}${type.ext}`;
        const relativePath = `${request.user.id}/${deck.id}/${filename}`;
        const targetDir = path.join(flashcardAssetsRoot, request.user.id, deck.id);
        const target = path.join(targetDir, filename);
        await fsp.mkdir(targetDir, { recursive: true });
        if (!fs.existsSync(target)) await fsp.writeFile(target, data);
        let row = db.prepare('SELECT * FROM flashcard_assets WHERE deck_id = ? AND filename = ?').get(deck.id, filename);
        if (!row) {
          const id = crypto.randomUUID();
          db.prepare(`
            INSERT INTO flashcard_assets (id, user_id, deck_id, filename, mime, path, size, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(id, request.user.id, deck.id, filename, type.mime, relativePath, data.length, nowIso());
          row = db.prepare('SELECT * FROM flashcard_assets WHERE id = ?').get(id);
        }
        uploaded.push({
          filename,
          mime: type.mime,
          size: data.length,
          url: flashcardAssetUrl(deck.id, filename),
        });
      }
      if (!uploaded.length) throw new Error('请选择要上传的图片或音频');
      return { assets: uploaded };
    } catch (error) {
      return fail(reply, 400, error.message || '上传资源失败');
    }
  });

  app.get('/api/flashcards/assets/:deckId/:filename', { preHandler: auth }, async (request, reply) => {
    const deckId = String(request.params.deckId || '');
    const filename = path.basename(String(request.params.filename || ''));
    if (!deckId || !filename || filename !== String(request.params.filename || '')) {
      return fail(reply, 404, '资源不存在');
    }
    const deck = ownDeck(request.user.id, deckId);
    if (!deck) return fail(reply, 404, '资源不存在');
    const row = db.prepare('SELECT * FROM flashcard_assets WHERE deck_id = ? AND filename = ? AND user_id = ?').get(
      deckId,
      filename,
      request.user.id,
    );
    if (!row) return fail(reply, 404, '资源不存在');
    const root = path.resolve(flashcardAssetsRoot);
    const full = path.resolve(root, row.path);
    if (!full.startsWith(`${root}${path.sep}`)) return fail(reply, 404, '资源不存在');
    try {
      await fsp.access(full);
    } catch {
      return fail(reply, 404, '资源文件缺失');
    }
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    reply.header('X-Content-Type-Options', 'nosniff');
    const isSvg = String(row.mime).includes('svg');
    if (isSvg) reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    reply.type(row.mime || 'application/octet-stream');
    if (!isSvg) return reply.send(fs.createReadStream(full));
    try {
      const svg = await fsp.readFile(full, 'utf8');
      return reply.send(ensureSvgIntrinsicSize(svg));
    } catch {
      return fail(reply, 404, '资源文件缺失');
    }
  });
}

export function flashcardGlobalSummary(db, userId) {
  const decks = db.prepare('SELECT id, settings_json FROM flashcard_decks WHERE user_id = ?').all(userId);
  let dueReviews = 0;
  let newAvailable = 0;
  let mastered = 0;
  let totalCards = 0;
  for (const deck of decks) {
    const stats = deckStats(db, userId, deck.id);
    if (!stats) continue;
    dueReviews += stats.dueReviews;
    newAvailable += stats.newAvailable;
    mastered += stats.mastered;
    totalCards += stats.totalCards;
  }
  const dayStart = localDayStart().toISOString();
  const todayReviewed = Number(
    db.prepare('SELECT COUNT(*) AS count FROM flashcard_reviews WHERE user_id = ? AND reviewed_at >= ?')
      .get(userId, dayStart).count || 0,
  );
  const weekStart = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const weekRows = db.prepare('SELECT rating FROM flashcard_reviews WHERE user_id = ? AND reviewed_at >= ?').all(userId, weekStart);
  const remembered = weekRows.filter((row) => Number(row.rating) >= 3).length;
  return {
    deckCount: decks.length,
    dueReviews,
    newAvailable,
    dueTotal: dueReviews + newAvailable,
    mastered,
    totalCards,
    todayReviewed,
    retention7d: weekRows.length ? Math.round((remembered / weekRows.length) * 100) : 0,
  };
}

export function flashcardGlobalStats(db, userId) {
  const summary = flashcardGlobalSummary(db, userId);
  const noteCount = Number(
    db.prepare('SELECT COUNT(*) AS count FROM flashcard_notes WHERE user_id = ?').get(userId).count || 0,
  );
  const dates = new Set(
    db.prepare(`
      SELECT DISTINCT substr(datetime(reviewed_at, 'localtime'), 1, 10) AS day
      FROM flashcard_reviews WHERE user_id = ?
    `).all(userId).map((row) => row.day),
  );
  let streak = 0;
  const cursor = new Date();
  if (!dates.has(localDate(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (dates.has(localDate(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return {
    ...summary,
    noteCount,
    streak,
    ratingCounts: ratingCounts(
      db.prepare('SELECT rating FROM flashcard_reviews WHERE user_id = ?').all(userId).map((row) => ({ rating: row.rating })),
    ),
  };
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
