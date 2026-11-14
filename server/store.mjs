// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const decode = (row) => row ? { ...row, report: row.report ? JSON.parse(row.report) : null, usage: row.usage ? JSON.parse(row.usage) : null,
  progress: row.progress ? JSON.parse(row.progress) : null, team: row.team ? JSON.parse(row.team) : null,
  collaborate: Boolean(row.collaborate), parentId: row.parentId ?? null, rootId: row.rootId ?? row.id } : null;

export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, agent TEXT NOT NULL, topic TEXT NOT NULL, business TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed')),
      createdAt TEXT NOT NULL, startedAt TEXT, finishedAt TEXT,
      report TEXT, error TEXT, usage TEXT, progress TEXT, parentId TEXT, rootId TEXT,
      collaborate INTEGER NOT NULL DEFAULT 0, team TEXT, providerMode TEXT, providerModel TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs(agent) WHERE status IN ('queued','running');
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(runs)').all().map((column) => column.name));
  for (const [name, type] of [['progress', 'TEXT'], ['parentId', 'TEXT'], ['rootId', 'TEXT'], ['collaborate', 'INTEGER NOT NULL DEFAULT 0'], ['team', 'TEXT'], ['providerMode', 'TEXT'], ['providerModel', 'TEXT']]) {
    if (!columns.has(name)) db.exec(`ALTER TABLE runs ADD COLUMN ${name} ${type}`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS run_parent ON runs(parentId)');
  return {
    recover() {
      db.prepare("UPDATE runs SET status='failed', error=?, finishedAt=? WHERE status IN ('queued','running')")
        .run('Server terhenti saat tugas berlangsung. Jalankan kembali secara manual.', new Date().toISOString());
      for (const row of db.prepare("SELECT * FROM runs WHERE collaborate=1 AND status='failed' AND team IS NOT NULL").all()) {
        const team = JSON.parse(row.team);
        if (['planning', 'working', 'delegating', 'summarizing'].includes(team.status)) {
          team.status = 'interrupted';
          for (const step of team.steps ?? []) {
            if (step.runId) step.status = db.prepare('SELECT status FROM runs WHERE id=?').get(step.runId)?.status ?? 'failed';
            else if (step.status === 'pending') { step.status = 'blocked'; step.error = 'Workflow terhenti sebelum subtugas dimulai.'; }
          }
          db.prepare('UPDATE runs SET team=? WHERE id=?').run(JSON.stringify(team), row.id);
        }
      }
    },
    create({ topic, business, agent = 'gilang', collaborate = false, parentId = null, rootId = null, providerMode = null, providerModel = null }) {
      const active = db.prepare("SELECT * FROM runs WHERE agent=? AND status IN ('queued','running')").get(agent);
      if (active) return { created: false, run: decode(active) };
      const id = randomUUID();
      db.prepare("INSERT INTO runs (id,agent,topic,business,status,createdAt,collaborate,parentId,rootId,providerMode,providerModel) VALUES (?,?,?,?,'queued',?,?,?,?,?,?)")
        .run(id, agent, topic, business, new Date().toISOString(), Number(Boolean(collaborate)), parentId, rootId ?? id, providerMode, providerModel);
      return { created: true, run: this.get(id) };
    },
    get(id) { return decode(db.prepare('SELECT * FROM runs WHERE id=?').get(id)); },
    children(id) { return db.prepare('SELECT * FROM runs WHERE parentId=? ORDER BY rowid').all(id).map(decode); },
    setTeam(id, team) { db.prepare("UPDATE runs SET team=? WHERE id=? AND status='running'").run(JSON.stringify(team), id); },
    setProgress(id, progress) {
      db.prepare("UPDATE runs SET progress=? WHERE id=? AND status='running'").run(JSON.stringify(progress), id);
    },
    start(id) {
      return db.prepare("UPDATE runs SET status='running', startedAt=? WHERE id=? AND status='queued'")
        .run(new Date().toISOString(), id).changes > 0;
    },
    complete(id, report, usage) {
      db.prepare("UPDATE runs SET status='completed', report=?, usage=?, finishedAt=? WHERE id=? AND status='running'")
        .run(JSON.stringify(report), JSON.stringify(usage), new Date().toISOString(), id);
    },
    fail(id, error) {
      db.prepare("UPDATE runs SET status='failed', error=?, finishedAt=? WHERE id=? AND status IN ('queued','running')")
        .run(error, new Date().toISOString(), id);
    },
    recent(agent) {
      return (agent ? db.prepare('SELECT * FROM runs WHERE agent=? ORDER BY rowid DESC LIMIT 20').all(agent)
        : db.prepare('SELECT * FROM runs ORDER BY rowid DESC LIMIT 20').all()).map(decode);
    },
    snapshot(agent = 'gilang') {
      const run = decode(db.prepare('SELECT * FROM runs WHERE agent=? ORDER BY rowid DESC LIMIT 1').get(agent));
      const completed = decode(db.prepare("SELECT * FROM runs WHERE agent=? AND status='completed' ORDER BY rowid DESC LIMIT 1").get(agent));
      return { run, report: completed?.report ?? null, reportRunId: completed?.id ?? null, reportAt: completed?.finishedAt ?? null };
    },
    close() { db.close(); },
  };
}
