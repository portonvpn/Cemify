import express from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import dotenv from 'dotenv';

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

function resolveGitHubContext(req: express.Request) {
  const headerToken = req.header('x-github-token')?.trim() || '';
  const token = headerToken || (process.env.GITHUB_TOKEN || '').trim();

  const queryOwner = typeof req.query.owner === 'string' ? req.query.owner : req.body?.owner;
  const queryRepo = typeof req.query.repo === 'string' ? req.query.repo : req.body?.repo;
  const queryWorkflow = typeof req.query.workflowFile === 'string' ? req.query.workflowFile : req.body?.workflowFile;

  const owner = validateGitHubIdentifier(queryOwner || process.env.GITHUB_OWNER || '', /^[a-zA-Z0-9-]+$/);
  const repo = validateGitHubIdentifier(queryRepo || process.env.GITHUB_REPO || '', /^[a-zA-Z0-9_.-]+$/);
  const workflowFile = validateGitHubIdentifier(
    queryWorkflow || process.env.GITHUB_WORKFLOW_FILE || 'cemify-download.yml',
    /^[a-zA-Z0-9_.-]+\.ya?ml$/
  );

  return {token, owner, repo, workflowFile};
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
    });
  });

  app.post('/api/inspect-link', async (req, res) => {
    const parsed = validateExternalMediaUrl(req.body?.url);
    if (!parsed) {
      res.status(400).json({error: 'Please enter a valid http(s) song or playlist URL.'});
      return;
    }

    const detected = detectLinkMetadata(parsed);
    const oembedEndpoint = OEMBED_ALLOWLIST.get(parsed.hostname.toLowerCase());

    let title: string | null = null;
    let author: string | null = null;
    let thumbnailUrl: string | null = null;

    if (oembedEndpoint) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const oembedUrl = `${oembedEndpoint}?url=${encodeURIComponent(parsed.toString())}&format=json`;
        const response = await fetch(oembedUrl, {
          signal: controller.signal,
          headers: {'User-Agent': 'Cemify-Link-Inspector/1.0'},
        });
        clearTimeout(timer);

        if (response.ok) {
          const data = (await response.json()) as Record<string, unknown>;
          if (typeof data.title === 'string') title = data.title;
          if (typeof data.author_name === 'string') author = data.author_name;
          if (typeof data.thumbnail_url === 'string') thumbnailUrl = data.thumbnail_url;
        }
      } catch {
        // Fallback silently to structural URL metadata
      }
    }

    res.json({
      ...detected,
      title: title || (detected.isPlaylist ? `${detected.provider} Playlist` : `${detected.provider} Audio Track`),
      author: author || detected.provider,
      thumbnailUrl,
    });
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
        error: 'GitHub runner credentials are not configured yet. Add your Repo & PAT in the Downloads tab.',
      });
      return;
    }

    try {
      const ghResponse = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
            'User-Agent': 'Cemify-App',
          },
          body: JSON.stringify({
            ref: branch,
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

      if (!ghResponse.ok) {
        const text = await ghResponse.text();
        res.status(ghResponse.status).json({
          error: `GitHub API returned ${ghResponse.status}`,
          details: text.slice(0, 300),
        });
        return;
      }

      res.status(202).json({
        dispatched: true,
        owner,
        repo,
        workflowFile,
        branch,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach GitHub Actions API.',
      });
    }
  });

  app.get('/api/github/runs', async (req, res) => {
    const {token, owner, repo, workflowFile} = resolveGitHubContext(req);
    if (!token || !owner || !repo || !workflowFile) {
      res.status(400).json({error: 'Missing GitHub repository or token configuration.'});
      return;
    }

    try {
      const ghResponse = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflowFile)}/runs?per_page=8`,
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
        const text = await ghResponse.text();
        res.status(ghResponse.status).json({error: `GitHub API error (${ghResponse.status})`, details: text.slice(0, 300)});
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

      const safeFilename = `cemify-bundle-${artifactId}.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);

      const arrayBuffer = await ghResponse.arrayBuffer();
      res.send(Buffer.from(arrayBuffer));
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
  });
}

startServer();
