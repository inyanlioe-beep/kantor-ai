// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { useEffect, useState, type FormEvent } from 'react';
import { AGENT_PROFILES, TASK_AGENTS, type AgentKey } from './agents';
import type { AgentRun, ProviderMode, TaskDraft } from './agent-types';
import { SchedulePanel, ReportFiles } from './TaskTools';
import { Report } from './Report';
import { Management } from './Management';
import { Workspace, DocumentPicker } from './Workspace';
import type { useOfficeApi } from './useOfficeApi';

type Api = ReturnType<typeof useOfficeApi>;
const statusLabel = { queued: 'Menunggu giliran', running: 'Sedang dikerjakan…', completed: 'Tugas selesai', failed: 'Tugas gagal' };
const date = (value: string) => new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(value));
const getProfile = (api: Api, key: string) => api.snapshot?.profiles?.[key] ?? AGENT_PROFILES[key as keyof typeof AGENT_PROFILES] ?? AGENT_PROFILES.manager;
const teamStatus = { planning: 'Membagi tugas', working: 'Mengerjakan bagian utama', delegating: 'Menjalankan subtugas',
  summarizing: 'Menggabungkan hasil', completed: 'Selesai', partial: 'Selesai sebagian', failed: 'Gagal', interrupted: 'Terputus saat server berhenti' };
const stepStatus = { pending: 'Menunggu', running: 'Dikerjakan', completed: 'Selesai', failed: 'Gagal', blocked: 'Terhalang' };

export default function AgentPanel({ api, agentKey, onAgentChange, expanded, onToggle }: {
  api: Api; agentKey: AgentKey; onAgentChange: (key: AgentKey) => void; expanded: boolean; onToggle: () => void;
}) {
  const [drafts, setDrafts] = useState<Partial<Record<AgentKey, TaskDraft>>>({});
  const [manage, setManage] = useState(false);
  const roster = api.snapshot?.profiles ? Object.entries(api.snapshot.profiles).map(([key, agent]) => ({ key, nama: agent.nama + (agent.enabled ? '' : ' (nonaktif)') })) : TASK_AGENTS;
  const [workspace, setWorkspace] = useState(false);
  const profile = getProfile(api, agentKey);
  const draft = drafts[agentKey] ?? { topic: profile.contohTopik, business: '' };
  const activeCount = Object.values(api.snapshot?.agents ?? {}).filter((a) => a.chatting || ['queued', 'running'].includes(a.run?.status ?? '')).length;

  return <section className="ko-research" aria-label="Tugas agen">
    {manage && <Management api={api} close={() => setManage(false)} projects={() => { setManage(false); setWorkspace(true); }} />}
    <div className="ko-launch">
    <button type="button" className="ko-project-launch" onClick={() => setManage(true)}>Kelola</button>
    <button type="button" className="ko-project-launch" onClick={() => setWorkspace(true)}>Proyek</button>
    <button className="ko-research-toggle" type="button" aria-expanded={expanded} aria-controls="agent-panel" onClick={onToggle}>
      <span className={activeCount ? 'ko-research-dot busy' : 'ko-research-dot'} />
      {activeCount ? `${activeCount} agen bekerja` : 'Beri tugas agen'} <span aria-hidden="true">{expanded ? '−' : '+'}</span>
    </button>
    </div>
    {workspace && <Workspace api={api} close={() => setWorkspace(false)} assign={(key, next) => {
      setDrafts((all) => ({ ...all, [key]: next }));
      onAgentChange(key); setWorkspace(false);
      if (!expanded) onToggle();
      requestAnimationFrame(() => document.getElementById('agent-topic')?.focus());
    }} />}
    {expanded && <div id="agent-panel" className="ko-research-body">
      <label className="ko-agent-select-label" htmlFor="task-agent">Pilih agen</label>
      <select id="task-agent" value={agentKey} onChange={(e) => onAgentChange(e.target.value as AgentKey)}>
        {roster.map((a) => <option key={a.key} value={a.key}>{a.nama} · {getProfile(api, a.key).judul}{['queued', 'running'].includes(api.snapshot?.agents[a.key]?.run?.status ?? '') ? ' · bekerja' : ''}</option>)}
      </select>
      <OfficeMemoryEditor api={api} />
      <AgentTask key={agentKey} api={api} agentKey={agentKey} draft={draft}
        setDraft={(next) => setDrafts((previous) => ({ ...previous, [agentKey]: next }))} />
    </div>}
  </section>;
}

function OfficeMemoryEditor({ api }: { api: Api }) {
  const saved = api.snapshot?.memory;
  if (!saved) return null;
  const draft = api.editing ?? saved;
  const stale = saved.version !== draft.version;
  return <details className="ko-memory">
    <summary>Memori kantor <small>{api.editing ? 'Belum disimpan' : saved.text ? `Versi ${saved.version}` : 'Kosong'}</small></summary>
    <label htmlFor="office-memory">Catatan bersama</label>
    <textarea id="office-memory" rows={5} maxLength={4000} value={draft.text} disabled={api.saving}
      placeholder="Profil usaha, audiens, gaya bahasa, panduan merek…"
      onChange={(event) => api.editMemory({ ...draft, text: event.target.value })} />
    <small>Simpan informasi yang boleh dibagikan ke penyedia AI dan pencarian. Kosongkan lalu simpan untuk menghapus catatan.</small>
    {stale && <p role="alert">Versi baru sudah tersedia. Salin perubahanmu sebelum memuat ulang catatan.</p>}
    {api.memoryError && <p role="alert" className="ko-research-error">{api.memoryError}</p>}
    <div>
      <button type="button" disabled={!api.editing || stale || api.saving || Boolean(api.connectionError)} onClick={() => void api.saveMemory()}>
        {api.saving ? 'Menyimpan…' : 'Simpan memori'}
      </button>
      {api.editing && <button type="button" disabled={api.saving} onClick={() => api.editMemory(null)}>{stale ? 'Muat versi terbaru' : 'Batal'}</button>}
    </div>
  </details>;
}

function AgentTask({ api, agentKey, draft, setDraft }: {
  api: Api; agentKey: AgentKey; draft: TaskDraft; setDraft: (next: TaskDraft) => void;
}) {
  const profile = getProfile(api, agentKey);
  const agentName = (key: string) => api.snapshot?.profiles?.[key]?.nama ?? TASK_AGENTS.find((a) => a.key === key)?.nama ?? key;
  const [history, setHistory] = useState<AgentRun[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [selected, setSelected] = useState<AgentRun | null>(null);
  const [detailError, setDetailError] = useState('');
  const agent = api.snapshot?.agents[agentKey];
  const run = agent?.run;
  const busy = agent?.chatting || run?.status === 'queued' || run?.status === 'running';
  const displayed = selected?.id === run?.id ? run : selected ?? run;
  const report = selected ? displayed?.report : agent?.report;
  const reportAt = selected ? displayed?.finishedAt : agent?.reportAt;
  const providerMode = draft.providerMode ?? agent?.ai?.defaultMode ?? 'global';
  const selectedProvider = agent?.ai?.options[providerMode];
  const configured = agent && (selectedProvider?.configured ?? agent.configured ?? api.snapshot?.configured);
  const submitting = Boolean(api.submitting[agentKey]);
  const manager = profile.mode === 'manager';
  const memory = api.snapshot?.memory;
  const usesMemory = draft.memoryVersion !== undefined;
  const staleMemory = usesMemory && draft.memoryVersion !== memory?.version;
  const task = { ...draft, collaborate: manager || Boolean(draft.collaborate), providerMode };
  const projects = api.snapshot?.projects ?? [];
  const project = projects.find((p) => p.id === draft.projectId);
  const invalidProject = Boolean(draft.projectId && (!project || project.archived || !project.members.includes(agentKey) ||
    draft.documentIds?.some((id) => !project.documents.some((doc) => doc.id === id))));
  const unavailable = invalidProject || !configured || Boolean(api.connectionError) || staleMemory || (usesMemory && Boolean(api.editing)) || Boolean(draft.image && !api.snapshot?.imagesConfigured);
  const disabled = unavailable || busy || submitting;

  useEffect(() => {
    if (!selected || !['queued', 'running'].includes(selected.status)) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void fetch(`/api/runs/${selected.id}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) })
        .then(async (response) => { if (response.ok) { const data = await response.json(); setSelected(data.run); setDetailError(''); } })
        .catch(() => { if (!controller.signal.aborted) setDetailError('Pembaruan rincian tertunda.'); });
    }, 2500);
    return () => { clearInterval(timer); controller.abort(); };
  }, [selected?.id, selected?.status]);

  useEffect(() => {
    if (!api.snapshot) return;
    const controller = new AbortController();
    void fetch(`/api/runs?agent=${agentKey}`, { signal: controller.signal }).then(async (r) => {
      if (!r.ok) throw new Error();
      const data = await r.json();
      if (!Array.isArray(data.runs)) throw new Error();
      setHistory(data.runs); setHistoryError('');
    }).catch(() => { if (!controller.signal.aborted) setHistoryError('Riwayat belum dapat dimuat.'); });
    return () => controller.abort();
  }, [agentKey, run?.id, run?.status, Boolean(api.snapshot)]);

  const submit = (event: FormEvent) => {
    event.preventDefault(); setSelected(null);
    if (disabled) return;
    void api.start(agentKey, task);
    setDraft({ ...draft, memoryVersion: undefined, autoRevise: false, image: false });
  };

  const openRun = async (id: string) => {
    setDetailError('');
    try {
      const response = await fetch(`/api/runs/${id}`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error();
      const data: { run: AgentRun } = await response.json();
      setSelected(data.run);
    } catch { setDetailError('Rincian tugas belum dapat dimuat. Coba lagi.'); }
  };

  return <>
    <div className="ko-research-heading"><h2>{agentName(agentKey)} · {profile.judul}</h2><p>{profile.deskripsi}</p></div>
    {api.connectionError && <p role="status" className="ko-research-error">{api.connectionError}</p>}
    {!api.connectionError && !api.snapshot && <p role="status">Menghubungkan backend…</p>}
    {api.snapshot && !configured && <p className="ko-research-notice">{!agent ? 'Mulai ulang backend untuk memuat profil agen terbaru.' : selectedProvider?.configurationError || agent.configurationError || api.snapshot.configurationError || 'Isi konfigurasi AI di .env, lalu mulai ulang backend.'}</p>}
    <form onSubmit={submit}>
      {(projects.length > 0 || draft.projectId) && <>
        <label htmlFor="task-project">Proyek</label>
        <select id="task-project" value={draft.projectId ?? ''} disabled={busy || submitting}
          onChange={(e) => setDraft({ ...draft, projectId: e.target.value || undefined, documentIds: [] })}>
          <option value="">Tanpa proyek</option>
          {projects.filter((p) => p.members.includes(agentKey) && !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {invalidProject && <small role="alert">Proyek atau dokumen sudah berubah. Pilih ulang proyek dan dokumen.</small>}
        {project && <>
          <small className="ko-research-hint">Tujuan, tiga ringkasan terbaru dan cuplikan dokumen pilihan dibagikan ke tim dan layanan AI yang digunakan, termasuk saat dijadwalkan.</small>
          <DocumentPicker project={project} ids={draft.documentIds ?? []} change={(documentIds) => setDraft({ ...draft, documentIds })} />
        </>}
      </>}
      <label htmlFor="agent-provider">Konfigurasi AI</label>
      <select id="agent-provider" value={providerMode} disabled={busy || submitting || !api.snapshot} onChange={(e) => setDraft({ ...draft, providerMode: e.target.value as ProviderMode })}>
        <option value="global">Global</option><option value="custom">Khusus {agentName(agentKey)}</option>
      </select>
      <small className="ko-research-hint ko-provider-hint">{selectedProvider ? `Model: ${selectedProvider.model} · ${selectedProvider.apiFormat}` : 'Memuat konfigurasi AI…'}<br />{manager ? 'Setiap spesialis memakai konfigurasi AI masing-masing.' : `Endpoint dan key diatur di .env. Default untuk subtugas: ${agent?.ai?.defaultMode === 'custom' ? 'khusus agen' : 'global'}.`}</small>
      <label htmlFor="agent-topic">{profile.mode === 'research' ? 'Topik riset' : 'Instruksi tugas'}</label>
      <textarea id="agent-topic" value={draft.topic} onChange={(e) => setDraft({ ...draft, topic: e.target.value })} required minLength={10} maxLength={1000} rows={3} disabled={busy || submitting} />
      <label htmlFor="agent-business">Konteks & bahan <small>(opsional)</small></label>
      <textarea id="agent-business" value={draft.business} onChange={(e) => setDraft({ ...draft, business: e.target.value })} maxLength={2000} rows={3} placeholder={profile.mode === 'research' ? 'Bidang usaha, wilayah sasaran, dan kriteria yang perlu diprioritaskan.' : 'Tempel brief, teks dokumen, atau isi email yang ingin diperiksa. Maksimal 2000 karakter.'} disabled={busy || submitting} />
      {(memory?.text || usesMemory) && <>
        <label className="ko-collaborate"><input type="checkbox" id="agent-memory" checked={usesMemory}
          disabled={busy || submitting || (!usesMemory && Boolean(api.editing))}
          onChange={(event) => setDraft({ ...draft, memoryVersion: event.target.checked ? memory?.version : undefined })} />
          Sertakan memori kantor untuk tugas ini</label>
        {staleMemory ? <small role="alert">Memori berubah. Hapus centang lalu pilih ulang jika sesuai.</small>
          : api.editing ? <small>Simpan atau batalkan perubahan memori terlebih dahulu.</small>
          : usesMemory && <small className="ko-research-hint">Versi {draft.memoryVersion} dibagikan ke semua agen pelaksana dan layanan AI yang mereka gunakan.</small>}
      </>}
      {manager ? <small className="ko-research-hint">Hingga 6 spesialis dapat bekerja paralel. Koordinasi, tugas tim dan pencarian memakai kuota API.</small> : <>
        <label className="ko-collaborate" htmlFor="agent-collaborate"><input id="agent-collaborate" type="checkbox" checked={Boolean(draft.collaborate)} disabled={busy || submitting}
          onChange={(e) => setDraft({ ...draft, collaborate: e.target.checked })} /> Izinkan kerja sama antaragen</label>
        <small className="ko-research-hint">Jika aktif, agen dapat meminta bantuan hingga 3 agen lain. Ada panggilan AI tambahan.</small>
      </>}
      <label className="ko-collaborate"><input id="auto-revise" type="checkbox" checked={Boolean(draft.autoRevise)} disabled={busy || submitting}
        onChange={(e) => setDraft({ ...draft, autoRevise: e.target.checked })} /> Revisi otomatis</label>
      <small className="ko-research-hint">Satu panggilan AI tambahan untuk memeriksa dan memperbaiki laporan akhir.</small>
      <label className="ko-collaborate"><input id="generate-image" type="checkbox" checked={Boolean(draft.image)}
        disabled={busy || submitting || (!draft.image && !api.snapshot?.imagesConfigured)}
        onChange={(e) => setDraft({ ...draft, image: e.target.checked })} /> Buat ilustrasi AI</label>
      <small className="ko-research-hint">{api.snapshot?.imagesConfigured
        ? 'Instruksi dan hasil tugas dikirim ke penyedia gambar. Ada biaya tambahan.'
        : 'Atur IMAGE_BASE_URL, IMAGE_API_KEY dan IMAGE_MODEL di .env. PNG ringkasan tetap tersedia.'}</small>
      <button type="submit" className="ko-research-submit" disabled={disabled}>{submitting ? 'Mengirim tugas…' : busy ? 'Tugas sedang berjalan…' : `Jalankan ${agentName(agentKey)}`}</button>
      {!manager && <small className="ko-research-hint">{profile.mode === 'research' ? 'Memakai model AI dan pencarian web pada akun Anda.' : 'Draf dari bahan Anda melalui model AI. Tinjau hasil sebelum digunakan.'}</small>}
    </form>
    {api.snapshot?.schedules && <SchedulePanel agent={agentKey} task={task} api={api} disabled={unavailable || submitting}
      setDraft={setDraft} openRun={openRun} />}
    {api.submitErrors[agentKey] && <p role="alert" className="ko-research-error">{api.submitErrors[agentKey]}</p>}
    {selected && <button type="button" className="ko-history-back" onClick={() => setSelected(null)}>Kembali ke tugas terbaru</button>}
    {displayed && <div className="ko-run" data-status={displayed.status} role="status">
      <b>{agentName(displayed.agent)} · {statusLabel[displayed.status]}</b><span>{date(displayed.createdAt)} WIB</span><p>{displayed.topic}</p>
      {displayed.providerMode && <small className="ko-source-material">AI {displayed.providerMode === 'custom' ? 'khusus agen' : 'global'}{displayed.providerModel ? ` · ${displayed.providerModel}` : ''}</small>}
      {displayed.memoryVersion != null && <small className="ko-source-material">Memori kantor · versi {displayed.memoryVersion}</small>}
      {displayed.options?.scheduleId && <small className="ko-source-material">Dijalankan sesuai jadwal</small>}
      {displayed.options?.projectId && <small className="ko-source-material">Proyek · {projects.find((p) => p.id === displayed.options?.projectId)?.name}</small>}
      {displayed.status === 'running' && displayed.progress && <p className="ko-task-progress">{displayed.progress.label}</p>}
      {displayed.error && <p className="ko-research-error">{displayed.error}</p>}
      {displayed.parentId && <button type="button" className="ko-history-back" onClick={() => void openRun(displayed.parentId!)}>Lihat tugas pemimpin</button>}
    </div>}
    {displayed?.team && <div className="ko-team">
      <h3>Kerja sama · {teamStatus[displayed.team.status]}</h3>
      <details><summary>Bagian {agentName(displayed.agent)} sebagai pemimpin</summary><p>{displayed.team.ownTask}</p></details>
      {displayed.team.steps.length === 0 && displayed.team.status === 'completed' && <p>Tugas diselesaikan sendiri karena tidak memerlukan bantuan agen lain.</p>}
      <ol>{displayed.team.steps.map((step, i) => <li key={i} data-status={step.status}>
        <b>{agentName(step.agent)} · {stepStatus[step.status]}</b>
        <details><summary>Instruksi & alasan penugasan</summary><p>{step.topic}</p><small>{step.reason}</small></details>
        {step.dependsOn.length > 0 && <small className="ko-source-material">Memerlukan hasil: {step.dependsOn.map((index) => agentName(displayed.team!.steps[index]!.agent)).join(', ')}</small>}
        {step.error && <p className="ko-research-error">{step.error}</p>}
        {step.runId && <button type="button" className="ko-history-back" onClick={() => void openRun(step.runId!)}>Lihat hasil {agentName(step.agent)}</button>}
      </li>)}</ol>
      {displayed.team.usageTotal && <small>Total token tim: {displayed.team.usageTotal.inputTokens} masuk · {displayed.team.usageTotal.outputTokens} keluar{displayed.team.unknownUsageRuns ? ' · Pemakaian tugas gagal belum termasuk.' : ''}</small>}
    </div>}
    {detailError && <p role="alert" className="ko-research-error">{detailError}</p>}
    {report && <div className="ko-research-report">
      <h3>{selected ? 'Laporan tugas' : 'Laporan terakhir'}</h3>
      {reportAt && <small>{date(reportAt)} WIB</small>}
      <ReportFiles id={selected ? displayed?.id : agent?.reportRunId} report={report} />
      {report.revisi && <div className="ko-review">
        <b>Revisi otomatis · {report.revisi.status}</b>
        {report.revisi.catatan.map((note, i) => <p key={i}>{note}</p>)}
        {report.revisi.awal && <details><summary>Lihat laporan awal</summary><Report report={report.revisi.awal} /></details>}
      </div>}
      <Report report={report} />
      {(report.menunggu?.length ?? 0) > 0 && <><h4>Menunggu keputusan</h4><ul>{report.menunggu!.map((text, i) => <li key={i}>{text}</li>)}</ul></>}
      {(report.mendesak?.length ?? 0) > 0 && <><h4>Mendesak</h4><ul>{report.mendesak!.map((text, i) => <li key={i}>{text}</li>)}</ul></>}
    </div>}
    {history.length > 0 && <details className="ko-history"><summary>Riwayat {agentName(agentKey)} ({history.length} terakhir)</summary>
      <ul>{history.map((item) => <li key={item.id}>
        <span>{date(item.createdAt)} · {statusLabel[item.status]}</span>
        {item.parentId && <small className="ko-source-material">Subtugas dari agen lain</small>}
        <button type="button" onClick={() => setSelected(item)}>{item.topic}</button>
        {item.error && <small>{item.error}</small>}
      </li>)}</ul>
    </details>}
    {historyError && <p role="status">{historyError}</p>}
  </>;
}

