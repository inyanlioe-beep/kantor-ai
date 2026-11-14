// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import { readFileSync } from 'node:fs';

export const AGENT_PROFILES = JSON.parse(readFileSync(new URL('../src/agent-profiles.json', import.meta.url), 'utf8'));
export const AGENT_KEYS = Object.keys(AGENT_PROFILES);
export const getAgentProfile = (key) => Object.hasOwn(AGENT_PROFILES, key) ? AGENT_PROFILES[key] : null;
