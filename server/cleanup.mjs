import fsp from 'node:fs/promises';
import path from 'node:path';

function parseJson(value, fallback) {
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function sessionUsesBank(payload, bankIds) {
  const session = parseJson(payload, null);
  return Boolean(session && bankIds.has(String(session.bankId || '')));
}

function compactDatabase(db) {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // The next checkpoint or backup can still reclaim the WAL.
  }
  try {
    db.exec('VACUUM;');
  } catch {
    // VACUUM is best-effort; the records are already deleted.
  }
}

export async function hardDeleteBank({ db, assetsDir, bankId, userId = null }) {
  const row = userId
    ? db.prepare('SELECT id FROM banks WHERE id = ? AND user_id = ?').get(bankId, userId)
    : db.prepare('SELECT id FROM banks WHERE id = ?').get(bankId);
  if (!row) return false;

  const sessions = db.prepare('SELECT user_id, payload_json FROM quiz_sessions').all();
  const clearSessions = sessions.filter((session) => sessionUsesBank(session.payload_json, new Set([bankId])));

  db.exec('BEGIN IMMEDIATE');
  try {
    if (userId) {
      db.prepare('DELETE FROM attempts WHERE bank_id = ? AND user_id = ?').run(bankId, userId);
    } else {
      db.prepare('DELETE FROM attempts WHERE bank_id = ?').run(bankId);
    }
    for (const session of clearSessions) {
      db.prepare('DELETE FROM quiz_sessions WHERE user_id = ?').run(session.user_id);
    }
    const result = userId
      ? db.prepare('DELETE FROM banks WHERE id = ? AND user_id = ?').run(bankId, userId)
      : db.prepare('DELETE FROM banks WHERE id = ?').run(bankId);
    if (Number(result.changes || 0) === 0) throw new Error('题库不存在');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  await fsp.rm(path.join(assetsDir, bankId), { recursive: true, force: true }).catch(() => undefined);
  compactDatabase(db);
  return true;
}

export async function clearBank({ db, assetsDir, bankId, userId }) {
  const row = db.prepare('SELECT id FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(bankId, userId);
  if (!row) return false;

  const sessions = db.prepare('SELECT user_id, payload_json FROM quiz_sessions').all();
  const clearSessions = sessions.filter((session) => sessionUsesBank(session.payload_json, new Set([bankId])));

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM attempts WHERE bank_id = ? AND user_id = ?').run(bankId, userId);
    for (const session of clearSessions) {
      db.prepare('DELETE FROM quiz_sessions WHERE user_id = ?').run(session.user_id);
    }
    db.prepare('DELETE FROM question_state WHERE question_id IN (SELECT id FROM questions WHERE bank_id = ? AND user_id = ?)').run(bankId, userId);
    db.prepare('DELETE FROM questions WHERE bank_id = ? AND user_id = ?').run(bankId, userId);
    db.prepare('DELETE FROM materials WHERE bank_id = ? AND user_id = ?').run(bankId, userId);
    db.prepare('DELETE FROM assets WHERE bank_id = ? AND user_id = ?').run(bankId, userId);
    db.prepare('UPDATE banks SET updated_at = ? WHERE id = ? AND user_id = ?').run(new Date().toISOString(), bankId, userId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  await fsp.rm(path.join(assetsDir, bankId), { recursive: true, force: true }).catch(() => undefined);
  return true;
}

export async function purgeDeletedBanks({ db, assetsDir }) {
  const rows = db.prepare('SELECT id FROM banks WHERE deleted_at IS NOT NULL').all();
  if (!rows.length) return 0;
  const ids = new Set(rows.map((row) => row.id));
  const sessions = db.prepare('SELECT user_id, payload_json FROM quiz_sessions').all()
    .filter((session) => sessionUsesBank(session.payload_json, ids));

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const id of ids) db.prepare('DELETE FROM attempts WHERE bank_id = ?').run(id);
    for (const session of sessions) db.prepare('DELETE FROM quiz_sessions WHERE user_id = ?').run(session.user_id);
    for (const id of ids) db.prepare('DELETE FROM banks WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  await Promise.all([...ids].map((id) => fsp.rm(path.join(assetsDir, id), { recursive: true, force: true }).catch(() => undefined)));
  compactDatabase(db);
  return rows.length;
}


export async function cleanupOrphanAssetDirs({ db, assetsDir }) {
  const bankIds = new Set(db.prepare('SELECT id FROM banks').all().map((row) => String(row.id)));
  const entries = await fsp.readdir(assetsDir, { withFileTypes: true }).catch(() => []);
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || bankIds.has(entry.name)) continue;
    await fsp.rm(path.join(assetsDir, entry.name), { recursive: true, force: true }).catch(() => undefined);
    removed += 1;
  }
  return removed;
}

export async function cleanupOrphanFlashcardAssetDirs({ db, flashcardAssetsDir }) {
  const entries = await fsp.readdir(flashcardAssetsDir, { withFileTypes: true }).catch(() => []);
  let removed = 0;
  for (const userEntry of entries) {
    if (!userEntry.isDirectory()) continue;
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userEntry.name);
    if (!user) {
      await fsp.rm(path.join(flashcardAssetsDir, userEntry.name), { recursive: true, force: true }).catch(() => undefined);
      removed += 1;
      continue;
    }
    const deckEntries = await fsp.readdir(path.join(flashcardAssetsDir, userEntry.name), { withFileTypes: true }).catch(() => []);
    for (const deckEntry of deckEntries) {
      if (!deckEntry.isDirectory()) continue;
      const deck = db.prepare('SELECT id FROM flashcard_decks WHERE id = ? AND user_id = ?').get(deckEntry.name, userEntry.name);
      if (!deck) {
        await fsp.rm(path.join(flashcardAssetsDir, userEntry.name, deckEntry.name), { recursive: true, force: true }).catch(() => undefined);
        removed += 1;
      }
    }
  }
  return removed;
}
