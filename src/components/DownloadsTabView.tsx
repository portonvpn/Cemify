import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Rocket,
  Search,
} from 'lucide-react';
import {
  DownloadRecord,
  GitHubArtifact,
  GitHubRunnerConfig,
  GitHubWorkflowRun,
  LinkInspection,
} from '../types';
import {IconArchiveZip, IconLinkDownload} from './CemifyIcons';

interface DownloadsTabViewProps {
  prefillQuery: string | null;
  onClearPrefill: () => void;
  records: DownloadRecord[];
  onAddDownloadRecord: (record: DownloadRecord) => void;
  onClearRecords: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const DownloadsTabView: React.FC<DownloadsTabViewProps> = ({
  prefillQuery,
  onClearPrefill,
  records,
  onAddDownloadRecord,
  onClearRecords,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [format, setFormat] = useState<'mp3' | 'm4a' | 'flac' | 'opus' | 'wav'>('mp3');
  const [quality, setQuality] = useState<'320' | '256' | '192' | '128' | 'best'>('320');
  const [mode, setMode] = useState<'auto' | 'single' | 'playlist'>('auto');
  const [zipPlaylist, setZipPlaylist] = useState(true);

  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<LinkInspection | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [serverConfig, setServerConfig] = useState<GitHubRunnerConfig | null>(null);
  const [sessionOwner, setSessionOwner] = useState('');
  const [sessionRepo, setSessionRepo] = useState('');
  const [sessionBranch, setSessionBranch] = useState('main');
  const [sessionWorkflow, setSessionWorkflow] = useState('cemify-download.yml');
  const [sessionToken, setSessionToken] = useState('');
  const [showSetup, setShowSetup] = useState(false);
  const [copiedSecrets, setCopiedSecrets] = useState(false);

  const [dispatching, setDispatching] = useState(false);
  const [dispatchNotice, setDispatchNotice] = useState<string | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  const [runs, setRuns] = useState<GitHubWorkflowRun[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [artifactsByRun, setArtifactsByRun] = useState<Record<number, GitHubArtifact[]>>({});
  const [downloadingArtifactId, setDownloadingArtifactId] = useState<number | null>(null);

  useEffect(() => {
    if (prefillQuery) {
      setUrlInput(prefillQuery);
      setMode('single');
      setShowSetup(true);
      onClearPrefill();
    }
  }, [prefillQuery, onClearPrefill]);

  useEffect(() => {
    fetch('/api/github/config')
      .then((res) => res.json())
      .then((data: GitHubRunnerConfig) => {
        setServerConfig(data);
        if (data.owner) setSessionOwner(data.owner);
        if (data.repo) setSessionRepo(data.repo);
        if (data.workflowFile) setSessionWorkflow(data.workflowFile);
        if (!data.configured) {
          setShowSetup(true);
        }
      })
      .catch(() => {
        setServerConfig({
          configured: false,
          hasServerToken: false,
          owner: '',
          repo: '',
          workflowFile: 'cemify-download.yml',
        });
        setShowSetup(true);
      });
  }, []);

  const hasValidRunnerTarget =
    Boolean(serverConfig?.hasServerToken || sessionToken.trim()) &&
    Boolean(sessionOwner.trim()) &&
    Boolean(sessionRepo.trim());

  const fetchArtifactsForRun = useCallback(
    async (runId: number) => {
      if (!hasValidRunnerTarget) return;
      try {
        const params = new URLSearchParams({
          owner: sessionOwner.trim(),
          repo: sessionRepo.trim(),
        });
        const res = await fetch(`/api/github/runs/${runId}/artifacts?${params.toString()}`, {
          headers: sessionToken.trim() ? {'X-GitHub-Token': sessionToken.trim()} : undefined,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {artifacts?: GitHubArtifact[]};
        if (data.artifacts) {
          setArtifactsByRun((prev) => ({...prev, [runId]: data.artifacts!}));
        }
      } catch {
        // Ignore transient polling failures
      }
    },
    [hasValidRunnerTarget, sessionOwner, sessionRepo, sessionToken]
  );

  const fetchRuns = useCallback(async () => {
    if (!hasValidRunnerTarget) return;
    setLoadingRuns(true);
    try {
      const params = new URLSearchParams({
        owner: sessionOwner.trim(),
        repo: sessionRepo.trim(),
        workflowFile: sessionWorkflow.trim() || 'cemify-download.yml',
      });
      const res = await fetch(`/api/github/runs?${params.toString()}`, {
        headers: sessionToken.trim() ? {'X-GitHub-Token': sessionToken.trim()} : undefined,
      });
      const data = (await res.json()) as {runs?: GitHubWorkflowRun[]};
      if (res.ok && data.runs) {
        setRuns(data.runs);
        data.runs
          .filter((r) => r.status === 'completed' && r.conclusion === 'success')
          .slice(0, 4)
          .forEach((r) => {
            void fetchArtifactsForRun(r.id);
          });
      }
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingRuns(false);
    }
  }, [hasValidRunnerTarget, sessionOwner, sessionRepo, sessionWorkflow, sessionToken, fetchArtifactsForRun]);

  useEffect(() => {
    if (hasValidRunnerTarget) {
      void fetchRuns();
    }
  }, [hasValidRunnerTarget, fetchRuns]);

  const handleInspectLink = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!urlInput.trim() || urlInput.trim().startsWith('ytsearch1:')) return;

    setInspecting(true);
    setInspectError(null);
    setDispatchNotice(null);
    setDispatchError(null);

    try {
      const res = await fetch('/api/inspect-link', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url: urlInput.trim()}),
      });
      const data = (await res.json()) as LinkInspection & {error?: string};
      if (!res.ok) {
        setInspectError(data.error || 'Could not inspect URL.');
        setInspection(null);
      } else {
        setInspection(data);
        if (data.isPlaylist) {
          setMode('playlist');
          setZipPlaylist(true);
        }
      }
    } catch {
      setInspectError('Failed to reach link inspector.');
    } finally {
      setInspecting(false);
    }
  };

  const handleDispatch = async () => {
    if (!urlInput.trim()) {
      setDispatchError('Paste a song/playlist URL or ytsearch1: query first.');
      return;
    }

    setDispatching(true);
    setDispatchError(null);
    setDispatchNotice(null);

    try {
      const headers: Record<string, string> = {'Content-Type': 'application/json'};
      if (sessionToken.trim()) {
        headers['X-GitHub-Token'] = sessionToken.trim();
      }

      const res = await fetch('/api/github/dispatch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: urlInput.trim(),
          format,
          quality,
          mode,
          zipPlaylist,
          owner: sessionOwner.trim(),
          repo: sessionRepo.trim(),
          branch: sessionBranch.trim() || 'main',
          workflowFile: sessionWorkflow.trim() || 'cemify-download.yml',
        }),
      });
      const data = (await res.json()) as {dispatched?: boolean; error?: string};
      if (!res.ok) {
        setDispatchError(data.error || 'Dispatch failed.');
      } else {
        setDispatchNotice(
          `Dispatched to ${sessionOwner}/${sessionRepo}. GitHub Actions takes ~15–25s to boot the runner and upload the file.`
        );
        onAddDownloadRecord({
          id: `dl-${Date.now()}`,
          title: inspection?.title || urlInput.trim().replace(/^ytsearch1:/, ''),
          subtitle: `${sessionOwner}/${sessionRepo}`,
          kind: mode === 'playlist' || inspection?.isPlaylist ? 'GitHub Action ZIP' : 'GitHub Action MP3',
          format: format.toUpperCase(),
          timestamp: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
          status: 'Queued',
        });
        setTimeout(() => void fetchRuns(), 3000);
      }
    } catch {
      setDispatchError('Network error while dispatching workflow.');
    } finally {
      setDispatching(false);
    }
  };

  const handleDownloadArtifact = async (artifact: GitHubArtifact) => {
    setDownloadingArtifactId(artifact.id);
    try {
      const params = new URLSearchParams({
        owner: sessionOwner.trim(),
        repo: sessionRepo.trim(),
      });
      const res = await fetch(`/api/github/artifacts/${artifact.id}/download?${params.toString()}`, {
        headers: sessionToken.trim() ? {'X-GitHub-Token': sessionToken.trim()} : undefined,
      });
      if (!res.ok) {
        setDispatchError('Could not download artifact ZIP. Verify token permissions (Actions: Read).');
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = `${artifact.name}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(blobUrl);

      onAddDownloadRecord({
        id: `dl-${Date.now()}`,
        title: `${artifact.name}.zip`,
        subtitle: `GitHub Actions Artifact · ${formatBytes(artifact.size_in_bytes)}`,
        kind: 'GitHub Action ZIP',
        format: 'ZIP',
        timestamp: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
        status: 'Completed',
      });
    } catch {
      setDispatchError('Failed while streaming artifact archive.');
    } finally {
      setDownloadingArtifactId(null);
    }
  };

  const handleCopyEnv = async () => {
    const snippet = `GITHUB_TOKEN=github_pat_...\nGITHUB_OWNER=${sessionOwner || 'your-username'}\nGITHUB_REPO=${sessionRepo || 'cemify'}\nGITHUB_WORKFLOW_FILE=cemify-download.yml`;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedSecrets(true);
      setTimeout(() => setCopiedSecrets(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-3 pb-8 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Downloads & Playlist Link Downloader
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Paste any song or playlist link to fetch audio via GitHub Actions and zip playlists automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowSetup((prev) => !prev)}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
        >
          <KeyRound className="w-3.5 h-3.5 text-[#FA233B]" />
          <span>{showSetup ? 'Hide Setup & Keys' : 'GitHub Setup & Keys'}</span>
        </button>
      </div>

      {/* Main Grid: Link Downloader + Active Runner Queue */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Left: Song & Playlist Link Downloader */}
        <div className="lg:col-span-7 p-5 sm:p-6 rounded-2xl bg-[#141419] border border-white/[0.08] space-y-5">
          <form onSubmit={handleInspectLink} className="space-y-2.5">
            <label htmlFor="cemify-dl-url" className="block text-xs font-medium text-zinc-300">
              Song or Playlist URL (YouTube, SoundCloud, Spotify, or ytsearch1: query)
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <IconLinkDownload className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="cemify-dl-url"
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://www.youtube.com/playlist?list=... or song URL"
                  className="w-full bg-[#0B0B0F] border border-white/[0.1] rounded-xl pl-10 pr-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FA233B]"
                />
              </div>
              <button
                type="submit"
                disabled={inspecting || !urlInput.trim() || urlInput.trim().startsWith('ytsearch1:')}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{inspecting ? 'Checking...' : 'Inspect'}</span>
              </button>
            </div>
          </form>

          {inspectError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{inspectError}</span>
            </div>
          )}

          {inspection && (
            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-[#0B0B0F] border border-white/[0.08]">
              {inspection.thumbnailUrl ? (
                <img
                  src={inspection.thumbnailUrl}
                  alt={inspection.title}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-lg object-cover shrink-0 bg-zinc-900"
                />
              ) : (
                <div className="w-14 h-14 rounded-lg bg-zinc-900 border border-white/[0.07] flex items-center justify-center shrink-0">
                  <IconArchiveZip className="w-5 h-5 text-[#FA233B]" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs text-zinc-400">
                  {inspection.provider} · {inspection.isPlaylist ? 'Playlist (will ZIP)' : 'Single track'}
                </div>
                <div className="text-sm font-semibold text-white truncate">{inspection.title}</div>
                <div className="text-xs text-zinc-400 truncate">{inspection.author}</div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="dl-fmt" className="block text-xs text-zinc-400 mb-1">
                Format
              </label>
              <select
                id="dl-fmt"
                value={format}
                onChange={(e) => setFormat(e.target.value as typeof format)}
                className="w-full bg-[#0B0B0F] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#FA233B]"
              >
                <option value="mp3">MP3</option>
                <option value="m4a">M4A</option>
                <option value="flac">FLAC</option>
                <option value="opus">OPUS</option>
                <option value="wav">WAV</option>
              </select>
            </div>

            <div>
              <label htmlFor="dl-qual" className="block text-xs text-zinc-400 mb-1">
                Bitrate
              </label>
              <select
                id="dl-qual"
                value={quality}
                onChange={(e) => setQuality(e.target.value as typeof quality)}
                className="w-full bg-[#0B0B0F] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#FA233B]"
              >
                <option value="320">320 kbps</option>
                <option value="256">256 kbps</option>
                <option value="192">192 kbps</option>
                <option value="128">128 kbps</option>
                <option value="best">Best</option>
              </select>
            </div>

            <div>
              <label htmlFor="dl-mode" className="block text-xs text-zinc-400 mb-1">
                Mode
              </label>
              <select
                id="dl-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as typeof mode)}
                className="w-full bg-[#0B0B0F] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#FA233B]"
              >
                <option value="auto">Auto</option>
                <option value="single">Single</option>
                <option value="playlist">Playlist</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={zipPlaylist}
                onChange={(e) => setZipPlaylist(e.target.checked)}
                className="w-4 h-4 accent-[#FA233B] rounded"
              />
              <span className="text-xs text-zinc-300">
                Zip playlist tracks into a <span className="font-mono">.zip</span> archive
              </span>
            </label>

            <button
              type="button"
              disabled={dispatching || !urlInput.trim() || !hasValidRunnerTarget}
              onClick={handleDispatch}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FA233B] hover:bg-[#E11D33] text-xs sm:text-sm font-semibold text-white disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Rocket className="w-4 h-4" />
              <span>{dispatching ? 'Dispatching...' : 'Download via GitHub Actions'}</span>
            </button>
          </div>

          {dispatchError && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{dispatchError}</span>
            </div>
          )}

          {dispatchNotice && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              <span>{dispatchNotice}</span>
            </div>
          )}

          {/* Collapsible GitHub Actions Config & Key Guide */}
          {showSetup && (
            <div className="p-4 rounded-xl bg-[#0B0B0F] border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  GitHub Runner Configuration
                </span>
                <span className="text-[11px] text-zinc-400">
                  {serverConfig?.hasServerToken ? 'Server .env token active' : 'Session-only PAT'}
                </span>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">GitHub Owner</label>
                  <input
                    type="text"
                    value={sessionOwner}
                    onChange={(e) => setSessionOwner(e.target.value)}
                    placeholder="your-username"
                    className="w-full bg-[#141419] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-[#FA233B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Repository Name</label>
                  <input
                    type="text"
                    value={sessionRepo}
                    onChange={(e) => setSessionRepo(e.target.value)}
                    placeholder="cemify"
                    className="w-full bg-[#141419] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-[#FA233B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Branch</label>
                  <input
                    type="text"
                    value={sessionBranch}
                    onChange={(e) => setSessionBranch(e.target.value)}
                    placeholder="main"
                    className="w-full bg-[#141419] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-[#FA233B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Workflow File</label>
                  <input
                    type="text"
                    value={sessionWorkflow}
                    onChange={(e) => setSessionWorkflow(e.target.value)}
                    placeholder="cemify-download.yml"
                    className="w-full bg-[#141419] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-[#FA233B]"
                  />
                </div>
              </div>

              {!serverConfig?.hasServerToken && (
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    Fine-Grained GitHub PAT (Actions: Read & Write · Contents: Read)
                  </label>
                  <input
                    type="password"
                    value={sessionToken}
                    onChange={(e) => setSessionToken(e.target.value)}
                    placeholder="github_pat_..."
                    className="w-full bg-[#141419] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-[#FA233B]"
                  />
                </div>
              )}

              <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>
                  Push <span className="font-mono text-zinc-300">.github/workflows/cemify-download.yml</span> to your repo & set Secrets.
                </span>
                <button
                  type="button"
                  onClick={handleCopyEnv}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200"
                >
                  {copiedSecrets ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSecrets ? 'Copied .env' : 'Copy .env keys'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right: Active GitHub Action Runs & Ready ZIPs */}
        <div className="lg:col-span-5 p-5 sm:p-6 rounded-2xl bg-[#141419] border border-white/[0.08] space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Runner Queue & ZIP Artifacts
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {hasValidRunnerTarget
                  ? `${sessionOwner}/${sessionRepo}`
                  : 'Connect repo & PAT on the left to view runs'}
              </p>
            </div>
            <button
              type="button"
              disabled={!hasValidRunnerTarget || loadingRuns}
              onClick={fetchRuns}
              aria-label="Refresh workflow runs"
              className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 disabled:opacity-40 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loadingRuns ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {!hasValidRunnerTarget ? (
            <div className="p-5 rounded-xl bg-[#0B0B0F] border border-white/[0.07] text-xs text-zinc-400 leading-relaxed">
              No external music platform API keys are needed—<span className="font-mono text-zinc-300">yt-dlp</span> and <span className="font-mono text-zinc-300">ffmpeg</span> run inside GitHub Actions. Just enter your GitHub Owner, Repo, and PAT (or set them in Secrets).
            </div>
          ) : runs.length === 0 ? (
            <div className="p-5 rounded-xl bg-[#0B0B0F] border border-white/[0.07] text-xs text-zinc-400">
              No workflow runs yet. Paste a link or click Full MP3 on any song in Browse to start one.
            </div>
          ) : (
            <div className="space-y-2.5">
              {runs.map((run) => {
                const arts = artifactsByRun[run.id] || [];
                const isDone = run.status === 'completed';
                const isSuccess = run.conclusion === 'success';

                return (
                  <div
                    key={run.id}
                    className="p-3.5 rounded-xl bg-[#0B0B0F] border border-white/[0.08] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs tabular-nums text-zinc-400">
                            #{run.run_number}
                          </span>
                          <span className="text-xs font-medium text-white truncate">
                            {run.display_title}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                          {new Date(run.created_at).toLocaleString()}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center gap-1 text-xs font-medium">
                          {isDone ? (
                            isSuccess ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                <span className="text-emerald-400">Done</span>
                              </>
                            ) : (
                              <>
                                <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                                <span className="text-red-400">{run.conclusion || 'Failed'}</span>
                              </>
                            )
                          ) : (
                            <>
                              <Clock className="w-3.5 h-3.5 text-amber-500" />
                              <span className="text-amber-400">{run.status}</span>
                            </>
                          )}
                        </span>
                        <a
                          href={run.html_url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="Open run on GitHub"
                          className="p-1 text-zinc-400 hover:text-white"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>

                    {arts.length > 0 && (
                      <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                        {arts.map((art) => (
                          <div key={art.id} className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono text-zinc-300 truncate">
                              {art.name}.zip · {formatBytes(art.size_in_bytes)}
                            </span>
                            <button
                              type="button"
                              disabled={art.expired || downloadingArtifactId === art.id}
                              onClick={() => handleDownloadArtifact(art)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FA233B] hover:bg-[#E11D33] text-white text-xs font-medium disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                            >
                              <Download className="w-3 h-3" />
                              <span>
                                {downloadingArtifactId === art.id
                                  ? 'Downloading...'
                                  : art.expired
                                  ? 'Expired'
                                  : 'Download ZIP'}
                              </span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Session Download History */}
      {records.length > 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.07]">
            <h2 className="font-display text-sm font-semibold text-white">Recent Downloads</h2>
            <button
              type="button"
              onClick={onClearRecords}
              className="text-xs text-zinc-400 hover:text-white transition-colors"
            >
              Clear
            </button>
          </div>
          <div className="divide-y divide-white/[0.05]">
            {records.map((rec) => (
              <div key={rec.id} className="flex items-center justify-between gap-4 px-5 py-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-white truncate">{rec.title}</div>
                  <div className="text-zinc-400 truncate">
                    {rec.subtitle} · {rec.kind}
                  </div>
                </div>
                <div className="flex items-center gap-4 shrink-0 font-mono tabular-nums text-zinc-400">
                  <span>{rec.format}</span>
                  <span>{rec.timestamp}</span>
                  <span className="text-emerald-400">{rec.status}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
