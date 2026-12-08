import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS = [
  {
    version: 8,
    sql: `
      CREATE TABLE IF NOT EXISTS exam_countdowns (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        exam_date TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#c8785a',
        include_exam_day INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_exam_countdowns_user_date ON exam_countdowns(user_id, exam_date);
    `,
  },
  {
    version: 7,
    sql: `
      ALTER TABLE questions ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: 6,
    sql: `
      ALTER TABLE questions ADD COLUMN word_limit INTEGER;
    `,
  },
  {
    version: 5,
    sql: `
      ALTER TABLE question_state ADD COLUMN correct_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE question_state ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE question_state ADD COLUMN last_correct INTEGER;
      ALTER TABLE question_state ADD COLUMN last_answer_json TEXT;
      ALTER TABLE question_state ADD COLUMN last_answered_at TEXT;
      CREATE INDEX idx_question_state_wrong ON question_state(user_id, wrong_count);
      CREATE INDEX idx_question_state_favorite ON question_state(user_id, favorite);
    `,
  },
  {
    version: 4,
    sql: `
      UPDATE banks SET name = name || ' [已移除]' WHERE deleted_at IS NOT NULL;
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE questions ADD COLUMN subtype TEXT;
      ALTER TABLE questions ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE questions ADD COLUMN analysis_images_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE questions ADD COLUMN blanks_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE questions ADD COLUMN left_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE questions ADD COLUMN right_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE questions ADD COLUMN items_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        user_agent TEXT,
        ip TEXT
      );
      CREATE INDEX idx_sessions_user ON sessions(user_id);
      CREATE INDEX idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE user_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE banks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT '',
        module TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        prefix TEXT NOT NULL DEFAULT '',
        accent TEXT NOT NULL DEFAULT '#8f3b2c',
        icon TEXT NOT NULL DEFAULT 'book',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        UNIQUE(user_id, name)
      );
      CREATE INDEX idx_banks_user ON banks(user_id, deleted_at);

      CREATE TABLE materials (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        bank_id TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
        external_id TEXT,
        title TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL DEFAULT '',
        images_json TEXT NOT NULL DEFAULT '[]',
        source TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_materials_bank ON materials(bank_id);

      CREATE TABLE questions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        bank_id TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
        external_id TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT '未分类',
        format TEXT NOT NULL CHECK (format IN ('single', 'multiple', 'truefalse', 'fill', 'matching', 'sorting', 'subjective')),
        chapter TEXT NOT NULL DEFAULT '',
        section TEXT,
        point TEXT,
        difficulty TEXT,
        source_json TEXT NOT NULL DEFAULT '{}',
        stem TEXT NOT NULL,
        options_json TEXT NOT NULL DEFAULT '[]',
        answer_json TEXT NOT NULL DEFAULT 'null',
        analysis TEXT NOT NULL DEFAULT '',
        reference_answer TEXT,
        rubric_json TEXT NOT NULL DEFAULT '[]',
        dimensions_json TEXT NOT NULL DEFAULT '[]',
        material_id TEXT,
        stats_json TEXT NOT NULL DEFAULT '{}',
        flags_json TEXT NOT NULL DEFAULT '[]',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(bank_id, external_id)
      );
      CREATE INDEX idx_questions_bank ON questions(bank_id, sort_order);
      CREATE INDEX idx_questions_material ON questions(material_id);

      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        bank_id TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        mime TEXT NOT NULL,
        path TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_assets_bank ON assets(bank_id);

      CREATE TABLE question_state (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        wrong_count INTEGER NOT NULL DEFAULT 0,
        last_wrong_at TEXT,
        favorite INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, question_id)
      );

      CREATE TABLE attempts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        bank_id TEXT,
        mode TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        correct INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX idx_attempts_user_finished ON attempts(user_id, finished_at);

      CREATE TABLE checkins (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        accuracy INTEGER NOT NULL DEFAULT 0,
        minutes INTEGER NOT NULL DEFAULT 0,
        goal INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'manual',
        checked_at TEXT NOT NULL,
        PRIMARY KEY (user_id, date)
      );

      CREATE TABLE quiz_sessions (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
];

export function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'app.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((row) => Number(row.version)),
  );
  for (const migration of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    db,
    dataDir,
    assetsDir: path.join(dataDir, 'assets'),
    backupsDir: path.join(dataDir, 'backups'),
  };
}
