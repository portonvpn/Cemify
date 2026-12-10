import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {fileURLToPath} from 'url';
import dotenv from 'dotenv';
import {
  inspectMediaTarget,
  startLocalDownloadJob,
  getDownloadJob,
} from './server/downloader.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const ALLOWED_FORMATS = new Set(['mp3', 'm4a', 'flac', 'opus', 'wav']);
const ALLOWED_QUALITIES = new Set(['320', '256', '192', '128', 'best']);
const ALLOWED_MODES = new Set(['auto', 'single', 'playlist']);
const OEMBED_ALLOWLIST = new Map<string, string>([
  ['youtube.com', 'https://www.youtube.com/oembed'],
  ['www.youtube.com', 'https://www.youtube.com/oembed'],
  ['m.youtube.com', 'https://www.youtube.com/oembed'],
  ['music.youtube.com', 'https://www.youtube.com/oembed'],
  ['youtu.be', 'https://www.youtube.com/oembed'],
  ['soundcloud.com', 'https://soundcloud.com/oembed'],
  ['on.soundcloud.com', 'https://soundcloud.com/oembed'],
  ['open.spotify.com', 'https://open.spotify.com/oembed'],
]);

const ITUNES_GENRE_CODES: Record<string, string> = {
  Pop: '14',
  'Hip-Hop/Rap': '18',
  Electronic: '7',
  'R&B/Soul': '15',
  Rock: '21',
  Alternative: '20',
  Country: '6',
  Jazz: '11',
};

const FALLBACK_COVERS = [
  '/src/assets/images/cemify_cover_midnight_pulse_1796907432823.jpg',
  '/src/assets/images/cemify_cover_solar_drift_1796907432608.jpg',
  '/src/assets/images/cemify_cover_velvet_echo_1796907431214.jpg',
  '/src/assets/images/cemify_cover_glass_horizon_1796907433326.jpg',
  '/src/assets/images/cemify_cover_kinetic_bloom_1796907431968.jpg',
];

function pickFallbackCover(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_COVERS[hash % FALLBACK_COVERS.length];
}

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.wav': 'audio/wav',
};

function sanitizeExtractedAudioFilename(rawName: string): string {
  const base = path.basename(rawName).replace(/[\r\n"\\/:*?<>|]+/g, '_').trim();
  const ascii = base.replace(/[^\x20-\x7E]/g, '').trim();
  return ascii || `cemify-track${path.extname(base) || '.mp3'}`;
}

function tryExtractSingleAudioFromZip(
  zipBuffer: Buffer
): {buffer: Buffer; filename: string; contentType: string} | null {
  if (zipBuffer.length < 22) return null;

  const minOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0 || totalEntries === 0xffff || cdOffset === 0xffffffff) {
    return null;
  }

  let cursor = cdOffset;
  const fileEntries: Array<{
    name: string;
    compressionMethod: number;
    compressedSize: number;
    localHeaderOffset: number;
  }> = [];

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      return null;
    }

    const compressionMethod = zipBuffer.readUInt16LE(cursor + 10);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const externalAttr = zipBuffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    if (nameStart + nameLen > zipBuffer.length) return null;
    const entryName = zipBuffer.subarray(nameStart, nameStart + nameLen).toString('utf8');

    const isDirectory = entryName.endsWith('/') || (externalAttr & 0x10) !== 0;
    if (!isDirectory) {
      fileEntries.push({
        name: entryName,
        compressionMethod,
        compressedSize,
        localHeaderOffset,
      });
      if (fileEntries.length > 1) {
        return null;
      }
    }

    cursor = nameStart + nameLen + extraLen + commentLen;
  }

  if (fileEntries.length !== 1) return null;
  const single = fileEntries[0];
  if (single.compressedSize === 0xffffffff) return null;

  const ext = path.extname(single.name).toLowerCase();
  const contentType = AUDIO_MIME_BY_EXT[ext];
  if (!contentType) return null;

  const lfh = single.localHeaderOffset;
  if (lfh + 30 > zipBuffer.length || zipBuffer.readUInt32LE(lfh) !== 0x04034b50) {
    return null;
  }

  const localNameLen = zipBuffer.readUInt16LE(lfh + 26);
  const localExtraLen = zipBuffer.readUInt16LE(lfh + 28);
  const dataStart = lfh + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + single.compressedSize;
  if (dataStart < 0 || dataEnd > zipBuffer.length) return null;

  const payload = zipBuffer.subarray(dataStart, dataEnd);
  try {
    let audioBuffer: Buffer;
    if (single.compressionMethod === 0) {
      audioBuffer = payload;
    } else if (single.compressionMethod === 8) {
      audioBuffer = zlib.inflateRawSync(payload);
    } else {
      return null;
    }

    return {
      buffer: audioBuffer,
      filename: sanitizeExtractedAudioFilename(single.name),
      contentType,
    };
  } catch {
    return null;
  }
}

function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower) || /^169\.254\./.test(lower)) {
    return true;
  }
  const match172 = lower.match(/^172\.(\d+)\./);
  if (match172) {
    const octet = Number(match172[1]);
    if (octet >= 16 && octet <= 31) {
      return true;
    }
  }
  return false;
}

function validateExternalMediaUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length < 8 || rawUrl.length > 2048) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (isBlockedHost(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function validateDispatchTarget(rawTarget: unknown): string | null {
  if (typeof rawTarget !== 'string') return null;
  const trimmed = rawTarget.trim();
  if (trimmed.startsWith('ytsearch1:')) {
    const query = trimmed.slice('ytsearch1:'.length).trim();
    if (!query || query.length > 160 || /[;&|`$<>]/.test(query) || query.startsWith('-')) {
      return null;
    }
    return `ytsearch1:${query}`;
  }
  const parsed = validateExternalMediaUrl(trimmed);
  return parsed ? parsed.toString() : null;
}

function validateGitHubIdentifier(value: unknown, pattern: RegExp): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120 || !pattern.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizeDownloadFilename(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const cleaned = raw.replace(/[^a-zA-Z0-9 ._-]/g, '_').trim().slice(0, 100);
  return cleaned || fallback;
}

interface ItunesResult {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  previewUrl?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  trackViewUrl?: string;
}

function normalizeItunesTrack(raw: ItunesResult) {
  const id = String(raw.trackId || '');
  const fallbackCoverUrl = pickFallbackCover(id);
  const rawArt = raw.artworkUrl100 || raw.artworkUrl60 || '';
  const coverUrl = rawArt ? rawArt.replace(/\/\d+x\d+bb\./, '/600x600bb.') : fallbackCoverUrl;
  const parsedYear = raw.releaseDate ? new Date(raw.releaseDate).getFullYear() : 2026;
  const year = Number.isFinite(parsedYear) && parsedYear > 1950 ? parsedYear : 2026;
  const fullSeconds = raw.trackTimeMillis ? Math.round(raw.trackTimeMillis / 1000) : 30;

  return {
    id,
    title: raw.trackName || 'Untitled Track',
    artist: raw.artistName || 'Unknown Artist',
    album: raw.collectionName || 'Single',
    genre: raw.primaryGenreName || 'Music',
    year,
    durationSeconds: fullSeconds,
    previewUrl: raw.previewUrl || '',
    coverUrl,
    fallbackCoverUrl,
    trackViewUrl: raw.trackViewUrl || '',
    sourceType: 'itunes-api' as const,
  };
}

function detectLinkMetadata(parsed: URL) {
  const host = parsed.hostname.toLowerCase();
  const full = parsed.toString();
  const pathLower = parsed.pathname.toLowerCase();

  let provider = 'Web Audio Link';
  if (host.includes('youtube') || host === 'youtu.be') {
    provider = host.includes('music.') ? 'YouTube Music' : 'YouTube';
  } else if (host.includes('soundcloud')) {
    provider = 'SoundCloud';
  } else if (host.includes('spotify')) {
    provider = 'Spotify';
  } else if (host.includes('bandcamp')) {
    provider = 'Bandcamp';
  } else if (host.includes('music.apple.com')) {
    provider = 'Apple Music';
  }

  const isPlaylist =
    parsed.searchParams.has('list') ||
    pathLower.includes('/playlist') ||
    pathLower.includes('/sets/') ||
    pathLower.includes('/album');

  return {
    provider,
    isPlaylist,
    normalizedUrl: full,
  };
}

function normalizeOwnerAndRepo(rawOwner: string, rawRepo: string) {
  let cleanOwner = rawOwner.trim().replace(/^@/, '').replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
  let cleanRepo = rawRepo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');

  if (cleanRepo.includes('/')) {
    const parts = cleanRepo.split('/').filter(Boolean);
    if (parts.length >= 2) {
      if (!cleanOwner) cleanOwner = parts[0];
      cleanRepo = parts[1];
    }
  }
  if (cleanOwner.includes('/')) {
    const parts = cleanOwner.split('/').filter(Boolean);
    cleanOwner = parts[0] || cleanOwner;
  }

  return {cleanOwner, cleanRepo};
}

function resolveGitHubContext(req: express.Request) {
  const headerToken = req.header('x-github-token')?.trim() || '';
  const token = headerToken || (process.env.GITHUB_TOKEN || '').trim();

  const rawOwner =
    (typeof req.query.owner === 'string' ? req.query.owner : req.body?.owner) ||
    process.env.GITHUB_OWNER ||
    '';
  const rawRepo =
    (typeof req.query.repo === 'string' ? req.query.repo : req.body?.repo) ||
    process.env.GITHUB_REPO ||
    '';
  const queryWorkflow = typeof req.query.workflowFile === 'string' ? req.query.workflowFile : req.body?.workflowFile;

  const {cleanOwner, cleanRepo} = normalizeOwnerAndRepo(String(rawOwner), String(rawRepo));

  const owner = validateGitHubIdentifier(cleanOwner, /^[a-zA-Z0-9-]+$/);
  const repo = validateGitHubIdentifier(cleanRepo, /^[a-zA-Z0-9_.-]+$/);
  const workflowFile = validateGitHubIdentifier(
    queryWorkflow || process.env.GITHUB_WORKFLOW_FILE || 'cemify-download.yml',
    /^[a-zA-Z0-9_.-]+\.ya?ml$/
  );

  return {token, owner, repo, workflowFile};
}

type WorkflowSyncResult = {
  status: 'up-to-date' | 'updated' | 'forbidden' | 'skipped' | 'error';
  branch?: string;
  remoteOutdated?: boolean;
};

let lastWorkflowSync: WorkflowSyncResult = {status: 'skipped'};
let inFlightWorkflowSync: Promise<WorkflowSyncResult> | null = null;

async function syncWorkflowFileOnGitHub(params?: {
  token?: string;
  owner?: string | null;
  repo?: string | null;
  workflowFile?: string | null;
}): Promise<WorkflowSyncResult> {
  const token = params?.token || (process.env.GITHUB_TOKEN || '').trim();
  const {cleanOwner, cleanRepo} = normalizeOwnerAndRepo(
    params?.owner ?? process.env.GITHUB_OWNER ?? '',
    params?.repo ?? process.env.GITHUB_REPO ?? ''
  );
  const owner = validateGitHubIdentifier(cleanOwner, /^[a-zA-Z0-9-]+$/);
  const repo = validateGitHubIdentifier(cleanRepo, /^[a-zA-Z0-9_.-]+$/);
  const workflowFile = validateGitHubIdentifier(
    params?.workflowFile || process.env.GITHUB_WORKFLOW_FILE || 'cemify-download.yml',
    /^[a-zA-Z0-9_.-]+\.ya?ml$/
  );

  if (!token || !owner || !repo || !workflowFile) {
    lastWorkflowSync = {status: 'skipped'};
    return lastWorkflowSync;
  }

  const localWorkflowPath = path.resolve(__dirname, '.github/workflows', path.basename(workflowFile));
  if (!fs.existsSync(localWorkflowPath)) {
    lastWorkflowSync = {status: 'skipped'};
    return lastWorkflowSync;
  }

  const localContent = fs.readFileSync(localWorkflowPath, 'utf8');
  const normalizeYaml = (text: string) => text.replace(/\r\n/g, '\n').trim();

  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    'User-Agent': 'Cemify-App',
  };

  try {
    const repoRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {headers: ghHeaders}
    );
    if (!repoRes.ok) {
      lastWorkflowSync = {status: repoRes.status === 403 || repoRes.status === 401 ? 'forbidden' : 'error'};
      return lastWorkflowSync;
    }

    const repoData = (await repoRes.json()) as {default_branch?: string};
    const branch = repoData.default_branch || 'main';
    const remotePath = `.github/workflows/${encodeURIComponent(path.basename(workflowFile))}`;
    const contentsUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${remotePath}?ref=${encodeURIComponent(branch)}`;

    const getRes = await fetch(contentsUrl, {headers: ghHeaders});
    let existingSha: string | undefined;
    let remoteContent = '';

    if (getRes.ok) {
      const remoteJson = (await getRes.json()) as {sha?: string; content?: string};
      existingSha = remoteJson.sha;
      if (typeof remoteJson.content === 'string') {
        remoteContent = Buffer.from(remoteJson.content.replace(/\n/g, ''), 'base64').toString('utf8');
      }
      if (normalizeYaml(remoteContent) === normalizeYaml(localContent)) {
        lastWorkflowSync = {status: 'up-to-date', branch};
        return lastWorkflowSync;
      }
    } else if (getRes.status !== 404) {
      lastWorkflowSync = {status: getRes.status === 403 ? 'forbidden' : 'error', branch};
      return lastWorkflowSync;
    }

    const putRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${remotePath}`,
      {
        method: 'PUT',
        headers: ghHeaders,
        body: JSON.stringify({
          message: 'Update Cemify downloader workflow',
          content: Buffer.from(localContent, 'utf8').toString('base64'),
          branch,
          ...(existingSha ? {sha: existingSha} : {}),
        }),
      }
    );

    if (putRes.ok) {
      lastWorkflowSync = {status: 'updated', branch};
      return lastWorkflowSync;
    }

    const remoteOutdated = !remoteContent.includes('--js-runtimes node');
    lastWorkflowSync = {
      status: putRes.status === 403 || putRes.status === 404 || putRes.status === 422 ? 'forbidden' : 'error',
      branch,
      remoteOutdated,
    };
    return lastWorkflowSync;
  } catch {
    lastWorkflowSync = {status: 'error'};
    return lastWorkflowSync;
  }
}

function ensureWorkflowSynced(params?: {
  token?: string;
  owner?: string | null;
  repo?: string | null;
  workflowFile?: string | null;
}): Promise<WorkflowSyncResult> {
  if (lastWorkflowSync.status === 'up-to-date' || lastWorkflowSync.status === 'updated') {
    return Promise.resolve(lastWorkflowSync);
  }
  if (!inFlightWorkflowSync) {
    inFlightWorkflowSync = syncWorkflowFileOnGitHub(params).finally(() => {
      inFlightWorkflowSync = null;
    });
  }
  return inFlightWorkflowSync;
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '128kb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, service: 'cemify', musicApi: 'itunes-public'});
  });

  // --- FAST MAINSTREAM MUSIC API (ITUNES TOP CHARTS + SEARCH) ---

  app.get('/api/music/charts', async (req, res) => {
    try {
      const genre = typeof req.query.genre === 'string' ? req.query.genre.trim() : 'Top Charts';
      const genreCode = ITUNES_GENRE_CODES[genre];
      const rssUrl = genreCode
        ? `https://itunes.apple.com/us/rss/topsongs/limit=24/genre=${genreCode}/json`
        : 'https://itunes.apple.com/us/rss/topsongs/limit=24/json';

      const rssRes = await fetch(rssUrl, {
        headers: {'User-Agent': 'Cemify-App/1.0'},
      });
      if (!rssRes.ok) {
        res.status(rssRes.status).json({error: 'Failed to load iTunes top charts.'});
        return;
      }

      const rssJson = (await rssRes.json()) as {
        feed?: {entry?: Array<{id?: {attributes?: {'im:id'?: string}}}>};
      };
      const ids = (rssJson.feed?.entry || [])
        .map((e) => e.id?.attributes?.['im:id'])
        .filter((id): id is string => Boolean(id && /^\d+$/.test(id)));

      if (ids.length === 0) {
        res.json({tracks: []});
        return;
      }

      const lookupRes = await fetch(`https://itunes.apple.com/lookup?id=${ids.join(',')}`, {
        headers: {'User-Agent': 'Cemify-App/1.0'},
      });
      if (!lookupRes.ok) {
        res.status(lookupRes.status).json({error: 'Failed to hydrate chart tracks.'});
        return;
      }

      const lookupJson = (await lookupRes.json()) as {results?: ItunesResult[]};
      const tracks = (lookupJson.results || [])
        .filter((item) => Boolean(item.trackId && item.previewUrl))
        .map(normalizeItunesTrack);

      res.json({tracks});
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch Apple/iTunes charts.',
      });
    }
  });

  app.get('/api/music/search', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({error: 'Search query is required.'});
      return;
    }

    try {
      const params = new URLSearchParams({
        term: query.slice(0, 120),
        media: 'music',
        entity: 'song',
        limit: '24',
      });
      const apiRes = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
        headers: {'User-Agent': 'Cemify-App/1.0'},
      });

      if (!apiRes.ok) {
        res.status(apiRes.status).json({error: `iTunes search returned ${apiRes.status}`});
        return;
      }

      const payload = (await apiRes.json()) as {results?: ItunesResult[]};
      const tracks = (payload.results || [])
        .filter((item) => Boolean(item.trackId && item.previewUrl))
        .map(normalizeItunesTrack);

      res.json({tracks});
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to search iTunes catalog.',
      });
    }
  });

  // Safe proxy for downloading 30s Apple CDN preview clips directly
  app.get('/api/music/preview-download', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const parsed = validateExternalMediaUrl(rawUrl);
    if (!parsed || parsed.hostname.toLowerCase() !== 'audio-ssl.itunes.apple.com') {
      res.status(400).json({error: 'Invalid iTunes preview URL.'});
      return;
    }

    const filename = sanitizeDownloadFilename(req.query.filename, 'cemify-preview');
    const outName = filename.toLowerCase().endsWith('.m4a') ? filename : `${filename}.m4a`;

    try {
      const upstream = await fetch(parsed.toString(), {
        headers: {'User-Agent': 'Cemify-App/1.0'},
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({error: 'Unable to fetch audio preview.'});
        return;
      }
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).json({error: 'Failed to proxy preview download.'});
    }
  });

  // --- GITHUB ACTIONS LINK & TRACK DOWNLOADER ROUTES ---

  app.get('/api/github/config', (_req, res) => {
    const owner = (process.env.GITHUB_OWNER || '').trim();
    const repo = (process.env.GITHUB_REPO || '').trim();
    const workflowFile = (process.env.GITHUB_WORKFLOW_FILE || 'cemify-download.yml').trim();
    const hasServerToken = Boolean((process.env.GITHUB_TOKEN || '').trim());

    res.json({
      configured: Boolean(hasServerToken && owner && repo),
      hasServerToken,
      owner,
      repo,
      workflowFile,
      workflowSyncStatus: lastWorkflowSync.status,
    });
  });

  app.post('/api/inspect-link', async (req, res) => {
    const parsed = validateExternalMediaUrl(req.body?.url);
    if (!parsed) {
      res.status(400).json({error: 'Please enter a valid http(s) song or playlist URL.'});
      return;
    }

    try {
      const inspected = await inspectMediaTarget(parsed.toString());
      res.json({
        provider: inspected.provider,
        isPlaylist: inspected.isPlaylist,
        normalizedUrl: inspected.normalizedUrl,
        title: inspected.title,
        author: inspected.author,
        thumbnailUrl: inspected.thumbnailUrl,
        trackCount: inspected.trackCount,
      });
    } catch {
      const detected = detectLinkMetadata(parsed);
      res.json({
        ...detected,
        title: detected.isPlaylist ? `${detected.provider} Playlist` : `${detected.provider} Audio Track`,
        author: detected.provider,
        thumbnailUrl: null,
        trackCount: 1,
      });
    }
  });

  // --- DIRECT ZERO-CONFIG SERVER DOWNLOADER & PLAYLIST ZIPPER ---

  app.post('/api/downloads/start', async (req, res) => {
    const rawTarget = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawTarget || rawTarget.length > 2048) {
      res.status(400).json({error: 'Please enter a song or playlist link.'});
      return;
    }

    if (/^https?:\/\//i.test(rawTarget)) {
      const parsed = validateExternalMediaUrl(rawTarget);
      if (!parsed) {
        res.status(400).json({error: 'Invalid or blocked URL.'});
        return;
      }
    }

    try {
      const job = await startLocalDownloadJob({
        url: rawTarget,
        title: typeof req.body?.title === 'string' ? req.body.title.slice(0, 200) : undefined,
        artist: typeof req.body?.artist === 'string' ? req.body.artist.slice(0, 160) : undefined,
        artworkUrl:
          typeof req.body?.artworkUrl === 'string' && /^https?:\/\//i.test(req.body.artworkUrl)
            ? req.body.artworkUrl
            : null,
        isPlaylist: Boolean(req.body?.isPlaylist),
      });

      res.status(202).json({
        jobId: job.id,
        title: job.title,
        artist: job.artist,
        artworkUrl: job.artworkUrl,
        isPlaylist: job.isPlaylist,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to start download.',
      });
    }
  });

  app.get('/api/downloads/:jobId', (req, res) => {
    const jobId = validateGitHubIdentifier(req.params.jobId, /^dl_[a-zA-Z0-9_-]+$/);
    if (!jobId) {
      res.status(400).json({error: 'Invalid download job ID.'});
      return;
    }

    const job = getDownloadJob(jobId);
    if (!job) {
      res.status(404).json({error: 'Download job expired or not found.'});
      return;
    }

    res.json({
      id: job.id,
      status: job.status,
      progressPct: job.progressPct,
      phaseLabel: job.phaseLabel,
      etaSeconds: job.etaSeconds,
      isPlaylist: job.isPlaylist,
      title: job.title,
      artist: job.artist,
      artworkUrl: job.artworkUrl,
      totalTracks: job.totalTracks,
      completedTracks: job.completedTracks,
      steps: job.steps,
      errorMessage: job.errorMessage,
      artifact:
        job.status === 'ready' && job.outputFilename
          ? {
              id: job.id,
              name: job.outputFilename,
              size_in_bytes: job.outputSizeBytes,
              format: job.outputContentType === 'application/zip' ? 'ZIP' : 'MP3',
            }
          : null,
    });
  });

  app.get('/api/downloads/:jobId/file', (req, res) => {
    const jobId = validateGitHubIdentifier(req.params.jobId, /^dl_[a-zA-Z0-9_-]+$/);
    if (!jobId) {
      res.status(400).json({error: 'Invalid download job ID.'});
      return;
    }

    const job = getDownloadJob(jobId);
    if (!job || job.status !== 'ready' || !job.outputFilePath || !fs.existsSync(job.outputFilePath)) {
      res.status(404).json({error: 'Download file is not ready or has expired.'});
      return;
    }

    const filename = job.outputFilename || (job.isPlaylist ? 'cemify-playlist.zip' : 'cemify-track.mp3');
    res.removeHeader('Content-Length');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Type');
    res.setHeader('Content-Type', job.outputContentType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }

    const stream = fs.createReadStream(job.outputFilePath, {highWaterMark: 256 * 1024});
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({error: 'Failed to stream download file.'});
      } else {
        res.end();
      }
    });
    req.on('close', () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    });
    stream.pipe(res);
  });

  app.post('/api/github/dispatch', async (req, res) => {
    const validatedTarget = validateDispatchTarget(req.body?.url);
    if (!validatedTarget) {
      res.status(400).json({error: 'Invalid song URL or search query.'});
      return;
    }

    const format = typeof req.body?.format === 'string' && ALLOWED_FORMATS.has(req.body.format) ? req.body.format : 'mp3';
    const quality =
      typeof req.body?.quality === 'string' && ALLOWED_QUALITIES.has(req.body.quality) ? req.body.quality : '320';
    const mode = typeof req.body?.mode === 'string' && ALLOWED_MODES.has(req.body.mode) ? req.body.mode : 'auto';
    const zipPlaylist = req.body?.zipPlaylist === false ? 'false' : 'true';
    const branch = validateGitHubIdentifier(req.body?.branch || 'main', /^[a-zA-Z0-9_./-]+$/) || 'main';

    const {token, owner, repo, workflowFile} = resolveGitHubContext(req);
    if (!token || !owner || !repo || !workflowFile) {
      res.status(400).json({
        error: 'Server runner secrets (GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO) are missing or formatted incorrectly.',
      });
      return;
    }

    const ghHeaders = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'Cemify-App',
    };

    const dispatchToWorkflow = (wfIdentifier: string | number, targetBranch: string) =>
      fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(String(wfIdentifier))}/dispatches`,
        {
          method: 'POST',
          headers: ghHeaders,
          body: JSON.stringify({
            ref: targetBranch,
            inputs: {
              url: validatedTarget,
              format,
              quality,
              mode,
              zip_playlist: zipPlaylist,
            },
          }),
        }
      );

    try {
      const syncResult = await ensureWorkflowSynced({token, owner, repo, workflowFile});
      if (syncResult.status === 'updated') {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      } else if (syncResult.status === 'forbidden' && syncResult.remoteOutdated) {
        res.status(403).json({
          error:
            'Your GitHub workflow file is outdated and GITHUB_TOKEN lacks permission to update it automatically. Enable "Contents: Read and write" and "Workflows: Read and write" on GITHUB_TOKEN (or push .github/workflows/cemify-download.yml).',
        });
        return;
      }

      let activeBranch = syncResult.branch || branch;
      let ghResponse = await dispatchToWorkflow(workflowFile, activeBranch);

      if (ghResponse.status === 404) {
        // Check repository & default branch
        const repoRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
          {headers: ghHeaders}
        );

        if (repoRes.status === 401) {
          res.status(401).json({error: 'GITHUB_TOKEN is invalid or expired.'});
          return;
        }
        if (repoRes.status === 404) {
          res.status(404).json({
            error: `Repository "${owner}/${repo}" was not found, or your GITHUB_TOKEN does not have access to it.`,
          });
          return;
        }

        if (repoRes.ok) {
          const repoData = (await repoRes.json()) as {default_branch?: string};
          const defaultBranch = repoData.default_branch || 'main';
          if (defaultBranch !== activeBranch) {
            activeBranch = defaultBranch;
            ghResponse = await dispatchToWorkflow(workflowFile, activeBranch);
          }

          if (ghResponse.status === 404) {
            const wfListRes = await fetch(
              `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows`,
              {headers: ghHeaders}
            );
            if (wfListRes.ok) {
              const wfList = (await wfListRes.json()) as {
                workflows?: Array<{id: number; path: string; name: string; state: string}>;
              };
              const matched = (wfList.workflows || []).find(
                (w) =>
                  w.path.endsWith(`/${workflowFile}`) ||
                  w.path.includes('cemify-download') ||
                  w.name.toLowerCase().includes('cemify')
              );
              if (matched) {
                ghResponse = await dispatchToWorkflow(matched.id, activeBranch);
              } else {
                res.status(404).json({
                  error: `Workflow ".github/workflows/${workflowFile}" was not found in "${owner}/${repo}" (branch: ${activeBranch}). Commit .github/workflows/cemify-download.yml on GitHub first.`,
                });
                return;
              }
            }
          }
        }
      }

      if (!ghResponse.ok) {
        const text = await ghResponse.text();
        res.status(ghResponse.status).json({
          error:
            ghResponse.status === 403
              ? 'GITHUB_TOKEN needs "Actions: Read and write" permission on this repository.'
              : `GitHub API returned ${ghResponse.status}`,
          details: text.slice(0, 300),
        });
        return;
      }

      res.status(202).json({
        dispatched: true,
        dispatchedAt: new Date().toISOString(),
        owner,
        repo,
        workflowFile,
        branch: activeBranch,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach download runner.',
      });
    }
  });

  app.get('/api/github/runs', async (req, res) => {
    const {token, owner, repo, workflowFile} = resolveGitHubContext(req);
    if (!token || !owner || !repo || !workflowFile) {
      res.status(400).json({error: 'Server runner secrets are not configured.'});
      return;
    }

    try {
      const ghHeaders = {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Cemify-App',
      };

      let ghResponse = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflowFile)}/runs?per_page=8`,
        {headers: ghHeaders}
      );

      if (ghResponse.status === 404) {
        ghResponse = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?per_page=8`,
          {headers: ghHeaders}
        );
      }

      if (!ghResponse.ok) {
        const text = await ghResponse.text();
        res.status(ghResponse.status).json({error: `Runner API error (${ghResponse.status})`, details: text.slice(0, 300)});
        return;
      }

      const data = (await ghResponse.json()) as {workflow_runs?: Array<Record<string, unknown>>};
      const runs = (data.workflow_runs || []).map((run) => ({
        id: run.id,
        status: run.status,
        conclusion: run.conclusion,
        created_at: run.created_at,
        updated_at: run.updated_at,
        html_url: run.html_url,
        display_title: run.display_title,
        run_number: run.run_number,
      }));

      res.json({runs});
    } catch (err) {
      res.status(502).json({error: err instanceof Error ? err.message : 'Failed to load workflow runs.'});
    }
  });

  app.get('/api/github/runs/:runId/jobs', async (req, res) => {
    const runId = validateGitHubIdentifier(req.params.runId, /^\d+$/);
    if (!runId) {
      res.status(400).json({error: 'Invalid run ID.'});
      return;
    }

    const {token, owner, repo} = resolveGitHubContext(req);
    if (!token || !owner || !repo) {
      res.status(400).json({error: 'Server runner secrets are not configured.'});
      return;
    }

    try {
      const ghResponse = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs/${runId}/jobs`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'Cemify-App',
          },
        }
      );

      if (!ghResponse.ok) {
        res.status(ghResponse.status).json({error: `Runner API error (${ghResponse.status})`});
        return;
      }

      const data = (await ghResponse.json()) as {
        jobs?: Array<{
          id: number;
          name: string;
          status: string;
          conclusion: string | null;
          steps?: Array<{
            name: string;
            status: string;
            conclusion: string | null;
            number: number;
            started_at: string | null;
            completed_at: string | null;
          }>;
        }>;
      };

      const steps = (data.jobs?.[0]?.steps || []).map((s) => ({
        name: s.name,
        status: s.status,
        conclusion: s.conclusion,
        number: s.number,
        started_at: s.started_at,
        completed_at: s.completed_at,
      }));

      res.json({
        jobStatus: data.jobs?.[0]?.status || 'queued',
        steps,
      });
    } catch (err) {
      res.status(502).json({error: err instanceof Error ? err.message : 'Failed to load job steps.'});
    }
  });

  app.get('/api/github/runs/:runId/artifacts', async (req, res) => {
    const runId = validateGitHubIdentifier(req.params.runId, /^\d+$/);
    if (!runId) {
      res.status(400).json({error: 'Invalid run ID.'});
      return;
    }

    const {token, owner, repo} = resolveGitHubContext(req);
    if (!token || !owner || !repo) {
      res.status(400).json({error: 'Missing GitHub repository or token configuration.'});
      return;
    }

    try {
      const ghResponse = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs/${runId}/artifacts`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'Cemify-App',
          },
        }
      );

      if (!ghResponse.ok) {
        res.status(ghResponse.status).json({error: `GitHub API error (${ghResponse.status})`});
        return;
      }

      const data = (await ghResponse.json()) as {artifacts?: Array<Record<string, unknown>>};
      const artifacts = (data.artifacts || []).map((art) => ({
        id: art.id,
        name: art.name,
        size_in_bytes: art.size_in_bytes,
        expired: art.expired,
        created_at: art.created_at,
      }));

      res.json({artifacts});
    } catch (err) {
      res.status(502).json({error: err instanceof Error ? err.message : 'Failed to load artifacts.'});
    }
  });

  app.get('/api/github/artifacts/:artifactId/download', async (req, res) => {
    const artifactId = validateGitHubIdentifier(req.params.artifactId, /^\d+$/);
    if (!artifactId) {
      res.status(400).json({error: 'Invalid artifact ID.'});
      return;
    }

    const {token, owner, repo} = resolveGitHubContext(req);
    if (!token || !owner || !repo) {
      res.status(400).json({error: 'Missing GitHub repository or token configuration.'});
      return;
    }

    try {
      const ghResponse = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/artifacts/${artifactId}/zip`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'Cemify-App',
          },
          redirect: 'follow',
        }
      );

      if (!ghResponse.ok || !ghResponse.body) {
        res.status(ghResponse.status || 502).json({error: 'Unable to download artifact archive from GitHub.'});
        return;
      }

      const arrayBuffer = await ghResponse.arrayBuffer();
      const zipBuffer = Buffer.from(arrayBuffer);
      const extracted = tryExtractSingleAudioFromZip(zipBuffer);

      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Type');
      if (extracted) {
        res.setHeader('Content-Type', extracted.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${extracted.filename}"`);
        res.send(extracted.buffer);
        return;
      }

      const safeFilename = `cemify-playlist-${artifactId}.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.send(zipBuffer);
    } catch (err) {
      res.status(502).json({error: err instanceof Error ? err.message : 'Failed to proxy artifact download.'});
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cemify server running on http://0.0.0.0:${PORT}`);
    void ensureWorkflowSynced().then((result) => {
      if (result.status !== 'skipped') {
        console.log(`Cemify workflow sync: ${result.status}`);
      }
    });
  });
}

startServer();
