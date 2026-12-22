// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../server/store.mjs';
import { createApp } from '../server/app.mjs';
import { collaborate, validateTeamPlan, handoffContext, TEAM_LIMITS } from '../server/collaboration.mjs';
import { validateReport } from '../server/research.mjs';

const result = (agent, sources = []) => ({
  ringkasan: `Hasil fixture ${agent}`, jenis: sources.length ? 'riset' : 'draf',
  temuan: [{ uraian: `Bahan fixture ${agent}`, sumber: sources.length ? [0] : [], jenisBukti: sources.length ? 'fakta' : 'draf' }],
  rekomendasi: [], menunggu: [], mendesak: [], sumber: sources,
});
const step = (agent, dependsOn = []) => ({ agent, topic: `Susun bahan fixture untuk ${agent}`, reason: 'Sesuai peran', dependsOn });
const plan = { ownTask: 'Susun konsep acara sebagai bahan tim', steps: [step('lita'), step('riska', [0])] };
const value = { ringkasan: 'Gabungan fixture', temuan: [{ uraian: 'Konsep dan undangan fixture', sumber: [], jenisBukti: 'draf' }], rekomendasi: [], menunggu: [], mendesak: [] };
function coordinator(proposed = plan, onSummary = () => {}) {
  return (run, options) => collaborate(run, { ...options, model: {
    usage: { inputTokens: 7, outputTokens: 3 },
    json: async (name, instructions, input) => {
      if (name === 'rencana_kolaborasi') return structuredClone(proposed);
      onSummary(input);
      return structuredClone(value);
    },
  } });
}
const usage = { inputTokens: 10, outputTokens: 5 };
async function start(t, options = {}) {
  const store = openStore(':memory:');
  const app = createApp({ store, apiKey: 'fixture-key', model: 'fixture-model', collaborationImpl: coordinator(),
    researchImpl: async (run) => ({ report: result(run.agent), usage }), ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.stop());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (url) => (await fetch(`${base}${url}`)).json();
  const post = (agent = 'esok', extra = {}) => fetch(`${base}/api/agents/${agent}/runs`, {
    method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: 'Susun konsep acara dan materi pendukung', business: 'Brief asli pengguna', collaborate: true, ...extra }),
  });
  const saveMemory = (text, version, origin = 'http://localhost:5173') => fetch(`${base}/api/memory`, {
    method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, version }),
  });
  return { store, app, get, post, saveMemory };
}
async function finished(get, id) {
  for (let i = 0; i < 150; i++) {
    const data = await get(`/api/runs/${id}`);
    if (['completed', 'failed'].includes(data.run.status)) return data;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('Workflow tidak berakhir.');
}

test('manager menjalankan pekerjaan independen paralel dan membuka dependensi tanpa menunggu agen lain', async (t) => {
  const steps = [step('lita'), step('esok'), step('riska', [1]), step('sekar', [0, 2]), step('raka'), step('gilang')];
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const tasks = new Map();
  let summary;
  const { post, get } = await start(t, {
    collaborationImpl: coordinator({ ...plan, steps }, (data) => { summary = data; }),
    researchImpl: async (run) => {
      tasks.set(run.agent, JSON.parse(run.business).hasilSebelumnya.map((item) => item.agent));
      if (run.agent === 'lita') await gate.promise;
      if (run.agent === 'riska') started.resolve();
      return { report: result(run.agent), usage };
    },
  });
  const root = (await (await post('manager', { collaborate: undefined })).json()).run;
  try {
    assert.equal(root.collaborate, true);
    await Promise.race([started.promise, new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Eksekusi tidak paralel')), 2000).unref();
    })]);
    assert.equal((await post('manager')).status, 409);
    assert.equal((await get('/api/office')).agents.lita.run.status, 'running');
    assert.deepEqual(tasks.get('riska'), ['manager', 'esok']);
    assert.equal(tasks.has('sekar'), false);
  } finally { gate.resolve(); }
  const done = await finished(get, root.id);
  assert.equal(done.run.team.status, 'completed');
  assert.equal(done.children.length, 6);
  assert.deepEqual(tasks.get('sekar'), ['manager', 'lita', 'riska']);
  assert.deepEqual(summary.results.map((item) => item.agent), ['manager', ...steps.map((s) => s.agent)]);
  assert.deepEqual(done.run.team.usageTotal, { inputTokens: 77, outputTokens: 38 });
});

test('manager wajib mendelegasikan dan tidak dapat dipilih sebagai anak', async (t) => {
  const { post, get } = await start(t, { collaborationImpl: coordinator({ ...plan, steps: [] }) });
  assert.equal((await post('manager', { collaborate: false })).status, 400);
  const root = (await (await post('manager')).json()).run;
  assert.equal((await finished(get, root.id)).run.status, 'failed');
  assert.throws(() => validateTeamPlan({ ...plan, steps: [step('manager')] }, 'lita', ['manager']));
});

test('memori tersimpan dengan versi, menolak konflik, dan hanya dipakai atas pilihan pengguna', async (t) => {
  const used = [];
  const { post, get, saveMemory } = await start(t, { researchImpl: async (_, options) => {
    used.push(options.memory); return { report: result('esok'), usage };
  } });
  assert.deepEqual((await get('/api/office')).memory, { version: 0, text: '' });
  assert.equal((await saveMemory('uji', 0, 'https://asing.example')).status, 403);
  assert.equal((await saveMemory('x'.repeat(4001), 0)).status, 400);
  assert.equal((await saveMemory('Sasaran kampus', 0)).status, 200);
  assert.equal((await saveMemory('Versi lama', 0)).status, 409);
  assert.equal((await post('esok', { memoryVersion: 0 })).status, 409);
  const root = (await (await post('esok', { collaborate: false, memory: 'injeksi' })).json()).run;
  await finished(get, root.id);
  const next = (await (await post('esok', { collaborate: false, memoryVersion: 1 })).json()).run;
  await finished(get, next.id);
  assert.deepEqual(used, [undefined, 'Sasaran kampus']);
  assert.equal((await saveMemory('', 1)).status, 200);
  assert.equal((await post('manager', { memoryVersion: 2 })).status, 409);
});

test('memori saat mulai dipakai oleh seluruh tim sampai sintesis meski ada perubahan', async (t) => {
  const seen = [];
  const { post, get, store } = await start(t, {
    collaborationImpl: (run, options) => collaborate(run, { ...options, model: {
      usage, json: async (name, _, input) => {
        seen.push(input.memory);
        return name === 'rencana_kolaborasi' ? plan : value;
      },
    } }),
    researchImpl: async (run, options) => {
      seen.push(options.memory);
      if (run.agent === 'manager') store.saveMemory('Catatan baru', 1);
      return { report: result(run.agent), usage };
    },
  });
  store.saveMemory('Catatan awal', 0);
  const root = (await (await post('manager', { memoryVersion: 1 })).json()).run;
  const done = await finished(get, root.id);
  assert.deepEqual(seen, Array(5).fill('Catatan awal'));
  assert.ok([done.run, ...done.children].every((run) => run.memoryVersion === 1 && !run.business.includes('Catatan awal')));
  assert.equal((await get('/api/office')).memory.text, 'Catatan baru');
});

test('kerja sama HTTP membuat anak nyata, meneruskan hasil prasyarat dan menggabungkan penggunaan token', async (t) => {
  const tasks = [];
  const { get, post } = await start(t, { researchImpl: async (run) => {
    tasks.push(run); return { report: result(run.agent), usage };
  } });
  const { run } = await (await post()).json();
  const done = await finished(get, run.id);
  assert.equal(done.run.status, 'completed');
  assert.equal(done.run.team.status, 'completed');
  assert.equal(done.run.report.jenis, 'kolaborasi');
  assert.deepEqual(tasks.map((task) => task.agent), ['esok', 'lita', 'riska']);
  assert.equal(done.children.length, 2);
  for (const child of done.children) {
    assert.equal(child.parentId, run.id); assert.equal(child.rootId, run.id); assert.equal(child.collaborate, false);
    assert.equal(child.team, null); assert.equal(child.status, 'completed');
  }
  assert.deepEqual(JSON.parse(tasks[1].business).hasilSebelumnya.map((item) => item.agent), ['esok']);
  const context = JSON.parse(tasks[2].business);
  assert.equal(context.bahanPengguna, 'Brief asli pengguna');
  assert.deepEqual(context.hasilSebelumnya.map((item) => item.agent), ['esok', 'lita']);
  assert.match(context.hasilSebelumnya[1].temuan[0].uraian, /lita/);
  assert.deepEqual(done.run.usage, { inputTokens: 17, outputTokens: 8 });
  assert.deepEqual(done.run.team.usageTotal, { inputTokens: 37, outputTokens: 18 });
  assert.equal((await get('/api/office')).agents.lita.run.parentId, run.id);
});

test('agen sibuk tidak diambil alih dan subtugas bergantung terhalang tanpa hasil palsu', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { post, get } = await start(t, { researchImpl: async (run) => {
    if (run.agent === 'lita') await gate;
    return { report: result(run.agent), usage };
  } });
  try {
    const existing = (await (await post('lita', { collaborate: false })).json()).run;
    const root = (await (await post()).json()).run;
    const done = await finished(get, root.id);
    assert.equal(done.run.status, 'completed'); assert.equal(done.run.team.status, 'partial');
    assert.deepEqual(done.run.team.steps.map((item) => item.status), ['blocked', 'blocked']);
    assert.equal(done.run.team.steps[0].runId, null);
    assert.equal(done.children.length, 0);
    assert.equal((await get(`/api/runs/${existing.id}`)).run.status, 'running');
    assert.equal(done.run.report.kecukupan.status, 'terbatas');
    release(); await finished(get, existing.id);
  } finally { release(); }
});

test('kegagalan subtugas tidak menghapus hasil lain; dependensi gagal tidak dijalankan', async (t) => {
  const proposed = { ...plan, steps: [step('lita'), step('riska', [0]), step('sekar')] };
  const { post, get } = await start(t, { collaborationImpl: coordinator(proposed), researchImpl: async (run) => {
    if (run.agent === 'lita') throw new Error('Fixture tugas gagal');
    return { report: result(run.agent), usage };
  } });
  const root = (await (await post()).json()).run;
  const done = await finished(get, root.id);
  assert.equal(done.run.team.status, 'partial');
  assert.deepEqual(done.run.team.steps.map((item) => item.status), ['failed', 'blocked', 'completed']);
  assert.deepEqual(done.children.map((item) => item.agent), ['lita', 'sekar']);
  assert.equal(done.run.team.unknownUsageRuns, 1);
});

test('rencana menolak delegasi diri, agen asing, duplikasi, siklus, ketergantungan maju dan batas subtugas', () => {
  assert.doesNotThrow(() => validateTeamPlan(plan, 'esok', ['lita', 'riska']));
  for (const steps of [[step('esok')], [step('asing')], [step('lita'), step('lita')],
    [step('lita', [0])], [step('lita', [1]), step('riska')],
    [step('lita'), step('riska'), step('sekar'), step('raka')]]) {
    assert.throws(() => validateTeamPlan({ ...plan, steps }, 'esok', ['lita', 'riska', 'sekar', 'raka']));
  }
});

test('delegasi tetap opt-in dan browser tidak dapat menyuntik relasi induk atau root', async (t) => {
  let called = false;
  const { post, get } = await start(t, { collaborationImpl: async () => { called = true; throw new Error('Tidak boleh dipanggil'); } });
  assert.equal((await post('esok', { collaborate: 'true' })).status, 400);
  const { run } = await (await post('esok', { collaborate: false, parentId: 'injected', rootId: 'injected' })).json();
  const done = await finished(get, run.id);
  assert.equal(called, false); assert.equal(done.run.parentId, null); assert.equal(done.run.rootId, run.id);
  assert.equal(done.run.team, null); assert.equal(done.children.length, 0);
});

test('timeout workflow membatalkan anak yang aktif dan membuka kembali agen', async (t) => {
  let cancelled = false;
  const { post, get } = await start(t, { teamTimeoutMs: 100, researchImpl: async (run, { signal }) => {
    if (run.agent === 'lita') await new Promise((resolve, reject) => {
      const abort = () => { cancelled = true; reject(new Error('aborted')); };
      if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    });
    return { report: result(run.agent), usage };
  } });
  const root = (await (await post()).json()).run;
  const done = await finished(get, root.id);
  assert.equal(cancelled, true); assert.equal(done.run.status, 'failed'); assert.equal(done.run.team.status, 'failed');
  assert.equal(done.children[0].status, 'failed');
  const retry = await post('lita', { collaborate: false });
  assert.equal(retry.status, 202);
});

test('ketika waktu habis semua cabang paralel dibatalkan dan dependensi tetap terhalang', async (t) => {
  const steps = [step('lita'), step('esok'), step('riska', [0, 1])];
  const aborted = [];
  const { post, get } = await start(t, { teamTimeoutMs: 150, collaborationImpl: coordinator({ ...plan, steps }),
    researchImpl: async (run, { signal }) => {
      if (run.agent === 'manager') return { report: result(run.agent), usage };
      await new Promise((_, reject) => {
        const cancel = () => { aborted.push(run.agent); reject(new Error('aborted')); };
        if (signal.aborted) cancel();
        else signal.addEventListener('abort', cancel, { once: true });
      });
    },
  });
  const root = (await (await post('manager')).json()).run;
  const done = await finished(get, root.id);
  assert.equal(done.run.status, 'failed');
  assert.deepEqual(aborted.sort(), ['esok', 'lita']);
  assert.deepEqual(done.run.team.steps.map((step) => step.status), ['failed', 'failed', 'blocked']);
  assert.equal(done.children.length, 2);
});

test('koordinator tidak boleh dijalankan oleh anak, rencana rusak menggagalkan root tanpa anak', async (t) => {
  await assert.rejects(() => collaborate({ agent: 'lita', parentId: 'parent' }, { config: {}, model: {} }), /bertingkat/);
  const { post, get } = await start(t, { collaborationImpl: coordinator({ ...plan, steps: [step('esok')] }) });
  const root = (await (await post()).json()).run;
  const done = await finished(get, root.id);
  assert.equal(done.run.status, 'failed'); assert.equal(done.children.length, 0);
});

test('sumber gabungan dideduplikasi dan indeks sumber anak dipetakan ulang', async (t) => {
  let summary;
  const { post, get } = await start(t, {
    collaborationImpl: coordinator(plan, (input) => { summary = input; }),
    researchImpl: async (run) => ({ report: result(run.agent, [{ judul: run.agent, url: `https://example.com/${run.agent === 'riska' ? 'lita' : run.agent}` }]), usage }),
  });
  const root = (await (await post()).json()).run;
  const done = await finished(get, root.id);
  assert.equal(done.run.report.sumber.length, 2);
  assert.deepEqual(summary.results.map((item) => item.temuan[0].sumber), [[0], [1], [1]]);
  assert.throws(() => validateReport({ ...value, temuan: [{ uraian: 'Fakta tanpa rujukan', sumber: [], jenisBukti: 'fakta' }] }, [], false, true));
  assert.throws(() => validateReport({ ...value, temuan: [{ uraian: 'Rujukan rekaan', sumber: [9], jenisBukti: 'fakta' }] }, done.run.report.sumber, false, true));
});

test('bukti terbatas tetap terbatas setelah digabung, meskipun semua subtugas selesai', async (t) => {
  const { post, get } = await start(t, { researchImpl: async (run) => {
    const report = result(run.agent);
    if (run.agent === 'lita') report.kecukupan = { status: 'terbatas', kekurangan: ['Bahan fixture belum lengkap'] };
    return { report, usage };
  } });
  const root = (await (await post()).json()).run;
  const done = await finished(get, root.id);
  assert.equal(done.run.team.status, 'completed');
  assert.equal(done.run.report.kecukupan.status, 'terbatas');
  assert.match(done.run.report.kecukupan.kekurangan[0], /belum lengkap/);
});

test('handoff mempertahankan JSON dan tujuan asli sambil membatasi bahan panjang', () => {
  const report = result('gilang', [{ url: `https://example.com/${'a'.repeat(2000)}`, judul: 'Sumber' }]);
  report.temuan = Array.from({ length: 6 }, () => ({ uraian: 'a'.repeat(2500), sumber: [0], jenisBukti: 'fakta' }));
  const context = handoffContext({ topic: 'Tujuan asli', business: 'Bahan asli' }, Array.from({ length: 3 }, (_, i) => ({ agent: 'gilang', id: String(i), report })));
  assert.ok(context.length <= TEAM_LIMITS.contextCharacters);
  assert.equal(JSON.parse(context).tujuanPengguna, 'Tujuan asli'); assert.equal(JSON.parse(context).dipotong, true);
});

test('restart mempertahankan relasi anak dan menandai workflow terputus tanpa menjalankan ulang', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kantor-team-'));
  const filename = path.join(dir, 'runs.sqlite');
  let store;
  try {
    store = openStore(filename);
    store.saveMemory('Panduan merek', 0);
    const root = store.create({ agent: 'esok', topic: 'Konsep fixture', business: '', collaborate: true }).run;
    store.start(root.id);
    const child = store.create({ agent: 'lita', topic: 'Brief fixture', business: '', parentId: root.id, rootId: root.id }).run;
    store.start(child.id);
    store.setTeam(root.id, { status: 'delegating', steps: [{ ...step('lita'), runId: child.id, status: 'running' }] });
    store.close(); store = openStore(filename); store.recover();
    assert.equal(store.memory().text, 'Panduan merek');
    assert.equal(store.get(root.id).team.status, 'interrupted');
    assert.equal(store.children(root.id)[0].status, 'failed');
    assert.equal(store.get(root.id).team.steps[0].status, 'failed');
    assert.equal(store.get(child.id).rootId, root.id);
  } finally {
    store?.close();
    for (const name of readdirSync(dir)) unlinkSync(path.join(dir, name));
    rmdirSync(dir);
  }
});
