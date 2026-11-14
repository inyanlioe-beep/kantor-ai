// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { useEffect, useState, type FormEvent } from 'react';
import { AGENT_PROFILES, TASK_AGENTS, type AgentKey } from './agents';
import type { AgentRun, ResearchReport, ProviderMode } from './agent-types';
import type { useOfficeApi } from './useOfficeApi';

type Api = ReturnType<typeof useOfficeApi>;
const statusLabel = { queued: 'Menunggu giliran', running: 'Sedang dikerjakan…', completed: 'Tugas selesai', failed: 'Tugas gagal' };
const date = (value: string) => new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(value));
const agentName = (key: string) => TASK_AGENTS.find((a) => a.key === key)?.nama ?? key;
type TaskDraft = { topic: string; business: string; collaborate?: boolean; providerMode?: ProviderMode };
const teamStatus = { planning: 'Membagi tugas', working: 'Mengerjakan bagian utama', delegating: 'Menjalankan subtugas',
  summarizing: 'Menggabungkan hasil', completed: 'Kerja sama selesai', partial: 'Selesai sebagian', failed: 'Kerja sama gagal', interrupted: 'Terputus saat server berhenti' };
const stepStatus = { pending: 'Menunggu', running: 'Dikerjakan', completed: 'Selesai', failed: 'Gagal', blocked: 'Terhalang' };

export default function AgentPanel({ api, agentKey, onAgentChange, expanded, onToggle }: {
  api: Api; agentKey: AgentKey; onAgentChange: (key: AgentKey) => void; expanded: boolean; onToggle: () => void;
}) {
  const [drafts, setDrafts] = useState<Partial<Record<AgentKey, TaskDraft>>>({});
  const profile = AGENT_PROFILES[agentKey];
  const draft = drafts[agentKey] ?? { topic: profile.contohTopik, business: '' };
  const activeCount = Object.values(api.snapshot?.agents ?? {}).filter((a) => ['queued', 'running'].includes(a.run?.status ?? '')).length;

  return <section className="ko-research" aria-label="Tugas agen">
    <button className="ko-research-toggle" type="button" aria-expanded={expanded} aria-controls="agent-panel" onClick={onToggle}>
      <span className={activeCount ? 'ko-research-dot busy' : 'ko-research-dot'} />
      {activeCount ? `${activeCount} agen bekerja` : 'Beri tugas agen'} <span aria-hidden="true">{expanded ? '−' : '+'}</span>
    </button>
    {expanded && <div id="agent-panel" className="ko-research-body">
      <label className="ko-agent-select-label" htmlFor="task-agent">Pilih agen</label>
      <select id="task-agent" value={agentKey} onChange={(e) => onAgentChange(e.target.value as AgentKey)}>
        {TASK_AGENTS.map((a) => <option key={a.key} value={a.key}>{a.nama} · {AGENT_PROFILES[a.key as AgentKey].judul}{['queued', 'running'].includes(api.snapshot?.agents[a.key]?.run?.status ?? '') ? ' · bekerja' : ''}</option>)}
      </select>
      <AgentTask key={agentKey} api={api} agentKey={agentKey} draft={draft}
        setDraft={(next) => setDrafts((previous) => ({ ...previous, [agentKey]: next }))} />
    </div>}
  </section>;
}

function AgentTask({ api, agentKey, draft, setDraft }: {
  api: Api; agentKey: AgentKey; draft: TaskDraft; setDraft: (next: TaskDraft) => void;
}) {
  const profile = AGENT_PROFILES[agentKey];
  const [history, setHistory] = useState<AgentRun[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [selected, setSelected] = useState<AgentRun | null>(null);
  const [detailError, setDetailError] = useState('');
  const agent = api.snapshot?.agents[agentKey];
  const run = agent?.run;
  const busy = run?.status === 'queued' || run?.status === 'running';
  const displayed = selected?.id === run?.id ? run : selected ?? run;
  const report = selected ? displayed?.report : agent?.report;
  const reportAt = selected ? displayed?.finishedAt : agent?.reportAt;
  const providerMode = draft.providerMode ?? agent?.ai?.defaultMode ?? 'global';
  const selectedProvider = agent?.ai?.options[providerMode];
  const configured = selectedProvider?.configured ?? agent?.configured ?? api.snapshot?.configured;
  const submitting = Boolean(api.submitting[agentKey]);
  const disabled = !configured || Boolean(api.connectionError) || busy || submitting;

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
    void api.start(agentKey, draft.topic, draft.business, Boolean(draft.collaborate), providerMode);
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
    {api.snapshot && !configured && <p className="ko-research-notice">{selectedProvider?.configurationError || agent?.configurationError || api.snapshot.configurationError || 'Isi konfigurasi AI di .env, lalu mulai ulang backend.'}</p>}
    <form onSubmit={submit}>
      <label htmlFor="agent-provider">Konfigurasi AI</label>
      <select id="agent-provider" value={providerMode} disabled={busy || submitting || !api.snapshot} onChange={(e) => setDraft({ ...draft, providerMode: e.target.value as ProviderMode })}>
        <option value="global">Global</option><option value="custom">Khusus {agentName(agentKey)}</option>
      </select>
      <small className="ko-research-hint ko-provider-hint">{selectedProvider ? `Model: ${selectedProvider.model} · ${selectedProvider.apiFormat}` : 'Memuat konfigurasi AI…'}<br />Endpoint dan key diatur di .env. Default untuk subtugas: {agent?.ai?.defaultMode === 'custom' ? 'khusus agen' : 'global'}.</small>
      <label htmlFor="agent-topic">{profile.mode === 'research' ? 'Topik riset' : 'Instruksi tugas'}</label>
      <textarea id="agent-topic" value={draft.topic} onChange={(e) => setDraft({ ...draft, topic: e.target.value })} required minLength={10} maxLength={1000} rows={3} disabled={busy || submitting} />
      <label htmlFor="agent-business">Konteks & bahan <small>(opsional)</small></label>
      <textarea id="agent-business" value={draft.business} onChange={(e) => setDraft({ ...draft, business: e.target.value })} maxLength={2000} rows={3} placeholder={profile.mode === 'research' ? 'Bidang usaha, wilayah sasaran, dan kriteria yang perlu diprioritaskan.' : 'Tempel brief, teks dokumen, atau isi email yang ingin diperiksa. Maksimal 2000 karakter.'} disabled={busy || submitting} />
      <label className="ko-collaborate" htmlFor="agent-collaborate"><input id="agent-collaborate" type="checkbox" checked={Boolean(draft.collaborate)} disabled={busy || submitting}
        onChange={(e) => setDraft({ ...draft, collaborate: e.target.checked })} /> Izinkan kerja sama antaragen</label>
      <small className="ko-research-hint">Jika aktif, agen dapat meminta bantuan hingga 3 agen lain. Ada panggilan AI tambahan.</small>
      <button type="submit" className="ko-research-submit" disabled={disabled}>{submitting ? 'Mengirim tugas…' : busy ? 'Tugas sedang berjalan…' : `Jalankan ${agentName(agentKey)}`}</button>
      <small className="ko-research-hint">{profile.mode === 'research' ? 'Memakai model AI dan pencarian web pada akun Anda.' : 'Draf dari bahan Anda melalui model AI. Tinjau hasil sebelum digunakan.'}</small>
    </form>
    {api.submitErrors[agentKey] && <p role="alert" className="ko-research-error">{api.submitErrors[agentKey]}</p>}
    {selected && <button type="button" className="ko-history-back" onClick={() => setSelected(null)}>Kembali ke tugas terbaru</button>}
    {displayed && <div className="ko-run" data-status={displayed.status} role="status">
      <b>{agentName(displayed.agent)} · {statusLabel[displayed.status]}</b><span>{date(displayed.createdAt)} WIB</span><p>{displayed.topic}</p>
      {displayed.providerMode && <small className="ko-source-material">AI {displayed.providerMode === 'custom' ? 'khusus agen' : 'global'}{displayed.providerModel ? ` · ${displayed.providerModel}` : ''}</small>}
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

function Report({ report }: { report: ResearchReport }) {
  return <>
    {report.jenis === 'draf' && <p className="ko-research-hint">Draf berdasarkan bahan yang diberikan.</p>}
    {report.kecukupan && <div className="ko-evidence" data-limited={report.kecukupan.status === 'terbatas' || undefined}>
      <b>{report.kecukupan.status === 'terbatas' ? 'Bukti terbatas' : 'Bukti memenuhi cakupan'}</b>
      {report.kecukupan.kekurangan.length > 0 && <ul>{report.kecukupan.kekurangan.map((gap, i) => <li key={i}>{gap}</li>)}</ul>}
    </div>}
    <p>{report.ringkasan}</p>{report.temuan.length > 0 && <h4>{report.jenis === 'draf' ? 'Hasil tugas' : 'Temuan'}</h4>}
    <ol>{report.temuan.map((item, i) => <li key={i}>{item.uraian}{' '}
      {item.jenisBukti && <small className="ko-evidence-kind">{item.jenisBukti === 'fakta' ? 'Fakta dari sumber' : item.jenisBukti === 'hipotesis' ? 'Hipotesis' : 'Draf'}</small>}
      {item.sumber.map((index) => report.sumber[index] && <a key={index} href={report.sumber[index]!.url} target="_blank" rel="noopener noreferrer" title={report.sumber[index]!.judul}>[{index + 1}] </a>)}
    </li>)}</ol>
    {report.rekomendasi.length > 0 && <><h4>Langkah berikutnya</h4><ul>{report.rekomendasi.map((text, i) => <li key={i}>{text}</li>)}</ul></>}
    {report.sumber.length > 0 && <><h4>Sumber</h4><ol>{report.sumber.map((source) => <li key={source.url}>
      <a href={source.url} target="_blank" rel="noopener noreferrer">{source.judul}</a>
      {source.bahan && <small className="ko-source-material">{source.bahan === 'halaman' ? 'Isi halaman diambil' : 'Cuplikan pencarian'}{source.terpotong ? ' · teks dibatasi' : ''}</small>}
    </li>)}</ol></>}
    {report.riset && <details className="ko-history"><summary>Penelusuran: {report.riset.searches.length} pencarian · {report.riset.pagesRead} halaman dibaca</summary>
      <ol>{report.riset.searches.map((search, i) => <li key={i}>{search.query}<small className="ko-source-material">{search.results} hasil sesuai domain{search.domains.length ? ` · ${search.domains.join(', ')}` : ''}</small></li>)}</ol>
    </details>}
  </>;
}
