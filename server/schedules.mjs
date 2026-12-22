import { randomUUID } from 'node:crypto';

// WIB selalu UTC+7. Bandingkan waktu lokal sampai resolusi menit tanpa bergantung zona waktu host.
export function slotWib(now) {
  const local = new Date(now.getTime() + 7 * 3600000);
  const slot = local.toISOString().slice(0, 16);
  return { day: local.getUTCDay() || 7, time: slot.slice(11), slot };
}

export function validSchedule(time, days) {
  return typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) &&
    Array.isArray(days) && days.length > 0 && days.length <= 7 && new Set(days).size === days.length &&
    days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7);
}

export function scheduleStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY, task TEXT NOT NULL, time TEXT NOT NULL, days TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1, afterSlot TEXT NOT NULL,
    lastSlot TEXT, lastRunId TEXT, lastError TEXT
  )`);
  return {
    list() {
      return db.prepare('SELECT * FROM schedules ORDER BY time, rowid').all().map(({ task, days, enabled, afterSlot, ...row }) =>
        ({ ...row, task: JSON.parse(task), days: JSON.parse(days), enabled: Boolean(enabled) }));
    },
    save(task, time, days, now, id) {
      const values = [JSON.stringify(task), time, JSON.stringify(days), slotWib(now).slot];
      if (id) return db.prepare('UPDATE schedules SET task=?, time=?, days=?, afterSlot=? WHERE id=?')
        .run(...values, id).changes === 1;
      db.prepare('INSERT INTO schedules(task,time,days,afterSlot,id) VALUES (?,?,?,?,?)').run(...values, randomUUID());
      return true;
    },
    toggle(id, enabled, now) {
      return db.prepare('UPDATE schedules SET enabled=?,afterSlot=? WHERE id=?')
        .run(Number(enabled), slotWib(now).slot, id).changes === 1;
    },
    remove(id) { return db.prepare('DELETE FROM schedules WHERE id=?').run(id).changes === 1; },
    tick(now, launch) {
      const { slot, day, time } = slotWib(now);
      for (const schedule of this.list()) {
        if (!schedule.enabled || schedule.time !== time || !schedule.days.includes(day)) continue;
        // Klaim sebelum eksekusi agar restart atau jeda/lanjut tidak menggandakan panggilan berbayar.
        const claimed = db.prepare(`UPDATE schedules SET lastSlot=?,lastRunId=NULL,lastError='Eksekusi terputus.'
          WHERE id=? AND enabled=1 AND afterSlot<? AND (lastSlot IS NULL OR lastSlot<?)`).run(slot, schedule.id, slot, slot);
        if (!claimed.changes) continue;
        let result;
        try { result = launch(schedule.task, schedule.id); }
        catch { result = { error: 'Gagal memulai tugas terjadwal.' }; }
        db.prepare('UPDATE schedules SET lastRunId=?,lastError=? WHERE id=?')
          .run(result.error ? null : result.run.id, result.error ?? null, schedule.id);
      }
    },
  };
}
