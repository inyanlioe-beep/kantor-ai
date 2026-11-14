// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectEvidence, safeSourceUrl, RESEARCH_LIMITS } from '../server/evidence.mjs';
import { research } from '../server/research.mjs';
import { AGENT_PROFILES } from '../server/agents.mjs';
import { openStore } from '../server/store.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
const task = { agent: 'gilang', topic: 'Cari tiga acara kampus Bandung dalam tiga bulan terakhir.', business: 'Sumber kampus resmi; kebutuhan vendor dibedakan dari keberadaan acara.' };
const plan = {
  queries: ['seminar kampus Bandung 2026', 'workshop kampus Bandung 2026'], domains: ['kampus.ac.id'],
  dateKind: 'event', afterDate: '2026-08-14', beforeDate: '2026-11-14', goal: 'Tiga acara, tanggal pelaksanaan, dan penyelenggara resmi.',
};
const options = { apiKey: 'model-fixture-key', tinyfishApiKey: 'search-fixture-key', searchProvider: 'tinyfish' };
const source = (id) => ({ title: `Acara ${id}`, url: `https://kampus.ac.id/${id}`, snippet: `Cuplikan acara kampus ${id}.` });
const page = (url) => ({ url, text: `Pengumuman acara resmi ${url}. Pelaksanaan seminar pada 20 September 2026 oleh panitia kampus. `.repeat(3), published_date: '2026-08-01' });

test('riset mencari ulang setelah sumber awal tidak cocok, membaca sumber baru, dan mempertahankan rentang acara', async () => {
  const requests = [], updates = [];
  let searches = 0, audits = 0;
  const model = { json: async (name, _, input) => {
    if (name === 'rencana_riset') return structuredClone(plan);
    assert.equal(name, 'audit_bukti'); audits++;
    assert.equal(input.plan.afterDate, '2026-08-14');
    if (audits === 1) {
      assert.ok(input.sources.every((s) => s.url.includes('kampus.ac.id')));
      return { cukup: false, sumberLayak: [], kekurangan: ['Sumber awal hanya acara lama.'], lanjutan: ['kampus seminar September 2026', 'kampus workshop Oktober 2026'] };
    }
    assert.ok(input.sources.some((s) => s.text.includes('20 September 2026')));
    return { cukup: true, sumberLayak: [1, 2, 3], kekurangan: [], lanjutan: [] };
  } };
  const result = await collectEvidence(task, { ...options, onProgress: (v) => updates.push(v), fetchImpl: async (url, request) => {
    requests.push({ url, request });
    if (new URL(url).hostname === 'api.search.tinyfish.ai') {
      searches++;
      const query = new URL(url);
      assert.equal(query.searchParams.get('include_domains'), 'kampus.ac.id');
      // Tanggal acara tidak dipakai sebagai filter tanggal publikasi: pengumuman bisa diterbitkan sebelum periode acara.
      assert.equal(query.searchParams.has('after_date'), false);
      return response({ results: searches <= 2
        ? [{ ...source('lama'), snippet: 'Acara tahun 2023' }, { title: 'Iklan vendor', url: 'https://vendor.example/jasa', snippet: 'Jasa dokumentasi' }]
        : [source('baru-1'), source('baru-2'), source('baru-3')] });
    }
    const body = JSON.parse(request.body);
    assert.ok(body.urls.length <= 4);
    return response({ results: body.urls.map(page), errors: [] });
  } }, AGENT_PROFILES.gilang, model, '14 November 2026');
  assert.equal(searches, 4); assert.equal(audits, 2);
  assert.equal(result.sources.length, 3);
  assert.ok(result.sources.every((s) => s.url.includes('/baru-') && s.bahan === 'halaman'));
  assert.equal(result.coverage.status, 'cukup');
  assert.ok(result.trace.pagesAttempted <= RESEARCH_LIMITS.pages);
  assert.ok(updates.some((v) => v.label.includes('Membaca halaman')));
  assert.ok(!JSON.stringify(result).includes('search-fixture-key'));
});

test('tanggal publikasi diteruskan ke provider hanya ketika itu yang diminta', async () => {
  const model = { json: async (name) => name === 'rencana_riset' ? { ...plan, dateKind: 'publication' }
    : { cukup: true, sumberLayak: [0], kekurangan: [], lanjutan: [] } };
  await collectEvidence(task, { ...options, fetchImpl: async (url, request) => {
    if (request.method === 'GET') {
      assert.equal(new URL(url).searchParams.get('after_date'), '2026-08-14');
      assert.equal(new URL(url).searchParams.get('before_date'), '2026-11-14');
      return response({ results: [source('acara')] });
    }
    return response({ results: JSON.parse(request.body).urls.map(page) });
  } }, AGENT_PROFILES.gilang, model, '14 November 2026');
});

test('halaman gagal dibaca tetap ditandai cuplikan dan kecukupan tidak boleh dinyatakan cukup', async () => {
  const model = { json: async (name) => name === 'rencana_riset' ? structuredClone(plan)
    : { cukup: true, sumberLayak: [0], kekurangan: [], lanjutan: [] } };
  const result = await collectEvidence(task, { ...options, fetchImpl: async (url, request) => request.method === 'GET'
    ? response({ results: [source('acara')] }) : response({ errors: [{ url: source('acara').url, error: 'timeout' }], results: [] }) },
  AGENT_PROFILES.gilang, model, '14 November 2026');
  assert.equal(result.coverage.status, 'terbatas');
  assert.equal(result.sources[0].bahan, 'cuplikan');
  assert.equal(result.trace.pagesRead, 0);
  assert.ok(result.coverage.kekurangan.length > 0);
});

test('URL duplikat, tautan lokal, domain di luar cakupan dan redirect keluar domain tidak dipakai sebagai halaman', async () => {
  for (const url of ['http://localhost/x', 'http://127.0.0.1/x', 'http://[::1]/x', 'https://user:key@kampus.ac.id/x', 'javascript:alert(1)', 'http://internal/x']) assert.equal(safeSourceUrl(url), null);
  assert.equal(safeSourceUrl('https://kampus.ac.id/event?utm_source=search#agenda'), 'https://kampus.ac.id/event');
  const model = { json: async (name) => name === 'rencana_riset' ? structuredClone(plan)
    : { cukup: false, sumberLayak: [0], kekurangan: ['Halaman belum terverifikasi.'], lanjutan: [] } };
  let pages = 0;
  const result = await collectEvidence(task, { ...options, fetchImpl: async (_, request) => {
    if (request.method === 'GET') return response({ results: [source('event'), { ...source('event'), url: source('event').url + '#tanggal' },
      { ...source('lain'), url: 'https://kampus.ac.id.vendor.example/x' }, { ...source('lokal'), url: 'http://localhost/x' }] });
    pages += JSON.parse(request.body).urls.length;
    return response({ results: [{ ...page(source('event').url), final_url: 'https://vendor.example/iklan' }] });
  } }, AGENT_PROFILES.gilang, model, '14 November 2026');
  assert.equal(pages, 1); assert.equal(result.trace.pagesRead, 0);
  assert.equal(result.sources.length, 1); assert.equal(result.sources[0].bahan, 'cuplikan');
});

test('pencarian dan pembacaan berhenti pada batas walau audit terus meminta bahan', async () => {
  let searches = 0, pages = 0;
  const model = { json: async (name) => name === 'rencana_riset' ? structuredClone(plan)
    : { cukup: false, sumberLayak: [], kekurangan: ['Bukti belum memenuhi cakupan.'], lanjutan: ['pencarian lanjutan satu', 'pencarian lanjutan dua'] } };
  const result = await collectEvidence(task, { ...options, fetchImpl: async (_, request) => {
    if (request.method === 'GET') { searches++; return response({ results: Array.from({ length: 20 }, (_, i) => source(`${searches}-${i}`)) }); }
    const urls = JSON.parse(request.body).urls; pages += urls.length;
    return response({ results: urls.map(page) });
  } }, AGENT_PROFILES.gilang, model, '14 November 2026');
  assert.equal(searches, 4); assert.equal(pages, 6);
  assert.equal(result.coverage.status, 'terbatas'); assert.deepEqual(result.sources, []);
});

test('indeks bukti rekaan, rencana rusak dan pembatalan menghentikan tugas', async () => {
  await assert.rejects(collectEvidence(task, options, AGENT_PROFILES.gilang, { json: async () => ({ ...plan, domains: ['https://salah.example'] }) }, '14 November 2026'), /Rencana pencarian/);
  await assert.rejects(collectEvidence(task, options, AGENT_PROFILES.gilang, { json: async () => ({ ...plan, queries: ['Kueri sama', 'kueri sama'] }) }, '14 November 2026'), /Rencana pencarian/);
  const model = { json: async (name) => name === 'rencana_riset' ? structuredClone(plan)
    : { cukup: true, sumberLayak: [999], kekurangan: [], lanjutan: [] } };
  await assert.rejects(collectEvidence(task, { ...options, fetchImpl: async (_, request) => request.method === 'GET'
    ? response({ results: [source('a')] }) : response({ results: JSON.parse(request.body).urls.map(page) }) }, AGENT_PROFILES.gilang, model, '14 November 2026'), /Pemeriksaan bukti/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(collectEvidence(task, { ...options, signal: controller.signal, fetchImpl: async () => { throw controller.signal.reason; } },
    AGENT_PROFILES.gilang, { json: async () => structuredClone(plan) }, '14 November 2026'), /abort/i);
});

test('tanpa bukti relevan: laporan terbatas tersimpan tanpa mengarang temuan dan tanpa panggilan laporan tambahan', async () => {
  const names = [];
  const result = await research(task, { ...options, fetchImpl: async (url, request) => {
    if (request.method === 'GET') return response({ results: [] });
    const body = JSON.parse(request.body); const name = body.text.format.name; names.push(name);
    const value = name === 'rencana_riset' ? plan : { cukup: false, sumberLayak: [], kekurangan: ['Tidak ada pengumuman acara yang sesuai.'], lanjutan: [] };
    return response({ status: 'completed', usage: { input_tokens: 10, output_tokens: 5 }, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] });
  } });
  assert.deepEqual(names, ['rencana_riset', 'audit_bukti']);
  assert.equal(result.report.kecukupan.status, 'terbatas');
  assert.deepEqual(result.report.temuan, []); assert.deepEqual(result.report.sumber, []);
  assert.equal(result.report.riset.searches.length, 2);
  assert.deepEqual(result.usage, { inputTokens: 20, outputTokens: 10 });
});

test('migrasi progress mempertahankan laporan lama dan menyimpan tahap hanya pada tugas aktif', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kantor-migration-'));
  const file = path.join(dir, 'old.sqlite');
  let store;
  try {
    const old = new DatabaseSync(file);
    old.exec('CREATE TABLE runs (id TEXT PRIMARY KEY, agent TEXT NOT NULL, topic TEXT NOT NULL, business TEXT NOT NULL, status TEXT NOT NULL, createdAt TEXT NOT NULL, startedAt TEXT, finishedAt TEXT, report TEXT, error TEXT, usage TEXT)');
    old.prepare("INSERT INTO runs (id,agent,topic,business,status,createdAt,report) VALUES ('old','gilang','lama','','completed','2026-11-14',?)").run(JSON.stringify({ ringkasan: 'Laporan lama' })); old.close();
    store = openStore(file);
    assert.equal(store.snapshot().report.ringkasan, 'Laporan lama');
    const { run } = store.create({ ...task, agent: 'gilang' }); store.start(run.id);
    store.setProgress(run.id, { label: 'Membaca halaman…', searches: 2, pages: 4 });
    assert.equal(store.get(run.id).progress.pages, 4);
    store.complete(run.id, { ringkasan: 'Baru' }, {});
    store.setProgress(run.id, { label: 'Tidak boleh berubah' });
    assert.equal(store.get(run.id).progress.label, 'Membaca halaman…');
  } finally {
    store?.close(); for (const f of readdirSync(dir)) rmSync(path.join(dir, f)); rmdirSync(dir);
  }
});
