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
  kind: 'GitHub Action MP3' | 'GitHub Action ZIP' | 'Preview Clip (M4A)' | 'Local Audio';
  format: string;
  timestamp: string;
  status: 'Completed' | 'Queued' | 'Failed';
}

export interface GitHubRunnerConfig {
  configured: boolean;
  hasServerToken: boolean;
  owner: string;
  repo: string;
  workflowFile: string;
}

export interface LinkInspection {
  provider: string;
  isPlaylist: boolean;
  normalizedUrl: string;
  title: string;
  author: string;
  thumbnailUrl: string | null;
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

export interface GitHubArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  created_at: string;
}
