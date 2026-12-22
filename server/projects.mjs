import { randomUUID } from 'node:crypto';
import { AGENT_KEYS } from './agents.mjs';

const decode = (item) => item && { ...item, members: JSON.parse(item.members), archived: Boolean(item.archived) };
export function validMembers(members, keys = AGENT_KEYS) {
  return Array.isArray(members) && members.length > 0 && members.length <= keys.length &&
    new Set(members).size === members.length && members.every((key) => keys.includes(key));
}

export function validProject(body, keys) {
  if (typeof body?.name !== 'string' || !body.name.trim() || body.name.length > 90 ||
      typeof body.goal !== 'string' || body.goal.length > 2000 || !validMembers(body.members, keys) ||
      typeof body.deadline !== 'string' || (body.archived !== undefined && typeof body.archived !== 'boolean')) return false;
  if (!body.deadline) return true;
  const d = new Date(body.deadline);
  return /^\d{4}-\d\d-\d\d$/.test(body.deadline) && Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === body.deadline;
}

const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
function excerpts(documents, query) {
  const terms = new Set(words(query).slice(0, 200));
  const ranked = [];
  const first = [];
  for (const doc of documents) {
    const parts = [];
    for (let offset = 0; offset < doc.content.length; offset += 900) {
      const text = doc.content.slice(offset, offset + 1050);
      const matches = new Set(words(text).filter((term) => terms.has(term)));
      parts.push({ id: doc.id, name: doc.name, part: 1 + offset / 900, text, score: matches.size });
    }
    parts.sort((a, b) => b.score - a.score);
    first.push(parts.shift());
    ranked.push(...parts);
  }
  return [...first, ...ranked.sort((a, b) => b.score - a.score)].slice(0, 6).map(({ score, ...entry }) => entry);
}

export function projectStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, goal TEXT NOT NULL, deadline TEXT NOT NULL, members TEXT NOT NULL, archived INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), name TEXT NOT NULL,
      content TEXT NOT NULL, original BLOB NOT NULL, createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS docs_project ON documents(project);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), thread TEXT NOT NULL,
      author TEXT NOT NULL, text TEXT NOT NULL, refs TEXT NOT NULL, createdAt TEXT NOT NULL, failed INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_thread ON messages(project,thread,id);
    CREATE INDEX IF NOT EXISTS project_runs ON runs(json_extract(options,'$.projectId'));
  `);
  return {
    get(id) { return decode(db.prepare('SELECT * FROM projects WHERE id=?').get(id)); },
    save({ name, goal, members, deadline, archived = false }, id = randomUUID()) {
      db.prepare(`INSERT INTO projects VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, goal=excluded.goal,
        deadline=excluded.deadline, members=excluded.members, archived=excluded.archived`)
        .run(id, name.trim(), goal.trim(), deadline, JSON.stringify(members), Number(archived));
      return this.get(id);
    },
    list() {
      const projects = db.prepare('SELECT * FROM projects ORDER BY archived,rowid DESC').all().map(decode);
      const docs = db.prepare('SELECT id,project,name,length(content) AS chars,createdAt FROM documents ORDER BY rowid DESC').all();
      const threads = db.prepare('SELECT project,thread FROM messages GROUP BY project,thread ORDER BY max(id) DESC').all();
      const totals = db.prepare(`SELECT json_extract(options,'$.projectId') AS project, count(*) AS total,
        sum(status='completed' AND coalesce(json_extract(team,'$.status'),'') != 'partial') AS done
        FROM runs WHERE parentId IS NULL AND json_extract(options,'$.projectId') IS NOT NULL GROUP BY 1`).all();
      return projects.map((p) => {
        const counts = totals.find((row) => row.project === p.id);
        return { ...p, documents: docs.filter((doc) => doc.project === p.id), total: counts?.total ?? 0, done: counts?.done ?? 0,
          threads: threads.filter((t) => t.project === p.id).map((t) => t.thread) };
      });
    },
    runs(project) {
      return db.prepare(`SELECT id,agent,topic,status,createdAt,parentId,error,json_extract(team,'$.status') AS teamStatus,
        json_extract(report,'$.ringkasan') AS summary,json_extract(report,'$.ilustrasi') AS illustration
        FROM runs WHERE json_extract(options,'$.projectId')=? ORDER BY rowid DESC LIMIT 100`).all(project);
    },
    upload(project, name, content, bytes) {
      const id = randomUUID();
      db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?)').run(id, project, name, content, bytes, new Date().toISOString());
      return id;
    },
    document(project, id) { return db.prepare('SELECT * FROM documents WHERE project=? AND id=?').get(project, id); },
    search(project, query) {
      const term = query.trim().toLowerCase();
      if (!term) return [];
      const matches = [];
      for (const doc of db.prepare('SELECT id,name,content FROM documents WHERE project=? ORDER BY rowid DESC').iterate(project)) {
        const index = doc.content.toLowerCase().indexOf(term);
        if (index >= 0 || doc.name.toLowerCase().includes(term)) {
          matches.push({ id: doc.id, excerpt: doc.content.slice(Math.max(0, index - 80), Math.max(index, 0) + 160) });
        }
      }
      return matches;
    },
    remove(project, id) { return db.prepare('DELETE FROM documents WHERE project=? AND id=?').run(project, id).changes > 0; },
    context(project, ids, query) {
      if (!Array.isArray(ids) || ids.length > 6 || new Set(ids).size !== ids.length || ids.some((id) => typeof id !== 'string'))
        return { error: 'Pilih maksimal enam dokumen berbeda.' };
      const files = ids.map((id) => db.prepare('SELECT id,name,content FROM documents WHERE id=? AND project=?').get(id, project.id));
      if (files.some((doc) => !doc)) return { error: 'Dokumen tidak tersedia di proyek ini. Periksa pilihan dokumen.' };
      const recent = db.prepare(`SELECT topic, json_extract(report,'$.ringkasan') AS summary,
        json_extract(report,'$.kecukupan.status') AS coverage FROM runs
        WHERE json_extract(options,'$.projectId')=? AND status='completed' AND parentId IS NULL ORDER BY rowid DESC LIMIT 3`)
        .all(project.id).map((r) => ({ ...r, summary: r.summary?.slice(0, 650) }));
      return { name: project.name, goal: project.goal, deadline: project.deadline, recent, documents: excerpts(files, query) };
    },
    record(project, thread, author, text, refs = [], failed = false) {
      db.prepare('INSERT INTO messages(project,thread,author,text,refs,createdAt,failed) VALUES (?,?,?,?,?,?,?)')
        .run(project, thread, author, text, JSON.stringify(refs), new Date().toISOString(), Number(failed));
    },
    messages(project, thread) {
      return db.prepare('SELECT * FROM messages WHERE project=? AND thread=? ORDER BY id DESC LIMIT 100').all(project, thread)
        .reverse().map((m) => ({ ...m, refs: JSON.parse(m.refs), failed: Boolean(m.failed) }));
    },
  };
}
