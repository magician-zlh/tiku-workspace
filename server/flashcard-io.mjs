import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import {
  createDeckRow,
  createTemplateRow,
  enabledCardTemplates,
  ensureCardsForNote,
  fsrsCardFields,
  normalizeDeckSettings,
  normalizeTemplatePayload,
  parseJson,
  safeAssetName,
  templateDto,
  templateSignature,
  validateNoteFields,
  nowIso,
} from './flashcards.mjs';

const MAX_PACK_BYTES = 50 * 1024 * 1024;

function fail(message) {
  throw new Error(message);
}

function normalizeZipPath(value) {
  const raw = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = raw.split('/').filter((part) => part && part !== '.');
  if (!parts.length) return '';
  if (parts.some((part) => part === '..' || part.includes('\u0000'))) fail('词书包中的文件路径不合法');
  return parts.join('/');
}

function parseJsonl(text, label) {
  const rows = [];
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      fail(`${label} 第 ${index + 1} 行不是合法 JSON`);
    }
  });
  return rows;
}

function parseCsv(text) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        value += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        value += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(value);
      value = '';
    } else if (char === '\n') {
      row.push(value.replace(/\r$/, ''));
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      value = '';
    } else {
      value += char;
    }
  }
  row.push(value.replace(/\r$/, ''));
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

function uniqueDeckName(db, userId, name, excludeId = '') {
  const base = String(name || '导入词书').trim().slice(0, 80) || '导入词书';
  let candidate = base;
  let index = 2;
  while (db.prepare('SELECT id FROM flashcard_decks WHERE user_id = ? AND name = ? AND id <> ?').get(userId, candidate, excludeId || '')) {
    candidate = `${base} (${index})`.slice(0, 80);
    index += 1;
    if (index > 500) fail('无法生成不重复的词书名称');
  }
  return candidate;
}

function templateWithExternal(template, externalId) {
  return { ...template, externalId: externalId || template.externalId || '' };
}

function assetEntry(zip, prefix, value) {
  const rel = normalizeZipPath(String(value || '').replace(/^assets\//, ''));
  if (!rel) return null;
  return {
    rel,
    entry: zip.file(`${prefix}assets/${rel}`) || zip.file(`${prefix}${rel}`) || null,
  };
}

function assetMime(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (['.png'].includes(ext)) return 'image/png';
  if (['.jpg', '.jpeg'].includes(ext)) return 'image/jpeg';
  if (['.gif'].includes(ext)) return 'image/gif';
  if (['.webp'].includes(ext)) return 'image/webp';
  if (['.bmp'].includes(ext)) return 'image/bmp';
  if (['.svg'].includes(ext)) return 'image/svg+xml';
  if (['.mp3'].includes(ext)) return 'audio/mpeg';
  if (['.wav'].includes(ext)) return 'audio/wav';
  if (['.ogg'].includes(ext)) return 'audio/ogg';
  if (['.m4a', '.mp4'].includes(ext)) return 'audio/mp4';
  if (['.aac'].includes(ext)) return 'audio/aac';
  return 'application/octet-stream';
}

async function copyPackAsset({ db, zip, prefix, userId, deckId, flashcardAssetsRoot, cache, rel, createdFiles }) {
  const normalized = normalizeZipPath(rel);
  if (!normalized) fail('资源路径为空');
  const cacheKey = normalized;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const entry = zip.file(`${prefix}assets/${normalized}`) || zip.file(`${prefix}${normalized}`);
  if (!entry) fail(`资源不存在：${normalized}`);
  const buffer = await entry.async('nodebuffer');
  const hash = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
  const ext = path.extname(normalized).toLowerCase();
  const base = safeAssetName(path.basename(normalized, ext), 'asset').replace(/\.[^.]+$/, '');
  const filename = `${hash}-${base}${ext}`;
  const targetDir = path.join(flashcardAssetsRoot, userId, deckId);
  const target = path.join(targetDir, filename);
  await fsp.mkdir(targetDir, { recursive: true });
  if (!fs.existsSync(target)) {
    await fsp.writeFile(target, buffer);
    createdFiles.push(target);
  }
  const mime = assetMime(filename);
  const existing = db.prepare('SELECT * FROM flashcard_assets WHERE deck_id = ? AND filename = ?').get(deckId, filename);
  if (!existing) {
    db.prepare(`
      INSERT INTO flashcard_assets (id, user_id, deck_id, filename, mime, path, size, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, deckId, filename, mime, `${userId}/${deckId}/${filename}`, buffer.length, nowIso());
  }
  cache.set(cacheKey, filename);
  return filename;
}

async function resolveNoteAssets({ db, zip, prefix, userId, deckId, template, fields, flashcardAssetsRoot, cache, createdFiles }) {
  const result = { ...fields };
  for (const field of template.fields || []) {
    if (field.type !== 'image' && field.type !== 'audio') continue;
    const value = String(result[field.key] || '').trim();
    if (!value) continue;
    result[field.key] = await copyPackAsset({
      db,
      zip,
      prefix,
      userId,
      deckId,
      flashcardAssetsRoot,
      cache,
      rel: value,
      createdFiles,
    });
  }
  return result;
}

async function readPack(zip) {
  const manifestKey = Object.keys(zip.files)
    .filter((name) => name.endsWith('manifest.json') && !zip.files[name].dir)
    .sort((a, b) => a.length - b.length)[0];
  if (!manifestKey) fail('词书包缺少 manifest.json');
  const prefix = manifestKey.slice(0, -'manifest.json'.length);
  const manifest = JSON.parse(await zip.file(manifestKey).async('string'));
  if (manifest.schema_version !== 'flashcard-v1') fail('词书包版本不受支持，需要 flashcard-v1');
  const read = async (name) => {
    const entry = zip.file(`${prefix}${name}`);
    if (!entry) fail(`词书包缺少 ${name}`);
    return entry.async('string');
  };
  const templates = parseJsonl(await read(manifest.files?.templates || 'templates.jsonl'), '模板文件');
  const decks = parseJsonl(await read(manifest.files?.decks || 'decks.jsonl'), '词书文件');
  const notes = parseJsonl(await read(manifest.files?.notes || 'notes.jsonl'), '笔记文件');
  let progress = [];
  if (zip.file(`${prefix}progress.jsonl`)) progress = parseJsonl(await zip.file(`${prefix}progress.jsonl`).async('string'), '进度文件');
  return { prefix, manifest, templates, decks, notes, progress };
}

export async function importFlashcardPack({ db, userId, dataDir, buffer }) {
  if (!buffer || buffer.length > MAX_PACK_BYTES) fail('词书包不能超过 50MB');
  const zip = await JSZip.loadAsync(buffer);
  const { prefix, manifest, templates: templateRows, decks: deckRows, notes: noteRows, progress: progressRows } = await readPack(zip);
  const flashcardAssetsRoot = path.join(dataDir, 'flashcard-assets');
  const templatesByExternal = new Map();
  for (const row of templateRows) {
    const externalId = String(row.id || row.external_id || '');
    if (!externalId) fail('模板缺少 id');
    if (templatesByExternal.has(externalId)) fail(`模板 id 重复：${externalId}`);
    templatesByExternal.set(externalId, normalizeTemplatePayload(row));
  }
  const notesByDeck = new Map();
  for (const note of noteRows) {
    const deckId = String(note.deck_id || '');
    if (!deckId) fail('笔记缺少 deck_id');
    if (!notesByDeck.has(deckId)) notesByDeck.set(deckId, []);
    notesByDeck.get(deckId).push(note);
  }
  const progressByKey = new Map();
  for (const row of progressRows) {
    const noteId = String(row.note_id || '');
    const cardTemplateId = String(row.card_template_id || '');
    if (noteId && cardTemplateId) progressByKey.set(`${noteId}\u0000${cardTemplateId}`, row);
  }
  const plan = [];
  for (const deckRow of deckRows) {
    const externalId = String(deckRow.id || '');
    const name = String(deckRow.name || '').trim();
    if (!externalId || !name) fail('词书缺少 id 或名称');
    const templateExternalId = String(deckRow.template_id || '');
    const template = templatesByExternal.get(templateExternalId);
    if (!template) fail(`词书「${name}」引用了不存在的模板：${templateExternalId}`);
    const existing = db.prepare(`
      SELECT * FROM flashcard_decks
      WHERE user_id = ? AND ((source_pack_id IS NOT NULL AND source_pack_id = ? AND external_id = ?) OR external_id = ?)
      LIMIT 1
    `).get(userId, manifest.pack_id || '', externalId, externalId);
    if (existing) {
      const existingTemplate = templateDto(db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(existing.template_id, userId));
      if (!existingTemplate || templateSignature(existingTemplate) !== templateSignature(template)) {
        fail(`词书「${name}」的模板结构与已有词书不一致，已拒绝整包导入`);
      }
    }
    const notes = notesByDeck.get(externalId) || noteRows.filter((note) => !note.deck_id && deckRows.length === 1);
    for (const note of notes) {
      validateNoteFields(template, note.fields || {});
    }
    plan.push({ deckRow, externalId, name, templateExternalId, template, existing, notes });
  }
  if (!plan.length) fail('词书包没有可导入的词书');

  const createdFiles = [];
  const summary = { decks: 0, notes: 0, cards: 0, updatedDecks: 0 };
  try {
    db.exec('BEGIN IMMEDIATE');
    const templateIdByExternal = new Map();
    for (const item of plan) {
      let deck = item.existing;
      if (deck) {
        const updateName = uniqueDeckName(db, userId, item.name, deck.id);
        db.prepare(`
          UPDATE flashcard_decks SET name = ?, description = ?, settings_json = ?, tags_json = ?, updated_at = ?
          WHERE id = ? AND user_id = ?
        `).run(
          updateName,
          String(item.deckRow.description || '').slice(0, 500),
          JSON.stringify(normalizeDeckSettings(item.deckRow.settings || {})),
          JSON.stringify(Array.isArray(item.deckRow.tags) ? item.deckRow.tags : []),
          nowIso(),
          deck.id,
          userId,
        );
        summary.updatedDecks += 1;
      } else {
        let templateId = templateIdByExternal.get(item.templateExternalId);
        if (!templateId) {
          const templateRow = createTemplateRow(db, userId, item.template, item.templateExternalId);
          templateId = templateRow.id;
          templateIdByExternal.set(item.templateExternalId, templateId);
        }
        deck = createDeckRow(db, userId, {
          name: uniqueDeckName(db, userId, item.name),
          description: item.deckRow.description || '',
          templateId,
          settings: item.deckRow.settings || {},
          tags: Array.isArray(item.deckRow.tags) ? item.deckRow.tags : [],
          sourcePackId: manifest.pack_id || null,
          externalId: item.externalId,
        });
        summary.decks += 1;
      }
      const template = templateDto(db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(deck.template_id, userId));
      for (let index = 0; index < item.notes.length; index += 1) {
        const note = item.notes[index];
        const externalId = String(note.id || `note-${index + 1}`);
        const existingNote = db.prepare('SELECT * FROM flashcard_notes WHERE deck_id = ? AND external_id = ?').get(deck.id, externalId);
        const fields = await resolveNoteAssets({
          db,
          zip,
          prefix,
          userId,
          deckId: deck.id,
          template,
          fields: note.fields || {},
          flashcardAssetsRoot,
          cache: new Map(),
          createdFiles,
        });
        validateNoteFields(template, fields);
        if (existingNote) {
          db.prepare('UPDATE flashcard_notes SET fields_json = ?, tags_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(fields), JSON.stringify(Array.isArray(note.tags) ? note.tags : []), nowIso(), existingNote.id);
          continue;
        }
        const noteId = crypto.randomUUID();
        const maxOrder = Number(db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS value FROM flashcard_notes WHERE deck_id = ?').get(deck.id).value || 0);
        db.prepare(`
          INSERT INTO flashcard_notes (id, user_id, deck_id, external_id, fields_json, tags_json, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          noteId,
          userId,
          deck.id,
          externalId,
          JSON.stringify(fields),
          JSON.stringify(Array.isArray(note.tags) ? note.tags : []),
          maxOrder + 10,
          nowIso(),
          nowIso(),
        );
        ensureCardsForNote(db, userId, deck.id, noteId, template, new Date());
        summary.notes += 1;
        summary.cards += enabledCardTemplates(template).length;
        if (!item.existing) {
          for (const cardTemplate of enabledCardTemplates(template)) {
            const progress = progressByKey.get(`${externalId}\u0000${cardTemplate.id}`);
            if (!progress) continue;
            const card = db.prepare('SELECT * FROM flashcard_cards WHERE note_id = ? AND card_template_id = ?').get(noteId, cardTemplate.id);
            if (!card) continue;
            const state = Math.max(0, Math.min(3, Number(progress.state) || 0));
            db.prepare(`
              UPDATE flashcard_cards SET state = ?, due = ?, stability = ?, difficulty = ?, elapsed_days = ?,
                scheduled_days = ?, reps = ?, lapses = ?, learning_steps = ?, last_review = ?,
                introduced_at = ?, updated_at = ?
              WHERE id = ?
            `).run(
              state,
              progress.due || null,
              Number(progress.stability || 0),
              Number(progress.difficulty || 0),
              Number(progress.elapsed_days || 0),
              Number(progress.scheduled_days || 0),
              Number(progress.reps || 0),
              Number(progress.lapses || 0),
              Number(progress.learning_steps || 0),
              progress.last_review || null,
              progress.last_review || progress.due || null,
              nowIso(),
              card.id,
            );
          }
        }
      }
    }
    db.exec('COMMIT');
    return summary;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    for (const file of createdFiles) await fsp.rm(file, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function importFlashcardCsv({ db, userId, dataDir, buffer, filename }) {
  const rows = parseCsv(buffer.toString('utf8'));
  if (rows.length < 2) fail('CSV 至少需要表头和一行数据');
  const headers = rows[0].map((header, index) => String(header || `字段${index + 1}`).trim());
  const special = new Set(['note_id', 'tags']);
  const fieldHeaders = headers.filter((header) => !special.has(header));
  if (fieldHeaders.length < 2) fail('CSV 至少需要正面和背面两列');
  const fields = fieldHeaders.map((label, index) => ({
    key: `field_${index + 1}`,
    label,
    type: 'text',
    required: index === 0,
  }));
  const templatePayload = {
    name: `${(filename || 'CSV 导入').replace(/\.csv$/i, '')} 模板`,
    fields,
    cardTemplates: [{
      id: 'forward',
      name: `${fieldHeaders[0]} → 其他字段`,
      enabled: true,
      front: [{ field: 'field_1', display: 'text' }],
      back: fields.slice(1).map((field) => ({ field: field.key, display: 'text' })),
    }],
  };
  const deckName = uniqueDeckName(db, userId, (filename || 'CSV 导入').replace(/\.csv$/i, ''));
  db.exec('BEGIN IMMEDIATE');
  try {
    const templateRow = createTemplateRow(db, userId, templatePayload, '');
    const deck = createDeckRow(db, userId, { name: deckName, templateId: templateRow.id, settings: {} });
    const template = templateDto(templateRow);
    let imported = 0;
    for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex];
      if (!row.some((cell) => String(cell || '').trim())) continue;
      const values = {};
      fieldHeaders.forEach((header, index) => {
        values[`field_${index + 1}`] = String(row[headers.indexOf(header)] || '');
      });
      const tagsIndex = headers.indexOf('tags');
      const tags = tagsIndex >= 0 ? String(row[tagsIndex] || '').split(/[，,]/).map((tag) => tag.trim()).filter(Boolean) : [];
      const externalId = headers.includes('note_id') ? String(row[headers.indexOf('note_id')] || '') : `csv-${rowIndex}`;
      const noteId = crypto.randomUUID();
      const now = nowIso();
      db.prepare(`
        INSERT INTO flashcard_notes (id, user_id, deck_id, external_id, fields_json, tags_json, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(noteId, userId, deck.id, externalId || `csv-${rowIndex}`, JSON.stringify(values), JSON.stringify(tags), rowIndex * 10, now, now);
      ensureCardsForNote(db, userId, deck.id, noteId, template, new Date());
      imported += 1;
    }
    db.exec('COMMIT');
    return { decks: 1, notes: imported, cards: imported, updatedDecks: 0 };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
}

export async function exportFlashcardDeck({ db, userId, dataDir, deckId, includeProgress = false }) {
  const deck = db.prepare('SELECT * FROM flashcard_decks WHERE id = ? AND user_id = ?').get(deckId, userId);
  if (!deck) fail('词书不存在');
  const templateRow = db.prepare('SELECT * FROM flashcard_templates WHERE id = ? AND user_id = ?').get(deck.template_id, userId);
  const template = templateDto(templateRow);
  if (!template) fail('词书模板不存在');
  const notes = db.prepare('SELECT * FROM flashcard_notes WHERE deck_id = ? AND user_id = ? ORDER BY sort_order ASC').all(deck.id, userId);
  const externalTemplateId = template.externalId || template.id;
  const externalDeckId = deck.external_id || deck.id;
  const zip = new JSZip();
  const fieldTypes = new Map(template.fields.map((field) => [field.key, field.type]));
  const templatePayload = {
    id: externalTemplateId,
    name: template.name,
    fields: template.fields,
    card_templates: template.cardTemplates,
  };
  const deckPayload = {
    id: externalDeckId,
    name: deck.name,
    description: deck.description || '',
    template_id: externalTemplateId,
    settings: {
      new_per_day: normalizeDeckSettings(parseJson(deck.settings_json, {})).newPerDay,
      max_reviews_per_day: normalizeDeckSettings(parseJson(deck.settings_json, {})).maxReviewsPerDay,
      desired_retention: normalizeDeckSettings(parseJson(deck.settings_json, {})).desiredRetention,
      maximum_interval_days: normalizeDeckSettings(parseJson(deck.settings_json, {})).maximumIntervalDays,
      order: normalizeDeckSettings(parseJson(deck.settings_json, {})).newOrder,
    },
    tags: parseJson(deck.tags_json, []),
  };
  const notePayloads = [];
  for (const note of notes) {
    const fields = { ...parseJson(note.fields_json, {}) };
    for (const [key, value] of Object.entries(fields)) {
      if (!['image', 'audio'].includes(fieldTypes.get(key)) || !value) continue;
      fields[key] = `assets/${String(value).replace(/^assets\//, '')}`;
    }
    notePayloads.push({
      id: note.external_id,
      deck_id: externalDeckId,
      fields,
      tags: parseJson(note.tags_json, []),
    });
  }
  zip.file('manifest.json', JSON.stringify({
    schema_version: 'flashcard-v1',
    pack_id: deck.source_pack_id || `deck-${deck.id}`,
    name: deck.name,
    description: deck.description || '',
    created_at: nowIso(),
    files: {
      decks: 'decks.jsonl',
      templates: 'templates.jsonl',
      notes: 'notes.jsonl',
      assets: 'assets',
      ...(includeProgress ? { progress: 'progress.jsonl' } : {}),
    },
    counts: { decks: 1, templates: 1, notes: notePayloads.length },
  }, null, 2));
  zip.file('decks.jsonl', `${JSON.stringify(deckPayload)}\n`);
  zip.file('templates.jsonl', `${JSON.stringify(templatePayload)}\n`);
  zip.file('notes.jsonl', notePayloads.map((row) => JSON.stringify(row)).join('\n') + (notePayloads.length ? '\n' : ''));
  const assets = db.prepare('SELECT * FROM flashcard_assets WHERE deck_id = ? AND user_id = ?').all(deck.id, userId);
  for (const asset of assets) {
    const full = path.join(dataDir, 'flashcard-assets', asset.path);
    if (!fs.existsSync(full)) continue;
    zip.file(`assets/${asset.filename}`, await fsp.readFile(full));
  }
  if (includeProgress) {
    const cards = db.prepare('SELECT * FROM flashcard_cards WHERE deck_id = ? AND user_id = ?').all(deck.id, userId);
    const noteById = new Map(notes.map((note) => [note.id, note.external_id]));
    const progress = cards.map((card) => ({
      note_id: noteById.get(card.note_id),
      card_template_id: card.card_template_id,
      state: card.state,
      due: card.due,
      stability: card.stability,
      difficulty: card.difficulty,
      elapsed_days: card.elapsed_days,
      scheduled_days: card.scheduled_days,
      reps: card.reps,
      lapses: card.lapses,
      learning_steps: card.learning_steps,
      last_review: card.last_review,
    }));
    zip.file('progress.jsonl', progress.map((row) => JSON.stringify(row)).join('\n') + (progress.length ? '\n' : ''));
  }
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const safeName = safeAssetName(deck.name, 'flashcard-deck').replace(/[^\w.-]+/g, '-');
  return { buffer, filename: `${safeName || 'flashcard-deck'}.zip` };
}

export const FLASHCARD_PACK_MAX_BYTES = MAX_PACK_BYTES;
