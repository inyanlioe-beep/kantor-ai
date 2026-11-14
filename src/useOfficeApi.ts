// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { useEffect, useState } from 'react';
import type { AgentRun, OfficeSnapshot, ProviderMode } from './agent-types';
import type { AgentKey } from './agents';

export function useOfficeApi(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<OfficeSnapshot | null>(null);
  const [connectionError, setConnectionError] = useState('');
  const [submitErrors, setSubmitErrors] = useState<Partial<Record<AgentKey, string>>>({});
  const [submitting, setSubmitting] = useState<Partial<Record<AgentKey, boolean>>>({});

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
        if (!stopped) { setSnapshot(next); setConnectionError(''); }
      } catch {
        if (!stopped) setConnectionError('Backend belum terhubung. Jalankan npm run dev:api.');
      } finally { if (!stopped) timer = setTimeout(poll, 2500); }
    };
    void poll();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [enabled]);

  const start = async (agentKey: AgentKey, topic: string, business: string, collaborate = false, providerMode?: ProviderMode) => {
    if (submitting[agentKey]) return;
    setSubmitting((s) => ({ ...s, [agentKey]: true }));
    setSubmitErrors((s) => ({ ...s, [agentKey]: '' }));
    try {
      const response = await fetch(`/api/agents/${agentKey}/runs`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, business, collaborate, providerMode }), signal: AbortSignal.timeout(10_000),
      });
      const data: { run?: AgentRun; error?: string } = await response.json();
      if (data.run) setSnapshot((s) => s ? { ...s, agents: { ...s.agents, [agentKey]: { ...s.agents[agentKey]!, run: data.run! } } } : s);
      if (!response.ok) throw new Error(data.error || 'Tugas belum dapat dijalankan.');
    } catch (error) {
      setSubmitErrors((s) => ({ ...s, [agentKey]: error instanceof Error && error.name !== 'TimeoutError' && error.name !== 'TypeError'
        ? error.message : 'Permintaan belum terkonfirmasi. Tunggu pembaruan status sebelum mencoba lagi.' }));
    } finally { setSubmitting((s) => ({ ...s, [agentKey]: false })); }
  };

  return { snapshot: enabled ? snapshot : null, connectionError, submitErrors, submitting, start };
}
