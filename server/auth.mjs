import crypto from 'node:crypto';

const SESSION_DAYS = 30;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

export function validateUsername(value) {
  const username = String(value || '').trim();
  if (!/^[A-Za-z0-9_\u4e00-\u9fa5-]{2,32}$/.test(username)) {
    throw new Error('用户名需为 2–32 位中文、字母、数字、下划线或短横线');
  }
  return username;
}

export function validatePassword(value) {
  const password = String(value || '');
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new Error(`密码长度需为 ${PASSWORD_MIN}–${PASSWORD_MAX} 位`);
  }
  return password;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, expectedHash) {
  try {
    const actual = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(db, userId, meta = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, user_agent, ip)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    userId,
    hashToken(token),
    now.toISOString(),
    expires.toISOString(),
    String(meta.userAgent || '').slice(0, 500),
    String(meta.ip || '').slice(0, 100),
  );
  return { token, expiresAt: expires.toISOString() };
}

export function sessionUser(db, token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at, u.updated_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(hashToken(token), new Date().toISOString());
  if (!row || row.status !== 'active') return null;
  return row;
}

export function destroySession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
