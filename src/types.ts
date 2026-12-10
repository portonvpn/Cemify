export type MainTab = 'browse' | 'downloads';
export type MobileTab = 'browse' | 'search' | 'downloads';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  year: number;
  durationSeconds: number;
  previewUrl: string;
  coverUrl: string;
  fallbackCoverUrl: string;
  trackViewUrl?: string;
  sourceType: 'itunes-api' | 'local-file';
}

export interface DownloadRecord {
  id: string;
  title: string;
  subtitle: string;
  kind: 'MP3 Track' | 'Playlist ZIP' | 'Preview Clip' | 'Local Audio';
  format: string;
  timestamp: string;
  status: 'Completed' | 'Queued' | 'Failed';
}

export interface LinkInspection {
  provider: string;
  isPlaylist: boolean;
  normalizedUrl: string;
  title: string;
  author: string;
  thumbnailUrl: string | null;
  trackCount?: number;
}

export interface GitHubWorkflowRun {
  id: number;
  status: string;
  conclusion: string | null;
  created_at: string;
  updated_at: string;
  html_url: string;
  display_title: string;
  run_number: number;
}

export interface WorkflowJobStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
  started_at: string | null;
  completed_at: string | null;
}

export interface GitHubArtifact {
  id: number | string;
  name: string;
  size_in_bytes: number;
  expired?: boolean;
  created_at?: string;
  format?: string;
}
