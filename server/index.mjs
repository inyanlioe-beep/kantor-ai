// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';
import { createApp } from './app.mjs';
import { readProviderConfig } from './provider.mjs';
import { readAgentProviderConfigs } from './agent-providers.mjs';
import { imageConfig } from './finish.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.resolve(root, process.env.KANTOR_DATA_DIR || 'data');
mkdirSync(directory, { recursive: true });
const config = readProviderConfig();
const store = openStore(path.join(directory, 'kantor.sqlite'));
const app = createApp({
  store,
  ...config,
  agentProviders: readAgentProviderConfigs(process.env, Object.keys(store.management.catalog())),
  images: imageConfig(),
});
app.server.listen(3001, '127.0.0.1', () => {
  console.log('Backend kantor: http://127.0.0.1:3001');
  if (!app.snapshot().configured) console.log(app.snapshot().configurationError);
});
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  if (stopping) return;
  stopping = true;
  await app.stop();
});
