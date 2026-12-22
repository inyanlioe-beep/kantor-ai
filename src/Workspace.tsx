import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { TASK_AGENTS, type AgentKey } from './agents';
import type { Profile, AgentRun, Project, TaskDraft } from './agent-types';
import type { useOfficeApi } from './useOfficeApi';
import { ReportFiles } from './TaskTools';
import './workspace.css';

type Api = ReturnType<typeof useOfficeApi>;
type Assign = (key: AgentKey, draft: TaskDraft) => void;
type PanelProps = { project: Project; assign: Assign };
type Run = Pick<AgentRun, 'id' | 'agent' | 'topic' | 'status' | 'parentId' | 'createdAt' | 'error'> & {
  teamStatus?: string; summary?: string; illustration?: 'tersedia' | 'gagal';
};
type Ref = { name: string; id: string; part: number };
type Chat = { pending: boolean; messages: { id: number; author: string; text: string; refs: Ref[]; createdAt: string; failed: boolean }[] };
const Directory = createContext<Record<string, Profile> | undefined>(undefined);
function useNames() {
  const profiles = useContext(Directory);
  return (key: string) => key === 'user' ? 'Kamu' : profiles?.[key]
    ? profiles[key].nama + (profiles[key].enabled ? '' : ' (nonaktif)') : TASK_AGENTS.find((a) => a.key === key)?.nama ?? key;
}
const stamp = (s: string) => new Date(s).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
const toggle = (list: string[], value: string) => list.includes(value) ? list.filter((k) => k !== value) : [...list, value];
const url = (id: string) => '/api/projects/' + id;
const message = (e: unknown) => e instanceof Error && e.name === 'Error' ? e.message : 'Permintaan belum terkonfirmasi. Periksa koneksi backend.';

export async function request<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const file = body instanceof File;
  const timeout = AbortSignal.timeout(file ? 35000 : 10000);
  const res = await fetch(path, { method, headers: { 'Content-Type': file ? 'application/octet-stream' : 'application/json' },
    body: file ? body : JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Permintaan gagal.');
  return data;
}

export function DocumentPicker({ project, ids, change }: { project: Project; ids: string[]; change: (ids: string[]) => void }) {
  if (!project.documents.length) return null;
  return <details className="ws-picker"><summary>Dokumen untuk AI · {ids.length} dipilih</summary>
    {project.documents.map((doc) => <label key={doc.id}>
      <input type="checkbox" checked={ids.includes(doc.id)} disabled={ids.length >= 6 && !ids.includes(doc.id)}
        onChange={() => change(toggle(ids, doc.id))} />{doc.name}
    </label>)}
  </details>;
}

function People({ available, selected, change }: { available: string[]; selected: string[]; change: (values: string[]) => void }) {
  const names = useNames();
  return <div className="ws-people">{available.map((key) => <button key={key} type="button" aria-pressed={selected.includes(key)}
    onClick={() => change(toggle(selected, key))}>{names(key)}</button>)}</div>;
}

export function Workspace({ api, close, assign }: { api: Api; close: () => void; assign: Assign }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const projects = api.snapshot?.projects ?? [];
  const [current, setCurrent] = useState(() => { try { return localStorage.getItem('ko-project') || ''; } catch { return ''; } });
  const [tab, setTab] = useState('Tugas');
  const [edit, setEdit] = useState<'new' | 'edit' | null>(null);
  const project = projects.find((p) => p.id === current) ?? projects[0];
  const select = (id: string) => {
    setCurrent(id); setTab('Tugas'); setEdit(null);
    try { localStorage.setItem('ko-project', id); } catch { /* Penyimpanan lokal tidak tersedia. */ }
  };
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(<Directory.Provider value={api.snapshot?.profiles}><dialog ref={dialog} className="ws" onCancel={close} aria-label="Ruang proyek">
    <header><h2>Ruang proyek</h2><button type="button" aria-label="Tutup proyek" onClick={close}>Tutup ×</button></header>
    {!api.snapshot?.projects ? <p className="ws-note">Hubungkan backend terbaru untuk membuka proyek.</p> :
    <div className="ws-body">
      <aside>
        <button type="button" className="ws-primary" onClick={() => setEdit('new')}>+ Proyek baru</button>
        {projects.map((p) => <button key={p.id} aria-pressed={edit !== 'new' && p.id === project?.id} onClick={() => select(p.id)}>
          <b>{p.name}</b><small>{p.archived ? 'Diarsipkan' : p.done + ' / ' + p.total + ' tugas selesai'}</small></button>)}
      </aside>
      <main key={project?.id} className={tab === 'Chat' && !edit ? 'ws-chat' : undefined}>
        {edit || !project ? <ProjectEditor key={edit || 'new'} project={edit === 'edit' ? project : undefined}
          cancel={project ? () => setEdit(null) : undefined} saved={(list, id) => { api.setProjects(list); select(id); }} /> : <>
          <div className="ws-title"><h2>{project.name}</h2><button onClick={() => setEdit('edit')}>Pengaturan</button></div>
          <small>{project.archived ? 'Arsip · ' : ''}{project.members.length} anggota · {project.deadline
            ? 'Tenggat ' + new Date(project.deadline).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: 'UTC' }) : 'Tanpa tenggat'}</small>
          <nav className="ws-tabs">{['Tugas', 'Chat', 'Dokumen'].map((name) =>
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</nav>
          {tab === 'Tugas' && <ProjectTasks project={project} assign={assign} />}
          {tab === 'Chat' && <Discussion project={project} assign={assign} />}
          {tab === 'Dokumen' && <Documents project={project} api={api} />}
        </>}
      </main>
    </div>}
  </dialog></Directory.Provider>, document.body);
}

function ProjectEditor({ project, saved, cancel }: { project?: Project; saved: (list: Project[], id: string) => void; cancel?: () => void }) {
  const profiles = useContext(Directory);
  const all = profiles ? Object.keys(profiles).filter((k) => profiles[k].enabled || project?.members.includes(k)) : TASK_AGENTS.map((a) => a.key);
  const [members, setMembers] = useState(project?.members ?? all);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    try {
      const result = await request<{ projects: Project[]; id: string }>(project ? url(project.id) : '/api/projects', project ? 'PUT' : 'POST',
        { name: data.get('name'), goal: data.get('goal'), deadline: data.get('deadline'), archived: data.has('archived'), members });
      saved(result.projects, result.id);
    } catch (e) { setError(message(e)); } finally { setPending(false); }
  };
  return <form onSubmit={submit} className="ws-editor">
    <h2>{project ? 'Pengaturan proyek' : 'Buat proyek'}</h2>
    <label>Nama proyek<input name="name" required maxLength={90} defaultValue={project?.name} placeholder="Workshop AI Surabaya" /></label>
    <label>Tujuan dan batasan<textarea name="goal" rows={4} maxLength={2000} defaultValue={project?.goal}
      placeholder="Apa yang perlu diselesaikan tim?" /></label>
    <label>Tenggat<input type="date" name="deadline" defaultValue={project?.deadline} /></label>
    <div><b>Anggota proyek</b><People available={all} selected={members} change={setMembers} /></div>
    <small>Tujuan dan tiga ringkasan tugas terbaru disertakan dalam chat dan tugas proyek. Pilih informasi yang boleh dibagikan kepada penyedia AI.</small>
    {project && <label><input type="checkbox" name="archived" defaultChecked={project.archived} /> Arsipkan proyek dan hentikan pelaksanaan jadwal terkait selama diarsipkan</label>}
    {error && <p role="alert">{error}</p>}
    <div className="ws-line"><button className="ws-primary" disabled={pending || !members.length}>{project ? 'Simpan perubahan' : 'Buat proyek'}</button>
      {cancel && <button type="button" onClick={cancel}>Batal</button>}</div>
  </form>;
}

function ProjectTasks({ project, assign }: PanelProps) {
  const names = useNames();
  const [runs, setRuns] = useState<Run[]>([]);
  const [error, setError] = useState('');
  const [agent, setAgent] = useState(project.members[0]!);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    const refresh = async () => {
      try {
        const data = await request<{ runs: Run[] }>(url(project.id) + '/runs', 'GET', undefined, controller.signal);
        setRuns(data.runs); setError('');
      } catch (e) { if (!controller.signal.aborted) setError(message(e)); }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 3000);
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [project.id]);
  const labels = { queued: 'Antrean', running: 'Berjalan', completed: 'Selesai', failed: 'Gagal' };
  return <>
    {project.goal && <p className="ws-copy">{project.goal}</p>}
    <div className="ws-stats"><b>{project.done} dari {project.total} tugas utama selesai</b>
      <progress max={project.total || 1} value={project.done} /></div>
    {!project.archived && <div className="ws-line"><select value={agent} aria-label="Pelaksana tugas" onChange={(e) => setAgent(e.target.value)}>
      {project.members.map((key) => <option key={key} value={key}>{names(key)}</option>)}</select>
      <button className="ws-primary" onClick={() => assign(agent as AgentKey, { projectId: project.id, topic: '', business: '' })}>+ Tugas baru</button></div>}
    {error && <p role="alert">{error}</p>}
    {runs.map((r) => <details key={r.id} className="ws-card">
      <summary><b>{names(r.agent)}</b> · {r.teamStatus === 'partial' ? 'Selesai sebagian' : labels[r.status]}
        {r.parentId && ' · Subtugas'}<span>{r.topic}</span></summary>
      <small>{stamp(r.createdAt)} WIB</small><p className="ws-copy">{r.error ?? r.summary}</p>
      {r.status === 'completed' && <ReportFiles id={r.id} report={{ ilustrasi: r.illustration }} />}
      {!project.archived && <button onClick={() => assign(agent as AgentKey, { projectId: project.id,
        topic: '', business: [r.topic, r.summary].filter(Boolean).join('\n').slice(0, 2000) })}>Lanjutkan dengan {names(agent)}</button>}
    </details>)}
  </>;
}

function Documents({ project, api }: { project: Project; api: Api }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState({ id: '', content: '' });
  const [query, setQuery] = useState('');
  const base = url(project.id) + '/documents';
  const [matches, setMatches] = useState<{ id: string; excerpt: string }[]>([]);
  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await request<{ matches: typeof matches }>(base + '?q=' + encodeURIComponent(query), 'GET', undefined, controller.signal);
        setMatches(data.matches);
      } catch (e) { if (!controller.signal.aborted) setError(message(e)); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [base, query, project.documents.length]);
  const update = async (path: string, file?: File) => {
    setPending(true); setError('');
    try {
      if (file && file.size > 5 * 1024 * 1024) throw new Error('Ukuran maksimal 5 MB.');
      const result = await request<{ projects: Project[] }>(path, file ? 'POST' : 'DELETE', file);
      api.setProjects(result.projects); setPreview({ id: '', content: '' }); setQuery('');
    } catch (e) { setError(message(e)); } finally { setPending(false); }
  };
  const read = async (id: string) => {
    setError('');
    try {
      const data = await request<{ content: string }>(base + '/' + id + '?text=1');
      setPreview({ id, content: data.content });
    } catch (e) { setError(message(e)); }
  };
  return <>
    {!project.archived && <div className="ws-upload"><label>{pending ? 'Memproses…' : 'Unggah dokumen'}
      <input type="file" accept=".pdf,.docx,.xlsx,.csv,.md,.txt" disabled={pending} onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) void update(base + '?name=' + encodeURIComponent(file.name), file);
        e.target.value = '';
      }} /></label><small>PDF teks, Word (.docx), Excel (.xlsx), CSV, MD atau TXT. Maksimal 5 MB dan 200.000 karakter. Pilih dokumen saat chat atau memberi tugas.</small></div>}
    {error && <p role="alert">{error}</p>}
    <input type="search" aria-label="Cari nama atau isi dokumen" placeholder="Cari nama atau isi dokumen" maxLength={150} value={query} onChange={(e) => setQuery(e.target.value)} />
    {query.trim() && !matches.length && <small>Tidak ada dokumen yang cocok.</small>}
    {project.documents.filter((d) => !query.trim() || matches.some((m) => m.id === d.id)).map((d) => <article key={d.id} className="ws-card">
      <b>{d.name}</b><small>{d.chars.toLocaleString('id-ID')} karakter · {stamp(d.createdAt)} WIB</small>
      {query.trim() && <p>{matches.find((m) => m.id === d.id)?.excerpt}</p>}
      <div className="ws-line"><button onClick={() => preview.id === d.id ? setPreview({ id: '', content: '' }) : void read(d.id)}>
        {preview.id === d.id ? 'Tutup teks' : 'Lihat teks'}</button><a href={base + '/' + d.id} download>Unduh</a>
        {!project.archived && <button disabled={pending} onClick={() => {
          if (window.confirm('Hapus dokumen dari proyek? Isi yang sudah dikutip dalam chat dan laporan tetap ada.')) void update(base + '/' + d.id);
        }}>Hapus</button>}</div>
      {preview.id === d.id && <pre>{preview.content}</pre>}
    </article>)}
  </>;
}

function Discussion({ project, assign }: PanelProps) {
  const names = useNames();
  const [participants, setParticipants] = useState([project.members[0]!]);
  return <>
    <div className="ws-participants"><b>Pilih peserta diskusi</b>
      {project.threads.length > 0 && <select aria-label="Riwayat diskusi" value="" onChange={(e) => setParticipants(e.target.value.split(','))}>
        <option disabled value="">Riwayat diskusi</option>
        {project.threads.map((thread) => <option key={thread} value={thread}>{thread.split(',').map(names).join(', ')}</option>)}
      </select>}
    </div>
    <People available={project.members} selected={participants} change={setParticipants} />
    {participants.length > 0 && <Thread key={participants.join(',')} agents={participants} project={project} assign={assign} />}
  </>;
}

function Thread({ agents, project, assign }: PanelProps & { agents: string[] }) {
  const names = useNames();
  const [chat, setChat] = useState<Chat>({ pending: false, messages: [] });
  const [text, setText] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const path = url(project.id) + '/chat';
  const query = path + '?agents=' + agents.join(',');
  const last = chat.messages.at(-1)?.id;
  const readOnly = project.archived || agents.some((key) => !project.members.includes(key));
  useEffect(() => {
    if (sending) return;
    const controller = new AbortController();
    let timer: number;
    const read = async () => {
      try {
        const next = await request<Chat>(query, 'GET', undefined, controller.signal);
        if (!controller.signal.aborted) setChat(next);
      } catch (e) { if (!controller.signal.aborted) setError(message(e)); }
      if (!controller.signal.aborted) timer = window.setTimeout(read, 2200);
    };
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, sending]);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [last, chat.pending]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || chat.pending || !text.trim()) return;
    setSending(true); setError('');
    try {
      setChat(await request<Chat>(path, 'POST', { agents, text, documentIds: ids }));
      setText('');
    } catch (err) { setError(message(err)); } finally { setSending(false); }
  };
  return <>
    <small>{agents.length === 1 ? 'Chat pribadi' : 'Chat grup'} · {agents.length} panggilan AI per pesan. Diskusi tanpa pencarian web. Peserta menerima riwayat percakapan ini dan cuplikan dokumen pilihan.</small>
    <div ref={log} className="ws-log" role="log">
      {!chat.messages.length && <small>Mulai diskusi dengan {agents.map(names).join(', ')}.</small>}
      {chat.messages.map((m) => <article key={m.id} data-self={m.author === 'user'} data-error={m.failed}>
        <small><b>{names(m.author)}</b> · {stamp(m.createdAt)}</small>
        <p className="ws-copy">{m.text}</p>
        {m.refs.map((ref) => <small key={ref.id + ref.part}>{ref.name} · bagian {ref.part}</small>)}
        {m.author !== 'user' && !m.failed && !readOnly && <button type="button" onClick={() => {
          const question = chat.messages.filter((msg) => msg.author === 'user' && msg.id < m.id).at(-1)?.text ?? '';
          assign(m.author as AgentKey, { projectId: project.id, topic: ('Tindak lanjuti diskusi ini. ' + question).slice(0, 1000),
            business: m.text.slice(0, 2000), documentIds: ids });
        }}>Jadikan tugas</button>}
      </article>)}
      {(chat.pending || sending) && <small>Menunggu jawaban…</small>}
    </div>
    {error && <p role="alert">{error}</p>}
    {readOnly ? <small>Riwayat hanya dapat dibaca.</small> : <form className="ws-compose" onSubmit={submit}>
      <DocumentPicker project={project} ids={ids} change={setIds} />
      <textarea aria-label="Pesan" placeholder="Tulis pesan…" value={text} maxLength={2000} rows={2}
        onChange={(e) => setText(e.target.value)} disabled={sending} />
      <button className="ws-primary" disabled={sending || chat.pending || !text.trim()}>Kirim</button>
    </form>}
  </>;
}
