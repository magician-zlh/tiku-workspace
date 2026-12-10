import crypto from 'node:crypto';
import { FSRS, createEmptyCard, generatorParameters, Rating, State } from 'ts-fsrs';

export const FLASHCARD_FIELD_TYPES = ['text', 'longtext', 'image', 'audio', 'formula', 'number', 'date'];
export const FLASHCARD_CARD_DISPLAYS = ['text', 'audio', 'image', 'formula'];

export const DEFAULT_DECK_SETTINGS = {
  newPerDay: 20,
  maxReviewsPerDay: 200,
  desiredRetention: 0.9,
  maximumIntervalDays: 365,
  newOrder: 'sequence',
};

export const DEFAULT_TEMPLATE = {
  name: '基础问答',
  fields: [
    { key: 'front', label: '正面', type: 'text', required: true },
    { key: 'back', label: '背面', type: 'longtext', required: true },
  ],
  cardTemplates: [
    {
      id: 'forward',
      name: '正面 → 背面',
      enabled: true,
      front: [{ field: 'front', display: 'text' }],
      back: [{ field: 'back', display: 'text' }],
    },
  ],
};

export function nowIso() {
  return new Date().toISOString();
}

export function parseJson(value, fallback) {
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function clamp(value, min, max, fallback = min) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

export function localDayStart(date = new Date()) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

export function daysBetween(from, to) {
  if (!from) return 0;
  const start = new Date(from).getTime();
  const end = new Date(to).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

function cleanText(value, max = 200) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function slug(value, fallback = 'item') {
  const result = String(value || '')
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return result || fallback;
}

export function normalizeTemplatePayload(payload = {}) {
  const name = cleanText(payload.name, 80) || '未命名模板';
  const sourceFields = Array.isArray(payload.fields) ? payload.fields : [];
  const fields = [];
  const fieldKeys = new Set();
  for (const raw of sourceFields) {
    const key = slug(raw?.key, '');
    if (!key || !/^[A-Za-z0-9_]+$/.test(key)) throw new Error('字段 key 只能包含字母、数字和下划线');
    if (fieldKeys.has(key)) throw new Error(`字段 key 重复：${key}`);
    fieldKeys.add(key);
    const type = FLASHCARD_FIELD_TYPES.includes(raw?.type) ? raw.type : 'text';
    fields.push({
      key,
      label: cleanText(raw?.label, 60) || key,
      type,
      required: Boolean(raw?.required),
      ...(raw?.help ? { help: cleanText(raw.help, 200) } : {}),
      ...(raw?.default !== undefined ? { default: raw.default } : {}),
    });
  }
  if (!fields.length) throw new Error('模板至少需要一个字段');

  const sourceCards = Array.isArray(payload.cardTemplates)
    ? payload.cardTemplates
    : Array.isArray(payload.card_templates)
      ? payload.card_templates
      : [];
  const cardTemplates = [];
  const cardIds = new Set();
  for (const raw of sourceCards) {
    const id = slug(raw?.id, '');
    if (!id) throw new Error('卡片模板 id 不能为空');
    if (cardIds.has(id)) throw new Error(`卡片模板 id 重复：${id}`);
    cardIds.add(id);
    const normalizeRefs = (refs, label) => {
      if (!Array.isArray(refs) || !refs.length) throw new Error(`卡片模板「${id}」的${label}至少需要一个字段`);
      return refs.map((ref) => {
        const field = String(ref?.field || '');
        if (!fieldKeys.has(field)) throw new Error(`卡片模板「${id}」引用了不存在的字段：${field}`);
        return {
          field,
          ...(FLASHCARD_CARD_DISPLAYS.includes(ref?.display) ? { display: ref.display } : {}),
          ...(ref?.prefix ? { prefix: cleanText(ref.prefix, 80) } : {}),
          ...(ref?.suffix ? { suffix: cleanText(ref.suffix, 80) } : {}),
          ...(ref?.separator ? { separator: cleanText(ref.separator, 20) } : {}),
        };
      });
    };
    cardTemplates.push({
      id,
      name: cleanText(raw?.name, 80) || id,
      enabled: raw?.enabled !== false,
      front: normalizeRefs(raw?.front, '正面'),
      back: normalizeRefs(raw?.back, '背面'),
    });
  }
  if (!cardTemplates.some((item) => item.enabled)) throw new Error('模板至少需要启用一张卡片模板');
  return { name, fields, cardTemplates };
}

export function templateDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    fields: parseJson(row.fields_json, []),
    cardTemplates: parseJson(row.card_templates_json, []),
    externalId: row.external_id || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function normalizeDeckSettings(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  return {
    newPerDay: Math.round(clamp(source.newPerDay ?? source.new_per_day, 0, 2000, DEFAULT_DECK_SETTINGS.newPerDay)),
    maxReviewsPerDay: Math.round(
      clamp(source.maxReviewsPerDay ?? source.max_reviews_per_day, 1, 5000, DEFAULT_DECK_SETTINGS.maxReviewsPerDay),
    ),
    desiredRetention: Number(
      clamp(source.desiredRetention ?? source.desired_retention, 0.7, 0.99, DEFAULT_DECK_SETTINGS.desiredRetention).toFixed(2),
    ),
    maximumIntervalDays: Math.round(
      clamp(source.maximumIntervalDays ?? source.maximum_interval_days, 1, 3650, DEFAULT_DECK_SETTINGS.maximumIntervalDays),
    ),
    newOrder: String(source.newOrder ?? source.order ?? DEFAULT_DECK_SETTINGS.newOrder) === 'random' ? 'random' : 'sequence',
  };
}

export function deckDto(row, stats = null) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    templateId: row.template_id,
    settings: normalizeDeckSettings(parseJson(row.settings_json, {})),
    tags: parseJson(row.tags_json, []),
    sourcePackId: row.source_pack_id || null,
    externalId: row.external_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    stats,
  };
}

export function noteDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    deckId: row.deck_id,
    externalId: row.external_id,
    fields: parseJson(row.fields_json, {}),
    tags: parseJson(row.tags_json, []),
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function enabledCardTemplates(template) {
  return (template?.cardTemplates || []).filter((item) => item.enabled !== false);
}

export function templateSignature(template) {
  const fields = (template?.fields || [])
    .map((field) => ({ key: field.key, type: field.type, required: Boolean(field.required) }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const cards = (template?.cardTemplates || [])
    .filter((item) => item.enabled !== false)
    .map((item) => ({
      id: item.id,
      front: (item.front || []).map((ref) => ref.field),
      back: (item.back || []).map((ref) => ref.field),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({ fields, cards });
}

export function fsrsCardFromRow(row) {
  return {
    due: row.due ? new Date(row.due) : new Date(),
    stability: Number(row.stability || 0),
    difficulty: Number(row.difficulty || 0),
    elapsed_days: Number(row.elapsed_days || 0),
    scheduled_days: Number(row.scheduled_days || 0),
    reps: Number(row.reps || 0),
    lapses: Number(row.lapses || 0),
    learning_steps: Number(row.learning_steps || 0),
    state: Number(row.state || 0),
    last_review: row.last_review ? new Date(row.last_review) : undefined,
  };
}

export function cardBeforeSnapshot(row) {
  return {
    due: row.due,
    stability: row.stability,
    difficulty: row.difficulty,
    elapsed_days: row.elapsed_days,
    scheduled_days: row.scheduled_days,
    reps: row.reps,
    lapses: row.lapses,
    learning_steps: row.learning_steps,
    state: row.state,
    last_review: row.last_review,
    introduced_at: row.introduced_at,
    suspended: row.suspended,
  };
}

export function fsrsCardFields(card) {
  return {
    due: card.due ? new Date(card.due).toISOString() : null,
    stability: Number(card.stability || 0),
    difficulty: Number(card.difficulty || 0),
    elapsed_days: Number(card.elapsed_days || 0),
    scheduled_days: Number(card.scheduled_days || 0),
    reps: Number(card.reps || 0),
    lapses: Number(card.lapses || 0),
    learning_steps: Number(card.learning_steps || 0),
    state: Number(card.state || 0),
    last_review: card.last_review ? new Date(card.last_review).toISOString() : null,
  };
}

export function makeFsrs(settings) {
  return new FSRS(
    generatorParameters({
      request_retention: normalizeDeckSettings(settings).desiredRetention,
      maximum_interval: normalizeDeckSettings(settings).maximumIntervalDays,
      enable_fuzz: false,
      enable_short_term: true,
    }),
  );
}

export function emptyCard(now = new Date()) {
  return createEmptyCard(now);
}

export function cardTemplateFor(template, cardTemplateId) {
  return (template?.cardTemplates || []).find((item) => item.id === cardTemplateId && item.enabled !== false) || null;
}

export function cardDto(db, cardRow) {
  if (!cardRow) return null;
  const note = db.prepare('SELECT * FROM flashcard_notes WHERE id = ?').get(cardRow.note_id);
  const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ?').get(cardRow.deck_id);
  const templateRow = deck ? db.prepare('SELECT * FROM flashcard_templates WHERE id = ?').get(deck.template_id) : null;
  const template = templateDto(templateRow);
  const cardTemplate = cardTemplateFor(template, cardRow.card_template_id);
  if (!note || !deck || !template || !cardTemplate) return null;
  return {
    id: cardRow.id,
    noteId: cardRow.note_id,
    deckId: cardRow.deck_id,
    cardTemplateId: cardRow.card_template_id,
    noteExternalId: note.external_id,
    fields: parseJson(note.fields_json, {}),
    tags: parseJson(note.tags_json, []),
    templateName: cardTemplate.name,
    front: cardTemplate.front,
    back: cardTemplate.back,
    state: Number(cardRow.state || 0),
    due: cardRow.due,
    stability: Number(cardRow.stability || 0),
    difficulty: Number(cardRow.difficulty || 0),
    reps: Number(cardRow.reps || 0),
    lapses: Number(cardRow.lapses || 0),
    suspended: Boolean(cardRow.suspended),
  };
}

export function deckStats(db, userId, deckId, now = new Date()) {
  const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(deckId, userId);
  if (!deck) return null;
  const templateRow = db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(deck.template_id, userId);
  const template = templateDto(templateRow);
  const enabled = enabledCardTemplates(template).map((item) => item.id);
  const settings = normalizeDeckSettings(parseJson(deck.settings_json, {}));
  const nowText = now.toISOString();
  const dayStart = localDayStart(now).toISOString();
  const noCards = { dueReviews: 0, newAvailable: 0, dueTotal: 0, newTotal: 0, totalCards: 0, mastered: 0, todayReviewed: 0 };
  if (!enabled.length) {
    return {
      ...noCards,
      noteCount: Number(db.prepare('SELECT COUNT(*) AS count FROM flashcard_notes WHERE deck_id = ?').get(deckId).count || 0),
      settings,
      retention7d: 0,
    };
  }
  const placeholders = enabled.map(() => '?').join(',');
  const base = [userId, deckId, ...enabled];
  const dueReviews = Number(
    db.prepare(`
      SELECT COUNT(*) AS count FROM flashcard_cards
      WHERE user_id = ? AND deck_id = ? AND suspended = 0 AND state <> 0
        AND due IS NOT NULL AND due <= ? AND card_template_id IN (${placeholders})
    `).get(userId, deckId, nowText, ...enabled).count || 0,
  );
  const newTotal = Number(
    db.prepare(`
      SELECT COUNT(*) AS count FROM flashcard_cards
      WHERE user_id = ? AND deck_id = ? AND suspended = 0 AND state = 0
        AND card_template_id IN (${placeholders})
    `).get(...base).count || 0,
  );
  const totalCards = Number(
    db.prepare(`
      SELECT COUNT(*) AS count FROM flashcard_cards
      WHERE user_id = ? AND deck_id = ? AND card_template_id IN (${placeholders})
    `).get(...base).count || 0,
  );
  const introducedToday = Number(
    db.prepare(`
      SELECT COUNT(*) AS count FROM flashcard_cards
      WHERE user_id = ? AND deck_id = ? AND introduced_at IS NOT NULL AND introduced_at >= ?
        AND card_template_id IN (${placeholders})
    `).get(...base, dayStart).count || 0,
  );
  const todayReviewed = Number(
    db.prepare(`
      SELECT COUNT(*) AS count FROM flashcard_reviews
      WHERE user_id = ? AND deck_id = ? AND reviewed_at >= ?
    `).get(userId, deckId, dayStart).count || 0,
  );
  const newAvailable = Math.max(0, Math.min(settings.newPerDay - introducedToday, newTotal));
  const mastered = Number(
    db.prepare(`
      SELECT COUNT(*) AS count FROM flashcard_cards
      WHERE user_id = ? AND deck_id = ? AND suspended = 0 AND state = 2 AND stability >= 21
        AND card_template_id IN (${placeholders})
    `).get(...base).count || 0,
  );
  const weekStart = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const weekReviews = db.prepare(`
    SELECT rating FROM flashcard_reviews
    WHERE user_id = ? AND deck_id = ? AND reviewed_at >= ?
  `).all(userId, deckId, weekStart);
  const remembered = weekReviews.filter((row) => Number(row.rating) >= 3).length;
  const noteCount = Number(
    db.prepare('SELECT COUNT(*) AS count FROM flashcard_notes WHERE deck_id = ?').get(deckId).count || 0,
  );
  return {
    dueReviews,
    newAvailable,
    dueTotal: dueReviews + newAvailable,
    newTotal,
    totalCards,
    mastered,
    todayReviewed,
    noteCount,
    settings,
    retention7d: weekReviews.length ? Math.round((remembered / weekReviews.length) * 100) : 0,
  };
}

export function ratingCounts(ratings) {
  const counts = { again: 0, hard: 0, good: 0, easy: 0 };
  for (const entry of ratings) {
    if (Number(entry?.rating) === 1) counts.again += 1;
    else if (Number(entry?.rating) === 2) counts.hard += 1;
    else if (Number(entry?.rating) === 3) counts.good += 1;
    else if (Number(entry?.rating) === 4) counts.easy += 1;
  }
  return counts;
}

export function ratingLabel(rating) {
  return ['again', 'hard', 'good', 'easy'][Number(rating) - 1] || 'again';
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function buildQueue(db, userId, deckId, now = new Date()) {
  const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(deckId, userId);
  if (!deck) return null;
  const templateRow = db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(deck.template_id, userId);
  const template = templateDto(templateRow);
  const enabled = enabledCardTemplates(template).map((item) => item.id);
  if (!enabled.length) return { deck, queue: [] };
  const settings = normalizeDeckSettings(parseJson(deck.settings_json, {}));
  const dayStart = localDayStart(now).toISOString();
  const nowText = now.toISOString();
  const placeholders = enabled.map(() => '?').join(',');
  const reviewsToday = Number(
    db.prepare('SELECT COUNT(*) AS count FROM flashcard_reviews WHERE user_id = ? AND deck_id = ? AND reviewed_at >= ?')
      .get(userId, deckId, dayStart).count || 0,
  );
  const introducedToday = Number(
    db.prepare(`
      SELECT COUNT(*) AS count FROM flashcard_cards
      WHERE user_id = ? AND deck_id = ? AND introduced_at IS NOT NULL AND introduced_at >= ?
        AND card_template_id IN (${placeholders})
    `).get(userId, deckId, dayStart, ...enabled).count || 0,
  );
  const reviewRemaining = Math.max(0, settings.maxReviewsPerDay - reviewsToday);
  const newRemaining = Math.max(0, settings.newPerDay - introducedToday);
  if (!reviewRemaining) return { deck, queue: [] };
  const dueRows = db.prepare(`
    SELECT * FROM flashcard_cards
    WHERE user_id = ? AND deck_id = ? AND suspended = 0 AND state <> 0
      AND due IS NOT NULL AND due <= ? AND card_template_id IN (${placeholders})
    ORDER BY due ASC, id ASC
    LIMIT ?
  `).all(userId, deckId, nowText, ...enabled, reviewRemaining);
  const newLimit = Math.max(0, Math.min(newRemaining, reviewRemaining - dueRows.length));
  let newRows = [];
  if (newLimit) {
    const rows = db.prepare(`
      SELECT c.* FROM flashcard_cards c
      JOIN flashcard_notes n ON n.id = c.note_id
      WHERE c.user_id = ? AND c.deck_id = ? AND c.suspended = 0 AND c.state = 0
        AND c.card_template_id IN (${placeholders})
      ORDER BY n.sort_order ASC, c.created_at ASC, c.id ASC
      LIMIT ?
    `).all(userId, deckId, ...enabled, Math.max(newLimit, 200));
    newRows = settings.newOrder === 'random' ? shuffle(rows) : rows;
    newRows = newRows.slice(0, newLimit);
  }
  const queue = [];
  if (dueRows.length && newRows.length) {
    const gap = Math.max(1, Math.floor(dueRows.length / newRows.length));
    let dueIndex = 0;
    let newIndex = 0;
    while (dueIndex < dueRows.length || newIndex < newRows.length) {
      for (let i = 0; i < gap && dueIndex < dueRows.length; i += 1) queue.push(dueRows[dueIndex++]);
      if (newIndex < newRows.length) queue.push(newRows[newIndex++]);
    }
  } else {
    queue.push(...dueRows, ...newRows);
  }
  return { deck, queue };
}

export function getSessionRow(db, userId, deckId) {
  return db.prepare('SELECT * FROM flashcard_sessions WHERE user_id = ? AND deck_id = ?').get(userId, deckId);
}

export function sessionSummary(ratings, startedAt, now = new Date()) {
  const counts = ratingCounts(ratings);
  const total = ratings.length;
  const remembered = counts.good + counts.easy;
  return {
    total,
    remembered,
    percent: total ? Math.round((remembered / total) * 100) : 0,
    counts,
    durationSeconds: Math.max(1, Math.round((now.getTime() - new Date(startedAt).getTime()) / 1000)),
  };
}

export function sessionDto(db, userId, deckId, sessionRow) {
  if (!sessionRow) return null;
  const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(deckId, userId);
  if (!deck) return null;
  const queue = parseJson(sessionRow.queue_json, []);
  const position = Math.max(0, Math.min(Number(sessionRow.position || 0), queue.length));
  const ratings = parseJson(sessionRow.ratings_json, []);
  const currentRow = position < queue.length ? db.prepare('SELECT * FROM flashcard_cards WHERE id = ?').get(queue[position]) : null;
  return {
    deck: deckDto(deck, deckStats(db, userId, deckId)),
    session: {
      deckId,
      position,
      total: queue.length,
      queue: queue.map((id, index) => ({
        index: index + 1,
        status: index < position ? 'done' : index === position ? 'current' : 'pending',
      })),
      startedAt: sessionRow.started_at,
      updatedAt: sessionRow.updated_at,
      counts: ratingCounts(ratings),
    },
    currentCard: currentRow ? cardDto(db, currentRow) : null,
  };
}

export function ensureSession(db, userId, deckId, now = new Date()) {
  const existing = getSessionRow(db, userId, deckId);
  if (existing) return existing;
  const result = buildQueue(db, userId, deckId, now);
  if (!result || !result.queue.length) return null;
  const stamp = now.toISOString();
  db.prepare(`
    INSERT INTO flashcard_sessions (user_id, deck_id, queue_json, position, ratings_json, started_at, updated_at)
    VALUES (?, ?, ?, 0, '[]', ?, ?)
  `).run(userId, deckId, JSON.stringify(result.queue.map((row) => row.id)), stamp, stamp);
  return getSessionRow(db, userId, deckId);
}

export function clearSessionsForDeck(db, userId, deckId) {
  db.prepare('DELETE FROM flashcard_sessions WHERE user_id = ? AND deck_id = ?').run(userId, deckId);
}

export function clearSessionsForTemplate(db, userId, templateId) {
  const decks = db.prepare('SELECT id FROM flashcard_decks WHERE user_id = ? AND template_id = ?').all(userId, templateId);
  for (const deck of decks) clearSessionsForDeck(db, userId, deck.id);
}

export function ensureCardsForNote(db, userId, deckId, noteId, template, now = new Date()) {
  const existing = new Set(
    db.prepare('SELECT card_template_id FROM flashcard_cards WHERE note_id = ? AND user_id = ?')
      .all(noteId, userId)
      .map((row) => row.card_template_id),
  );
  const stamp = now.toISOString();
  for (const cardTemplate of enabledCardTemplates(template)) {
    if (existing.has(cardTemplate.id)) continue;
    const fields = fsrsCardFields(createEmptyCard(now));
    db.prepare(`
      INSERT INTO flashcard_cards (
        id, user_id, deck_id, note_id, card_template_id, state, due, stability, difficulty,
        elapsed_days, scheduled_days, reps, lapses, learning_steps, last_review,
        introduced_at, suspended, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)
    `).run(
      `${noteId}:${cardTemplate.id}`,
      userId,
      deckId,
      noteId,
      cardTemplate.id,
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
      stamp,
      stamp,
    );
    existing.add(cardTemplate.id);
  }
}

export function syncCardsForDeck(db, userId, deckId, template, now = new Date()) {
  const noteRows = db.prepare('SELECT * FROM flashcard_notes WHERE deck_id = ? AND user_id = ?').all(deckId, userId);
  const existing = db.prepare('SELECT * FROM flashcard_cards WHERE deck_id = ? AND user_id = ?').all(deckId, userId);
  const existingMap = new Map(existing.map((row) => [`${row.note_id}\u0000${row.card_template_id}`, row]));
  const enabled = enabledCardTemplates(template);
  const enabledIds = new Set(enabled.map((item) => item.id));
  const stamp = now.toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const note of noteRows) {
      for (const cardTemplate of enabled) {
        const key = `${note.id}\u0000${cardTemplate.id}`;
        if (!existingMap.has(key)) {
          ensureCardsForNote(db, userId, deckId, note.id, { ...template, cardTemplates: [cardTemplate] }, now);
        }
      }
    }
    for (const row of existing) {
      const shouldSuspend = !enabledIds.has(row.card_template_id) ? 1 : 0;
      if (Number(row.suspended) !== shouldSuspend) {
        db.prepare('UPDATE flashcard_cards SET suspended = ?, updated_at = ? WHERE id = ?').run(
          shouldSuspend,
          stamp,
          row.id,
        );
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createTemplateRow(db, userId, payload, externalId = '') {
  const template = normalizeTemplatePayload(payload);
  const id = crypto.randomUUID();
  const stamp = nowIso();
  db.prepare(`
    INSERT INTO flashcard_templates (id, user_id, name, fields_json, card_templates_json, external_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, userId, template.name, JSON.stringify(template.fields), JSON.stringify(template.cardTemplates), externalId, stamp, stamp);
  return db.prepare('SELECT * FROM flashcard_templates WHERE id = ?').get(id);
}

export function createDeckRow(db, userId, { name, description = '', templateId, template, settings, tags = [], sourcePackId = null, externalId = null }) {
  const deckName = cleanText(name, 80);
  if (!deckName) throw new Error('词书名称不能为空');
  let templateRow = null;
  if (templateId) {
    templateRow = db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(templateId, userId);
    if (!templateRow) throw new Error('模板不存在');
  } else {
    templateRow = createTemplateRow(db, userId, template || DEFAULT_TEMPLATE, externalId || '');
  }
  const id = crypto.randomUUID();
  const stamp = nowIso();
  db.prepare(`
    INSERT INTO flashcard_decks (
      id, user_id, template_id, name, description, settings_json, tags_json, source_pack_id, external_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    templateRow.id,
    deckName,
    cleanText(description, 500),
    JSON.stringify(normalizeDeckSettings(settings || {})),
    JSON.stringify(Array.isArray(tags) ? tags.map((tag) => cleanText(tag, 30)).filter(Boolean) : []),
    sourcePackId || null,
    externalId || null,
    stamp,
    stamp,
  );
  return db.prepare('SELECT * FROM flashcard_decks WHERE id = ?').get(id);
}

export function noteCardSummary(db, noteId) {
  const row = db.prepare(`
    SELECT COUNT(*) AS count, MIN(due) AS min_due
    FROM flashcard_cards WHERE note_id = ? AND suspended = 0
  `).get(noteId);
  return { cardCount: Number(row?.count || 0), nextDue: row?.min_due || null };
}

export function validateNoteFields(template, fields) {
  const values = fields && typeof fields === 'object' ? fields : {};
  for (const field of template.fields || []) {
    if (field.required) {
      const value = values[field.key];
      if (value == null || String(value).trim() === '') throw new Error(`请填写「${field.label}」`);
    }
  }
  return values;
}

export function flashcardAssetDir(flashcardAssetsDir, userId, deckId) {
  return `${userId}/${deckId}`;
}

export function safeAssetName(value, fallback = 'file') {
  return (
    String(value || '')
      .normalize('NFKC')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 160) || fallback
  );
}

export function flashcardAssetUrl(deckId, filename) {
  return `/api/flashcards/assets/${encodeURIComponent(deckId)}/${encodeURIComponent(filename)}`;
}

export const FLASHCARD_RATINGS = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

export { Rating, State };

export function flashcardUpcoming(db, userId, days = 7) {
  const result = [];
  const base = localDayStart(new Date());
  for (let index = 0; index < days; index += 1) {
    const start = new Date(base);
    start.setDate(base.getDate() + index);
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    const count = Number(
      db.prepare(`
        SELECT COUNT(*) AS count FROM flashcard_cards
        WHERE user_id = ? AND suspended = 0 AND state <> 0
          AND due IS NOT NULL AND due >= ? AND due < ?
      `).get(userId, start.toISOString(), end.toISOString()).count || 0,
    );
    result.push({
      date: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
      label: index === 0 ? '今天' : ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][start.getDay()],
      count,
      isToday: index === 0,
    });
  }
  return result;
}

export function deckUpcoming(db, userId, deckId, days = 7) {
  const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(deckId, userId);
  if (!deck) return [];
  const template = templateDto(db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(deck.template_id, userId));
  const enabled = enabledCardTemplates(template).map((item) => item.id);
  if (!enabled.length) return [];
  const placeholders = enabled.map(() => '?').join(',');
  const result = [];
  const base = localDayStart(new Date());
  for (let index = 0; index < days; index += 1) {
    const start = new Date(base);
    start.setDate(base.getDate() + index);
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    const count = Number(
      db.prepare(`
        SELECT COUNT(*) AS count FROM flashcard_cards
        WHERE user_id = ? AND deck_id = ? AND suspended = 0 AND state <> 0
          AND due IS NOT NULL AND due >= ? AND due < ? AND card_template_id IN (${placeholders})
      `).get(userId, deckId, start.toISOString(), end.toISOString(), ...enabled).count || 0,
    );
    result.push({
      date: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
      label: index === 0 ? '今天' : ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][start.getDay()],
      count,
      isToday: index === 0,
    });
  }
  return result;
}

export function deckRecentReviews(db, userId, deckId, limit = 3) {
  const rows = db.prepare(`
    SELECT substr(datetime(reviewed_at, 'localtime'), 1, 10) AS day,
      COUNT(*) AS count,
      SUM(CASE WHEN rating >= 3 THEN 1 ELSE 0 END) AS remembered
    FROM flashcard_reviews
    WHERE user_id = ? AND deck_id = ?
    GROUP BY day
    ORDER BY day DESC
    LIMIT ?
  `).all(userId, deckId, limit);
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  return rows.map((row) => {
    const day = String(row.day);
    const label = day === todayKey ? '今天' : day === yesterdayKey ? '昨天' : `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`;
    const count = Number(row.count || 0);
    const remembered = Number(row.remembered || 0);
    return { date: day, label, count, retention: count ? Math.round((remembered / count) * 100) : 0 };
  });
}
