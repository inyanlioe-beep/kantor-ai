// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import type { Laporan } from './config';

export type ProviderMode = 'global' | 'custom';
interface ProviderOption {
  configured: boolean;
  configurationError: string | null;
  model: string;
  apiFormat: string;
  jsonMode: string;
}

export interface ResearchReport extends Laporan {
  jenis?: 'riset' | 'draf' | 'kolaborasi';
  ringkasan: string;
  temuan: { uraian: string; sumber: number[]; jenisBukti?: 'fakta' | 'hipotesis' | 'draf' }[];
  rekomendasi: string[];
  sumber: { judul: string; url: string; bahan?: 'halaman' | 'cuplikan'; tanggalPublikasi?: string | null; terpotong?: boolean }[];
  kecukupan?: { status: 'cukup' | 'terbatas'; kekurangan: string[] };
  riset?: { searches: { query: string; domains: string[]; results: number }[]; pagesAttempted: number; pagesRead: number; warnings: string[] };
}

export interface AgentRun {
  id: string;
  agent: string;
  topic: string;
  business: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  report: ResearchReport | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  progress?: { label: string; searches: number; pages: number } | null;
  collaborate?: boolean;
  parentId?: string | null;
  rootId?: string;
  providerMode?: ProviderMode | null;
  providerModel?: string | null;
  team?: {
    status: 'planning' | 'working' | 'delegating' | 'summarizing' | 'completed' | 'partial' | 'failed' | 'interrupted';
    ownTask: string;
    steps: { agent: string; topic: string; reason: string; dependsOn: number[]; runId: string | null;
      status: 'pending' | 'running' | 'completed' | 'failed' | 'blocked'; error: string | null }[];
    usageTotal: { inputTokens: number; outputTokens: number } | null;
    unknownUsageRuns?: number;
  } | null;
}

export interface LiveAgent {
  configured?: boolean;
  configurationError?: string | null;
  ai?: { defaultMode: ProviderMode; options: Record<ProviderMode, ProviderOption> };
  run: AgentRun | null;
  report: ResearchReport | null;
  reportRunId: string | null;
  reportAt: string | null;
}

export interface OfficeSnapshot {
  configured: boolean;
  configurationError?: string | null;
  provider?: { apiFormat: 'responses' | 'chat-completions'; searchProvider: 'native' | 'tavily' | 'tinyfish'; jsonMode: 'json_schema' | 'json_object' };
  model: string;
  agents: Record<string, LiveAgent>;
}
