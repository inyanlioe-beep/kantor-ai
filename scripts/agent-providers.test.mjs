// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { openStore } from '../server/store.mjs';
import { createApp } from '../server/app.mjs';
import { readAgentProviderConfigs, createAgentProviderResolver } from '../server/agent-providers.mjs';
import { AGENT_KEYS } from '../server/agents.mjs';

const report = { ringkasan: 'Hasil fixture untuk pengujian routing AI.',
  temuan: [{ uraian: 'Draf fixture untuk ditinjau.', sumber: [], jenisBukti: 'draf' }], rekomendasi: [], menunggu: [], mendesak: [] };
const teamPlan = { ownTask: 'Susun konsep fixture sebagai pemimpin', steps: [
  { agent: 'lita', topic: 'Susun brief poster berdasarkan konsep', reason: 'Sesuai peran Lita', dependsOn: [] },
  { agent: 'riska', topic: 'Susun undangan berdasarkan brief poster', reason: 'Sesuai peran Riska', dependsOn: [0] },
] };
const globalOptions = { apiKey: 'global-fixture-secret', baseUrl: 'https://global.fixture.example/v1', model: 'global-model', searchProvider: 'tinyfish', tinyfishApiKey: 'search-fixture-secret' };
const custom = { mode: 'custom', baseUrl: 'https://custom.fixture.example/api/v1', apiKey: 'custom-fixture-secret', model: 'custom-model', apiFormat: 'chat-completions', jsonMode: 'json_object' };

test('membaca konfigurasi tiap agen; global default dan field kosong opsional mengikuti global', () => {
  const settings = readAgentProviderConfigs({ AGENT_GILANG_AI_MODE: ' custom ', AGENT_GILANG_OPENAI_BASE_URL: ' https://custom.fixture.example/v1 ', AGENT_GILANG_OPENAI_API_KEY: ' agent-secret ' });
  assert.deepEqual(Object.keys(settings), AGENT_KEYS);
  const resolve = createAgentProviderResolver(globalOptions, settings);
  const gilang = resolve('gilang');
  assert.equal(gilang.mode, 'custom'); assert.equal(gilang.error, null);
  assert.equal(gilang.config.apiKey, 'agent-secret'); assert.equal(gilang.config.model, 'global-model');
  assert.equal(gilang.config.searchProvider, 'tinyfish'); assert.equal(gilang.config.tinyfishApiKey, 'search-fixture-secret');
  assert.equal(resolve('lita').mode, 'global'); assert.equal(resolve('lita').config.apiKey, 'global-fixture-secret');
});

test('pemilihan Global mengabaikan seluruh field custom; custom tidak mewarisi endpoint atau key global', () => {
  for (const settings of [{ ...custom, baseUrl: '' }, { ...custom, apiKey: '' }, { mode: 'custom' }]) {
    const resolve = createAgentProviderResolver(globalOptions, { lita: settings });
    assert.match(resolve('lita').error, /AGENT_LITA_OPENAI_(BASE_URL|API_KEY)/);
    const global = resolve('lita', 'global');
    assert.equal(global.error, null); assert.equal(global.config.baseUrl, globalOptions.baseUrl); assert.equal(global.config.apiKey, globalOptions.apiKey);
  }
});

test('kesalahan konfigurasi custom menyebut variabel agen tanpa membocorkan URL atau key', () => {
  for (const patch of [{ baseUrl: 'https://user:secret@custom.fixture.example/v1' }, { baseUrl: 'http://custom.fixture.example/v1' },
    { baseUrl: 'https://custom.fixture.example/v1/responses' }, { apiFormat: 'wrong' }, { jsonMode: 'wrong' }]) {
    const resolved = createAgentProviderResolver(globalOptions, { lita: { ...custom, ...patch } })('lita');
    assert.ok(resolved.error); assert.ok(!resolved.error.includes('custom.fixture.example')); assert.ok(!resolved.error.includes('fixture-secret'));
    if (patch.apiFormat) assert.match(resolved.error, /AGENT_LITA_AI_API_FORMAT/);
    if (patch.jsonMode) assert.match(resolved.error, /AGENT_LITA_AI_JSON_MODE/);
  }
  assert.match(createAgentProviderResolver(globalOptions, { lita: { ...custom, mode: 'typo' } })('lita').error, /AGENT_LITA_AI_MODE/);
});

async function start(t, { agentProviders = {}, ...overrides } = {}) {
  const received = [];
  const provider = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); received.push({ url: req.url, key: req.headers.authorization, body });
    const isChat = req.url.endsWith('/chat/completions');
    const stage = body.text?.format?.name ?? body.response_format?.json_schema?.name ??
      (body.messages?.[0]?.content.includes('Kamu memimpin pekerjaan pengguna') ? 'rencana_kolaborasi' : undefined);
    const value = stage === 'rencana_kolaborasi' ? teamPlan : report;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(isChat
      ? { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }
      : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }], usage: { input_tokens: 10, output_tokens: 5 } }));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => provider.close(resolve)));
  const providerBase = `http://127.0.0.1:${provider.address().port}`;
  const settings = Object.fromEntries(Object.entries(agentProviders).map(([agent, value]) => [agent, { ...value,
    ...(value.baseUrl ? { baseUrl: `${providerBase}/${agent}/v1` } : {}),
  }]));
  const store = openStore(':memory:');
  const app = createApp({ store, ...globalOptions, baseUrl: `${providerBase}/global/v1`, agentProviders: settings, ...overrides });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.stop());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (url) => (await fetch(`${base}${url}`)).json();
  const post = (agent, body = {}) => fetch(`${base}/api/agents/${agent}/runs`, {
    method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: 'Susun draf bahan fixture untuk ditinjau', ...body }),
  });
  return { get, post, received, store };
}
async function finish(get, response) {
  assert.equal(response.status, 202);
  const { run } = await response.json();
  for (let i = 0; i < 150; i++) {
    const data = await get(`/api/runs/${run.id}`);
    if (['completed', 'failed'].includes(data.run.status)) { assert.equal(data.run.status, 'completed', data.run.error); return data; }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('Tugas tidak selesai.');
}

test('manager mengirim memori pilihan ke perencana, spesialis dan penyusun laporan lewat HTTP', async (t) => {
  const { get, post, received, store } = await start(t, { agentProviders: { manager: custom } });
  const text = 'Gunakan warna nila untuk materi kampus';
  const memory = store.saveMemory(text, 0);
  const data = await finish(get, await post('manager', { memoryVersion: memory.version }));
  assert.equal(data.run.team.status, 'completed');
  assert.equal(data.children.length, 2);
  assert.deepEqual(received.map((r) => r.url.split('/')[1]), ['manager', 'manager', 'global', 'global', 'manager']);
  assert.ok(received.every((r) => JSON.stringify(r.body).includes(text)));
  await finish(get, await post('lita'));
  assert.ok(!JSON.stringify(received.at(-1).body).includes(text));
});

test('HTTP nyata: custom dan global bersamaan memakai pasangan endpoint/key/model/format yang tepat', async (t) => {
  const { get, post, received } = await start(t, { agentProviders: { lita: custom } });
  const responses = await Promise.all([post('lita'), post('riska')]);
  const [lita, riska] = await Promise.all(responses.map((response) => finish(get, response)));
  assert.equal(lita.run.providerMode, 'custom'); assert.equal(lita.run.providerModel, 'custom-model');
  assert.equal(riska.run.providerMode, 'global'); assert.equal(riska.run.providerModel, 'global-model');
  const customCall = received.find((r) => r.url.startsWith('/lita/'));
  const globalCall = received.find((r) => r.url.startsWith('/global/'));
  assert.equal(received.length, 2);
  assert.equal(customCall.url, '/lita/v1/chat/completions'); assert.equal(customCall.key, 'Bearer custom-fixture-secret');
  assert.equal(customCall.body.model, 'custom-model'); assert.equal(customCall.body.response_format.type, 'json_object');
  assert.equal(globalCall.url, '/global/v1/responses'); assert.equal(globalCall.key, 'Bearer global-fixture-secret');
  assert.equal(globalCall.body.model, 'global-model');
  const publicData = JSON.stringify([await get('/api/office'), await get('/api/runs'), lita, riska]);
  for (const forbidden of ['global-fixture-secret', 'custom-fixture-secret', 'search-fixture-secret', '127.0.0.1:']) assert.ok(!publicData.includes(forbidden));
});

test('form dapat mengganti global/custom per tugas tanpa mengubah default agen atau menerima key browser', async (t) => {
  const { get, post, received } = await start(t, { agentProviders: { lita: { ...custom, mode: 'global' } } });
  const selected = await finish(get, await post('lita', { providerMode: 'custom', apiKey: 'injected', baseUrl: 'https://injected.example/v1', model: 'injected', providerModel: 'injected' }));
  assert.equal(selected.run.providerModel, 'custom-model');
  assert.equal(received[0].key, 'Bearer custom-fixture-secret'); assert.equal(received[0].url, '/lita/v1/chat/completions');
  assert.equal((await get('/api/office')).agents.lita.ai.defaultMode, 'global');
  const global = await finish(get, await post('lita', { providerMode: 'global' }));
  assert.equal(global.run.providerMode, 'global'); assert.equal(received[1].key, 'Bearer global-fixture-secret');
});

test('custom lengkap tetap bekerja ketika key global kosong, sedangkan global ditolak', async (t) => {
  const { get, post, received } = await start(t, { apiKey: '', agentProviders: { lita: custom } });
  const office = await get('/api/office');
  assert.equal(office.configured, false); assert.equal(office.agents.lita.configured, true);
  assert.equal(office.agents.lita.ai.options.global.configured, false);
  await finish(get, await post('lita'));
  assert.equal((await post('lita', { providerMode: 'global' })).status, 503);
  assert.equal(received.length, 1);
});

test('custom tidak lengkap dan mode ilegal ditolak sebelum task atau request model dibuat', async (t) => {
  const { get, post, received } = await start(t, { agentProviders: { lita: { ...custom, apiKey: '' } } });
  const rejected = await post('lita', { providerMode: 'custom' });
  assert.equal(rejected.status, 503); assert.match((await rejected.json()).error, /AGENT_LITA_OPENAI_API_KEY/);
  for (const providerMode of ['other', null, 1, {}, ['global']]) assert.equal((await post('lita', { providerMode })).status, 400);
  assert.equal((await get('/api/runs')).runs.length, 0); assert.equal(received.length, 0);
  await finish(get, await post('lita', { providerMode: 'global' }));
});

test('kolaborasi: perencanaan/sintesis memakai pemimpin, setiap anak memakai default agen masing-masing', async (t) => {
  const { get, post, received } = await start(t, { agentProviders: { lita: custom, riska: { ...custom, mode: 'global' } } });
  const done = await finish(get, await post('esok', { collaborate: true }));
  assert.equal(done.run.team.status, 'completed');
  assert.deepEqual(done.children.map((child) => [child.agent, child.providerMode]), [['lita', 'custom'], ['riska', 'global']]);
  assert.equal(received.filter((r) => r.url === '/global/v1/responses').length, 4);
  assert.equal(received.filter((r) => r.url === '/lita/v1/chat/completions').length, 1);
  for (const req of received) assert.equal(req.key, req.url.startsWith('/lita/') ? 'Bearer custom-fixture-secret' : 'Bearer global-fixture-secret');
});

test('subtugas custom belum lengkap ditandai terhalang; tidak beralih diam-diam ke global', async (t) => {
  const { get, post, received } = await start(t, { agentProviders: { lita: { ...custom, apiKey: '' } } });
  const done = await finish(get, await post('esok', { collaborate: true }));
  assert.equal(done.run.team.status, 'partial');
  assert.deepEqual(done.run.team.steps.map((s) => s.status), ['blocked', 'blocked']);
  assert.equal(done.children.length, 0); assert.equal(received.length, 3);
  assert.match(done.run.team.steps[0].error, /AGENT_LITA_OPENAI_API_KEY/);
});

test('pemimpin custom tidak menimpa pilihan global default anak, termasuk perencanaan dan sintesis Chat Completions', async (t) => {
  const { get, post, received } = await start(t, { agentProviders: { esok: { ...custom, mode: 'global', apiKey: 'leader-fixture-secret' } } });
  const done = await finish(get, await post('esok', { collaborate: true, providerMode: 'custom' }));
  assert.equal(done.run.providerMode, 'custom');
  assert.deepEqual(done.children.map((child) => child.providerMode), ['global', 'global']);
  assert.equal(received.filter((r) => r.url === '/esok/v1/chat/completions').length, 3);
  assert.equal(received.filter((r) => r.url === '/global/v1/responses').length, 2);
  for (const req of received) assert.equal(req.key, req.url.startsWith('/esok/') ? 'Bearer leader-fixture-secret' : 'Bearer global-fixture-secret');
});
