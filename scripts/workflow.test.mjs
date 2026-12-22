import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import ExcelJS from 'exceljs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { openStore } from '../server/store.mjs';
import { createApp } from '../server/app.mjs';
import { imageConfig } from '../server/finish.mjs';
import { extractText } from '../server/extract.mjs';
import { exportReport } from '../server/exports.mjs';

const topic = 'Siapkan materi workshop untuk mahasiswa';
const original = { jenis: 'draf', ringkasan: 'Kampus & kota', temuan: [
  { uraian: '=SUM(1,2)', jenisBukti: 'draf', sumber: [] },
], rekomendasi: ['Minta persetujuan'], sumber: [], menunggu: [], mendesak: [] };
const revised = { ...original, ringkasan: 'Workshop pemula' };
const modelResponse = (value) => Response.json({ status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
  usage: { input_tokens: 5, output_tokens: 2 } });
async function setup(t, overrides = {}) {
  const store = openStore(':memory:');
  let clock = new Date('2026-12-20T16:59:00Z');
  const app = createApp({ store, apiKey: 'fixture', now: () => clock,
    researchImpl: async () => ({ report: structuredClone(original), usage: { inputTokens: 1, outputTokens: 1 } }),
    fetchImpl: async () => { throw new Error('Tidak ada panggilan model yang diharapkan'); }, ...overrides });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.stop());
  const api = (url, method = 'GET', body, origin = 'http://localhost:5173') => fetch('http://127.0.0.1:' + app.server.address().port + '/api/' + url,
    { method, headers: { Origin: origin, 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  const run = async (opts = {}, agent = 'lita') => {
    const res = await api('agents/' + agent + '/runs', 'POST', { topic, ...opts });
    assert.equal(res.status, 202);
    const { run } = await res.json();
    for (let i = 0; i < 100; i++) {
      if (!['queued', 'running'].includes(store.get(run.id).status)) return store.get(run.id);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('Tugas tidak selesai');
  };
  const tick = async (value) => { clock = new Date(value); app.tick(); await new Promise((r) => setImmediate(r)); };
  return { api, run, store, tick };
}

const limits = { action: 'settings', requests: 1, tokens: 0, inputRate: 0.2, outputRate: 1 };
const editor = { action: 'agent', nama: 'Maya', judul: 'Editor', instruksi: 'Sunting artikel.',
  deskripsi: 'Penyunting naskah', contohTopik: topic, enabled: true, mode: 'draft', providerMode: 'global', model: 'model-editor' };

test('profil dinamis berlaku untuk tugas, proyek dan status nonaktif tanpa menyimpan kredensial', async (t) => {
  const received = [];
  const { api, run, store, tick } = await setup(t, { researchImpl: undefined, fetchImpl: async (_, req) => {
    received.push(JSON.parse(req.body));
    return modelResponse(original);
  } });
  const send = (body) => api('management', 'POST', body);
  assert.equal((await api('management', 'POST', editor, 'https://lain.example')).status, 403);
  assert.equal((await send({ ...editor, mode: 'manager' })).status, 400);
  assert.equal((await send({ ...editor, key: '__proto__' })).status, 404);
  const made = await send({ ...editor, apiKey: 'secret', baseUrl: 'https://secret.invalid' });
  assert.equal(made.status, 201);
  const { key, dashboard } = await made.json();
  assert.doesNotMatch(JSON.stringify(dashboard), /secret|fixture/);
  const { id } = await (await api('projects', 'POST', { ...project, members: ['manager', key] })).json();
  const first = await run({ projectId: id }, key);
  assert.equal(first.status, 'completed');
  assert.equal(received[0].model, editor.model);
  assert.match(received[0].instructions, /Sunting artikel/);
  assert.equal((await api('schedules', 'POST', { topic, agent: key, days: [1], time: '00:00' })).status, 201);
  assert.equal((await send({ ...editor, key, enabled: false })).status, 200);
  assert.equal((await api('agents/' + key + '/runs', 'POST', { topic })).status, 503);
  assert.equal((await api('projects/' + id + '/chat', 'POST', { text: topic, agents: [key] })).status, 503);
  assert.equal((await api('agents/manager/runs', 'POST', { topic, projectId: id })).status, 400);
  await tick('2026-12-20T17:00:00Z');
  assert.match(store.schedules.list()[0].lastError, /dinonaktifkan/);
  assert.equal(received.length, 1);
  assert.equal((await api('runs?agent=' + key)).status, 200);
  assert.equal((await send({ ...editor, key })).status, 200);
  assert.equal((await run({}, key)).status, 'completed');
});

test('persetujuan hanya untuk laporan utama, revisi tertaut dan keputusan tidak bisa digandakan', async (t) => {
  const contexts = [];
  const { api, run, store } = await setup(t, { researchImpl: async (_, opts) => {
    contexts.push(opts.memory);
    return { report: structuredClone(contexts.length === 1 ? original : revised), usage: {} };
  } });
  const { id: projectId } = store.projects.save(project);
  const first = await run({ projectId });
  const review = (id, decision, note) => api('management', 'POST', { action: 'review', id, decision, note });
  assert.equal((await review(first.id, 'revision', ' ')).status, 400);
  const child = store.create({ agent: 'esok', business: '', topic, parentId: first.id }).run;
  store.start(child.id); store.complete(child.id, original, {});
  assert.equal((await review(child.id, 'approved')).status, 404);
  const response = await review(first.id, 'revision', 'Tambah sesi latihan');
  assert.equal(response.status, 200);
  const { nextId } = await response.json();
  assert.equal((await review(first.id, 'rejected')).status, 409);
  assert.equal(store.get(nextId).options.revisionOf, first.id);
  assert.equal(store.get(nextId).options.projectId, projectId);
  assert.match(contexts[1], /Tambah sesi latihan/);
  assert.match(contexts[1], /Kampus & kota/);
  assert.deepEqual(store.get(first.id).report, original);
  assert.equal((await review(nextId, 'approved')).status, 200);
  assert.equal((await review((await run()).id, 'rejected', 'Kurang rinci')).status, 200);
  const data = await (await api('management')).json();
  assert.deepEqual(data.reports.map((r) => r.decision), ['rejected','approved','revision']);
  assert.equal(data.productivity.find((r) => r.agent === 'lita').done, 3);
  assert.doesNotMatch(JSON.stringify(data.activity), /Tambah sesi|Kampus|Kurang rinci/);
});

test('kuota dibagi seluruh kantor untuk tugas, revisi, jadwal, chat dan berganti hari WIB', async (t) => {
  let calls = 0;
  const { api, run, store, tick } = await setup(t, { researchImpl: undefined, fetchImpl: async () => {
    calls++; return modelResponse(original);
  } });
  const configure = (body) => api('management', 'POST', body);
  assert.equal((await configure({ ...limits, requests: -1 })).status, 400);
  assert.equal((await configure(limits)).status, 200);
  const { id } = store.projects.save(project);
  const first = await run({ autoRevise: true });
  assert.equal(first.status, 'completed');
  assert.equal(calls, 1);
  const data = await (await api('management')).json();
  assert.match(data.limit, /panggilan/);
  assert.deepEqual(data.usage.map((r) => [r.calls, r.input, r.output, r.reported]), [[1,5,2,1]]);
  assert.equal((await api('agents/esok/runs', 'POST', { topic })).status, 429);
  assert.equal((await api('projects/' + id + '/chat', 'POST', { text: topic, agents: ['esok'] })).status, 429);
  assert.equal((await configure({ action: 'review', id: first.id, decision: 'revision', note: 'Tambah contoh' })).status, 429);
  assert.equal(store.management.dashboard().reports[0].decision, null);
  assert.equal((await configure({ ...limits, requests: 0, tokens: 7 })).status, 200);
  assert.match(store.management.limit(), /token/);
  assert.throws(() => store.management.meter('esok', 'fixture')('Gambar'), /token/);
  await tick('2026-12-20T17:00:00Z');
  assert.equal(store.management.limit(), null);
  assert.equal(store.management.dashboard().usage.length, 0);
  assert.equal((await run()).status, 'completed');
  assert.equal(calls, 2);
});

test('reservasi kuota sebelum respons mencegah dua agen melewati batas saat paralel', async (t) => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  let calls = 0;
  const { api, store } = await setup(t, { researchImpl: undefined, fetchImpl: async () => { calls++; await pending; return Response.json({}, { status: 429 }); } });
  await api('management', 'POST', limits);
  try {
    const results = await Promise.all(['lita', 'esok'].map((key) => api('agents/' + key + '/runs', 'POST', { topic })));
    assert.deepEqual(results.map((r) => r.status).sort(), [202,429]);
    assert.equal(calls, 1);
    assert.equal(store.management.dashboard().usage[0].reported, 0);
  } finally { finish(); }
});

const project = { name: 'Workshop', goal: 'Materi kampus', deadline: '2027-02-28', members: ['manager', 'esok', 'lita'] };
test('impor berkas asli DOCX, XLSX, PDF, CSV serta penolakan arsip rusak', async () => {
  const data = { agent: 'esok', status: 'completed', finishedAt: new Date().toISOString(), report: original };
  for (const format of ['docx', 'xlsx', 'pdf']) {
    const bytes = await exportReport(data, format);
    assert.match(await extractText(bytes, format), /Kampus & kota/);
  }
  assert.match(await extractText(Buffer.from('Acara,Kota\nKuliah,Malang'), 'csv'), /Malang/);
  await assert.rejects(extractText(Buffer.from('rusak'), 'docx'));
});

test('proyek memisahkan file dan konteks, membatasi anggota dan menahan jadwal arsip', async (t) => {
  const calls = [];
  const { api, run, store, tick } = await setup(t, { researchImpl: async (_, opts) => {
    calls.push(opts.memory);
    return { report: structuredClone(original), usage: {} };
  } });
  assert.equal((await api('projects', 'POST', { ...project, deadline: '2027-02-31' })).status, 400);
  assert.equal((await api('projects', 'POST', project, 'https://other.example')).status, 403);
  const { id } = await (await api('projects', 'POST', project)).json();
  const second = store.projects.save({ ...project, name: 'Lain' });
  const base = 'projects/' + id;
  const bytes = Buffer.from('Umum '.repeat(1800) + 'Makassar ungu');
  const uploaded = await api(base + '/documents?name=Panduan.txt', 'POST', bytes);
  assert.equal(uploaded.status, 201);
  const docs = (await uploaded.json()).projects.find((p) => p.id === id).documents;
  const docId = docs[0].id;
  assert.equal((await (await api(base + '/documents?q=makassar')).json()).matches[0].id, docId);
  assert.deepEqual((await (await api('projects/' + second.id + '/documents?q=makassar')).json()).matches, []);
  assert.deepEqual(Buffer.from(await (await api(base + '/documents/' + docId)).arrayBuffer()), bytes);
  assert.equal((await api('projects/' + second.id + '/documents/' + docId)).status, 404);
  assert.equal((await api('projects/' + second.id + '/documents/' + docId, 'DELETE')).status, 404);
  assert.equal((await api(base + '/documents?name=rusak.pdf', 'POST', Buffer.from('rusak'))).status, 422);
  const opts = { projectId: id, topic: 'Susun acara Makassar ungu', documentIds: [docId] };
  assert.equal((await api('agents/riska/runs', 'POST', opts)).status, 409);
  assert.equal((await api('agents/lita/runs', 'POST', { ...opts, projectId: second.id })).status, 400);
  await run(opts);
  await run({ projectId: second.id });
  await run({ projectId: id });
  await run();
  const ctx = JSON.parse(calls[0]).proyek;
  assert.ok(ctx.documents.length <= 6);
  assert.match(ctx.documents[0].text, /Makassar/);
  assert.deepEqual(JSON.parse(calls[1]).proyek.recent, []);
  assert.equal(JSON.parse(calls[2]).proyek.recent.length, 1);
  assert.deepEqual(JSON.parse(calls[2]).proyek.documents, []);
  assert.equal(calls[3], undefined);
  assert.equal((await (await api(base + '/runs')).json()).runs.length, 2);
  assert.equal(store.projects.list().find((p) => p.id === id).done, 2);
  await api('schedules', 'POST', { ...job, ...opts });
  assert.equal((await api(base, 'PUT', { ...project, archived: true })).status, 200);
  await tick('2026-12-20T17:00:05Z');
  assert.match(store.schedules.list()[0].lastError, /Proyek/);
  await api(base, 'PUT', project);
  assert.equal((await api(base + '/documents/' + docId, 'DELETE')).status, 200);
  await tick('2026-12-27T17:00:05Z');
  assert.match(store.schedules.list()[0].lastError, /Dokumen/);
  assert.equal(calls.length, 4);
});

test('chat pribadi dan grup terpisah, jawaban diteruskan, referensi divalidasi dan agen terkunci', async (t) => {
  const calls = [];
  const gate = Promise.withResolvers();
  const { api, store } = await setup(t, { fetchImpl: async (_, req) => {
    const input = JSON.parse(JSON.parse(req.body).input);
    calls.push(input);
    if (calls.length === 1) await gate.promise;
    return modelResponse({ answer: 'Jawaban ' + calls.length, sources: input.question === 'salah' ? [8] : input.context.documents.length ? [0] : [] });
  } });
  const { id } = store.projects.save(project);
  const docId = store.projects.upload(id, 'brief.txt', 'Bahan kampus', Buffer.from('Bahan kampus'));
  const path = 'projects/' + id + '/chat';
  const send = (text, agents, documentIds = []) => api(path, 'POST', { text, agents, documentIds });
  const done = async (agents) => {
    for (let i = 0; i < 100; i++) {
      const data = await (await api(path + '?agents=' + agents)).json();
      if (!data.pending) return data.messages;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('Diskusi tidak selesai');
  };
  assert.equal((await send('halo', ['riska'])).status, 400);
  try {
    assert.equal((await send('pribadi', ['lita'])).status, 202);
    assert.equal((await send('ulang', ['lita'])).status, 409);
    assert.equal((await api('agents/lita/runs', 'POST', { topic })).status, 409);
  } finally { gate.resolve(); }
  await done('lita');
  await send('grup', ['lita', 'esok'], [docId]);
  const group = await done('esok,lita');
  assert.equal(group.length, 3);
  assert.equal(group[2].refs[0].id, docId);
  assert.deepEqual(calls[1].history, []);
  assert.equal(calls[2].responses[0].answer, 'Jawaban 2');
  await send('salah', ['lita']);
  const direct = await done('lita');
  assert.equal(calls[3].history[0].text, 'pribadi');
  assert.equal(direct.length, 4);
  assert.equal(direct.at(-1).failed, true);
  assert.deepEqual(store.projects.list()[0].threads, ['lita', 'esok,lita']);
});

test('anggota, dokumen dan percakapan proyek bertahan setelah database dibuka kembali', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kantor-proyek-'));
  const file = path.join(dir, 'project.sqlite');
  let store = openStore(file);
  try {
    const { id } = store.projects.save(project);
    const doc = store.projects.upload(id, 'brief.md', 'Kampus', Buffer.from('Kampus'));
    store.projects.record(id, 'lita', 'user', 'Periksa brief.');
    store.close(); store = openStore(file);
    assert.deepEqual(store.projects.get(id).members, project.members);
    assert.equal(store.projects.document(id, doc).content, 'Kampus');
    assert.equal(store.projects.messages(id, 'lita')[0].text, 'Periksa brief.');
  } finally {
    store.close();
    for (const name of readdirSync(dir)) unlinkSync(path.join(dir, name));
    rmdirSync(dir);
  }
});

test('manager hanya boleh menggunakan anggota dan menautkan semua subtugas ke proyek', async (t) => {
  let target = 'lita';
  const plans = [];
  const { store, run } = await setup(t, { fetchImpl: async (_, req) => {
    const body = JSON.parse(req.body);
    if (body.text.format.name === 'rencana_kolaborasi') {
      plans.push(JSON.parse(body.input).agents.map((a) => a.key));
      return modelResponse({ ownTask: topic, steps: [{ agent: target, topic, reason: 'Desain', dependsOn: [] }] });
    }
    return modelResponse(original);
  } });
  const { id } = store.projects.save({ ...project, members: ['manager', 'lita'] });
  assert.equal((await run({ projectId: id }, 'manager')).status, 'completed');
  assert.deepEqual(plans[0], ['lita']);
  assert.equal(store.projects.runs(id).length, 2);
  assert.equal(store.projects.list()[0].total, 1);
  target = 'riska';
  assert.equal((await run({ projectId: id }, 'manager')).status, 'failed');
  assert.equal(store.recent('riska').length, 0);
});

test('unduhan Word, Excel, PDF dan PNG untuk laporan tersimpan, termasuk karakter XML dan rumus literal', async (t) => {
  const { api, run } = await setup(t);
  const data = await run();
  const file = async (ext) => {
    const res = await api('runs/' + data.id + '/files/' + ext);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-disposition').endsWith('.' + ext + '"'));
    return Buffer.from(await res.arrayBuffer());
  };
  const xml = strFromU8(unzipSync(await file('docx'))['word/document.xml']);
  assert.match(xml, /Kampus &amp; kota/);
  assert.match(xml, /Minta persetujuan/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file('xlsx'));
  assert.equal(workbook.getWorksheet('Hasil').getCell('C2').value, '=SUM(1,2)');
  assert.equal(workbook.getWorksheet('Ringkasan').getCell('B2').value, original.ringkasan);
  const pdf = await file('pdf');
  assert.match(pdf.toString('latin1'), /^%PDF-[\s\S]*%%EOF\s*$/);
  const png = await loadImage(await file('png'));
  assert.deepEqual([png.width, png.height], [1080, 1350]);
  for (const route of ['runs/bad/files/docx', 'runs/' + data.id + '/files/exe', 'runs/' + data.id + '/files/illustration'])
    assert.equal((await api(route)).status, 404);
});

test('satu putaran revisi mempertahankan versi awal dan menghitung token untuk tim', async (t) => {
  const calls = [];
  const { run } = await setup(t, { fetchImpl: async (_, req) => {
    const body = JSON.parse(req.body);
    const name = body.text.format.name;
    calls.push(name);
    if (name === 'rencana_kolaborasi') return modelResponse({ ownTask: topic, steps: [
      { agent: 'lita', topic, reason: 'Desain', dependsOn: [] },
    ] });
    if (name === 'laporan_kolaborasi') return modelResponse(original);
    return modelResponse({ laporan: revised, catatan: ['Memperjelas sasaran'] });
  } });
  const data = await run({ autoRevise: true }, 'manager');
  assert.deepEqual(calls, ['rencana_kolaborasi', 'laporan_kolaborasi', 'revisi_laporan']);
  assert.equal(data.report.ringkasan, revised.ringkasan);
  assert.equal(data.report.jenis, 'kolaborasi');
  assert.equal(data.report.revisi.awal.ringkasan, original.ringkasan);
  assert.equal(data.team.usageTotal.inputTokens, 17);
  assert.equal(data.usage.inputTokens, 16);
});

test('revisi yang mengarang sumber atau gagal tidak menghilangkan laporan', async (t) => {
  let count = 0;
  const { run } = await setup(t, { fetchImpl: async () => {
    if (count++) throw new Error('Gagal');
    return modelResponse({ catatan: ['Ubah'], laporan: { ...revised, temuan: [{ uraian: 'Fakta', jenisBukti: 'fakta', sumber: [9] }] } });
  } });
  for (let i = 0; i < 2; i++) {
    const data = await run({ autoRevise: true });
    assert.equal(data.report.revisi.status, 'gagal');
    assert.equal(data.report.ringkasan, original.ringkasan);
    assert.equal(data.status, 'completed');
  }
});

test('ilustrasi memakai kunci khusus dan memvalidasi PNG, kegagalan tidak menghapus hasil', async (t) => {
  assert.equal(imageConfig({ IMAGE_BASE_URL: 'http://remote.example', IMAGE_API_KEY: 'a', IMAGE_MODEL: 'b' }), null);
  const images = imageConfig({ IMAGE_BASE_URL: 'https://images.example/v1', IMAGE_API_KEY: 'secret-image', IMAGE_MODEL: 'model-image' });
  const canvas = createCanvas(16, 12);
  const requests = [];
  images.fetchImpl = async (url, req) => {
    requests.push({ url, key: req.headers.Authorization, body: JSON.parse(req.body) });
    return Response.json({ data: [requests.length === 1 ? { b64_json: canvas.toBuffer('image/png').toString('base64') } : { url: 'http://localhost/' }] });
  };
  const { api, run } = await setup(t, { images });
  await run();
  assert.equal(requests.length, 0);
  const data = await run({ image: true, apiKey: 'malicious' });
  assert.equal(data.report.ilustrasi, 'tersedia');
  assert.equal(requests[0].url, 'https://images.example/v1/images/generations');
  assert.equal(requests[0].key, 'Bearer secret-image');
  assert.equal(requests[0].body.model, 'model-image');
  const bytes = await (await api('runs/' + data.id + '/files/illustration')).arrayBuffer();
  assert.equal((await loadImage(Buffer.from(bytes))).width, 16);
  assert.equal((await run({ image: true })).report.ilustrasi, 'gagal');
  assert.ok(!(await (await api('office')).text()).includes('secret-image'));
});

const job = { agent: 'lita', topic, days: [1], time: '00:00' };
test('jadwal WIB melintasi tengah malam, hanya sekali, bisa dijeda, diedit, dan dihapus', async (t) => {
  const { api, store, tick } = await setup(t);
  const response = await api('schedules', 'POST', { ...job, apiKey: 'secret', providerMode: 'global', autoRevise: true });
  assert.equal(response.status, 201);
  const [saved] = (await response.json()).schedules;
  assert.ok(!JSON.stringify(saved).includes('secret'));
  const route = 'schedules/' + saved.id;
  await tick('2026-12-20T17:00:02Z');
  await tick('2026-12-20T17:00:55Z');
  const [first] = store.recent();
  assert.equal(store.recent().length, 1);
  assert.equal(first.options.scheduleId, saved.id);
  assert.equal(first.options.autoRevise, true);
  assert.equal(store.schedules.list()[0].lastRunId, first.id);
  await api(route, 'PATCH', { enabled: false });
  await tick('2026-12-27T17:00:00Z');
  assert.equal(store.recent().length, 1);
  await api(route, 'PUT', { ...job, time: '00:15', topic: 'Instruksi baru untuk Lita' });
  assert.equal(store.schedules.list()[0].enabled, false);
  await api(route, 'PATCH', { enabled: true });
  await tick('2026-12-27T17:15:01Z');
  assert.equal(store.recent().length, 2);
  assert.equal(store.recent()[0].topic, 'Instruksi baru untuk Lita');
  await tick('2027-01-03T17:16:00Z');
  assert.equal(store.recent().length, 2);
  assert.equal((await api(route, 'DELETE')).status, 200);
  assert.equal(store.schedules.list().length, 0);
});

test('jadwal menolak input buruk, perubahan memori, dan agen yang sibuk', async (t) => {
  const { api, store, tick } = await setup(t);
  for (const patch of [{ days: [] }, { days: [8] }, { time: '24:00' }, { image: 'ya' }, { autoRevise: 1 }])
    assert.equal((await api('schedules', 'POST', { ...job, ...patch })).status, 400);
  assert.equal((await api('schedules', 'POST', { ...job, agent: ['lita'] })).status, 404);
  assert.equal((await api('schedules', 'POST', job, 'https://other.example')).status, 403);
  assert.equal((await api('schedules', 'POST', { ...job, image: true })).status, 503);
  store.saveMemory('Awal', 0);
  await api('schedules', 'POST', { ...job, memoryVersion: 1 });
  store.saveMemory('Baru', 1);
  await api('schedules', 'POST', job);
  store.create({ agent: 'lita', topic, business: '' });
  await tick('2026-12-20T17:00:00Z');
  const [stale, busy] = store.schedules.list();
  assert.match(stale.lastError, /Memori/);
  assert.match(busy.lastError, /masih menjalankan/);
  assert.equal(busy.lastRunId, null);
  assert.equal(store.recent().length, 1);
});

test('jadwal tersimpan dan tidak dijalankan ulang saat restart pada menit yang sama', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kantor-jadwal-'));
  const file = path.join(dir, 'test.sqlite');
  let store = openStore(file);
  let calls = 0;
  const dispatch = () => { calls++; return { run: { id: 'fixture' } }; };
  try {
    store.schedules.save(job, job.time, job.days, new Date('2026-12-20T16:59:00Z'));
    store.schedules.tick(new Date('2026-12-20T17:00:00Z'), dispatch);
    store.close(); store = openStore(file);
    store.schedules.tick(new Date('2026-12-20T17:00:40Z'), dispatch);
    assert.equal(calls, 1);
    assert.equal(store.schedules.list()[0].lastRunId, 'fixture');
  } finally {
    store.close();
    for (const name of readdirSync(dir)) unlinkSync(path.join(dir, name));
    rmdirSync(dir);
  }
});
