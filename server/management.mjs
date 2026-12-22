import { randomUUID } from 'node:crypto';
import { AGENT_PROFILES } from './agents.mjs';
import { slotWib } from './schedules.mjs';

const defaults = { requests: 0, tokens: 0, inputRate: null, outputRate: null };
const natural = (value) => Number.isSafeInteger(value) && value >= 0;
const decisions = { approved: 'Laporan disetujui', rejected: 'Laporan ditolak', revision: 'Revisi diminta' };
const invalid = (error, status = 400) => ({ status, error });
const fallbackName = (key) => key === 'manager' ? 'Manager AI' : key[0].toUpperCase() + key.slice(1);
const base = Object.fromEntries(Object.entries(AGENT_PROFILES).map(([key, p]) => [key, {
  ...p, nama: fallbackName(key), enabled: true, providerMode: '', model: '',
}]));

export function managementStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS office_settings (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS profiles (agent TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reviews (runId TEXT PRIMARY KEY REFERENCES runs(id), decision TEXT NOT NULL,
      note TEXT NOT NULL, decidedAt TEXT NOT NULL, nextId TEXT REFERENCES runs(id));
    CREATE TABLE IF NOT EXISTS api_daily (day TEXT, agent TEXT, service TEXT, model TEXT,
      calls INTEGER DEFAULT 0, input INTEGER DEFAULT 0, output INTEGER DEFAULT 0, reported INTEGER DEFAULT 0,
      PRIMARY KEY(day,agent,service,model));
    CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, createdAt TEXT DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      event TEXT NOT NULL, agent TEXT, ref TEXT);
  `);
  // Simpan metadata dalam transaksi yang sama dengan perubahan aslinya.
  for (const [table, action, event, agent = 'NULL', ref = 'NEW.id'] of [
    ['runs','INSERT',"CASE WHEN NEW.parentId IS NULL THEN 'Tugas dibuat' ELSE 'Subtugas diterima' END",'NEW.agent'],
    ['runs','UPDATE OF status',"CASE NEW.status WHEN 'completed' THEN 'Tugas selesai' WHEN 'failed' THEN 'Tugas gagal' ELSE 'Tugas dimulai' END",'NEW.agent'],
    ['messages','INSERT',"CASE WHEN NEW.failed THEN 'Balasan gagal' ELSE 'Pesan diskusi' END",'NEW.author','NEW.project'],
    ['projects','INSERT',"'Proyek dibuat'"], ['projects','UPDATE', "CASE WHEN NEW.archived THEN 'Proyek diarsipkan' ELSE 'Proyek diperbarui' END"],
    ['documents','INSERT',"'Dokumen ditambahkan'",'NULL','NEW.project'], ['documents','DELETE',"'Dokumen dihapus'",'NULL','OLD.project'],
    ['schedules','INSERT',"'Jadwal dibuat'"], ['schedules','UPDATE OF task, enabled',"'Jadwal diubah'"],
    ['schedules','UPDATE OF lastRunId WHEN NEW.lastSlot IS OLD.lastSlot',"CASE WHEN NEW.lastError IS NULL THEN 'Jadwal dijalankan' ELSE 'Jadwal gagal' END","json_extract(NEW.task,'$.agent')"],
    ['schedules','DELETE',"'Jadwal dihapus'",'NULL','OLD.id'],
    ['office_memory','UPDATE',"'Memori diperbarui'"],
  ]) {
    const [verb, condition] = action.split(' WHEN ');
    const name = table + '_' + verb.replace(/\W+/g, '_');
    db.exec(`CREATE TRIGGER IF NOT EXISTS log_${name} AFTER ${verb} ON ${table} ${condition ? 'WHEN ' + condition : ''}
      BEGIN INSERT INTO activity(event,agent,ref) VALUES(${event},${agent},${ref}); END;`);
  }
  const log = (event, agent = null, ref = null) => db.prepare('INSERT INTO activity(event,agent,ref) VALUES(?,?,?)').run(event, agent, ref);
  const catalog = () => ({ ...base, ...Object.fromEntries(db.prepare('SELECT * FROM profiles').all().map((r) => [r.agent, JSON.parse(r.value)])) });
  const settings = () => JSON.parse(db.prepare('SELECT value FROM office_settings').get()?.value ?? 'null') ?? defaults;
  let clock = () => new Date();
  const day = () => slotWib(clock()).slot.slice(0, 10);
  const limit = (date = day()) => {
    const { requests, tokens } = settings();
    if (!requests && !tokens) return null;
    const used = db.prepare('SELECT sum(calls) calls, sum(input+output) tokens FROM api_daily WHERE day=?').get(date);
    if (requests && used.calls >= requests) return 'Batas panggilan API harian tercapai (WIB).';
    if (tokens && used.tokens >= tokens) return 'Batas token harian tercapai (WIB).';
    return null;
  };
  const profile = (key) => {
    const all = catalog();
    return Object.hasOwn(all, key) ? all[key] : null;
  };
  return {
    catalog, settings, profile, limit,
    useClock(now) { clock = now; },
    meter(agent, model) {
      return (service) => {
        const args = [day(), agent, service, service === 'AI' || service === 'Gambar' ? model : ''];
        // Reservasi sebelum fetch. Tidak ada await antara pemeriksaan dan penambahan penghitung.
        const blocked = limit(args[0]);
        if (blocked) throw new Error(blocked);
        db.prepare(`INSERT INTO api_daily(day,agent,service,model,calls) VALUES(?,?,?,?,1)
          ON CONFLICT(day,agent,service,model) DO UPDATE SET calls=calls+1`).run(...args);
        return (usage) => {
          if (service !== 'AI') return;
          const input = usage?.input_tokens ?? usage?.prompt_tokens;
          const output = usage?.output_tokens ?? usage?.completion_tokens;
          if (!natural(input) || !natural(output)) return;
          db.prepare('UPDATE api_daily SET input=input+?,output=output+?,reported=reported+1 WHERE day=? AND agent=? AND service=? AND model=?')
            .run(input, output, ...args);
        };
      };
    },
    dashboard() {
      const today = day();
      return {
        today, settings: settings(), limit: limit(today), profiles: catalog(),
        usage: db.prepare('SELECT * FROM api_daily WHERE day=? ORDER BY calls DESC').all(today),
        productivity: db.prepare(`SELECT agent,count(*) total,sum(status='completed') done,sum(status='failed') failed,
          sum(status IN ('queued','running')) active FROM runs GROUP BY agent`).all(),
        reports: db.prepare(`SELECT r.id,r.agent,r.topic,r.finishedAt,json_extract(r.options,'$.projectId') projectId,
          json_extract(r.options,'$.revisionOf') revisionOf,json_extract(r.team,'$.status') teamStatus,
          d.decision,d.note,d.decidedAt,d.nextId FROM runs r LEFT JOIN reviews d ON r.id=d.runId
          WHERE r.status='completed' AND r.parentId IS NULL AND r.report IS NOT NULL ORDER BY r.rowid DESC`).all(),
        activity: db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 150').all(),
      };
    },
    change(body, { busy, revise }) {
      if (body?.action === 'settings') {
        const { requests, tokens, inputRate, outputRate } = body;
        if (![requests, tokens].every(natural) || ![inputRate, outputRate].every((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 1e6)))
          return invalid('Batas harus bilangan bulat positif atau nol. Periksa tarif API.');
        db.prepare('INSERT OR REPLACE INTO office_settings VALUES(1,?)').run(JSON.stringify({ requests, tokens, inputRate, outputRate }));
        log('Pengaturan API diperbarui');
        return { status: 200 };
      }
      if (body?.action === 'agent') {
        const { key, enabled, mode, providerMode, model } = body;
        const previous = typeof key === 'string' && profile(key);
        if (key !== undefined && !previous) return invalid('Agen tidak ditemukan.', 404);
        if (previous && busy(key)) return invalid('Tunggu agen selesai bekerja.', 409);
        if (!previous && Object.keys(catalog()).length >= 32) return invalid('Maksimal 32 agen dalam satu kantor.');
        if (typeof enabled !== 'boolean' || !(previous?.mode === 'manager' ? mode === 'manager' : ['draft','research'].includes(mode)) ||
            !['','global','custom'].includes(providerMode) || typeof model !== 'string' || !/^[a-zA-Z0-9_./:@+-]{0,120}$/.test(model))
          return invalid('Periksa mode, penyedia, dan model agen.');
        const data = { mode, enabled, providerMode, model };
        for (const [field, max] of Object.entries({ nama: 40, judul: 100, instruksi: 3000, deskripsi: 500, contohTopik: 1000 })) {
          const value = body[field];
          if (typeof value !== 'string' || value.trim().length < (field === 'contohTopik' ? 10 : 1) || value.length > max)
            return invalid('Periksa isian ' + field + '.');
          data[field] = value.trim();
        }
        data.labelKerja = previous?.labelKerja ?? 'mengerjakan tugas…';
        const id = key ?? 'agen_' + randomUUID().slice(0, 10).replace('-', '');
        db.prepare('INSERT OR REPLACE INTO profiles VALUES(?,?)').run(id, JSON.stringify(data));
        log(!previous ? 'Agen dibuat' : enabled ? 'Agen diperbarui' : 'Agen dinonaktifkan', id);
        return { status: previous ? 200 : 201, key: id };
      }
      if (body?.action === 'review') {
        const { id, decision, note = '' } = body;
        if (typeof id !== 'string' || typeof decision !== 'string' || !Object.hasOwn(decisions, decision) ||
            typeof note !== 'string' || note.length > 1500 || (decision === 'revision' && !note.trim())) return invalid('Periksa keputusan dan catatan revisi.');
        const run = db.prepare("SELECT agent FROM runs WHERE id=? AND status='completed' AND parentId IS NULL AND report IS NOT NULL").get(id);
        if (!run) return invalid('Laporan tidak tersedia.', 404);
        if (db.prepare('SELECT 1 FROM reviews WHERE runId=?').get(id)) return invalid('Laporan sudah ditinjau.', 409);
        const next = decision === 'revision' ? revise(id, note.trim()) : null;
        if (next?.error) return invalid(next.error, next.status);
        db.prepare('INSERT INTO reviews VALUES(?,?,?,?,?)').run(id, decision, note.trim(), clock().toISOString(), next?.run.id ?? null);
        log(decisions[decision], run.agent, id);
        return { status: 200, nextId: next?.run.id };
      }
      return invalid('Tindakan tidak dikenal.');
    },
  };
}
