'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL UNIQUE,
  pass_hash   TEXT NOT NULL,
  level       TEXT NOT NULL DEFAULT 'Self-learner',
  experience  TEXT NOT NULL DEFAULT 'Beginner',
  language    TEXT NOT NULL DEFAULT 'English',
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL DEFAULT 'New chat',
  topic       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chats_user ON chats(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS project_files (
  chat_id     TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  content     TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  PRIMARY KEY (chat_id, path)
);
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content     TEXT NOT NULL,
  sources     TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, id);
CREATE TABLE IF NOT EXISTS quizzes (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id     TEXT REFERENCES chats(id) ON DELETE SET NULL,
  topic       TEXT NOT NULL,
  questions   TEXT NOT NULL,
  submitted   INTEGER NOT NULL DEFAULT 0,
  score       INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS certificates (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quiz_id     TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  topic       TEXT NOT NULL,
  score       INTEGER NOT NULL,
  total       INTEGER NOT NULL,
  issued_at   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS courses (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id     TEXT REFERENCES chats(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  level       TEXT NOT NULL,
  content     TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS usage (
  key  TEXT PRIMARY KEY,
  n    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS certs_user ON certificates(user_id, issued_at DESC);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  const ucols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!ucols.includes('profile')) db.exec('ALTER TABLE users ADD COLUMN profile TEXT');
  if (!ucols.includes('profile_at')) db.exec('ALTER TABLE users ADD COLUMN profile_at INTEGER');
  if (!ucols.includes('memory_on')) db.exec('ALTER TABLE users ADD COLUMN memory_on INTEGER NOT NULL DEFAULT 1');
  if (!ucols.includes('google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
  const chcols = db.prepare('PRAGMA table_info(chats)').all().map((c) => c.name);
  if (!chcols.includes('project_name')) db.exec('ALTER TABLE chats ADD COLUMN project_name TEXT');
  if (!chcols.includes('title_locked')) db.exec('ALTER TABLE chats ADD COLUMN title_locked INTEGER NOT NULL DEFAULT 0');
  if (!chcols.includes('title_ai')) db.exec('ALTER TABLE chats ADD COLUMN title_ai INTEGER NOT NULL DEFAULT 0');
  if (!ucols.includes('avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
  const ccols = db.prepare('PRAGMA table_info(courses)').all().map((c) => c.name);
  if (!ccols.includes('status')) db.exec("ALTER TABLE courses ADD COLUMN status TEXT NOT NULL DEFAULT 'done'");
  if (!ccols.includes('progress')) db.exec('ALTER TABLE courses ADD COLUMN progress TEXT');
  db.exec("UPDATE courses SET status = 'failed' WHERE status = 'running'"); // a restart interrupts any running job
  if (!cols.includes('suggest')) db.exec('ALTER TABLE messages ADD COLUMN suggest TEXT');
  if (!cols.includes('nexts')) db.exec('ALTER TABLE messages ADD COLUMN nexts TEXT');
  if (!cols.includes('checks')) db.exec('ALTER TABLE messages ADD COLUMN checks TEXT');
  return db;
}

module.exports = { openDb };
