import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';

const KEEP_BACKUPS = 7;
const BACKUP_INTERVAL_MS = 15 * 60 * 1000;

function nowIso() {
  return new Date().toISOString();
}

function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function backupName(date = new Date(), reason = 'manual') {
  return `backup-${stamp(date)}-${reason === 'auto' ? 'auto' : 'manual'}.zip`;
}

async function addFolder(zip, root, prefix) {
  if (!fs.existsSync(root)) return;
  const entries = await fsp.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) await addFolder(zip, full, rel);
    else if (entry.isFile()) zip.file(rel, await fsp.readFile(full));
  }
}

export function backupsDir(dataDir) {
  return path.join(dataDir, 'backups');
}

export async function listBackups(dataDir) {
  const root = backupsDir(dataDir);
  await fsp.mkdir(root, { recursive: true });
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
  const items = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^backup-[\w.-]+\.zip$/.test(entry.name)) continue;
    const full = path.join(root, entry.name);
    const stat = await fsp.stat(full).catch(() => null);
    if (!stat) continue;
    items.push({
      name: entry.name,
      size: stat.size,
      createdAt: stat.mtime.toISOString(),
      reason: entry.name.includes('-auto.zip') ? 'auto' : 'manual',
    });
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function pruneBackups(dataDir) {
  const items = await listBackups(dataDir);
  for (const item of items.slice(KEEP_BACKUPS)) {
    await fsp.rm(path.join(backupsDir(dataDir), item.name), { force: true }).catch(() => undefined);
  }
}

export async function createBackup({ dataDir, db, reason = 'manual' }) {
  const root = backupsDir(dataDir);
  await fsp.mkdir(root, { recursive: true });
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // A checkpoint failure should not prevent a best-effort backup.
  }
  const zip = new JSZip();
  const dbFile = path.join(dataDir, 'app.db');
  const dbData = await fsp.readFile(dbFile);
  zip.file('app.db', dbData);
  await addFolder(zip, path.join(dataDir, 'assets'), 'assets');
  await addFolder(zip, path.join(dataDir, 'flashcard-assets'), 'flashcard-assets');
  const users = Number(db.prepare('SELECT COUNT(*) AS count FROM users').get().count);
  const banks = Number(db.prepare('SELECT COUNT(*) AS count FROM banks WHERE deleted_at IS NULL').get().count);
  const questions = Number(db.prepare('SELECT COUNT(*) AS count FROM questions').get().count);
  const flashcardDecks = Number(db.prepare('SELECT COUNT(*) AS count FROM flashcard_decks').get().count);
  const flashcardCards = Number(db.prepare('SELECT COUNT(*) AS count FROM flashcard_cards').get().count);
  zip.file(
    'backup-meta.json',
    JSON.stringify(
      {
        version: 1,
        createdAt: nowIso(),
        reason,
        users,
        banks,
        questions,
        flashcardDecks,
        flashcardCards,
        schema: 'tiku-backup-v1',
      },
      null,
      2,
    ),
  );
  const name = backupName(new Date(), reason);
  const target = path.join(root, name);
  const temporary = `${target}.tmp`;
  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  await fsp.writeFile(temporary, buffer);
  await fsp.rename(temporary, target);
  await pruneBackups(dataDir);
  return {
    name,
    size: buffer.length,
    createdAt: nowIso(),
    reason,
    users,
    banks,
    questions,
    flashcardDecks,
    flashcardCards,
  };
}

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function quoteString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function listTables(connection) {
  return connection
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => String(row.name));
}

function tableColumns(connection, table) {
  return connection
    .prepare(`PRAGMA table_info(${quoteIdentifier(table)})`)
    .all()
    .map((row) => String(row.name));
}

async function extractBackupAssets(zip, target, prefix = 'assets/') {
  const root = path.resolve(target);
  await fsp.mkdir(root, { recursive: true });
  let count = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const name = String(entry.name || '').replace(/\\/g, '/');
    if (!name.startsWith(prefix)) continue;
    const relative = name.slice(prefix.length);
    const parts = relative.split('/').filter(Boolean);
    if (!parts.length || parts.some((part) => part === '.' || part === '..')) {
      throw new Error('备份中的资源路径不合法');
    }
    const destination = path.resolve(root, ...parts);
    if (!destination.startsWith(`${root}${path.sep}`)) throw new Error('备份中的资源路径不合法');
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    await fsp.writeFile(destination, await entry.async('nodebuffer'));
    count += 1;
  }
  return count;
}

async function replaceBackupFolder(dataDir, folder, source) {
  const target = path.join(dataDir, folder);
  const retired = path.join(dataDir, `${folder}-restore-old-${crypto.randomUUID()}`);
  let moved = false;
  try {
    await fsp.rename(target, retired);
    moved = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.rename(source, target);
  } catch (error) {
    if (moved) await fsp.rename(retired, target).catch(() => undefined);
    throw error;
  }
  if (moved) await fsp.rm(retired, { recursive: true, force: true }).catch(() => undefined);
}

export async function restoreBackup({ dataDir, db, name }) {
  const normalized = String(name || '');
  if (!/^backup-[\w.-]+\.zip$/.test(normalized) || path.basename(normalized) !== normalized) {
    throw new Error('备份不存在');
  }
  const source = path.join(backupsDir(dataDir), normalized);
  const buffer = await fsp.readFile(source).catch(() => null);
  if (!buffer) throw new Error('备份不存在');

  const zip = await JSZip.loadAsync(buffer);
  const databaseEntry = zip.file('app.db');
  if (!databaseEntry) throw new Error('备份中缺少数据库文件');

  const tempRoot = path.join(dataDir, `restore-${crypto.randomUUID()}`);
  const backupDbPath = path.join(tempRoot, 'app.db');
  const tempAssets = path.join(tempRoot, 'assets');
  const tempFlashcardAssets = path.join(tempRoot, 'flashcard-assets');
  let backupDb = null;
  try {
    await fsp.mkdir(tempRoot, { recursive: true });
    await fsp.writeFile(backupDbPath, await databaseEntry.async('nodebuffer'));
    backupDb = new DatabaseSync(backupDbPath);

    const currentTables = listTables(db).filter((table) => table !== 'sessions');
    const backupTables = new Set(listTables(backupDb));
    if (!backupTables.has('users') || !backupTables.has('banks') || !backupTables.has('questions')) {
      throw new Error('备份数据库结构与当前版本不一致');
    }
    const tablesToRestore = currentTables.filter((table) => backupTables.has(table));
    for (const table of tablesToRestore) {
      const currentColumns = tableColumns(db, table);
      const backupColumns = tableColumns(backupDb, table);
      if (currentColumns.join('\u0000') !== backupColumns.join('\u0000')) {
        throw new Error('备份数据库结构与当前版本不一致');
      }
    }

    const assetRows = backupDb.prepare('SELECT path FROM assets').all();
    const extractedCount = await extractBackupAssets(zip, tempAssets, 'assets/');
    if (assetRows.length && !extractedCount) throw new Error('备份中缺少题库图片资源');
    const assetsRoot = path.resolve(tempAssets);
    for (const row of assetRows) {
      const relative = String(row.path || '').replace(/\\/g, '/');
      const full = path.resolve(assetsRoot, relative);
      if (!full.startsWith(`${assetsRoot}${path.sep}`)) throw new Error('备份中的图片资源路径不合法');
      try {
        await fsp.access(full);
      } catch {
        throw new Error('备份中的图片资源不完整');
      }
    }

    const hasFlashcardAssets = backupTables.has('flashcard_assets');
    const flashcardAssetRows = hasFlashcardAssets
      ? backupDb.prepare('SELECT path FROM flashcard_assets').all()
      : [];
    if (hasFlashcardAssets) {
      const extractedFlashcards = await extractBackupAssets(zip, tempFlashcardAssets, 'flashcard-assets/');
      if (flashcardAssetRows.length && !extractedFlashcards) throw new Error('备份中缺少闪卡资源');
      const flashcardRoot = path.resolve(tempFlashcardAssets);
      for (const row of flashcardAssetRows) {
        const relative = String(row.path || '').replace(/\\/g, '/');
        const full = path.resolve(flashcardRoot, relative);
        if (!full.startsWith(`${flashcardRoot}${path.sep}`)) throw new Error('备份中的闪卡资源路径不合法');
        try {
          await fsp.access(full);
        } catch {
          throw new Error('备份中的闪卡资源不完整');
        }
      }
    }

    const safety = await createBackup({ dataDir, db, reason: 'manual' });
    backupDb.close();
    backupDb = null;

    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(`ATTACH DATABASE ${quoteString(backupDbPath)} AS restore_src;`);
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const table of tablesToRestore) {
          db.exec(`DELETE FROM main.${quoteIdentifier(table)};`);
        }
        for (const table of tablesToRestore) {
          db.exec(
            `INSERT INTO main.${quoteIdentifier(table)} SELECT * FROM restore_src.${quoteIdentifier(table)};`,
          );
        }
        db.exec('COMMIT');
      } catch (error) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // Keep the original error.
        }
        throw error;
      }
    } finally {
      try {
        db.exec('DETACH DATABASE restore_src;');
      } catch {
        // The attached database is released when the connection closes.
      }
      db.exec('PRAGMA foreign_keys = ON;');
    }

    await replaceBackupFolder(dataDir, 'assets', tempAssets);
    if (hasFlashcardAssets) await replaceBackupFolder(dataDir, 'flashcard-assets', tempFlashcardAssets);
    return { safetyBackup: safety.name };
  } finally {
    if (backupDb) {
      try {
        backupDb.close();
      } catch {
        // Ignore close failures during cleanup.
      }
    }
    await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function ensureDailyBackup({ dataDir, db }) {  const users = Number(db.prepare('SELECT COUNT(*) AS count FROM users').get().count);
  if (!users) return null;
  const items = await listBackups(dataDir);
  const latest = items[0];
  if (latest && Date.now() - new Date(latest.createdAt).getTime() < 24 * 60 * 60 * 1000) {
    return null;
  }
  return createBackup({ dataDir, db, reason: 'auto' });
}

export function startBackupSchedule({ dataDir, db }) {
  const initial = setTimeout(() => {
    void ensureDailyBackup({ dataDir, db }).catch(() => undefined);
  }, 30000);
  initial.unref?.();
  const timer = setInterval(() => {
    void ensureDailyBackup({ dataDir, db }).catch(() => undefined);
  }, BACKUP_INTERVAL_MS);
  timer.unref?.();
  return () => {
    clearTimeout(initial);
    clearInterval(timer);
  };
}
