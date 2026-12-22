// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
export const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

export function readProviderConfig(env = process.env) {
  return {
    apiKey: env.OPENAI_API_KEY?.trim() || '',
    model: env.OPENAI_MODEL?.trim() || 'gpt-6-astra',
    baseUrl: env.OPENAI_BASE_URL?.trim() || DEFAULT_BASE_URL,
    apiFormat: env.AI_API_FORMAT?.trim() || 'responses',
    searchProvider: env.RESEARCH_SEARCH_PROVIDER?.trim() || undefined,
    jsonMode: env.AI_JSON_MODE?.trim() || 'json_schema',
    tavilyApiKey: env.TAVILY_API_KEY?.trim() || '',
    tinyfishApiKey: env.TINYFISH_API_KEY?.trim() || '',
  };
}

export function normalizeProviderConfig(options) {
  return {
    ...options,
    apiKey: options.apiKey?.trim() || '',
    model: options.model?.trim() || 'gpt-6-astra',
    baseUrl: options.baseUrl?.trim() || DEFAULT_BASE_URL,
    apiFormat: options.apiFormat || 'responses',
    searchProvider: options.searchProvider || (options.apiFormat === 'chat-completions' ? 'tavily' : 'native'),
    jsonMode: options.jsonMode || 'json_schema',
    tavilyApiKey: options.tavilyApiKey?.trim() || '',
    tinyfishApiKey: options.tinyfishApiKey?.trim() || '',
  };
}

export function providerEndpoint(baseUrl, apiFormat) {
  let url;
  try { url = new URL(baseUrl); } catch { throw new Error('OPENAI_BASE_URL harus berupa URL base API yang valid.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('OPENAI_BASE_URL harus berupa URL HTTP(S) tanpa kredensial, query, atau fragmen.');
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Gunakan HTTPS untuk endpoint remote; HTTP hanya diperbolehkan untuk localhost.');
  }
  const base = url.href.replace(/\/+$/, '');
  if (/\/(responses|chat\/completions)$/.test(base)) {
    throw new Error('OPENAI_BASE_URL diisi base API (mis. https://provider.example/v1), tanpa /responses atau /chat/completions.');
  }
  return `${base}/${apiFormat === 'chat-completions' ? 'chat/completions' : 'responses'}`;
}

export function providerConfigError(options, { requireSearch = true } = {}) {
  const config = normalizeProviderConfig(options);
  if (!['responses', 'chat-completions'].includes(config.apiFormat)) return 'AI_API_FORMAT harus responses atau chat-completions.';
  if (!['json_schema', 'json_object'].includes(config.jsonMode)) return 'AI_JSON_MODE harus json_schema atau json_object.';
  try { providerEndpoint(config.baseUrl, config.apiFormat); } catch (error) { return error.message; }
  if (!config.apiKey) return 'Isi OPENAI_API_KEY dengan key penyedia AI di .env lalu mulai ulang backend.';
  if (!requireSearch) return null;
  if (!['native', 'tavily', 'tinyfish'].includes(config.searchProvider)) return 'RESEARCH_SEARCH_PROVIDER harus native, tavily, atau tinyfish (nama provider, bukan URL MCP).';
  if (config.apiFormat === 'chat-completions' && config.searchProvider === 'native') {
    return 'Chat Completions menggunakan RESEARCH_SEARCH_PROVIDER=tavily atau tinyfish. Pencarian native memerlukan Responses API.';
  }
  if (config.searchProvider === 'tavily' && !config.tavilyApiKey) return 'Isi TAVILY_API_KEY di .env untuk pencarian web, lalu mulai ulang backend.';
  if (config.searchProvider === 'tinyfish' && !config.tinyfishApiKey) return 'Isi TINYFISH_API_KEY di .env untuk pencarian web, lalu mulai ulang backend.';
  return null;
}

// Jangan meneruskan body error provider atau URL endpoint ke UI/riwayat.
export async function postJson(url, apiKey, body, { signal, meter, fetchImpl = fetch }, service = 'AI') {
  const record = meter?.(service);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST', signal, redirect: 'error',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(service === 'Tavily' ? 'Pencarian web tidak dapat terhubung ke Tavily.' : 'Endpoint AI tidak dapat dihubungi. Periksa OPENAI_BASE_URL dan koneksi backend.');
  }
  if (!response.ok) {
    const messages = service === 'Tavily' ? {
      401: 'API key Tavily tidak valid. Periksa TAVILY_API_KEY di backend.',
      403: 'Akses pencarian Tavily ditolak. Periksa izin akun pencarian.',
      429: 'Batas penggunaan atau kuota Tavily tercapai.',
    } : {
      401: 'API key tidak valid. Periksa OPENAI_API_KEY di backend.',
      403: 'Akses model atau pencarian web ditolak. Periksa izin proyek API.',
      429: 'Batas penggunaan atau kuota API tercapai. Periksa akun API sebelum mencoba lagi.',
    };
    const hint = service === 'Tavily' ? 'Periksa akun pencarian atau coba lagi nanti.'
      : 'Periksa OPENAI_BASE_URL, OPENAI_MODEL, AI_API_FORMAT, dukungan web_search dan AI_JSON_MODE.';
    throw new Error(messages[response.status] ?? `Layanan ${service} gagal (HTTP ${response.status}). ${hint}`);
  }
  let data;
  try { data = await response.json(); }
  catch { throw new Error(`Layanan ${service} tidak mengembalikan JSON yang valid. Periksa endpoint dan format API.`); }
  record?.(data?.usage);
  return data;
}

export async function searchTinyfish(query, { tinyfishApiKey, signal, meter, fetchImpl = fetch }, filters = {}) {
  const url = new URL('https://api.search.tinyfish.ai');
  url.searchParams.set('query', query);
  url.searchParams.set('location', 'ID');
  url.searchParams.set('language', 'id');
  if (filters.domains?.length) url.searchParams.set('include_domains', filters.domains.join(','));
  if (filters.afterDate) url.searchParams.set('after_date', filters.afterDate);
  if (filters.beforeDate) url.searchParams.set('before_date', filters.beforeDate);
  meter?.('TinyFish');
  let response;
  try {
    response = await fetchImpl(url.href, {
      method: 'GET', signal, redirect: 'error',
      headers: { 'X-API-Key': tinyfishApiKey },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Pencarian web tidak dapat terhubung ke TinyFish. Periksa koneksi backend.');
  }
  if (!response.ok) {
    const messages = {
      401: 'API key TinyFish tidak valid. Periksa TINYFISH_API_KEY di backend.',
      402: 'Kuota pencarian TinyFish atau saldo akun tidak mencukupi. Periksa akun pencarian.',
      403: 'Akses pencarian TinyFish ditolak. Periksa izin akun pencarian.',
      429: 'Batas penggunaan TinyFish tercapai. Tunggu sebelum mencoba lagi.',
    };
    throw new Error(messages[response.status] ?? `Pencarian TinyFish gagal (HTTP ${response.status}). Coba lagi nanti.`);
  }
  try { return await response.json(); }
  catch { throw new Error('TinyFish tidak mengembalikan JSON pencarian yang valid.'); }
}

export async function readTinyfishPages(urls, { tinyfishApiKey, signal, meter, fetchImpl = fetch }) {
  meter?.('TinyFish');
  let response;
  try {
    response = await fetchImpl('https://api.fetch.tinyfish.ai', {
      method: 'POST', signal, redirect: 'error',
      headers: { 'X-API-Key': tinyfishApiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls, format: 'markdown', links: false, per_url_timeout_ms: 12000 }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Pembacaan halaman TinyFish tidak dapat terhubung.');
  }
  if (!response.ok) throw new Error(`Pembacaan halaman TinyFish gagal (HTTP ${response.status}).`);
  try { return await response.json(); }
  catch { throw new Error('TinyFish tidak mengembalikan JSON halaman yang valid.'); }
}
