// kredit-maliki: Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
import type { Laporan } from './config';

export type ProviderMode = 'global' | 'custom';
export interface TaskDraft {
  projectId?: string;
  documentIds?: string[];
  topic: string;
  business: string;
  collaborate?: boolean;
  providerMode?: ProviderMode;
  memoryVersion?: number;
  autoRevise?: boolean;
  image?: boolean;
}
export interface Schedule {
  id: string;
  enabled: boolean;
  time: string;
  days: number[];
  task: TaskDraft & { agent: string };
  lastSlot: string | null;
  lastRunId: string | null;
  lastError: string | null;
}
interface ProviderOption {
  configured: boolean;
  configurationError: string | null;
  model: string;
  apiFormat: string;
  jsonMode: string;
}

export interface ResearchReport extends Laporan {
  revisi?: { status: 'sesuai' | 'direvisi' | 'dilewati' | 'gagal'; catatan: string[]; awal?: ResearchReport };
  ilustrasi?: 'tersedia' | 'gagal';
  jenis?: 'riset' | 'draf' | 'kolaborasi';
  ringkasan: string;
  temuan: { uraian: string; sumber: number[]; jenisBukti?: 'fakta' | 'hipotesis' | 'draf' }[];
  rekomendasi: string[];
  sumber: { judul: string; url: string; bahan?: 'halaman' | 'cuplikan'; tanggalPublikasi?: string | null; terpotong?: boolean }[];
  kecukupan?: { status: 'cukup' | 'terbatas'; kekurangan: string[] };
  riset?: { searches: { query: string; domains: string[]; results: number }[]; pagesAttempted: number; pagesRead: number; warnings: string[] };
}

export interface AgentRun {
  options?: { autoRevise?: boolean; image?: boolean; scheduleId?: string; projectId?: string; documentIds?: string[] };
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
  memoryVersion?: number | null;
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
  chatting?: boolean;
  configured?: boolean;
  configurationError?: string | null;
  ai?: { defaultMode: ProviderMode; options: Record<ProviderMode, ProviderOption> };
  run: AgentRun | null;
  report: ResearchReport | null;
  reportRunId: string | null;
  reportAt: string | null;
}

export interface OfficeMemory { version: number; text: string }

export interface Project {
  id: string;
  name: string;
  goal: string;
  deadline: string;
  members: string[];
  threads: string[];
  archived: boolean;
  total: number;
  done: number;
  documents: { id: string; name: string; chars: number; createdAt: string }[];
}

export interface Profile {
  nama: string; judul: string; deskripsi: string; contohTopik: string; instruksi: string; labelKerja: string;
  mode: 'manager' | 'research' | 'draft'; enabled: boolean; providerMode: '' | ProviderMode; model: string;
}

export interface OfficeSnapshot {
  profiles?: Record<string, Profile>;
  projects: Project[];
  schedules: Schedule[];
  imagesConfigured: boolean;
  memory: OfficeMemory;
  configured: boolean;
  configurationError?: string | null;
  provider?: { apiFormat: 'responses' | 'chat-completions'; searchProvider: 'native' | 'tavily' | 'tinyfish'; jsonMode: 'json_schema' | 'json_object' };
  model: string;
  agents: Record<string, LiveAgent>;
}
