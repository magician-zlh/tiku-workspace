import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.mjs';
import { registerBankRoutes } from './routes-banks.mjs';
import { cleanupOrphanAssetDirs, cleanupOrphanFlashcardAssetDirs, purgeDeletedBanks } from './cleanup.mjs';
import { registerImportRoutes } from './routes-import.mjs';
import { registerPracticeRoutes } from './routes-practice.mjs';
import { registerCountdownRoutes } from './routes-countdowns.mjs';
import { registerBackupRoutes } from './routes-backup.mjs';
import { startBackupSchedule } from './backup.mjs';
import { registerTemplateRoutes } from './routes-templates.mjs';
import { registerExportRoutes } from './routes-export.mjs';
import { registerFlashcardRoutes } from './routes-flashcards.mjs';
import { MAX_IMPORT_FILES } from './importer.mjs';
import {
  createSession,
  destroySession,
  hashPassword,
  publicUser,
  sessionUser,
  validatePassword,
  validateUsername,
  verifyPassword,
} from './auth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COOKIE_NAME = 'tiku_session';
const DEFAULT_PORT = Number(process.env.TIKU_PORT || 8787);
const DEFAULT_HOST = process.env.TIKU_HOST || '127.0.0.1';
const SESSION_DAYS = 30;

function nowIso() {
  return new Date().toISOString();
}

function fail(reply, code, message) {
  return reply.code(code).send({ error: message });
}

function setSessionCookie(reply, token, expiresAt) {
  reply.setCookie(COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    expires: new Date(expiresAt),
  });
}

function clearSessionCookie(reply) {
  reply.clearCookie(COOKIE_NAME, { path: '/' });
}

function countUsers(db) {
  return Number(db.prepare('SELECT COUNT(*) AS count FROM users').get().count);
}

function countAdmins(db) {
  return Number(db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'").get().count);
}

function createUserRow(db, { username, displayName, password, role = 'user' }) {
  const cleanUsername = validateUsername(username);
  const cleanPassword = validatePassword(password);
  const cleanDisplayName = String(displayName || '').trim().slice(0, 40) || cleanUsername;
  const { salt, hash } = hashPassword(cleanPassword);
  const id = crypto.randomUUID();
  const now = nowIso();
  db.prepare(`
    INSERT INTO users (id, username, display_name, password_hash, password_salt, role, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
  `).run(id, cleanUsername, cleanDisplayName, hash, salt, role === 'admin' ? 'admin' : 'user', now, now);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function getUserById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function getUserByUsername(db, username) {
  return db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(String(username || '').trim());
}

function requireUser(db) {
  return async (request, reply) => {
    const user = sessionUser(db, request.cookies?.[COOKIE_NAME]);
    if (!user) {
      return fail(reply, 401, '未登录或登录已过期');
    }
    request.user = user;
  };
}

function requireAdmin(db) {
  const userGuard = requireUser(db);
  return async (request, reply) => {
    await userGuard(request, reply);
    if (reply.sent) return;
    if (request.user.role !== 'admin') {
      return fail(reply, 403, '需要管理员权限');
    }
  };
}

export async function startServer(options = {}) {
  const dataDir = options.dataDir || process.env.TIKU_DATA_DIR || path.join(process.cwd(), 'app-data', 'web');
  const staticDir = options.staticDir || process.env.TIKU_STATIC_DIR || path.join(process.cwd(), 'dist');
  const host = options.host || DEFAULT_HOST;
  const port = options.port === undefined ? DEFAULT_PORT : options.port;
  const { db, assetsDir, backupsDir } = openDatabase(dataDir);
  const flashcardAssetsDir = path.join(dataDir, 'flashcard-assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });
  fs.mkdirSync(flashcardAssetsDir, { recursive: true });
  try {
    const purged = await purgeDeletedBanks({ db, assetsDir });
    if (purged) console.log(`[tiku] purged ${purged} previously deleted banks`);
    const orphaned = await cleanupOrphanAssetDirs({ db, assetsDir });
    if (orphaned) console.log(`[tiku] removed ${orphaned} orphan asset directories`);
    const orphanedFlashcards = await cleanupOrphanFlashcardAssetDirs({ db, flashcardAssetsDir });
    if (orphanedFlashcards) console.log(`[tiku] removed ${orphanedFlashcards} orphan flashcard asset directories`);
  } catch (error) {
    console.error('[tiku] failed to clean deleted bank data:', error);
  }

  const app = Fastify({ logger: false, bodyLimit: 20 * 1024 * 1024 });
  await app.register(cookie);
  await app.register((await import('@fastify/multipart')).default, {
    limits: { fileSize: 50 * 1024 * 1024, files: MAX_IMPORT_FILES, parts: MAX_IMPORT_FILES + 20, fields: 20 },
  });

  app.setErrorHandler((error, request, reply) => {
    const status = Number(error.statusCode) >= 400 && Number(error.statusCode) < 600 ? Number(error.statusCode) : 500;
    const raw = String(error.message || '').trim();
    const errorCode = String(error.code || '');
    const hasChinese = /[\u4e00-\u9fa5]/.test(raw);
    const statusMessages = {
      400: '请求内容有误，请检查后重试',
      401: '登录状态已失效，请重新登录',
      403: '当前账号没有权限执行此操作',
      404: '请求的内容不存在，可能已被移除',
      405: '当前操作不受支持',
      408: '请求超时，请稍后重试',
      409: '数据存在冲突，请刷新后重试',
      413: '上传内容过大，请压缩后重试',
      415: '文件或请求格式不受支持',
      422: '提交的内容不符合要求',
      429: '操作太频繁，请稍后再试',
      500: '服务器内部错误，请稍后重试',
      502: '本地服务暂时不可用，请稍后重试',
      503: '本地服务正在忙，请稍后重试',
    };
    let message = hasChinese ? raw : statusMessages[status] || '操作失败，请稍后重试';
    if (!hasChinese && (errorCode === 'FST_ERR_CTP_EMPTY_JSON_BODY' || raw.includes('FST_ERR_CTP_EMPTY_JSON_BODY'))) {
      message = '请求内容不能为空';
    }
    if (!hasChinese && (errorCode === 'FST_ERR_CTP_INVALID_JSON_BODY' || raw.includes('FST_ERR_CTP_INVALID_JSON_BODY'))) {
      message = '请求内容格式不正确';
    }
    if (status >= 500) console.error('[tiku] request failed:', error);
    return reply.code(status).send({ error: message });
  });

  app.get('/api/health', async () => ({ ok: true, version: '0.1.0' }));

  app.get('/api/setup/status', async () => ({
    needsSetup: countUsers(db) === 0,
    userCount: countUsers(db),
  }));

  app.post('/api/setup/admin', async (request, reply) => {
    if (countUsers(db) !== 0) {
      return fail(reply, 409, '系统已完成初始化，请直接登录');
    }
    const body = request.body || {};
    try {
      const row = createUserRow(db, {
        username: body.username,
        displayName: body.displayName,
        password: body.password,
        role: 'admin',
      });
      const session = createSession(db, row.id, {
        userAgent: request.headers['user-agent'],
        ip: request.ip,
      });
      setSessionCookie(reply, session.token, session.expiresAt);
      return { user: publicUser(row) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return fail(reply, 409, '用户名已存在');
      return fail(reply, 400, error.message || '创建管理员失败');
    }
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = request.body || {};
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) return fail(reply, 400, '请输入用户名和密码');
    const row = getUserByUsername(db, username);
    if (!row || !verifyPassword(password, row.password_salt, row.password_hash)) {
      return fail(reply, 401, '用户名或密码错误');
    }
    if (row.status !== 'active') return fail(reply, 403, '账号已停用，请联系管理员');
    const session = createSession(db, row.id, {
      userAgent: request.headers['user-agent'],
      ip: request.ip,
    });
    setSessionCookie(reply, session.token, session.expiresAt);
    return { user: publicUser(row) };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    destroySession(db, request.cookies?.[COOKIE_NAME]);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireUser(db) }, async (request) => ({
    user: publicUser(request.user),
  }));

  app.get('/api/settings', { preHandler: requireUser(db) }, async (request, reply) => {
    const row = db.prepare('SELECT json FROM user_settings WHERE user_id = ?').get(request.user.id);
    return { settings: row ? JSON.parse(row.json) : null };
  });

  app.put('/api/settings', { preHandler: requireUser(db) }, async (request, reply) => {
    const settings = request.body?.settings;
    if (!settings || typeof settings !== 'object') return fail(reply, 400, '设置格式不正确');
    db.prepare(`
      INSERT INTO user_settings (user_id, json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at
    `).run(request.user.id, JSON.stringify(settings), nowIso());
    return { ok: true };
  });

  const appRoot = path.join(__dirname, '..');
  registerBankRoutes(app, { db, requireUser, assetsDir });
  registerImportRoutes(app, { db, requireUser, dataDir, assetsDir });
  registerPracticeRoutes(app, { db, requireUser });
  registerFlashcardRoutes(app, { db, requireUser, dataDir, appRoot });
  registerCountdownRoutes(app, { db, requireUser });
  registerBackupRoutes(app, { db, requireAdmin, dataDir });
  registerTemplateRoutes(app, { appRoot, requireUser: requireUser(db) });
  registerExportRoutes(app, { db, requireUser, assetsDir, appRoot });

  app.get('/api/admin/users', { preHandler: requireAdmin(db) }, async () => {
    const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all();
    return { users: rows.map(publicUser) };
  });

  app.post('/api/admin/users', { preHandler: requireAdmin(db) }, async (request, reply) => {
    const body = request.body || {};
    try {
      const row = createUserRow(db, {
        username: body.username,
        displayName: body.displayName,
        password: body.password,
        role: body.role === 'admin' ? 'admin' : 'user',
      });
      return { user: publicUser(row) };
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return fail(reply, 409, '用户名已存在');
      return fail(reply, 400, error.message || '创建账号失败');
    }
  });

  app.post('/api/admin/reset', { preHandler: requireAdmin(db) }, async (request, reply) => {
    if (request.body?.confirm !== '删除') {
      return fail(reply, 400, '请输入“删除”确认清空系统');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM users').run();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      console.error('[tiku] reset system failed:', error);
      return fail(reply, 500, '清空系统失败，请稍后重试');
    }
    for (const dir of [assetsDir, backupsDir, path.join(dataDir, 'imports')]) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await fsp.mkdir(dir, { recursive: true }).catch(() => undefined);
    }
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.exec('VACUUM;');
    } catch {
      // The database is already empty; compaction is best-effort.
    }
    clearSessionCookie(reply);
    return { ok: true, needsSetup: true };
  });

  app.patch('/api/admin/users/:id', { preHandler: requireAdmin(db) }, async (request, reply) => {
    const id = String(request.params.id || '');
    const row = getUserById(db, id);
    if (!row) return fail(reply, 404, '账号不存在');
    const body = request.body || {};
    const updates = [];
    const values = [];
    if (typeof body.displayName === 'string') {
      updates.push('display_name = ?');
      values.push(body.displayName.trim().slice(0, 40) || row.display_name);
    }
    if (typeof body.status === 'string' && ['active', 'disabled'].includes(body.status)) {
      if (row.id === request.user.id && body.status === 'disabled') {
        return fail(reply, 400, '不能停用当前登录的管理员账号');
      }
      if (row.role === 'admin' && body.status === 'disabled' && countAdmins(db) <= 1) {
        return fail(reply, 400, '至少需要保留一个启用中的管理员');
      }
      updates.push('status = ?');
      values.push(body.status);
    }
    if (typeof body.password === 'string' && body.password) {
      try {
        validatePassword(body.password);
      } catch (error) {
        return fail(reply, 400, error.message);
      }
      const { salt, hash } = hashPassword(body.password);
      updates.push('password_hash = ?', 'password_salt = ?');
      values.push(hash, salt);
    }
    if (!updates.length) return fail(reply, 400, '没有可更新的字段');
    updates.push('updated_at = ?');
    values.push(nowIso(), id);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return { user: publicUser(getUserById(db, id)) };
  });

  if (fs.existsSync(staticDir)) {
    await app.register(fastifyStatic, {
      root: staticDir,
      prefix: '/',
      wildcard: true,
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.raw.url?.startsWith('/api/')) {
        return reply.code(404).send({ error: '接口不存在' });
      }
      return reply.sendFile('index.html');
    });
  }


  await app.listen({ host, port });
  const stopBackupSchedule = startBackupSchedule({ dataDir, db });
  const address = app.server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://${host}:${actualPort}`;
  return {
    app,
    url,
    dataDir,
    db,
    close: async () => {
      stopBackupSchedule();
      await app.close();
      db.close();
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer()
    .then(({ url, dataDir }) => {
      console.log(`[tiku] web server: ${url}`);
      console.log(`[tiku] data dir: ${dataDir}`);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
