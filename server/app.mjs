// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { createServer } from 'node:http';
import { research } from './research.mjs';
import { normalizeProviderConfig, providerConfigError } from './provider.mjs';
import { collaborate, TEAM_LIMITS } from './collaboration.mjs';
import { createAgentProviderResolver, publicAgentProvider, agentProviderError } from './agent-providers.mjs';
import { validSchedule } from './schedules.mjs';
import { illustration, revise } from './finish.mjs';
import { exportReport, fileTypes } from './exports.mjs';
import { createWorkspace } from './workspace.mjs';

export function createApp({ store, researchImpl = research, collaborationImpl = collaborate, timeoutMs = 180_000, teamTimeoutMs = TEAM_LIMITS.workflowMs, agentProviders = {}, images = null, now = () => new Date(), ...options }) {
  const config = normalizeProviderConfig(options);
  const admin = store.management;
  admin.useClock(now);
  const baseProvider = createAgentProviderResolver(config, agentProviders);
  const resolveProvider = (key, mode, search = true, profile = admin.profile(key)) => {
    const resolved = baseProvider(key, mode, search, profile);
    const meter = admin.meter(key, resolved.config.model);
    return { ...resolved, config: { ...resolved.config, profile, meter },
      error: profile.enabled ? resolved.error : 'Agen dinonaktifkan. Aktifkan di Kelola.' };
  };
  const configurationError = providerConfigError(config);
  const workers = new Map();
  const controllers = new Map();
  let closing = false;
  const snapshot = (profiles = admin.catalog()) => ({
    profiles,
    projects: store.projects.list(),
    memory: store.memory(),
    schedules: store.schedules.list(), imagesConfigured: Boolean(images),
    configured: !configurationError, configurationError, model: config.model,
    provider: { apiFormat: config.apiFormat, searchProvider: config.searchProvider, jsonMode: config.jsonMode },
    agents: Object.fromEntries(Object.keys(profiles).map((key) => {
      const resolve = (mode) => resolveProvider(key, mode, true, profiles[key]);
      const resolved = resolve();
      return [key, { ...store.snapshot(key), chatting: workspace.busy(key), configured: !resolved.error, configurationError: resolved.error,
        ai: { defaultMode: resolved.mode, options: {
          global: publicAgentProvider(resolve('global')), custom: publicAgentProvider(resolve('custom')),
        } },
      }];
    })),
  });
  const send = (res, status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(data));
  };
  const workspace = createWorkspace(store, resolveProvider, timeoutMs, send);
  const work = (run, memory, parentSignal, members) => {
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
        if (run.options.revisionOf) {
          agentConfig.profile = { ...agentConfig.profile, instruksi: agentConfig.profile.instruksi +
            ' Revisi laporanSebelumnya menurut catatanPeninjau pada konteks tugas. Pertahankan tujuan dan verifikasi ulang klaim faktual.' };
        }
        const execute = (task, taskSignal) => researchImpl(task, { ...agentConfig, memory, signal: taskSignal, onProgress });
        const result = run.collaborate ? await collaborationImpl(run, {
          config: agentConfig, memory, members, profiles: { ...admin.catalog(), [run.agent]: agentConfig.profile }, signal, onProgress, updateTeam: (team) => store.setTeam(run.id, team),
          executeOwn: (task) => execute(task, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])),
          delegate: async (task, onCreated) => {
            if (closing || signal.aborted) throw new Error('Workflow dihentikan.');
            const profile = admin.profile(task.agent);
            if (!profile || profile.mode === 'manager' || (members && !members.includes(task.agent)) || workspace.busy(task.agent))
              return { status: 'blocked', error: 'Agen tidak tersedia.' };
            const childProvider = resolveProvider(task.agent);
            if (childProvider.error) return { status: 'blocked', error: childProvider.error };
            const child = store.create({ ...task, parentId: run.id, rootId: run.rootId, collaborate: false,
              options: { projectId: run.options.projectId, documentIds: run.options.documentIds },
              providerMode: childProvider.mode, providerModel: childProvider.config.model, memoryVersion: run.memoryVersion });
            if (!child.created) return { status: 'blocked', error: 'Agen sedang mengerjakan tugas lain. Tugas tersebut tidak diambil sebagai hasil kerja sama.' };
            onCreated(child.run);
            return await work(child.run, memory, signal);
          },
        }) : await execute(run, signal);
        if (signal.aborted) throw new Error('aborted');
        clearTimeout(timer);
        const finishSignal = () => AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
        if (run.options.autoRevise) {
          onProgress({ label: 'Memeriksa dan merevisi laporan…', searches: 0, pages: 0 });
          const team = store.get(run.id).team;
          await revise(run, result, { ...agentConfig, memory, team, signal: finishSignal() });
          if (team) store.setTeam(run.id, team);
        }
        let png;
        if (run.options.image && !signal.aborted) {
          onProgress({ label: 'Membuat ilustrasi AI…', searches: 0, pages: 0 });
          try {
            png = await illustration(run, result.report, { ...images, meter: admin.meter(run.agent, images.model) }, finishSignal());
            result.report.ilustrasi = 'tersedia';
          } catch { result.report.ilustrasi = 'gagal'; }
        }
        if (signal.aborted) throw new Error('aborted');
        store.complete(run.id, result.report, result.usage, png);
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

  // Tugas langsung dan terjadwal selalu melewati validasi dan penguncian agen yang sama.
  const prepare = (agent, body) => {
    const profile = typeof agent === 'string' ? admin.profile(agent) : null;
    if (!profile) return { status: 404, error: 'Agen tidak ditemukan.' };
    const topic = typeof body?.topic === 'string' ? body.topic.trim() : '';
    const business = typeof body?.business === 'string' ? body.business.trim() : '';
    if (topic.length < 10 || topic.length > 1000 || business.length > 2000)
      return { status: 400, error: 'Topik harus 10–1000 karakter dan konteks bisnis maksimal 2000 karakter.' };
    for (const field of ['collaborate', 'autoRevise', 'image']) {
      if (body[field] !== undefined && typeof body[field] !== 'boolean') return { status: 400, error: field + ' harus true atau false.' };
    }
    if (profile.mode === 'manager' && body.collaborate === false) return { status: 400, error: 'Manager AI memerlukan kerja sama tim.' };
    if (body.image && !images) return { status: 503, error: 'Konfigurasi penyedia gambar belum lengkap.' };
    const memory = body.memoryVersion === undefined ? undefined : store.memory();
    if (memory && (!memory.text || body.memoryVersion !== memory.version))
      return { status: 409, error: 'Memori berubah atau kosong. Periksa dan pilih ulang memori kantor.' };
    if (body.providerMode !== undefined && !['global', 'custom'].includes(body.providerMode))
      return { status: 400, error: 'providerMode harus global atau custom.' };
    const provider = resolveProvider(agent, body.providerMode);
    if (provider.error) return { status: 503, error: provider.error };
    let project, context;
    const documentIds = body.documentIds ?? [];
    if (body.projectId !== undefined) {
      project = typeof body.projectId === 'string' && store.projects.get(body.projectId);
      if (!project || project.archived || !project.members.includes(agent))
        return { status: 409, error: 'Proyek tidak aktif atau agen bukan anggota proyek.' };
      if (profile.mode === 'manager' && !project.members.some((key) => key !== agent && admin.profile(key)?.enabled))
        return { status: 400, error: 'Tambahkan minimal satu spesialis untuk membantu Manager AI.' };
      context = store.projects.context(project, documentIds, topic + ' ' + business);
      if (context.error) return { status: 400, error: context.error };
    } else if (!Array.isArray(documentIds) || documentIds.length) return { status: 400, error: 'Pilih proyek untuk dokumen ini.' };
    return { task: {
      projectId: project?.id, documentIds: project ? documentIds : undefined,
      agent, topic, business, collaborate: profile.mode === 'manager' || body.collaborate === true,
      autoRevise: body.autoRevise === true, image: body.image === true,
      memoryVersion: memory?.version, providerMode: provider.mode,
    }, members: project?.members, memory: context ? JSON.stringify({ kantor: memory?.text, proyek: context }) : memory?.text,
      model: provider.config.model };
  };
  const launch = (prepared, scheduleId) => {
    if (prepared.error) return prepared;
    if (closing) return { status: 503, error: 'Server sedang dimatikan.' };
    const blocked = admin.limit();
    if (blocked) return { status: 429, error: blocked };
    const { autoRevise, image, projectId, documentIds, revisionOf, ...task } = prepared.task;
    if (workspace.busy(task.agent)) return { status: 409, error: 'Agen sedang berdiskusi.' };
    const { created, run } = store.create({ ...task, providerModel: prepared.model, options: { autoRevise, image, scheduleId, projectId, documentIds, revisionOf } });
    if (!created) return { status: 409, run, error: 'Agen ini masih menjalankan tugas lain.' };
    work(run, prepared.memory, undefined, prepared.members);
    return { status: 202, run };
  };
  const requestRevision = (id, note) => {
    const original = store.get(id);
    const prepared = prepare(original.agent, { topic: original.topic, business: original.business,
      collaborate: original.collaborate, providerMode: original.providerMode ?? undefined,
      memoryVersion: original.memoryVersion ?? undefined, projectId: original.options.projectId, documentIds: original.options.documentIds });
    if (prepared.error) return prepared;
    prepared.task.revisionOf = id;
    const { revisi, riset, ...report } = original.report;
    prepared.memory = JSON.stringify({ konteks: prepared.memory, perintah: 'Revisi laporan sebelumnya sesuai catatan peninjau.',
      catatanPeninjau: note, laporanSebelumnya: JSON.stringify(report).slice(0, 16000) });
    return launch(prepared);
  };
  const tick = () => {
    if (!closing) store.schedules.tick(now(), (task, id) => launch(prepare(task.agent, task), id));
  };
  let timer;
  const server = createServer(async (req, res) => {
    try {
      // Backend versi pertama hanya untuk localhost. Host + Origin mencegah situs lain memicu panggilan berbayar.
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return send(res, 403, { error: 'Host tidak diizinkan.' });
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1):(5173|3001)$/.test(origin)) return send(res, 403, { error: 'Origin tidak diizinkan.' });
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/projects')) return await workspace.handle(req, res, url);
      if (req.method === 'GET' && url.pathname === '/api/office') return send(res, 200, snapshot());
      const management = url.pathname === '/api/management';
      if (management && req.method === 'GET') return send(res, 200, admin.dashboard());
      const file = /^\/api\/runs\/([a-f0-9-]+)\/files\/(docx|xlsx|pdf|png|illustration)$/.exec(url.pathname);
      if (req.method === 'GET' && file) {
        const [, id, type] = file;
        const run = store.get(id);
        if (run?.status !== 'completed' || !run.report) return send(res, 404, { error: 'Laporan belum tersedia.' });
        const image = type === 'illustration';
        const data = image ? store.illustration(id) : await exportReport(run, type);
        if (!data) return send(res, 404, { error: 'Ilustrasi tidak tersedia.' });
        const ext = image ? 'png' : type;
        const name = (image ? 'ilustrasi' : 'laporan') + '-' + run.agent + '-' + id.slice(0, 8) + '.' + ext;
        res.writeHead(200, { 'Content-Type': fileTypes[ext], 'Content-Length': data.length,
          'Content-Disposition': 'attachment; filename="' + name + '"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(data);
      }
      if (req.method === 'GET' && url.pathname === '/api/runs') {
        const agent = url.searchParams.get('agent');
        if (agent !== null && !admin.profile(agent)) return send(res, 404, { error: 'Agen tidak ditemukan.' });
        return send(res, 200, { runs: store.recent(agent) });
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/runs/')) {
        const run = store.get(url.pathname.slice('/api/runs/'.length));
        return send(res, run ? 200 : 404, run ? { run, children: store.children(run.id) } : { error: 'Tugas tidak ditemukan.' });
      }
      const agentRoute = /^\/api\/agents\/([^/]+)\/runs$/.exec(url.pathname);
      const schedule = /^\/api\/schedules\/([a-f0-9-]+)$/.exec(url.pathname);
      const createSchedule = req.method === 'POST' && url.pathname === '/api/schedules';
      const manageSchedule = schedule && ['PATCH', 'DELETE', 'PUT'].includes(req.method);
      const editMemory = req.method === 'PUT' && url.pathname === '/api/memory';
      if ((management && req.method === 'POST') || editMemory || createSchedule || manageSchedule || (req.method === 'POST' && agentRoute)) {
        if (closing) return send(res, 503, { error: 'Server sedang dimatikan.' });
        if (!origin || req.headers['content-type']?.split(';')[0] !== 'application/json') return send(res, 403, { error: 'Gunakan aplikasi lokal dengan request JSON.' });
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > (editMemory || management ? 32_000 : 12_000)) return send(res, 413, { error: 'Isi permintaan terlalu panjang.' });
          chunks.push(chunk);
        }
        let body;
        try { body = req.method === 'DELETE' ? {} : JSON.parse(Buffer.concat(chunks).toString()); } catch { return send(res, 400, { error: 'JSON tidak valid.' }); }
        if (management) {
          const { status, ...result } = admin.change(body, {
            busy: (key) => workspace.busy(key) || ['queued', 'running'].includes(store.snapshot(key).run?.status),
            revise: requestRevision,
          });
          return send(res, status, result.error ? result : { ...result, dashboard: admin.dashboard() });
        }
        if (createSchedule || manageSchedule) {
          const id = schedule?.[1];
          let saved;
          if (req.method === 'DELETE') saved = store.schedules.remove(id);
          else if (req.method === 'PATCH') {
            if (typeof body?.enabled !== 'boolean') return send(res, 400, { error: 'Status jadwal tidak valid.' });
            saved = store.schedules.toggle(id, body.enabled, now());
          } else {
            if (!validSchedule(body?.time, body?.days)) return send(res, 400, { error: 'Pilih jam WIB dan minimal satu hari.' });
            const prepared = prepare(body.agent, body);
            if (prepared.error) return send(res, prepared.status, { error: prepared.error });
            saved = store.schedules.save(prepared.task, body.time, body.days, now(), id);
          }
          if (!saved) return send(res, 404, { error: 'Jadwal tidak ditemukan.' });
          return send(res, createSchedule ? 201 : 200, { schedules: store.schedules.list() });
        }
        if (editMemory) {
          if (typeof body?.text !== 'string' || body.text.length > 4000 || !Number.isSafeInteger(body.version) || body.version < 0)
            return send(res, 400, { error: 'Memori maksimal 4000 karakter dan memerlukan nomor versi.' });
          const memory = store.saveMemory(body.text.trim(), body.version);
          if (!memory) return send(res, 409, { error: 'Memori telah berubah. Periksa versi terbaru sebelum menyimpan.' });
          return send(res, 200, { memory });
        }
        const { status, ...payload } = launch(prepare(agentRoute[1], body));
        return send(res, status, payload);
      }
      send(res, 404, { error: 'Endpoint tidak ditemukan.' });
    } catch { if (!res.headersSent) send(res, 500, { error: 'Backend gagal memproses permintaan.' }); else res.end(); }
  });
  // Pulihkan tugas hanya setelah port berhasil dikuasai; startup kedua tidak boleh mengganggu worker yang masih hidup.
  server.once('listening', () => {
    store.recover();
    const check = () => {
      try { tick(); } catch { console.error('Pemeriksaan jadwal gagal. Periksa database kantor.'); }
    };
    check();
    timer = setInterval(check, 15000);
    timer.unref();
  });
  return { server, snapshot, tick, async stop() {
    closing = true;
    clearInterval(timer);
    const stopped = new Promise((resolve) => server.close(resolve));
    await workspace.stop();
    for (const controller of controllers.values()) controller.abort();
    await Promise.allSettled([...workers.values()]);
    await stopped;
    store.close();
  } };
}
