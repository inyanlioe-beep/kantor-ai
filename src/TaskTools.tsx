import { useState } from 'react';
import type { ResearchReport, Schedule, TaskDraft } from './agent-types';
import type { useOfficeApi } from './useOfficeApi';

const weekdays = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
type Api = ReturnType<typeof useOfficeApi>;

export function ReportFiles({ id, report }: { id?: string | null; report: Pick<ResearchReport, 'ilustrasi'> }) {
  if (!id) return null;
  const formats = [['docx', 'Word'], ['xlsx', 'Excel'], ['pdf', 'PDF'], ['png', 'PNG ringkasan']];
  if (report.ilustrasi === 'tersedia') formats.push(['illustration', 'PNG ilustrasi']);
  return <>
    <nav aria-label="Unduh laporan" className="ko-files">
      {formats.map(([type, label]) => <a key={type} download href={`/api/runs/${id}/files/${type}`}>{label}</a>)}
    </nav>
    {report.ilustrasi === 'gagal' && <p className="ko-research-notice">Ilustrasi gagal dibuat. Periksa konfigurasi, kuota dan dukungan PNG penyedia gambar.</p>}
  </>;
}

export function SchedulePanel({ agent, task, api, disabled, setDraft, openRun }: {
  agent: string; task: TaskDraft; api: Api; disabled: boolean;
  setDraft: (next: TaskDraft) => void; openRun: (id: string) => Promise<void>;
}) {
  const schedules = api.snapshot!.schedules.filter((entry) => entry.task.agent === agent);
  const [time, setTime] = useState('08:00');
  const [days, setDays] = useState([1, 2, 3, 4, 5]);
  const [editing, setEditing] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const change = async (method: Parameters<Api['changeSchedule']>[0], id: string, body?: object) => {
    if (pending) return;
    setPending(true); setError(''); setNotice('');
    try {
      await api.changeSchedule(method, id, body);
      if (method !== 'PATCH') setEditing('');
      if (method === 'POST' || method === 'PUT') {
        setNotice(method === 'POST' ? 'Jadwal aktif mulai waktu berikutnya yang dipilih.' : 'Perubahan jadwal disimpan.');
        setDraft({ ...task, memoryVersion: undefined, autoRevise: false, image: false });
      }
    } catch (e) {
      setError(e instanceof Error && e.name === 'Error' ? e.message : 'Periksa daftar jadwal sebelum mencoba lagi.');
    } finally { setPending(false); }
  };
  const edit = (s: Schedule) => {
    const { agent: _agent, ...saved } = s.task;
    setDraft(saved); setEditing(s.id); setTime(s.time); setDays(s.days); setError('');
    setNotice('Instruksi dan pengaturan jadwal dimuat ke formulir di atas.');
  };
  return <details className="ko-schedule">
    <summary>Jadwal agen · {schedules.filter((s) => s.enabled).length} aktif</summary>
    {schedules.map((s) => <article key={s.id}>
      <strong>{s.time} WIB · {s.enabled ? 'Aktif' : 'Dijeda'}</strong>
      <small>{s.days.map((day) => weekdays[day - 1]).join(', ')}</small>
      <p>{s.task.topic}</p>
      {s.task.projectId && <small>Proyek · {api.snapshot?.projects?.find((p) => p.id === s.task.projectId)?.name}</small>}
      <small>{[s.task.providerMode === 'custom' ? 'AI khusus' : 'AI global', s.task.collaborate && 'Tim', s.task.autoRevise && 'Revisi',
        s.task.image && 'Ilustrasi', s.task.memoryVersion && 'Memori v' + s.task.memoryVersion].filter(Boolean).join(' · ')}</small>
      {s.lastSlot && <small>Terakhir {s.lastSlot.replace('T', ' ')} WIB</small>}
      {s.lastError && <p className="ko-research-error">{s.lastError}</p>}
      {s.lastRunId && <button type="button" className="ko-history-back" onClick={() => void openRun(s.lastRunId!)}>Lihat tugas terakhir</button>}
      <div className="ko-actions">
        <button type="button" disabled={pending} onClick={() => void change('PATCH', s.id, { enabled: !s.enabled })}>{s.enabled ? 'Jeda' : 'Aktifkan'}</button>
        <button type="button" disabled={pending} onClick={() => edit(s)}>Ubah</button>
        <button type="button" disabled={pending} onClick={() => {
          if (window.confirm('Hapus jadwal ini? Riwayat tugas tetap tersimpan.')) void change('DELETE', s.id);
        }}>Hapus</button>
      </div>
    </article>)}
    <label htmlFor="schedule-time">{editing ? 'Ubah jam' : 'Jadwalkan tugas di atas'} · WIB</label>
    <input type="time" id="schedule-time" value={time} onChange={(e) => setTime(e.target.value)} />
    <div className="ko-days" role="group" aria-label="Hari pelaksanaan">
      {weekdays.map((name, i) => <button type="button" key={name} aria-pressed={days.includes(i + 1)}
        onClick={() => setDays((current) => current.includes(i + 1) ? current.filter((d) => d !== i + 1) : [...current, i + 1].sort())}>{name}</button>)}
    </div>
    <small>Berulang setiap minggu selama backend aktif. Setiap pelaksanaan memakai kuota sesuai pengaturan tugas di atas. Waktu yang terlewat tidak diulang.</small>
    <button type="button" className="ko-research-submit" disabled={disabled || pending || !days.length || !time || task.topic.trim().length < 10}
      onClick={() => void change(editing ? 'PUT' : 'POST', editing, { ...task, agent, days, time })}>
      {pending ? 'Menyimpan…' : editing ? 'Simpan perubahan jadwal' : 'Aktifkan jadwal berulang'}</button>
    {editing && <button type="button" className="ko-history-back" onClick={() => { setEditing(''); setNotice(''); }}>Batal mengubah jadwal</button>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="ko-research-error">{error}</p>}
  </details>;
}
