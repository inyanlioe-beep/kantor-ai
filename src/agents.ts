// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import profiles from './agent-profiles.json';
import { AGEN } from './config';

export const AGENT_PROFILES = profiles;
export type AgentKey = keyof typeof profiles;
export const isAgentKey = (key: string): key is AgentKey => Object.hasOwn(profiles, key);
export const TASK_AGENTS = AGEN.filter((a) => isAgentKey(a.key));
