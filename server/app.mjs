// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { createServer } from 'node:http';
import { research } from './research.mjs';
import { normalizeProviderConfig, providerConfigError } from './provider.mjs';
import { AGENT_KEYS, getAgentProfile } from './agents.mjs';
import { collaborate, TEAM_LIMITS } from './collaboration.mjs';
import { createAgentProviderResolver, publicAgentProvider, agentProviderError } from './agent-providers.mjs';

export function createApp({ store, researchImpl = research, collaborationImpl = collaborate, timeoutMs = 180_000, teamTimeoutMs = TEAM_LIMITS.workflowMs, agentProviders = {}, ...options }) {
  const config = normalizeProviderConfig(options);
  const resolveProvider = createAgentProviderResolver(config, agentProviders);
  const configurationError = providerConfigError(config);
  const workers = new Map();
  const controllers = new Map();
  let closing = false;
  const snapshot = () => ({
    configured: !configurationError, configurationError, model: config.model,
    provider: { apiFormat: config.apiFormat, searchProvider: config.searchProvider, jsonMode: config.jsonMode },
    agents: Object.fromEntries(AGENT_KEYS.map((key) => {
      const resolved = resolveProvider(key);
      return [key, { ...store.snapshot(key), configured: !resolved.error, configurationError: resolved.error,
        ai: { defaultMode: resolved.mode, options: {
          global: publicAgentProvider(resolveProvider(key, 'global')), custom: publicAgentProvider(resolveProvider(key, 'custom')),
        } },
      }];
    })),
  });
  const send = (res, status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(data));
  };
  const work = (run, parentSignal) => {
    if (!store.start(run.id)) return Promise.resolve(store.get(run.id));
    const activeController = new AbortController();
    controllers.set(run.id, activeController);
    const signal = parentSignal ? AbortSignal.any([activeController.signal, parentSignal]) : activeController.signal;
    const timer = setTimeout(() => activeController.abort(), run.collaborate ? teamTimeoutMs : timeoutMs);
    const onProgress = (value) => store.setProgress(run.id, value);
    const worker = Promise.resolve().then(async () => {
      try {
        const resolved = resolveProvider(run.agent, run.providerMode ?? undefined);
        if (resolved.error) throw new Error(resolved.error);
        const agentConfig = resolved.config;
        const execute = (task, taskSignal) => researchImpl(task, { ...agentConfig, signal: taskSignal, onProgress });
        const result = run.collaborate ? await collaborationImpl(run, {
          config: agentConfig, signal, onProgress, updateTeam: (team) => store.setTeam(run.id, team),
          executeOwn: (task) => execute(task, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])),
          delegate: async (task, onCreated) => {
            if (closing || signal.aborted) throw new Error('Workflow dihentikan.');
            const profile = getAgentProfile(task.agent);
            if (!profile) return { status: 'blocked', error: 'Agen tidak tersedia.' };
            const childProvider = resolveProvider(task.agent);
            if (childProvider.error) return { status: 'blocked', error: childProvider.error };
            const child = store.create({ ...task, parentId: run.id, rootId: run.rootId, collaborate: false,
              providerMode: childProvider.mode, providerModel: childProvider.config.model });
            if (!child.created) return { status: 'blocked', error: 'Agen sedang mengerjakan tugas lain. Tugas tersebut tidak diambil sebagai hasil kerja sama.' };
            onCreated(child.run);
            return await work(child.run, signal);
          },
        }) : await execute(run, signal);
        if (signal.aborted) throw new Error('aborted');
        store.complete(run.id, result.report, result.usage);
      } catch (error) {
        if (run.collaborate) {
          const team = store.get(run.id).team;
          if (team) {
            team.status = 'failed';
            for (const step of team.steps) {
              if (step.runId) step.status = store.get(step.runId)?.status ?? 'failed';
              else if (step.status === 'pending') { step.status = 'blocked'; step.error = 'Workflow terhenti sebelum subtugas dimulai.'; }
            }
            store.setTeam(run.id, team);
          }
        }
        const message = error instanceof Error ? error.message : 'Tugas gagal diproses.';
        store.fail(run.id, signal.aborted
          ? 'Tugas dihentikan karena batas waktu atau server dimatikan. Jalankan ulang jika diperlukan.'
          : run.providerMode === 'custom' ? agentProviderError(run.agent, message) : message);
      } finally { clearTimeout(timer); controllers.delete(run.id); workers.delete(run.id); }
      return store.get(run.id);
    });
    workers.set(run.id, worker);
    return worker;
  };

  const server = createServer(async (req, res) => {
    try {
      // Backend versi pertama hanya untuk localhost. Host + Origin mencegah situs lain memicu panggilan berbayar.
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return send(res, 403, { error: 'Host tidak diizinkan.' });
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1):(5173|3001)$/.test(origin)) return send(res, 403, { error: 'Origin tidak diizinkan.' });
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/api/office') return send(res, 200, snapshot());
      if (req.method === 'GET' && url.pathname === '/api/runs') {
        const agent = url.searchParams.get('agent');
        if (agent !== null && !getAgentProfile(agent)) return send(res, 404, { error: 'Agen tidak ditemukan.' });
        return send(res, 200, { runs: store.recent(agent) });
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/runs/')) {
        const run = store.get(url.pathname.slice('/api/runs/'.length));
        return send(res, run ? 200 : 404, run ? { run, children: store.children(run.id) } : { error: 'Tugas tidak ditemukan.' });
      }
      const agentRoute = /^\/api\/agents\/([^/]+)\/runs$/.exec(url.pathname);
      if (req.method === 'POST' && agentRoute) {
        const agentKey = agentRoute[1];
        if (!getAgentProfile(agentKey)) return send(res, 404, { error: 'Agen tidak ditemukan.' });
        if (closing) return send(res, 503, { error: 'Server sedang dimatikan.' });
        if (!origin || req.headers['content-type']?.split(';')[0] !== 'application/json') return send(res, 403, { error: 'Gunakan aplikasi lokal dengan request JSON.' });
        let raw = '';
        for await (const chunk of req) {
          raw += chunk.toString();
          if (Buffer.byteLength(raw) > 12_000) return send(res, 413, { error: 'Isi tugas terlalu panjang.' });
        }
        let body;
        try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'JSON tidak valid.' }); }
        const topic = typeof body?.topic === 'string' ? body.topic.trim() : '';
        const business = typeof body?.business === 'string' ? body.business.trim() : '';
        if (topic.length < 10 || topic.length > 1000 || business.length > 2000) {
          return send(res, 400, { error: 'Topik harus 10–1000 karakter; konteks bisnis maksimal 2000 karakter.' });
        }
        if (body.collaborate !== undefined && typeof body.collaborate !== 'boolean') return send(res, 400, { error: 'collaborate harus true atau false.' });
        if (body.providerMode !== undefined && !['global', 'custom'].includes(body.providerMode)) return send(res, 400, { error: 'providerMode harus global atau custom.' });
        const selectedProvider = resolveProvider(agentKey, body.providerMode);
        if (selectedProvider.error) return send(res, 503, { error: selectedProvider.error });
        const { created, run } = store.create({ agent: agentKey, topic, business, collaborate: body.collaborate === true,
          providerMode: selectedProvider.mode, providerModel: selectedProvider.config.model });
        send(res, created ? 202 : 409, { run, ...(created ? {} : { error: 'Agen ini masih menjalankan tugas lain.' }) });
        if (created) work(run);
        return;
      }
      send(res, 404, { error: 'Endpoint tidak ditemukan.' });
    } catch { if (!res.headersSent) send(res, 500, { error: 'Backend gagal memproses permintaan.' }); else res.end(); }
  });
  // Pulihkan tugas hanya setelah port berhasil dikuasai; startup kedua tidak boleh mengganggu worker yang masih hidup.
  server.once('listening', () => store.recover());
  return { server, snapshot, async stop() {
    closing = true;
    const stopped = new Promise((resolve) => server.close(resolve));
    for (const controller of controllers.values()) controller.abort();
    await Promise.allSettled([...workers.values()]);
    await stopped;
    store.close();
  } };
}
