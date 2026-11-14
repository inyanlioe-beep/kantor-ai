// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { AGENT_KEYS, getAgentProfile } from './agents.mjs';
import { normalizeProviderConfig, providerConfigError } from './provider.mjs';

const prefixFor = (key) => `AGENT_${key.toUpperCase()}_`;
export const agentProviderError = (agent, message) => message.replace(/\b(OPENAI_BASE_URL|OPENAI_API_KEY|OPENAI_MODEL|AI_API_FORMAT|AI_JSON_MODE)\b/g, (match) => `${prefixFor(agent)}${match}`);
export function readAgentProviderConfigs(env = process.env) {
  return Object.fromEntries(AGENT_KEYS.map((key) => {
    const prefix = prefixFor(key);
    const read = (name) => env[`${prefix}${name}`]?.trim() || '';
    return [key, { mode: read('AI_MODE') || 'global', apiKey: read('OPENAI_API_KEY'), baseUrl: read('OPENAI_BASE_URL'),
      model: read('OPENAI_MODEL'), apiFormat: read('AI_API_FORMAT'), jsonMode: read('AI_JSON_MODE') }];
  }));
}

export function createAgentProviderResolver(globalOptions, agentProviders = {}) {
  const globalConfig = normalizeProviderConfig(globalOptions);
  return (agent, selectedMode) => {
    const profile = getAgentProfile(agent);
    if (!profile) throw new Error('Agen tidak ditemukan.');
    const settings = Object.hasOwn(agentProviders, agent) ? agentProviders[agent] : {};
    const mode = selectedMode ?? settings.mode ?? 'global';
    const prefix = prefixFor(agent);
    if (!['global', 'custom'].includes(mode)) return { mode: 'global', config: globalConfig, error: `${prefix}AI_MODE harus global atau custom.` };
    if (mode === 'global') return { mode, config: globalConfig, error: providerConfigError(globalConfig, { requireSearch: profile.mode === 'research' }) };
    // Endpoint dan key merupakan satu pasangan: tidak boleh diwarisi silang dari global.
    const config = normalizeProviderConfig({ ...globalConfig,
      baseUrl: settings.baseUrl?.trim() || '', apiKey: settings.apiKey?.trim() || '',
      model: settings.model?.trim() || globalConfig.model,
      apiFormat: settings.apiFormat?.trim() || globalConfig.apiFormat,
      jsonMode: settings.jsonMode?.trim() || globalConfig.jsonMode,
    });
    let error = !settings.baseUrl?.trim() ? `Isi ${prefix}OPENAI_BASE_URL untuk endpoint khusus agen di .env.`
      : !settings.apiKey?.trim() ? `Isi ${prefix}OPENAI_API_KEY untuk key khusus agen di .env.`
        : providerConfigError(config, { requireSearch: profile.mode === 'research' });
    if (error) error = agentProviderError(agent, error);
    return { mode, config, error };
  };
}

// Hanya metadata yang boleh keluar ke browser/database; jangan spread config di API.
export function publicAgentProvider(resolved) {
  return { configured: !resolved.error, configurationError: resolved.error,
    model: resolved.config.model, apiFormat: resolved.config.apiFormat, jsonMode: resolved.config.jsonMode };
}
