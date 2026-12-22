import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { AgentRun, Profile, Project } from './agent-types';
import type { useOfficeApi } from './useOfficeApi';
import { request } from './Workspace';
import { ReportFiles } from './TaskTools';
import { Report } from './Report';
import './management.css';

type Api = ReturnType<typeof useOfficeApi>;
type Settings = { requests: number; tokens: number; inputRate: number | null; outputRate: number | null };
type Usage = { agent: string; service: string; model: string; calls: number; input: number; output: number; reported: number };
const outcomes = { approved: 'Disetujui', rejected: 'Ditolak', revision: 'Revisi diminta' };
type Review = {
  id: string; agent: string; topic: string; projectId: string | null; teamStatus: string | null; finishedAt: string;
  decision: keyof typeof outcomes | null; note: string; decidedAt: string; nextId: string | null; revisionOf: string | null;
};
interface Data {
  today: string; profiles: Record<string, Profile>; reports: Review[]; settings: Settings; usage: Usage[]; limit: string | null;
  productivity: { agent: string; total: number; active: number; done: number; failed: number }[];
  activity: { id: number; createdAt: string; event: string; agent: string | null; ref: string | null }[];
}
type Save = (body: object, message: string) => Promise<boolean>;
const tabs = ['Dashboard CEO', 'Persetujuan', 'Pemakaian API', 'Agen', 'Pengaturan', 'Log aktivitas'] as const;
type Tab = typeof tabs[number];
const stamp = (iso: string) => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB';
const count = (n: number) => n.toLocaleString('id-ID');
const endpoint = '/api/management';
const errorMessage = (e: unknown) => e instanceof Error && e.name === 'Error' ? e.message : 'Periksa koneksi ke backend dan muat ulang data.';
const totals = (data: Data) => data.usage.reduce((acc, row) => ({
  calls: acc.calls + row.calls, input: acc.input + row.input, output: acc.output + row.output,
  missing: acc.missing + (row.service === 'AI' ? row.calls - row.reported : 0),
}), { calls: 0, input: 0, output: 0, missing: 0 });

export function Management({ api, close, projects }: { api: Api; close: () => void; projects: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Data>();
  const [tab, setTab] = useState<Tab>(tabs[0]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (saving) return;
    const controller = new AbortController();
    let timer: number;
    const refresh = async () => {
      try {
        const next = await request<Data>(endpoint, 'GET', undefined, controller.signal);
        if (!controller.signal.aborted) { setData(next); setOffline(false); }
      } catch { if (!controller.signal.aborted) setOffline(true); }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 5000);
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [saving]);
  useEffect(() => {
    dialog.current?.querySelector('aside [aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
  const go = (next: Tab) => { setError(''); setNotice(''); setTab(next); };
  const save: Save = async (body, message) => {
    if (saving) return false;
    setSaving(true); setError(''); setNotice('');
    try {
      const result = await request<{ dashboard: Data }>(endpoint, 'POST', body);
      setData(result.dashboard); api.refresh(); setNotice(message);
      return true;
    } catch (e) { setError(errorMessage(e)); return false; }
    finally { setSaving(false); }
  };
  const pending = data?.reports.filter((r) => !r.decision).length ?? 0;
  const list = api.snapshot?.projects ?? [];
  const disabled = saving || offline;
  return createPortal(<dialog ref={dialog} className="ws mg" aria-label="Kelola kantor" onCancel={close}>
    <header><h2>Kelola kantor</h2><button onClick={close}>Tutup ×</button></header>
    {offline && <div role="alert">Backend belum terhubung. Mencoba lagi…</div>}
    {error && <div role="alert">{error}</div>}
    {notice && <div role="status">{notice}</div>}
    {data ? <div className="ws-body">
      <aside>{tabs.map((name) => <button key={name} aria-pressed={tab === name} onClick={() => go(name)}>
        {name}{name === 'Persetujuan' && pending > 0 && <span>{pending}</span>}</button>)}</aside>
      <main key={tab}>
        <h2>{tab}</h2>
        {tab === tabs[0] && <Dashboard {...{ api, data, list, pending, projects, go }} />}
        {tab === tabs[1] && <Reviews {...{ data, list, save, disabled }} />}
        {tab === tabs[2] && <Consumption {...{ data, go }} />}
        {tab === tabs[3] && <Agents {...{ api, data, save, disabled }} />}
        {tab === tabs[4] && <SettingsForm {...{ api, data, save, disabled }} />}
        {tab === tabs[5] && <Activity data={data} />}
      </main>
    </div> : <p className="ws-note">Memuat kantor…</p>}
  </dialog>, document.body);
}

function Dashboard({ api, data, list, pending, projects, go }: {
  api: Api; data: Data; list: Project[]; pending: number; projects: () => void; go: (tab: Tab) => void;
}) {
  const active = list.filter((p) => !p.archived);
  const { calls } = totals(data);
  const agents = Object.entries(data.profiles);
  const busy = (key: string) => api.snapshot?.agents[key]?.chatting || data.productivity.find((p) => p.agent === key)?.active;
  return <>
    <small>{data.today} · WIB</small>
    <div className="mg-grid">
      <button onClick={projects}><strong>{active.length}</strong>Proyek aktif</button>
      <button onClick={() => go('Agen')}><strong>{agents.filter(([k]) => busy(k)).length}</strong>Agen bekerja</button>
      <button onClick={() => go('Persetujuan')}><strong>{pending}</strong>Menunggu tinjauan</button>
      <button onClick={() => go('Pemakaian API')}><strong>{count(calls)}</strong>Panggilan hari ini</button>
    </div>
    {data.limit && <p role="alert">{data.limit}</p>}
    <div className="ws-title"><h3>Proyek aktif</h3><button onClick={projects}>Buka proyek</button></div>
    {!active.length && <small>Belum ada proyek aktif.</small>}
    {active.map((p) => <div className="ws-stats" key={p.id}>
      <b>{p.name}</b> · {p.done} / {p.total} tugas selesai
      {p.deadline && <small>Tenggat {p.deadline}{p.deadline < data.today && p.done < p.total ? ' · Terlewat' : ''}</small>}
      <progress max={p.total || 1} value={p.done} />
    </div>)}
    <h3>Produktivitas tim</h3>
    <small>Semua waktu, termasuk subtugas. Chat dihitung sebagai aktivitas.</small>
    <table><thead><tr><th>Agen</th><th>Selesai</th><th>Gagal</th><th>Total</th></tr></thead>
      <tbody>{agents.map(([key, profile]) => {
        const row = data.productivity.find((p) => p.agent === key);
        return <tr key={key}><td>{profile.nama}<small>{!profile.enabled ? 'Nonaktif' : busy(key) ? 'Bekerja' : 'Siaga'}</small></td>
          <td>{row?.done ?? 0}</td><td>{row?.failed ?? 0}</td><td>{row?.total ?? 0}</td></tr>;
      })}</tbody></table>
    <div className="ws-title"><h3>Laporan terbaru</h3><button onClick={() => go('Persetujuan')}>Tinjau</button></div>
    {!data.reports.length && <small>Belum ada laporan.</small>}
    {data.reports.slice(0, 4).map((r) => <p key={r.id}>{r.topic}<small>{data.profiles[r.agent]?.nama} · {stamp(r.finishedAt)}</small></p>)}
  </>;
}

type Editable = { data: Data; save: Save; disabled: boolean };
function Reviews({ data, list, save, disabled }: Editable & { list: Project[] }) {
  const [archive, setArchive] = useState(false);
  const [selected, setSelected] = useState('');
  const items = data.reports.filter((r) => Boolean(r.decision) === archive);
  return <>
    <nav className="ws-tabs">{['Menunggu', 'Riwayat'].map((label, i) => <button key={label} aria-pressed={archive === Boolean(i)}
      onClick={() => { setArchive(Boolean(i)); setSelected(''); }}>{label}</button>)}</nav>
    {!items.length && <p>Belum ada laporan di sini.</p>}
    {items.map((r) => <article key={r.id} className="ws-card">
      <small>{data.profiles[r.agent]?.nama ?? r.agent} · {stamp(r.finishedAt)} · #{r.id.slice(0, 8)}
        {r.projectId && ' · ' + (list.find((p) => p.id === r.projectId)?.name ?? 'Proyek')}
        {r.revisionOf && ' · Revisi dari #' + r.revisionOf.slice(0, 8)}</small>
      <b>{r.topic}</b>
      {r.teamStatus === 'partial' && <small>Hasil tim belum lengkap</small>}
      {r.decision && <p className="ws-copy">{outcomes[r.decision]} · {stamp(r.decidedAt)}{r.nextId && ' · Tugas #' + r.nextId.slice(0, 8)}{'\n'}{r.note}</p>}
      <div className="ws-line"><button onClick={() => setSelected(selected === r.id ? '' : r.id)}>{selected === r.id ? 'Tutup laporan' : 'Baca laporan'}</button></div>
      {selected === r.id && <ReviewDetails row={r} save={save} disabled={disabled} />}
    </article>)}
  </>;
}

function ReviewDetails({ row, save, disabled }: { row: Review; save: Save; disabled: boolean }) {
  const [run, setRun] = useState<AgentRun>();
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request<{ run: AgentRun }>('/api/runs/' + row.id, 'GET', undefined, controller.signal)
      .then((r) => setRun(r.run)).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [row.id]);
  const decide = (decision: keyof typeof outcomes) => save({ action: 'review', id: row.id, decision, note },
    decision === 'revision' ? 'Tugas revisi dimulai. Versi awal tersimpan di Riwayat.' : 'Keputusan tersimpan di Riwayat.');
  if (!run?.report) return <p>{failed ? 'Gagal memuat laporan.' : 'Memuat…'}</p>;
  return <>
    <section className="mg-report"><Report report={run.report} />
      {run.report.menunggu?.map((item) => <p key={item}>Menunggu · {item}</p>)}
      {run.report.mendesak?.map((item) => <p key={item}>Mendesak · {item}</p>)}
      <ReportFiles id={row.id} report={run.report} />
    </section>
    {!row.decision && <>
      <label>Catatan peninjau<textarea rows={3} maxLength={1500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <small>Keputusan bersifat final untuk versi ini. Revisi mengirim catatan dan laporan ke AI sebagai tugas baru yang bisa berbiaya.</small>
      <div className="ws-line"><button className="ws-primary" disabled={disabled} onClick={() => decide('approved')}>Setujui</button>
        <button disabled={disabled} onClick={() => decide('rejected')}>Tolak</button>
        <button disabled={disabled || !note.trim()} onClick={() => decide('revision')}>Minta revisi AI</button></div>
    </>}
  </>;
}

function Consumption({ data, go }: { data: Data; go: (tab: Tab) => void }) {
  const { calls, input, output, missing } = totals(data);
  const { requests, tokens, inputRate, outputRate } = data.settings;
  return <>
    <small>{data.today} · Dihitung sejak tengah malam WIB atau sejak pemantauan dipasang.</small>
    {data.limit && <p role="alert">{data.limit}</p>}
    {([['Panggilan API', calls, requests], ['Token model', input + output, tokens]] as const).map(([label, used, max]) =>
      <div className="ws-stats" key={label}><b>{label}</b> · {count(used)} / {max ? count(max) : 'tanpa batas'}
        {max > 0 && <progress value={used} max={max} />}</div>)}
    <div className="ws-card"><b>Estimasi biaya token</b>
      <p>{inputRate === null || outputRate === null ? 'Tarif belum diisi' :
        'USD ' + ((input * inputRate + output * outputRate) / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 8 })}</p>
      <small>{count(input)} token masuk · {count(output)} token keluar. Tarif saat ini berlaku untuk semua model. Biaya gambar dan pencarian terpisah.</small>
      {missing > 0 && <small>{missing} panggilan AI tanpa data token.</small>}
      <button onClick={() => go('Pengaturan')}>Atur batas dan tarif</button>
    </div>
    <h3>Rincian hari ini</h3>
    {!data.usage.length && <small>Belum ada panggilan API.</small>}
    {data.usage.map((u) => <div key={JSON.stringify([u.agent,u.service,u.model])} className="mg-row">
      <b>{data.profiles[u.agent]?.nama} · {u.service}</b> · {count(u.calls)} panggilan
      <small>{u.model}{u.service === 'AI' && ' · ' + count(u.input) + ' masuk · ' + count(u.output) + ' keluar'}</small>
    </div>)}
  </>;
}

function SettingsForm({ api, data, save, disabled }: Editable & { api: Api }) {
  const s = data.settings;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const rate = (key: string) => form.get(key) === '' ? null : Number(form.get(key));
    void save({ action: 'settings', requests: Number(form.get('requests')), tokens: Number(form.get('tokens')),
      inputRate: rate('inputRate'), outputRate: rate('outputRate') }, 'Pengaturan disimpan.');
  };
  return <form className="ws-editor" onSubmit={submit}>
    <div className="ws-stats"><b>Model global · {api.snapshot?.model}</b>
      <small>{api.snapshot?.provider?.apiFormat} · Pencarian {api.snapshot?.provider?.searchProvider} · Gambar {api.snapshot?.imagesConfigured ? 'aktif' : 'belum diatur'}</small>
      <small>Pilih penyedia dan model setiap agen di menu Agen. Kunci dan endpoint dikelola di .env pada server.</small>
    </div>
    <b>Batas harian seluruh kantor · WIB</b>
    <div className="mg-fields">
      <label>Panggilan API<input type="number" required min="0" name="requests" defaultValue={s.requests} /></label>
      <label>Token model<input type="number" required min="0" name="tokens" defaultValue={s.tokens} /></label>
    </div>
    <small>Nol berarti tanpa batas. Panggilan gagal ikut dihitung. Batas token memblokir panggilan berikutnya setelah penyedia melaporkan pemakaian. Tugas yang sedang berjalan dapat melampauinya.</small>
    <b>Tarif estimasi per sejuta token · USD</b>
    <div className="mg-fields">
      <label>Masuk<input type="number" min="0" max="1000000" step="any" name="inputRate" defaultValue={s.inputRate ?? ''} /></label>
      <label>Keluar<input type="number" min="0" max="1000000" step="any" name="outputRate" defaultValue={s.outputRate ?? ''} /></label>
    </div>
    <button className="ws-primary" disabled={disabled}>Simpan pengaturan</button>
  </form>;
}

function Agents({ api, data, save, disabled }: Editable & { api: Api }) {
  const [edit, setEdit] = useState<string>();
  const p = edit ? data.profiles[edit] : undefined;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = { action: 'agent', key: edit || undefined, ...Object.fromEntries(form), enabled: form.has('enabled') };
    if (await save(body, 'Profil agen disimpan.')) setEdit(undefined);
  };
  if (edit !== undefined) return <form className="ws-editor" onSubmit={submit}>
    <div className="ws-title"><h3>{p ? 'Edit agen' : 'Buat agen'}</h3><button type="button" onClick={() => setEdit(undefined)}>Batal</button></div>
    <div className="mg-fields">
      <label>Nama<input required maxLength={40} name="nama" defaultValue={p?.nama} /></label>
      <label>Peran<input required maxLength={100} name="judul" defaultValue={p?.judul} placeholder="Editor naskah" /></label>
    </div>
    <label>Keahlian untuk delegasi<input required maxLength={500} name="deskripsi" defaultValue={p?.deskripsi} /></label>
    <label>Instruksi agen<textarea rows={4} required maxLength={3000} name="instruksi" defaultValue={p?.instruksi} /></label>
    <label>Contoh tugas<textarea required minLength={10} maxLength={1000} name="contohTopik" defaultValue={p?.contohTopik} /></label>
    <div className="mg-fields">
      <label>Cara kerja<select name="mode" defaultValue={p?.mode ?? 'draft'}>
        {p?.mode === 'manager' ? <option value="manager">Manager</option> : <>
          <option value="draft">Draf</option><option value="research">Riset web</option></>}
      </select></label>
      <label>Penyedia bawaan<select name="providerMode" defaultValue={p?.providerMode}>
        <option value="">Ikuti server</option><option value="global">Global</option>
        {p && <option value="custom">Khusus agen</option>}
      </select></label>
    </div>
    <label>Model penyedia bawaan<input name="model" maxLength={120} defaultValue={p?.model} placeholder="Kosongkan untuk mengikuti server" /></label>
    {edit && <small>Untuk penyedia khusus, atur AGENT_{edit.toUpperCase()}_OPENAI_BASE_URL dan AGENT_{edit.toUpperCase()}_OPENAI_API_KEY di .env server.</small>}
    <label><input type="checkbox" name="enabled" defaultChecked={p?.enabled ?? true} /> Agen aktif</label>
    <button disabled={disabled} className="ws-primary">Simpan agen</button>
  </form>;
  return <>
    <div className="ws-line"><button className="ws-primary" onClick={() => setEdit('')}>+ Agen baru</button></div>
    {Object.entries(data.profiles).map(([key, profile]) => {
      const live = api.snapshot?.agents[key];
      return <div className="mg-row ws-title" key={key}><div><b>{profile.nama}</b> · {profile.judul}
        <small>{!profile.enabled ? 'Nonaktif' : !live ? 'Memuat…' : !live.configured ? 'Periksa konfigurasi' :
          (live.ai?.defaultMode === 'custom' ? 'Khusus' : 'Global') + ' · ' + live.ai?.options[live.ai.defaultMode].model}</small>
      </div><button onClick={() => setEdit(key)}>Edit</button></div>;
    })}
  </>;
}

function Activity({ data }: { data: Data }) {
  const [filter, setFilter] = useState('');
  const entries = data.activity.filter((r) => !filter || r.agent === filter);
  return <>
    <small>150 aktivitas terakhir · WIB</small>
    <select aria-label="Filter agen" value={filter} onChange={(e) => setFilter(e.target.value)}>
      <option value="">Semua aktivitas</option><option value="user">Pesan kamu</option>
      {Object.entries(data.profiles).map(([k,p]) => <option key={k} value={k}>{p.nama}</option>)}
    </select>
    {!entries.length && <p>Belum ada aktivitas.</p>}
    {entries.map((r) => <div className="mg-row" key={r.id}><b>{r.event}</b>
      {r.agent && ' · ' + (r.agent === 'user' ? 'Kamu' : data.profiles[r.agent]?.nama ?? r.agent)}
      <small>{stamp(r.createdAt)}{r.ref && ' · #' + r.ref.slice(0, 8)}</small></div>)}
  </>;
}
