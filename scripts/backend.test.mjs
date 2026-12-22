// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, request } from 'node:http';
import { openStore } from '../server/store.mjs';
import { createApp } from '../server/app.mjs';
import { collectSources, research } from '../server/research.mjs';
import { readProviderConfig, normalizeProviderConfig, providerConfigError, providerEndpoint } from '../server/provider.mjs';
import { AGENT_KEYS, AGENT_PROFILES } from '../server/agents.mjs';

// Fixture eksplisit untuk tes saja. Runtime aplikasi selalu memakai API sungguhan.
const report = {
  ringkasan: 'Fixture tes: hasil riset pasar.',
  temuan: [{ uraian: 'Fixture tes: temuan yang merujuk sumber.', sumber: [0] }],
  rekomendasi: ['Tinjau sumber sebelum mengambil keputusan.'], menunggu: ['Pilih fokus riset lanjutan'], mendesak: [],
};
const searchResponse = {
  status: 'completed', usage: { input_tokens: 20, output_tokens: 10 },
  output: [
    { type: 'web_search_call', status: 'completed' },
    { type: 'message', content: [{ type: 'output_text', text: 'Fixture riset bersumber.', annotations: [
      { type: 'url_citation', title: 'Dokumentasi sumber fixture', url: 'https://example.com/riset' },
    ] }] },
  ],
};
const formattedResponse = {
  status: 'completed', usage: { input_tokens: 10, output_tokens: 30 },
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(report) }] }],
};
const task = { topic: 'Tren permintaan layanan acara di Indonesia', business: 'EO kampus' };
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fixtureResearch = () => {
  let call = 0;
  return (run, options) => research(run, { ...options, fetchImpl: async () => jsonResponse(call++ % 2 === 0 ? searchResponse : formattedResponse) });
};
async function start(t, options = {}) {
  const store = openStore(':memory:');
  const app = createApp({ store, apiKey: 'fixture-key', model: 'fixture-model', researchImpl: fixtureResearch(), ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.stop());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (url) => (await fetch(`${base}${url}`)).json();
  const post = (body = task, headers = {}) => fetch(`${base}/api/agents/gilang/runs`, {
    method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { app, store, base, get, post };
}
async function finished(get, id) {
  for (let i = 0; i < 100; i++) {
    const { run } = await get(`/api/runs/${id}`);
    if (['completed', 'failed'].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('Tugas tidak mencapai status akhir.');
}

test('POST → riset bersumber → laporan + penggunaan token muncul di office dan riwayat', async (t) => {
  const { get, post } = await start(t);
  const response = await post();
  assert.equal(response.status, 202);
  const { run } = await response.json();
  const done = await finished(get, run.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.report.sumber[0].url, 'https://example.com/riset');
  assert.deepEqual(done.usage, { inputTokens: 30, outputTokens: 40 });
  const office = await get('/api/office');
  assert.equal(office.agents.gilang.reportRunId, run.id);
  assert.equal(office.agents.gilang.report.ringkasan, report.ringkasan);
  assert.equal((await get('/api/runs')).runs[0].id, run.id);
});

test('tugas ganda ditolak saat worker masih bekerja', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { post, get } = await start(t, { researchImpl: async () => {
    await gate;
    return { report, usage: {} };
  } });
  t.after(() => release());
  const first = await (await post()).json();
  const second = await post();
  assert.equal(second.status, 409);
  assert.equal((await second.json()).run.id, first.run.id);
  release();
  assert.equal((await finished(get, first.run.id)).status, 'completed');
});

test('tanpa API key: konfigurasi terbaca, tugas ditolak dan tidak dibuat', async (t) => {
  const { get, post } = await start(t, { apiKey: '' });
  assert.equal((await get('/api/office')).configured, false);
  assert.equal((await post()).status, 503);
  assert.deepEqual((await get('/api/runs')).runs, []);
});

test('input tidak valid, body berlebih, origin asing, host asing, dan tugas tidak ditemukan', async (t) => {
  const { post, base, get } = await start(t);
  assert.equal((await post({ topic: 'pendek' })).status, 400);
  assert.equal((await post(task, { Origin: 'https://situs-asing.example' })).status, 403);
  const foreignHostStatus = await new Promise((resolve, reject) => {
    const req = request(`${base}/api/office`, { headers: { Host: 'situs-asing.example' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.end();
  });
  assert.equal(foreignHostStatus, 403);
  assert.equal((await post(task, { Origin: '', 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await post({ topic: 'x'.repeat(13000) })).status, 413);
  assert.equal((await fetch(`${base}/api/runs/tidak-ada`)).status, 404);
  assert.deepEqual((await get('/api/runs')).runs, []);
});

test('API gagal tidak menghapus laporan sebelumnya dan tidak membocorkan body provider', async (t) => {
  let fail = false;
  const success = fixtureResearch();
  const { post, get } = await start(t, { researchImpl: (run, options) => fail
    ? research(run, { ...options, fetchImpl: async () => jsonResponse({ error: 'rahasia-fixture-key' }, 401) })
    : success(run, options) });
  const first = (await (await post()).json()).run;
  await finished(get, first.id);
  fail = true;
  const second = (await (await post()).json()).run;
  const failed = await finished(get, second.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /API key tidak valid/);
  assert.ok(!JSON.stringify(failed).includes('rahasia-fixture-key'));
  assert.equal((await get('/api/office')).agents.gilang.reportRunId, first.id);
});

test('timeout membatalkan worker dan membuka kesempatan menjalankan ulang', async (t) => {
  const { post, get } = await start(t, { timeoutMs: 25, researchImpl: (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
  }) });
  const first = (await (await post()).json()).run;
  const failed = await finished(get, first.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /batas waktu/);
  const retry = await post();
  assert.equal(retry.status, 202);
  await finished(get, (await retry.json()).run.id);
});

test('laporan bertahan setelah database dibuka ulang; pekerjaan terputus ditandai gagal', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kantor-db-test-'));
  const filename = path.join(dir, 'test.sqlite');
  let store;
  try {
    store = openStore(filename);
    const done = store.create(task).run;
    store.start(done.id); store.complete(done.id, report, {});
    const interrupted = store.create(task).run;
    store.start(interrupted.id);
    store.close(); store = openStore(filename); store.recover();
    assert.equal(store.get(interrupted.id).status, 'failed');
    assert.equal(store.snapshot().reportRunId, done.id);
    assert.equal(store.snapshot().report.ringkasan, report.ringkasan);
  } finally {
    store?.close();
    for (const file of readdirSync(dir)) rmSync(path.join(dir, file));
    rmdirSync(dir);
  }
});

test('hasil tanpa pencarian, URL berbahaya, sumber rekaan, penolakan dan respons tidak lengkap ditolak', async () => {
  const options = { apiKey: 'fixture-key', model: 'fixture-model', signal: AbortSignal.timeout(2000) };
  const badUrl = structuredClone(searchResponse);
  badUrl.output[1].content[0].annotations[0].url = 'javascript:alert(1)';
  assert.deepEqual(collectSources(badUrl), []);
  await assert.rejects(research(task, { ...options, fetchImpl: async () => jsonResponse(badUrl) }), /kutipan sumber/);
  await assert.rejects(research(task, { ...options, fetchImpl: async () => jsonResponse({
    ...searchResponse, output: searchResponse.output.filter((item) => item.type !== 'web_search_call'),
  }) }), /kutipan sumber/);
  const invalidReport = { ...report, temuan: [{ uraian: 'Sumber rekaan', sumber: [99] }] };
  let call = 0;
  await assert.rejects(research(task, { ...options, fetchImpl: async () => jsonResponse(call++ === 0 ? searchResponse : {
    ...formattedResponse, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(invalidReport) }] }],
  }) }), /tidak valid/);
  await assert.rejects(research(task, { ...options, fetchImpl: async () => jsonResponse({ status: 'incomplete' }) }), /belum lengkap/);
  await assert.rejects(research(task, { ...options, fetchImpl: async () => jsonResponse({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] }) }), /ditolak/);
});

test('BYOK: konfigurasi bawaan kompatibel; URL tidak valid dan kombinasi format keliru ditolak', () => {
  const config = normalizeProviderConfig(readProviderConfig({ OPENAI_API_KEY: 'fixture-key' }));
  assert.equal(providerEndpoint(config.baseUrl, config.apiFormat), 'https://api.openai.com/v1/responses');
  assert.equal(config.searchProvider, 'native');
  assert.equal(providerConfigError(config), null);
  assert.equal(providerEndpoint('https://proxy.example/api/v1///', 'chat-completions'), 'https://proxy.example/api/v1/chat/completions');
  for (const baseUrl of ['bukan-url', 'file:///etc/passwd', 'http://remote.example/v1', 'https://user:secret@example.com/v1',
    'https://example.com/v1?key=secret', 'https://example.com/v1#secret', 'https://example.com/v1/responses', 'https://example.com/v1/chat/completions']) {
    const error = providerConfigError({ ...config, baseUrl });
    assert.ok(error);
    assert.ok(!error.includes('secret'));
  }
  assert.match(providerConfigError({ ...config, apiFormat: 'salah' }), /AI_API_FORMAT/);
  assert.match(providerConfigError({ ...config, jsonMode: 'salah' }), /AI_JSON_MODE/);
  assert.match(providerConfigError({ ...config, searchProvider: 'salah' }), /RESEARCH_SEARCH_PROVIDER/);
  assert.match(providerConfigError({ ...config, apiFormat: 'chat-completions' }), /Pencarian native/);
});

test('BYOK: dua request Responses benar-benar menuju provider HTTP lokal dengan base path custom', async (t) => {
  const received = [];
  const provider = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    received.push({ path: req.url, key: req.headers.authorization, body: JSON.parse(raw) });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(received.length === 1 ? searchResponse : formattedResponse));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => provider.close(resolve)));
  const baseUrl = `http://127.0.0.1:${provider.address().port}/proxy/api/v1/`;
  const result = await research(task, { baseUrl, apiKey: 'custom-fixture-key', model: 'custom-model', signal: AbortSignal.timeout(3000) });
  assert.equal(result.report.ringkasan, report.ringkasan);
  assert.equal(received.length, 2);
  assert.ok(received.every((r) => r.path === '/proxy/api/v1/responses' && r.key === 'Bearer custom-fixture-key' && r.body.model === 'custom-model'));
  assert.equal(received[0].body.tools[0].type, 'web_search');
});

const tavilyResponse = { results: [
  { title: 'Fixture pencarian', url: 'https://example.com/riset', content: 'Fixture cuplikan hasil pencarian web.' },
  { title: 'Duplikat', url: 'https://example.com/riset', content: 'Fixture cuplikan duplikat.' },
  { title: 'URL berbahaya', url: 'javascript:alert(1)', content: 'Tidak boleh masuk laporan.' },
] };
const chatResponse = {
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(report) } }],
  usage: { prompt_tokens: 55, completion_tokens: 66 },
};
const planFixture = { queries: [task.topic, `${task.topic} sumber resmi`], domains: [], afterDate: null, beforeDate: null, dateKind: 'none', goal: 'Temukan bukti relevan dari sumber resmi.' };
function modelStage(body) {
  const instructions = body.instructions ?? body.messages?.[0]?.content ?? '';
  return body.text?.format?.name ?? body.response_format?.json_schema?.name ??
    (instructions.includes('Susun tepat dua kueri') ? 'rencana_riset' : instructions.includes('Nilai apakah sumber') ? 'audit_bukti' : 'laporan_agen');
}
function modelFixture(value, apiFormat) {
  return apiFormat === 'chat-completions'
    ? { ...chatResponse, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }
    : { ...formattedResponse, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] };
}
function externalFixture(apiFormat, overrides = {}) {
  return async (url, options) => {
    const parsed = new URL(url);
    const body = options.body ? JSON.parse(options.body) : null;
    if (parsed.hostname === 'api.search.tinyfish.ai') return jsonResponse(overrides.search ?? { results: [{ title: 'Fixture TinyFish', url: 'https://example.com/riset', snippet: 'Cuplikan TinyFish yang mendukung temuan.' }] });
    if (parsed.hostname === 'api.tavily.com' && parsed.pathname === '/search') return jsonResponse(overrides.search ?? tavilyResponse);
    if (parsed.hostname === 'api.fetch.tinyfish.ai' || parsed.pathname === '/extract') return jsonResponse({ results: body.urls.map((url) => ({ url, text: 'Fixture halaman yang mendukung bukti riset secara terperinci. '.repeat(5), raw_content: 'Fixture halaman yang mendukung bukti riset secara terperinci. '.repeat(5) })) });
    const stage = modelStage(body);
    const value = stage === 'rencana_riset' ? planFixture : stage === 'audit_bukti'
      ? JSON.parse(body.input ?? body.messages[1].content).sources.length
        ? { cukup: true, sumberLayak: [0], kekurangan: [], lanjutan: [] }
        : { cukup: false, sumberLayak: [], kekurangan: ['Belum ada sumber relevan.'], lanjutan: [] }
      : report;
    return jsonResponse(modelFixture(value, apiFormat));
  };
}

test('BYOK: Chat Completions + Tavily memisahkan key dan mendukung schema maupun JSON mode', async (t) => {
  for (const jsonMode of ['json_schema', 'json_object']) await t.test(jsonMode, async () => {
    const requests = [];
    const fixture = externalFixture('chat-completions');
    const result = await research(task, {
      baseUrl: 'https://model-fixture.example/api/v1/', apiKey: 'model-fixture-key', model: 'model-fixture',
      apiFormat: 'chat-completions', jsonMode, tavilyApiKey: 'search-fixture-key', signal: AbortSignal.timeout(3000),
      fetchImpl: async (url, options) => {
        requests.push({ url, ...options, body: JSON.parse(options.body) });
        return fixture(url, options);
      },
    });
    const searches = requests.filter((r) => r.url === 'https://api.tavily.com/search');
    const models = requests.filter((r) => r.url === 'https://model-fixture.example/api/v1/chat/completions');
    assert.equal(searches.length, 2); assert.equal(models.length, 3);
    assert.ok(searches.every((r) => r.headers.Authorization === 'Bearer search-fixture-key'));
    assert.ok(models.every((r) => r.headers.Authorization === 'Bearer model-fixture-key' && r.body.response_format.type === jsonMode && !('tools' in r.body)));
    assert.ok(models.at(-1).body.messages[1].content.includes('Fixture halaman'));
    assert.ok(!JSON.stringify(searches.map((r) => r.body)).includes('model-fixture-key'));
    assert.ok(!JSON.stringify(models.map((r) => r.body)).includes('search-fixture-key'));
    assert.deepEqual(result.usage, { inputTokens: 165, outputTokens: 198 });
    assert.equal(result.report.sumber.length, 1);
    assert.equal(result.report.sumber[0].url, 'https://example.com/riset');
  });
});

test('BYOK: Responses dapat memakai pencarian eksternal dan JSON mode tanpa native tools', async () => {
  const requests = [];
  const fixture = externalFixture('responses');
  const result = await research(task, {
    baseUrl: 'https://fixture.example/v1', apiKey: 'fixture-key', model: 'fixture-model',
    searchProvider: 'tavily', tavilyApiKey: 'search-fixture-key', jsonMode: 'json_object',
    fetchImpl: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return fixture(url, options);
    },
  });
  assert.equal(requests[0].url, 'https://fixture.example/v1/responses');
  assert.equal(requests[0].body.text.format.type, 'json_object');
  assert.ok(!('tools' in requests[0].body));
  assert.equal(result.report.sumber.length, 1);
});

test('BYOK: konfigurasi belum lengkap tidak membuat tugas; key dan URL tidak ada di snapshot', async (t) => {
  const { get, post } = await start(t, {
    baseUrl: 'https://private-fixture.example/v1', apiFormat: 'chat-completions', tavilyApiKey: '',
  });
  const office = await get('/api/office');
  assert.equal(office.configured, false);
  assert.match(office.configurationError, /TAVILY_API_KEY/);
  assert.ok(!JSON.stringify(office).includes('fixture-key'));
  assert.ok(!JSON.stringify(office).includes('private-fixture.example'));
  assert.equal((await post()).status, 503);
  assert.deepEqual((await get('/api/runs')).runs, []);
});

test('BYOK: konfigurasi provider hanya dari backend, field tambahan browser tidak mengganti key/endpoint', async (t) => {
  let used;
  const { post, get } = await start(t, {
    baseUrl: 'https://chosen-fixture.example/v1',
    researchImpl: async (_, options) => { used = options; return { report, usage: {} }; },
  });
  const response = await post({ ...task, apiKey: 'injected-fixture-key', baseUrl: 'https://other-fixture.example/v1' });
  const run = (await response.json()).run;
  await finished(get, run.id);
  assert.equal(used.apiKey, 'fixture-key');
  assert.equal(used.baseUrl, 'https://chosen-fixture.example/v1');
  const saved = JSON.stringify(await get('/api/runs'));
  assert.ok(!saved.includes('injected-fixture-key') && !saved.includes('other-fixture.example'));
});

test('BYOK: respons provider gagal/terpotong dan JSON invalid tidak menjadi laporan sukses', async (t) => {
  const options = { baseUrl: 'https://fixture.example/v1', apiFormat: 'chat-completions', apiKey: 'fixture-key', tavilyApiKey: 'search-fixture-key' };
  for (const [name, response, expected] of [
    ['pencarian unauthorized', null, /API key Tavily/],
    ['model tidak mendukung format', null, /AI_API_FORMAT/],
    ['model terpotong', { choices: [{ finish_reason: 'length', message: { content: '{}' } }] }, /belum lengkap/],
    ['model menolak', { choices: [{ finish_reason: 'stop', message: { refusal: 'Ditolak' } }] }, /menolak/],
    ['JSON invalid', { choices: [{ finish_reason: 'stop', message: { content: 'bukan JSON' } }] }, /tidak dapat dibaca/],
  ]) await t.test(name, async () => {
    let calls = 0;
    const fixture = externalFixture('chat-completions');
    await assert.rejects(research(task, { ...options, fetchImpl: async (url, request) => {
      calls++;
      if (name === 'pencarian unauthorized') return url === 'https://api.tavily.com/search' ? jsonResponse({ error: 'search-fixture-key' }, 401) : fixture(url, request);
      if (name === 'model tidak mendukung format') return jsonResponse({ error: 'fixture-key' }, 400);
      return jsonResponse(response);
    } }), expected);
    assert.ok(calls <= 2); // Tidak ada retry/fallback ke provider lain.
  });
});

test('BYOK: redirect provider ditolak tanpa meneruskan request ke tujuan lain', async (t) => {
  let redirectedRequests = 0;
  const provider = createServer((req, res) => {
    if (req.url === '/v1/responses') { res.writeHead(307, { Location: '/other-endpoint' }); res.end(); }
    else { redirectedRequests++; res.writeHead(500); res.end(); }
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => provider.close(resolve)));
  await assert.rejects(research(task, {
    baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture-key', signal: AbortSignal.timeout(3000),
  }), /Endpoint AI tidak dapat dihubungi/);
  assert.equal(redirectedRequests, 0);
});

test('TinyFish: REST memakai key terpisah; halaman menjadi bahan laporan di kedua format model', async (t) => {
  for (const apiFormat of ['responses', 'chat-completions']) await t.test(apiFormat, async () => {
    const requests = [];
    const fixture = externalFixture(apiFormat);
    const result = await research(task, {
      baseUrl: 'https://model-fixture.example/v1', model: 'fixture-model', apiKey: 'model-fixture-key',
      apiFormat, searchProvider: 'tinyfish', tinyfishApiKey: 'tinyfish-fixture-key', tavilyApiKey: 'tavily-unused-fixture-key',
      fetchImpl: async (url, options) => {
        requests.push({ url, ...options, body: options.body ? JSON.parse(options.body) : null });
        return fixture(url, options);
      },
    });
    const searches = requests.filter((r) => new URL(r.url).hostname === 'api.search.tinyfish.ai');
    const models = requests.filter((r) => new URL(r.url).hostname === 'model-fixture.example');
    const searchUrl = new URL(searches[0].url);
    assert.equal(searchUrl.origin, 'https://api.search.tinyfish.ai');
    assert.equal(searchUrl.searchParams.get('location'), 'ID');
    assert.equal(searchUrl.searchParams.get('language'), 'id');
    assert.ok(searchUrl.searchParams.get('query').includes(task.topic));
    assert.equal(searches.length, 2);
    assert.equal(searches[0].method, 'GET');
    assert.equal(searches[0].headers['X-API-Key'], 'tinyfish-fixture-key');
    assert.ok(!searches[0].headers.Authorization);
    assert.equal(searches[0].body, null);
    assert.ok(models.every((r) => r.headers.Authorization === 'Bearer model-fixture-key'));
    assert.ok(JSON.stringify(models.at(-1).body).includes('Fixture halaman'));
    assert.ok(!JSON.stringify(models.map((r) => r.body)).includes('tinyfish-fixture-key'));
    assert.equal(result.report.sumber.length, 1);
    assert.equal(result.report.sumber[0].url, 'https://example.com/riset');
  });
});

test('TinyFish: key wajib pada variabel sendiri; URL MCP bukan nama provider', async (t) => {
  const { get, post } = await start(t, { searchProvider: 'tinyfish', tavilyApiKey: 'bukan-key-tinyfish' });
  const office = await get('/api/office');
  assert.equal(office.configured, false);
  assert.match(office.configurationError, /TINYFISH_API_KEY/);
  assert.equal((await post()).status, 503);
  assert.deepEqual((await get('/api/runs')).runs, []);
  assert.match(providerConfigError({ apiKey: 'fixture-key', searchProvider: 'https://agent.tinyfish.ai/mcp' }), /bukan URL MCP/);
  const config = readProviderConfig({ OPENAI_API_KEY: 'model-fixture-key', RESEARCH_SEARCH_PROVIDER: 'tinyfish', TINYFISH_API_KEY: 'tinyfish-fixture-key' });
  assert.equal(providerConfigError(config), null);
  assert.equal(config.tinyfishApiKey, 'tinyfish-fixture-key');
});

test('TinyFish: gagal autentikasi, kuota dan rate limit tidak memicu retry/fallback', async (t) => {
  for (const [status, expected] of [[401, /TINYFISH_API_KEY/], [402, /Kuota/], [403, /ditolak/], [429, /Batas penggunaan/], [503, /HTTP 503/]]) {
    await t.test(`HTTP ${status}`, async () => {
      let calls = 0;
      const fixture = externalFixture('responses');
      await assert.rejects(research(task, {
        apiKey: 'model-fixture-key', searchProvider: 'tinyfish', tinyfishApiKey: 'tinyfish-fixture-key',
        fetchImpl: async (url, options) => { calls++; return new URL(url).hostname === 'api.search.tinyfish.ai' ? jsonResponse({ error: 'rahasia-tinyfish-fixture-key' }, status) : fixture(url, options); },
      }), (error) => expected.test(error.message) && !error.message.includes('rahasia-tinyfish-fixture-key'));
      assert.equal(calls, 2);
    });
  }
});

const postAgent = (base, key, body = task) => fetch(`${base}/api/agents/${key}/runs`, {
  method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('enam agen bisa bekerja bersamaan; tugas ganda ditolak per agen dan laporan/riwayat tidak tercampur', async (t) => {
  const specialists = AGENT_KEYS.filter((key) => key !== 'manager');
  assert.equal(specialists.length, 6);
  const releases = new Map();
  const { base, get } = await start(t, { researchImpl: async (run) => {
    await new Promise((resolve) => releases.set(run.agent, resolve));
    return { report: { ...report, ringkasan: `Laporan ${run.agent}` }, usage: {} };
  } });
  t.after(() => { for (const release of releases.values()) release(); });
  const ids = {};
  for (const key of specialists) {
    const response = await postAgent(base, key);
    assert.equal(response.status, 202);
    const { run } = await response.json(); ids[key] = run.id;
    assert.equal(run.agent, key);
    assert.equal((await postAgent(base, key)).status, 409);
  }
  const active = await get('/api/office');
  assert.equal(Object.keys(active.agents).length, 7);
  assert.equal(active.agents.manager.run, null);
  assert.ok(specialists.every((key) => active.agents[key].run.status === 'running'));
  for (const release of releases.values()) release();
  for (const key of specialists) {
    await finished(get, ids[key]);
    const history = await get(`/api/runs?agent=${key}`);
    assert.equal(history.runs.length, 1);
    assert.equal(history.runs[0].agent, key);
    assert.equal(history.runs[0].report.ringkasan, `Laporan ${key}`);
  }
  const done = await get('/api/office');
  assert.ok(specialists.every((key) => done.agents[key].reportRunId === ids[key] && done.agents[key].report.ringkasan === `Laporan ${key}`));
});

test('peran agen mengatur prompt, riset bersumber, dan draf tanpa pencarian atau kutipan rekaan', async (t) => {
  for (const key of AGENT_KEYS) await t.test(key, async () => {
    const profile = AGENT_PROFILES[key];
    const requests = [];
    const output = { ...report, temuan: [{ uraian: `Hasil ${key}`, sumber: profile.mode === 'research' ? [0] : [] }] };
    const result = await research({ ...task, agent: key }, {
      apiKey: 'fixture-key', model: 'fixture-model',
      fetchImpl: async (_, options) => {
        const body = JSON.parse(options.body); requests.push(body);
        return jsonResponse(body.tools ? searchResponse : { ...formattedResponse, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(output) }] }] });
      },
    });
    assert.equal(requests.length, profile.mode === 'research' ? 2 : 1);
    assert.ok(requests.every((body) => body.instructions.includes(profile.instruksi)));
    const outputSchema = requests.at(-1).text.format.schema;
    const sourceRule = outputSchema.properties.temuan.items.properties.sumber;
    if (profile.mode === 'research') {
      assert.deepEqual(sourceRule.items.enum, [0]);
      assert.equal(JSON.parse(requests.at(-1).input).sumber[0].index, 0);
    } else assert.equal(sourceRule.maxItems, 0);
    assert.equal(result.report.jenis, profile.mode === 'research' ? 'riset' : 'draf');
    assert.equal(result.report.sumber.length, profile.mode === 'research' ? 1 : 0);
    assert.equal(result.report.temuan[0].uraian, `Hasil ${key}`);
  });
});

test('draf Chat Completions dapat berjalan saat key pencarian belum ada; riset tetap ditolak', async (t) => {
  const draftReport = { ...report, temuan: [{ uraian: 'Draf email fixture', sumber: [] }] };
  const { base, get } = await start(t, {
    apiFormat: 'chat-completions', tavilyApiKey: '',
    researchImpl: (run, options) => research(run, { ...options, fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.openai.com/v1/chat/completions');
      assert.ok(!JSON.parse(options.body).tools);
      return jsonResponse({ ...chatResponse, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(draftReport) } }] });
    } }),
  });
  const snapshot = await get('/api/office');
  assert.equal(snapshot.agents.riska.configured, true);
  assert.equal(snapshot.agents.raka.configured, false);
  assert.equal((await postAgent(base, 'raka')).status, 503);
  const response = await postAgent(base, 'riska');
  assert.equal(response.status, 202);
  const run = await finished(get, (await response.json()).run.id);
  assert.equal(run.status, 'completed');
  assert.equal(run.report.jenis, 'draf');
  assert.deepEqual(run.report.sumber, []);
});

test('agen tidak dikenal ditolak; agen dari URL tidak dapat ditimpa body pengguna', async (t) => {
  const { base, get } = await start(t, { researchImpl: async (run) => ({ report: { ...report, ringkasan: run.agent }, usage: {} }) });
  for (const key of ['tidak-ada', '__proto__', 'constructor']) {
    assert.equal((await postAgent(base, key)).status, 404);
    assert.equal((await fetch(`${base}/api/runs?agent=${key}`)).status, 404);
  }
  const response = await postAgent(base, 'sekar', { ...task, agent: 'gilang' });
  const run = await finished(get, (await response.json()).run.id);
  assert.equal(run.agent, 'sekar');
  assert.equal((await get('/api/office')).agents.gilang.run, null);
});

test('gagal pada satu agen tidak memengaruhi laporan atau worker agen lain', async (t) => {
  const { base, get } = await start(t, { researchImpl: async (run) => {
    if (run.agent === 'raka') throw new Error('Fixture sumber tidak tersedia');
    return { report: { ...report, ringkasan: run.agent }, usage: {} };
  } });
  const failed = (await (await postAgent(base, 'raka')).json()).run;
  const completed = (await (await postAgent(base, 'lita')).json()).run;
  assert.equal((await finished(get, failed.id)).status, 'failed');
  assert.equal((await finished(get, completed.id)).status, 'completed');
  assert.equal((await get('/api/office')).agents.lita.report.ringkasan, 'lita');
});

test('shutdown membatalkan seluruh worker aktif dan menyimpan status gagal per agen', async () => {
  const store = openStore(':memory:');
  let aborted = 0;
  let savedBeforeClose;
  const originalClose = store.close;
  store.close = () => { savedBeforeClose = store.recent(); originalClose(); };
  const app = createApp({ store, apiKey: 'fixture-key', researchImpl: (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { aborted++; reject(new Error('aborted')); }, { once: true });
  }) });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    for (const key of ['raka', 'riska', 'lita']) assert.equal((await postAgent(base, key)).status, 202);
  } finally { await app.stop(); }
  assert.equal(aborted, 3);
  assert.equal(savedBeforeClose.length, 3);
  assert.ok(savedBeforeClose.every((run) => run.status === 'failed' && run.error.includes('server dimatikan')));
});

test('draf tidak boleh mengandung indeks sumber rekaan', async () => {
  await assert.rejects(research({ ...task, agent: 'esok' }, {
    apiKey: 'fixture-key', fetchImpl: async () => jsonResponse(formattedResponse),
  }), /tidak valid/);
});
