// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { useEffect, useState } from 'react';
import type { AgentRun, OfficeMemory, OfficeSnapshot, Project, TaskDraft } from './agent-types';
import type { AgentKey } from './agents';

export function useOfficeApi(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<OfficeSnapshot | null>(null);
  const [version, setVersion] = useState(0);
  const [connectionError, setConnectionError] = useState('');
  const [submitErrors, setSubmitErrors] = useState<Partial<Record<AgentKey, string>>>({});
  const [submitting, setSubmitting] = useState<Partial<Record<AgentKey, boolean>>>({});
  const [editing, setEditing] = useState<OfficeMemory | null>(null);
  const [saving, setSaving] = useState(false);
  const [memoryError, setMemoryError] = useState('');

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const response = await fetch('/api/office', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
        if (!response.ok) throw new Error('offline');
        const next: OfficeSnapshot = await response.json();
        if (!next.agents || typeof next.configured !== 'boolean') throw new Error('invalid');
        if (!stopped) {
          setSnapshot((current) => current?.memory && current.memory.version > next.memory?.version
            ? { ...next, memory: current.memory } : next);
          setConnectionError('');
        }
      } catch {
        if (!stopped) setConnectionError('Backend belum terhubung. Jalankan npm run dev:api.');
      } finally { if (!stopped) timer = setTimeout(poll, 2500); }
    };
    void poll();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [enabled, version]);

  const editMemory = (draft: OfficeMemory | null) => { setEditing(draft); setMemoryError(''); };
  const saveMemory = async () => {
    if (!editing || saving) return;
    setSaving(true);
    try {
      const response = await fetch('/api/memory', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing), signal: AbortSignal.timeout(8000),
      });
      const data = await response.json();
      if (!response.ok) { setMemoryError(data.error); return; }
      setSnapshot((current) => current && current.memory.version < data.memory.version ? { ...current, memory: data.memory } : current);
      editMemory(null);
    } catch { setMemoryError('Penyimpanan belum terkonfirmasi. Periksa versi terbaru.'); }
    finally { setSaving(false); }
  };

  const changeSchedule = async (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', id: string, body?: object) => {
    const response = await fetch('/api/schedules' + (id ? '/' + id : ''), {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Jadwal gagal disimpan.');
    setSnapshot((current) => current && { ...current, schedules: data.schedules });
  };

  const start = async (agentKey: AgentKey, task: TaskDraft) => {
    if (submitting[agentKey]) return;
    setSubmitting((s) => ({ ...s, [agentKey]: true }));
    setSubmitErrors((s) => ({ ...s, [agentKey]: '' }));
    try {
      const response = await fetch(`/api/agents/${agentKey}/runs`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(task), signal: AbortSignal.timeout(10_000),
      });
      const data: { run?: AgentRun; error?: string } = await response.json();
      if (data.run) setSnapshot((s) => s ? { ...s, agents: { ...s.agents, [agentKey]: { ...s.agents[agentKey]!, run: data.run! } } } : s);
      if (!response.ok) throw new Error(data.error || 'Tugas belum dapat dijalankan.');
    } catch (error) {
      setSubmitErrors((s) => ({ ...s, [agentKey]: error instanceof Error && error.name !== 'TimeoutError' && error.name !== 'TypeError'
        ? error.message : 'Permintaan belum terkonfirmasi. Tunggu pembaruan status sebelum mencoba lagi.' }));
    } finally { setSubmitting((s) => ({ ...s, [agentKey]: false })); }
  };

  const setProjects = (projects: Project[]) => setSnapshot((s) => s && { ...s, projects });
  return { refresh: () => setVersion((v) => v + 1), snapshot: enabled ? snapshot : null, connectionError, submitErrors, submitting, start, changeSchedule, setProjects,
    editing, editMemory, saving, saveMemory, memoryError };
}
