import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Loader2,
  Music2,
} from 'lucide-react';
import {
  DownloadRecord,
  GitHubArtifact,
  LinkInspection,
  WorkflowJobStep,
} from '../types';
import {IconLinkDownload} from './CemifyIcons';

interface DownloadsTabViewProps {
  prefillQuery: string | null;
  prefillMeta?: {title: string; artist: string; coverUrl: string} | null;
  onClearPrefill: () => void;
  records: DownloadRecord[];
  onAddDownloadRecord: (record: DownloadRecord) => void;
  onClearRecords: () => void;
}

interface ActiveDownloadJob {
  targetUrl: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  isPlaylist: boolean;
  dispatchedAtMs: number;
  jobId: string | null;
  status: 'starting' | 'running' | 'ready' | 'failed';
  progressPct: number;
  phaseLabel: string;
  etaSeconds: number;
  steps: WorkflowJobStep[];
  artifact: GitHubArtifact | null;
  autoTriggered: boolean;
  errorMessage: string | null;
}

interface ServerJobStatusResponse {
  id: string;
  status: 'running' | 'ready' | 'failed';
  progressPct: number;
  phaseLabel: string;
  etaSeconds: number;
  isPlaylist: boolean;
  title: string;
  artist: string;
  artworkUrl: string | null;
  totalTracks: number;
  completedTracks: number;
  steps: WorkflowJobStep[];
  errorMessage: string | null;
  artifact: GitHubArtifact | null;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DownloadsTabView: React.FC<DownloadsTabViewProps> = ({
  prefillQuery,
  prefillMeta,
  onClearPrefill,
  records,
  onAddDownloadRecord,
  onClearRecords,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<LinkInspection | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<ActiveDownloadJob | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [tickNow, setTickNow] = useState(() => Date.now());
  const autoSaveLockRef = useRef<string | null>(null);

  const inspectUrl = useCallback(async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('ytsearch1:')) {
      setInspection(null);
      return;
    }
    try {
      new URL(trimmed);
    } catch {
      return;
    }

    setInspecting(true);
    setInputError(null);
    try {
      const res = await fetch('/api/inspect-link', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url: trimmed}),
      });
      const data = (await res.json()) as LinkInspection & {error?: string};
      if (res.ok) {
        setInspection(data);
      } else {
        setInspection(null);
        setInputError(data.error || 'Could not read that link.');
      }
    } catch {
      setInspection(null);
    } finally {
      setInspecting(false);
    }
  }, []);

  // Auto-inspect link shortly after pasting or typing a URL
  useEffect(() => {
    const trimmed = urlInput.trim();
    if (!trimmed || trimmed.startsWith('ytsearch1:')) {
      setInspection(null);
      return;
    }
    const timer = setTimeout(() => {
      void inspectUrl(trimmed);
    }, 380);
    return () => clearTimeout(timer);
  }, [urlInput, inspectUrl]);

  const triggerBrowserSave = useCallback(
    async (artifact: GitHubArtifact, jobTitle: string, isPlaylist: boolean) => {
      const downloadEndpoint = `/api/downloads/${encodeURIComponent(String(artifact.id))}/file`;
      const defaultExtension = isPlaylist ? 'zip' : 'mp3';
      let resolvedFilename = artifact.name || `cemify-download.${defaultExtension}`;
      let detectedFormat = artifact.format || (isPlaylist ? 'ZIP' : 'MP3');
      const isLargeOrPlaylist =
        isPlaylist || detectedFormat === 'ZIP' || (artifact.size_in_bytes || 0) > 20 * 1024 * 1024;

      if (isLargeOrPlaylist) {
        // Stream directly to browser Downloads via hidden iframe (avoids 100MB JS Blob memory & never navigates main iframe)
        const dlFrame = document.createElement('iframe');
        dlFrame.style.display = 'none';
        dlFrame.title = 'Cemify file download';
        dlFrame.src = downloadEndpoint;
        document.body.appendChild(dlFrame);
        setTimeout(() => {
          dlFrame.remove();
        }, 60000);
      } else {
        try {
          const res = await fetch(downloadEndpoint);
          if (!res.ok) throw new Error('Download failed');

          const contentDisposition = res.headers.get('content-disposition') || '';
          const match = contentDisposition.match(/filename="?([^";]+)"?/i);
          if (match?.[1]) {
            resolvedFilename = match[1].trim();
          }

          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (contentType.includes('zip') || resolvedFilename.toLowerCase().endsWith('.zip')) {
            detectedFormat = 'ZIP';
          } else {
            const ext = resolvedFilename.split('.').pop()?.toUpperCase();
            detectedFormat = ext && ext.length <= 5 ? ext : 'MP3';
          }

          const blob = await res.blob();
          const blobUrl = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = blobUrl;
          anchor.download = resolvedFilename;
          anchor.style.display = 'none';
          document.body.appendChild(anchor);
          anchor.click();
          setTimeout(() => {
            anchor.remove();
            URL.revokeObjectURL(blobUrl);
          }, 1000);
        } catch {
          const dlFrame = document.createElement('iframe');
          dlFrame.style.display = 'none';
          dlFrame.title = 'Cemify file download';
          dlFrame.src = downloadEndpoint;
          document.body.appendChild(dlFrame);
          setTimeout(() => {
            dlFrame.remove();
          }, 60000);
        }
      }

      onAddDownloadRecord({
        id: `dl-${Date.now()}`,
        title: jobTitle || resolvedFilename,
        subtitle:
          detectedFormat === 'ZIP' ? 'Playlist ZIP archive' : `Full ${detectedFormat} track`,
        kind: detectedFormat === 'ZIP' ? 'Playlist ZIP' : 'MP3 Track',
        format: detectedFormat,
        timestamp: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
        status: 'Completed',
      });
    },
    [onAddDownloadRecord]
  );

  const startDownloadJob = useCallback(
    async (
      targetUrl: string,
      meta?: {title: string; artist: string; artworkUrl: string | null; isPlaylist: boolean}
    ) => {
      const trimmed = targetUrl.trim();
      if (!trimmed) {
        setInputError('Please enter a song or playlist link.');
        return;
      }

      setInputError(null);
      autoSaveLockRef.current = null;
      const now = Date.now();

      setActiveJob({
        targetUrl: trimmed,
        title: meta?.title || trimmed.replace(/^ytsearch1:/, ''),
        artist: meta?.artist || 'Preparing audio',
        artworkUrl: meta?.artworkUrl || null,
        isPlaylist: Boolean(meta?.isPlaylist),
        dispatchedAtMs: now,
        jobId: null,
        status: 'starting',
        progressPct: 8,
        phaseLabel: 'Starting download...',
        etaSeconds: 20,
        steps: [],
        artifact: null,
        autoTriggered: false,
        errorMessage: null,
      });

      try {
        const res = await fetch('/api/downloads/start', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            url: trimmed,
            title: meta?.title,
            artist: meta?.artist,
            artworkUrl: meta?.artworkUrl,
            isPlaylist: meta?.isPlaylist,
          }),
        });
        const data = (await res.json()) as {
          jobId?: string;
          title?: string;
          artist?: string;
          artworkUrl?: string | null;
          isPlaylist?: boolean;
          error?: string;
        };
        if (!res.ok || !data.jobId) {
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'failed',
                  phaseLabel: 'Download unavailable',
                  etaSeconds: 0,
                  errorMessage: data.error || 'Could not start download for this link.',
                }
              : null
          );
          return;
        }

        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                jobId: data.jobId!,
                title: data.title || prev.title,
                artist: data.artist || prev.artist,
                artworkUrl: data.artworkUrl || prev.artworkUrl,
                isPlaylist: Boolean(data.isPlaylist ?? prev.isPlaylist),
                status: 'running',
                progressPct: 12,
                phaseLabel: 'Inspecting link...',
              }
            : null
        );
      } catch {
        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                status: 'failed',
                phaseLabel: 'Network error',
                etaSeconds: 0,
                errorMessage: 'Could not reach server to start download.',
              }
            : null
        );
      }
    },
    []
  );

  // Handle 1-click Download triggered from Browse tab
  useEffect(() => {
    if (prefillQuery) {
      const displayTitle = prefillMeta?.title || prefillQuery.replace(/^ytsearch1:/, '');
      setUrlInput(displayTitle);
      void startDownloadJob(prefillQuery, {
        title: displayTitle,
        artist: prefillMeta?.artist || 'Track',
        artworkUrl: prefillMeta?.coverUrl || null,
        isPlaylist: false,
      });
      onClearPrefill();
    }
  }, [prefillQuery, prefillMeta, onClearPrefill, startDownloadJob]);

  // Smooth 1-second timer tick for ETA countdown while active
  useEffect(() => {
    if (!activeJob || activeJob.status === 'ready' || activeJob.status === 'failed') {
      return;
    }
    const id = window.setInterval(() => {
      setTickNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeJob]);

  // Poll live direct download job every 1s while active
  useEffect(() => {
    if (!activeJob || !activeJob.jobId || activeJob.status === 'ready' || activeJob.status === 'failed') {
      return;
    }

    let cancelled = false;
    const jobId = activeJob.jobId;

    const poll = async () => {
      try {
        const res = await fetch(`/api/downloads/${encodeURIComponent(jobId)}`);
        if (!res.ok) return;
        const data = (await res.json()) as ServerJobStatusResponse;
        if (cancelled) return;

        if (data.status === 'ready' && data.artifact) {
          const artifact = data.artifact;
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  title: data.title || prev.title,
                  artist: data.artist || prev.artist,
                  artworkUrl: data.artworkUrl || prev.artworkUrl,
                  isPlaylist: data.isPlaylist,
                  status: 'ready',
                  progressPct: 100,
                  phaseLabel: 'Ready',
                  etaSeconds: 0,
                  steps: data.steps || [],
                  artifact,
                }
              : null
          );

          const lockId = String(artifact.id);
          if (autoSaveLockRef.current !== lockId) {
            autoSaveLockRef.current = lockId;
            void triggerBrowserSave(artifact, data.title || activeJob.title, data.isPlaylist);
            setActiveJob((prev) => (prev ? {...prev, autoTriggered: true} : null));
          }
        } else if (data.status === 'failed') {
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'failed',
                  progressPct: 100,
                  phaseLabel: 'Download failed',
                  etaSeconds: 0,
                  steps: data.steps || [],
                  errorMessage:
                    data.errorMessage || 'Could not extract audio from this link. Try another URL.',
                }
              : null
          );
        } else {
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  title: data.title || prev.title,
                  artist: data.artist || prev.artist,
                  artworkUrl: data.artworkUrl || prev.artworkUrl,
                  isPlaylist: data.isPlaylist,
                  status: 'running',
                  progressPct: Math.max(prev.progressPct, data.progressPct),
                  phaseLabel: data.phaseLabel,
                  etaSeconds: data.etaSeconds,
                  steps: data.steps || [],
                }
              : null
          );
        }
      } catch {
        // Keep polling on transient network blip
      }
    };

    void poll();
    const intervalId = window.setInterval(() => {
      void poll();
    }, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeJob, triggerBrowserSave]);

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    void startDownloadJob(urlInput, {
      title: inspection?.title || urlInput.trim(),
      artist: inspection?.author || 'Audio link',
      artworkUrl: inspection?.thumbnailUrl || null,
      isPlaylist: Boolean(inspection?.isPlaylist),
    });
  };

  const liveEtaDisplay =
    activeJob && (activeJob.status === 'starting' || activeJob.status === 'running')
      ? Math.max(
          2,
          activeJob.etaSeconds - Math.min(4, Math.floor((tickNow - activeJob.dispatchedAtMs) / 1000) % 5)
        )
      : 0;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 pb-10 space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
          Download music
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400 mt-1">
          Enter a song or playlist link. Playlists are packaged as a ZIP automatically.
        </p>
      </div>

      {/* Main Clean Link Card */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[#141419] border border-white/[0.08] space-y-5">
        <form onSubmit={handleSubmitForm} className="space-y-3">
          <label htmlFor="cemify-song-link" className="block text-xs font-medium text-zinc-300">
            Enter playlist or song link
          </label>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <IconLinkDownload className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="cemify-song-link"
                type="text"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setInputError(null);
                }}
                placeholder="https://www.youtube.com/watch?v=... or playlist link"
                className="w-full bg-[#0B0B0F] border border-white/[0.1] rounded-xl pl-10 pr-3 py-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FA233B]"
              />
            </div>

            <button
              type="submit"
              disabled={!urlInput.trim() || activeJob?.status === 'starting' || activeJob?.status === 'running'}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#FA233B] hover:bg-[#E11D33] text-sm font-semibold text-white disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>Download</span>
            </button>
          </div>
        </form>

        {inputError && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{inputError}</span>
          </div>
        )}

        {/* Detected Song / Playlist Artwork Preview */}
        {(inspecting || inspection) && !activeJob && (
          <div className="flex items-center gap-4 p-3.5 rounded-xl bg-[#0B0B0F] border border-white/[0.08]">
            {inspection?.thumbnailUrl ? (
              <img
                src={inspection.thumbnailUrl}
                alt={inspection.title}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-lg object-cover shrink-0 bg-zinc-900"
              />
            ) : (
              <div className="w-16 h-16 rounded-lg bg-zinc-900 border border-white/[0.07] flex items-center justify-center shrink-0 text-zinc-400">
                {inspecting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Music2 className="w-5 h-5 text-[#FA233B]" />}
              </div>
            )}

            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-xs text-zinc-400">
                {inspecting
                  ? 'Reading link...'
                  : `${inspection?.provider} · ${
                      inspection?.isPlaylist
                        ? `Playlist${inspection.trackCount && inspection.trackCount > 1 ? ` (${inspection.trackCount} tracks)` : ''} · ZIP`
                        : 'Single track'
                    }`}
              </div>
              <div className="text-sm font-semibold text-white truncate">
                {inspection?.title || 'Loading title...'}
              </div>
              {inspection?.author && (
                <div className="text-xs text-zinc-400 truncate">{inspection.author}</div>
              )}
            </div>
          </div>
        )}

        {/* Active Live Progress Card */}
        {activeJob && (
          <div className="p-4 sm:p-5 rounded-xl bg-[#0B0B0F] border border-white/[0.08] space-y-4">
            {/* Artwork + Title + Status */}
            <div className="flex items-center gap-4">
              {activeJob.artworkUrl ? (
                <img
                  src={activeJob.artworkUrl}
                  alt={activeJob.title}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-lg object-cover shrink-0 bg-zinc-900"
                />
              ) : (
                <div className="w-14 h-14 rounded-lg bg-zinc-900 border border-white/[0.07] flex items-center justify-center shrink-0">
                  <Music2 className="w-5 h-5 text-[#FA233B]" />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-sm font-semibold text-white truncate">{activeJob.title}</div>
                <div className="text-xs text-zinc-400 truncate">
                  {activeJob.artist} · {activeJob.isPlaylist ? 'Playlist ZIP' : 'Audio file'}
                </div>
              </div>

              <div className="shrink-0 text-right">
                {activeJob.status === 'ready' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Complete</span>
                  </span>
                ) : activeJob.status === 'failed' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400">
                    <AlertCircle className="w-4 h-4" />
                    <span>Failed</span>
                  </span>
                ) : (
                  <span className="font-mono text-xs tabular-nums text-zinc-300">
                    {activeJob.progressPct}%
                  </span>
                )}
              </div>
            </div>

            {/* Live Progress Bar + Estimated Time */}
            <div className="space-y-2">
              <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  style={{width: `${activeJob.progressPct}%`}}
                  className={`h-full rounded-full transition-all duration-500 ${
                    activeJob.status === 'failed'
                      ? 'bg-red-500'
                      : activeJob.status === 'ready'
                      ? 'bg-emerald-500'
                      : 'bg-[#FA233B]'
                  }`}
                />
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-300 truncate">{activeJob.phaseLabel}</span>
                <div className="flex items-center gap-3 shrink-0">
                  {(activeJob.status === 'starting' || activeJob.status === 'running') && (
                    <span className="font-mono tabular-nums text-zinc-400">
                      ~{liveEtaDisplay}s remaining
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setAdvancedOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-zinc-400 hover:text-white transition-colors"
                  >
                    {advancedOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>Details</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Expandable Advanced Progress Steps */}
            {advancedOpen && (
              <div className="pt-3 border-t border-white/[0.06] space-y-2">
                {activeJob.steps.length === 0 ? (
                  <div className="text-xs text-zinc-500">
                    Waiting for runner steps to report...
                  </div>
                ) : (
                  activeJob.steps.map((step) => (
                    <div
                      key={step.number}
                      className="flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {step.status === 'completed' ? (
                          step.conclusion === 'success' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          )
                        ) : step.status === 'in_progress' ? (
                          <Loader2 className="w-3.5 h-3.5 text-[#FA233B] animate-spin shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
                        )}
                        <span
                          className={`truncate ${
                            step.status === 'in_progress'
                              ? 'text-white font-medium'
                              : step.status === 'completed'
                              ? 'text-zinc-300'
                              : 'text-zinc-500'
                          }`}
                        >
                          {step.name}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                        {step.status === 'completed'
                          ? step.conclusion || 'done'
                          : step.status === 'in_progress'
                          ? 'running'
                          : 'pending'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Error Message */}
            {activeJob.errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-300">
                {activeJob.errorMessage}
              </div>
            )}

            {/* Ready Fallback Download Button (in case Safari/Chrome suppressed auto-download) */}
            {activeJob.status === 'ready' && activeJob.artifact && (
              <div className="pt-3 border-t border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-zinc-300">
                  Your download should start automatically. Didn&apos;t prompt?
                </div>
                <a
                  href={`/api/downloads/${encodeURIComponent(String(activeJob.artifact.id))}/file`}
                  download={activeJob.artifact.name}
                  target="cemify-dl-frame"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Download {activeJob.isPlaylist ? 'ZIP' : 'File'}{' '}
                    {formatBytes(activeJob.artifact.size_in_bytes)
                      ? `(${formatBytes(activeJob.artifact.size_in_bytes)})`
                      : ''}
                  </span>
                </a>
                <iframe
                  name="cemify-dl-frame"
                  title="Cemify download frame"
                  className="hidden"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Recent Downloads */}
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
