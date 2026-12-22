// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import profiles from './agent-profiles.json';
import { AGEN, MANAGER } from './config';

export const AGENT_PROFILES = profiles;
export type AgentKey = string;
export const isAgentKey = (key: string): key is keyof typeof profiles => Object.hasOwn(profiles, key);
export const TASK_AGENTS = [MANAGER, ...AGEN.filter((a) => isAgentKey(a.key))];
