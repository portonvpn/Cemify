import fs from 'fs';
import path from 'path';
import os from 'os';
import {execFile} from 'child_process';
import {promisify} from 'util';

const execFileAsync = promisify(execFile);

const YTDLP_PATH = path.join(os.tmpdir(), 'cemify-yt-dlp');
const FFMPEG_PATH = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
const JOBS_TMP_ROOT = path.join(os.tmpdir(), 'cemify-jobs');

let ytdlpDownloadPromise: Promise<string> | null = null;

export interface ResolvedTrackItem {
  title: string;
  artist: string;
  query: string;
  directUrl?: string;
  expectedDurationSec?: number;
}

export interface InspectedTarget {
  provider: string;
  isPlaylist: boolean;
  normalizedUrl: string;
  title: string;
  author: string;
  thumbnailUrl: string | null;
  trackCount: number;
  tracks: ResolvedTrackItem[];
}

export interface DownloadJobStep {
  number: number;
  name: string;
  status: 'pending' | 'in_progress' | 'completed';
  conclusion: 'success' | 'failure' | null;
  started_at: string | null;
  completed_at: string | null;
}

export interface LocalDownloadJobState {
  id: string;
  targetUrl: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  isPlaylist: boolean;
  status: 'running' | 'ready' | 'failed';
  progressPct: number;
  phaseLabel: string;
  etaSeconds: number;
  totalTracks: number;
  completedTracks: number;
  createdAtMs: number;
  steps: DownloadJobStep[];
  outputFilePath: string | null;
  outputFilename: string | null;
  outputContentType: string | null;
  outputSizeBytes: number;
  errorMessage: string | null;
}

const activeJobs = new Map<string, LocalDownloadJobState>();

function isBlockedHostname(hostname: string): boolean {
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
    if (octet >= 16 && octet <= 31) return true;
  }
  return false;
}

export function sanitizeFileSegment(raw: string, fallback = 'Cemify_Audio'): string {
  const cleaned = raw
    .replace(/[\r\n"\\/:*?<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  const ascii = cleaned.replace(/[^\x20-\x7E]/g, '').trim();
  return ascii || fallback;
}

function cleanTrackQuery(title: string, artist: string): string {
  const cleanTitle = title
    .replace(/\((official\s*(music\s*)?video|lyric\s*video|audio|visualizer|performance\s*video|hd|4k|video\s*oficial|explicit)\)/gi, '')
    .replace(/\[(official\s*(music\s*)?video|lyrics?|audio|hd|4k)\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const cleanArtist = artist
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\bVEVO\b/gi, '')
    .trim();

  if (cleanArtist && !cleanTitle.toLowerCase().includes(cleanArtist.toLowerCase())) {
    return `${cleanArtist} ${cleanTitle}`.trim();
  }
  return cleanTitle || cleanArtist;
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function scoreCandidate(
  candidateTitle: string,
  candidateArtists: string,
  targetTitle: string,
  targetArtist: string
): number {
  const cTitle = candidateTitle.toLowerCase();
  const tTitle = targetTitle.toLowerCase();
  const cArtist = candidateArtists.toLowerCase();
  const tArtist = targetArtist.toLowerCase();

  let score = 0;
  if (cTitle === tTitle) score += 100;
  else if (cTitle.includes(tTitle) || tTitle.includes(cTitle)) score += 65;

  const tTitleWords = normalizeWords(tTitle);
  const cTitleWords = new Set(normalizeWords(cTitle));
  if (tTitleWords.length > 0) {
    const overlap = tTitleWords.filter((w) => cTitleWords.has(w)).length;
    score += Math.round((overlap / tTitleWords.length) * 50);
  }

  if (tArtist) {
    const tArtistWords = normalizeWords(tArtist);
    const cArtistWords = new Set(normalizeWords(cArtist));
    if (cArtist.includes(tArtist) || tArtist.includes(cArtist)) {
      score += 75;
    } else if (tArtistWords.length > 0) {
      const overlap = tArtistWords.filter((w) => cArtistWords.has(w)).length;
      score += Math.round((overlap / tArtistWords.length) * 60);
    }
  }

  // Prefer studio version unless user explicitly asked for remix/karaoke/instrumental/live
  for (const tag of ['karaoke', 'instrumental', 'ringtone', '8d audio', 'slowed', 'sped up']) {
    if (cTitle.includes(tag) && !tTitle.includes(tag)) {
      score -= 60;
    }
  }

  return score;
}

// Standard CRC-32 + ZIP builder (STORE mode for already-compressed MP3s -> instant & standard)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer, seed = 0): number {
  let c = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function measureFileCrcAndSize(filePath: string): {crc: number; size: number} {
  const fd = fs.openSync(filePath, 'r');
  const chunk = Buffer.allocUnsafe(256 * 1024);
  let runningCrc = 0;
  let totalSize = 0;
  try {
    while (true) {
      const bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (bytesRead <= 0) break;
      const slice = bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead);
      runningCrc = crc32(slice, runningCrc);
      totalSize += bytesRead;
    }
  } finally {
    fs.closeSync(fd);
  }
  return {crc: runningCrc, size: totalSize};
}

export function writeZipArchiveToFile(
  entries: Array<{name: string; filePath: string}>,
  destZipPath: string
): number {
  const outFd = fs.openSync(destZipPath, 'w');
  const centralChunks: Buffer[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const copyChunk = Buffer.allocUnsafe(256 * 1024);

  try {
    for (const entry of entries) {
      const cleanEntryName = entry.name.replace(/^\/+/, '').replace(/\.\.\//g, '');
      const nameBuf = Buffer.from(cleanEntryName, 'utf8');
      const {crc, size} = measureFileCrcAndSize(entry.filePath);

      const lfh = Buffer.alloc(30);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(20, 4);
      lfh.writeUInt16LE(0x0800, 6);
      lfh.writeUInt16LE(0, 8);
      lfh.writeUInt16LE(dosTime, 10);
      lfh.writeUInt16LE(dosDate, 12);
      lfh.writeUInt32LE(crc, 14);
      lfh.writeUInt32LE(size, 18);
      lfh.writeUInt32LE(size, 22);
      lfh.writeUInt16LE(nameBuf.length, 26);
      lfh.writeUInt16LE(0, 28);

      fs.writeSync(outFd, lfh);
      fs.writeSync(outFd, nameBuf);

      const inFd = fs.openSync(entry.filePath, 'r');
      try {
        while (true) {
          const bytesRead = fs.readSync(inFd, copyChunk, 0, copyChunk.length, null);
          if (bytesRead <= 0) break;
          fs.writeSync(outFd, copyChunk, 0, bytesRead);
        }
      } finally {
        fs.closeSync(inFd);
      }

      const cdh = Buffer.alloc(46);
      cdh.writeUInt32LE(0x02014b50, 0);
      cdh.writeUInt16LE(20, 4);
      cdh.writeUInt16LE(20, 6);
      cdh.writeUInt16LE(0x0800, 8);
      cdh.writeUInt16LE(0, 10);
      cdh.writeUInt16LE(dosTime, 12);
      cdh.writeUInt16LE(dosDate, 14);
      cdh.writeUInt32LE(crc, 16);
      cdh.writeUInt32LE(size, 20);
      cdh.writeUInt32LE(size, 24);
      cdh.writeUInt16LE(nameBuf.length, 28);
      cdh.writeUInt16LE(0, 30);
      cdh.writeUInt16LE(0, 32);
      cdh.writeUInt16LE(0, 34);
      cdh.writeUInt16LE(0, 36);
      cdh.writeUInt32LE(0, 38);
      cdh.writeUInt32LE(offset, 42);

      centralChunks.push(cdh, nameBuf);
      offset += 30 + nameBuf.length + size;
    }

    const centralDir = Buffer.concat(centralChunks);
    fs.writeSync(outFd, centralDir);

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    fs.writeSync(outFd, eocd);
  } finally {
    fs.closeSync(outFd);
  }

  return fs.statSync(destZipPath).size;
}

export async function ensureYtDlp(): Promise<string> {
  if (fs.existsSync(YTDLP_PATH)) {
    return YTDLP_PATH;
  }
  if (!ytdlpDownloadPromise) {
    ytdlpDownloadPromise = (async () => {
      const res = await fetch(
        'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp',
        {headers: {'User-Agent': 'Cemify-App/1.0'}}
      );
      if (!res.ok) {
        throw new Error(`Failed to fetch yt-dlp (${res.status})`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const tmpDest = `${YTDLP_PATH}.${Date.now()}`;
      fs.writeFileSync(tmpDest, buf, {mode: 0o755});
      fs.renameSync(tmpDest, YTDLP_PATH);
      return YTDLP_PATH;
    })().finally(() => {
      ytdlpDownloadPromise = null;
    });
  }
  return ytdlpDownloadPromise;
}

async function resolveSpotifyTarget(parsed: URL): Promise<InspectedTarget | null> {
  const match = parsed.pathname.match(/\/(playlist|album|track)\/([a-zA-Z0-9]+)/);
  if (!match) return null;

  const kind = match[1];
  const id = match[2];
  const embedUrl = `https://open.spotify.com/embed/${kind}/${id}`;
  const res = await fetch(embedUrl, {
    headers: {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'},
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;

  const html = await res.text();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextDataMatch) return null;

  const nextJson = JSON.parse(nextDataMatch[1]) as {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              name?: string;
              title?: string;
              subtitle?: string;
              artists?: Array<{name?: string}>;
              coverArt?: {sources?: Array<{url?: string; width?: number}>};
              visualIdentity?: {image?: Array<{url?: string}>};
              trackList?: Array<{title?: string; subtitle?: string}>;
            };
          };
        };
      };
    };
  };

  const entity = nextJson?.props?.pageProps?.state?.data?.entity;
  if (!entity) return null;

  const title = entity.name || entity.title || `Spotify ${kind}`;
  const author =
    entity.subtitle ||
    (entity.artists || []).map((a) => a.name).filter(Boolean).join(', ') ||
    'Spotify';

  const artSources = entity.coverArt?.sources || entity.visualIdentity?.image || [];
  const thumbnailUrl = artSources[0]?.url || null;

  const rawTracks = Array.isArray(entity.trackList) ? entity.trackList : [];
  const tracks: ResolvedTrackItem[] =
    rawTracks.length > 0
      ? rawTracks.map((t) => {
          const tTitle = t.title || title;
          const tArtist = (t.subtitle || author || '').replace(/\u00a0/g, ' ');
          return {
            title: tTitle,
            artist: tArtist,
            query: cleanTrackQuery(tTitle, tArtist),
          };
        })
      : [
          {
            title,
            artist: author,
            query: cleanTrackQuery(title, author),
          },
        ];

  const isPlaylist = kind === 'playlist' || kind === 'album' || tracks.length > 1;
  return {
    provider: 'Spotify',
    isPlaylist,
    normalizedUrl: parsed.toString(),
    title,
    author,
    thumbnailUrl,
    trackCount: tracks.length,
    tracks,
  };
}

async function resolveAppleMusicTarget(parsed: URL): Promise<InspectedTarget | null> {
  const res = await fetch(parsed.toString(), {
    headers: {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'},
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;

  const html = await res.text();
  const ogTitle =
    html.match(/<meta property="og:title" content="([^"]+)"/i)?.[1]?.replace(/\s+on Apple Music$/i, '') ||
    'Apple Music';
  const ogImage = html.match(/<meta property="og:image" content="([^"]+)"/i)?.[1] || null;

  const serializedMatch = html.match(
    /<script type="application\/json" id="serialized-server-data">([\s\S]*?)<\/script>/
  );
  const foundTracks: ResolvedTrackItem[] = [];
  const seen = new Set<string>();

  if (serializedMatch) {
    try {
      const data = JSON.parse(serializedMatch[1]) as unknown;
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const item of node) walk(item);
          return;
        }
        const rec = node as Record<string, unknown>;
        if (
          typeof rec.title === 'string' &&
          typeof rec.artistName === 'string' &&
          typeof rec.id === 'string'
        ) {
          const key = `${rec.title}::${rec.artistName}`;
          if (!seen.has(key)) {
            seen.add(key);
            foundTracks.push({
              title: rec.title,
              artist: rec.artistName,
              query: cleanTrackQuery(rec.title, rec.artistName),
            });
          }
        }
        for (const key of Object.keys(rec)) {
          walk(rec[key]);
        }
      };
      walk(data);
    } catch {
      // ignore parse fallback
    }
  }

  const pathLower = parsed.pathname.toLowerCase();
  const isPlaylist =
    pathLower.includes('/playlist') || pathLower.includes('/album') || foundTracks.length > 1;

  const tracks =
    foundTracks.length > 0
      ? foundTracks
      : [{title: ogTitle, artist: 'Apple Music', query: cleanTrackQuery(ogTitle, '')}];

  return {
    provider: 'Apple Music',
    isPlaylist,
    normalizedUrl: parsed.toString(),
    title: ogTitle,
    author: 'Apple Music',
    thumbnailUrl: ogImage,
    trackCount: tracks.length,
    tracks,
  };
}

async function resolveWithYtDlpFlat(
  url: string,
  provider: string
): Promise<InspectedTarget | null> {
  try {
    const ytdlp = await ensureYtDlp();
    const {stdout} = await execFileAsync(
      ytdlp,
      ['--flat-playlist', '--dump-single-json', '--no-warnings', '--playlist-end', '50', url],
      {timeout: 15000, maxBuffer: 12 * 1024 * 1024}
    );
    const json = JSON.parse(stdout) as {
      title?: string;
      uploader?: string;
      channel?: string;
      thumbnail?: string;
      thumbnails?: Array<{url?: string}>;
      duration?: number;
      webpage_url?: string;
      entries?: Array<{
        title?: string;
        uploader?: string;
        channel?: string;
        url?: string;
        webpage_url?: string;
        duration?: number;
      }>;
    };

    const rawEntries = Array.isArray(json.entries) ? json.entries.filter((e) => e && e.title) : [];
    const isPlaylist = rawEntries.length > 0;
    const title = json.title || `${provider} ${isPlaylist ? 'Playlist' : 'Track'}`;
    const author = json.uploader || json.channel || provider;
    const thumbnailUrl =
      json.thumbnail ||
      (Array.isArray(json.thumbnails) && json.thumbnails.length > 0
        ? json.thumbnails[json.thumbnails.length - 1]?.url || null
        : null);

    const tracks: ResolvedTrackItem[] = isPlaylist
      ? rawEntries.slice(0, 50).map((entry) => {
          const eTitle = entry.title || 'Track';
          const eArtist = entry.channel || entry.uploader || '';
          return {
            title: eTitle,
            artist: eArtist,
            query: cleanTrackQuery(eTitle, eArtist),
            directUrl: provider === 'SoundCloud' ? entry.url || entry.webpage_url : undefined,
            expectedDurationSec: entry.duration,
          };
        })
      : [
          {
            title,
            artist: author,
            query: cleanTrackQuery(title, author),
            directUrl: provider === 'SoundCloud' ? json.webpage_url || url : undefined,
            expectedDurationSec: json.duration,
          },
        ];

    return {
      provider,
      isPlaylist,
      normalizedUrl: url,
      title,
      author,
      thumbnailUrl,
      trackCount: tracks.length,
      tracks,
    };
  } catch {
    return null;
  }
}

export async function inspectMediaTarget(rawInput: string): Promise<InspectedTarget> {
  const trimmed = rawInput.trim();

  if (trimmed.startsWith('ytsearch1:')) {
    const q = trimmed.slice('ytsearch1:'.length).trim();
    const parts = q.split(' - ');
    const artist = parts.length > 1 ? parts[0].trim() : '';
    const title = parts.length > 1 ? parts.slice(1).join(' - ').trim() : q;
    return {
      provider: 'Cemify Audio',
      isPlaylist: false,
      normalizedUrl: trimmed,
      title: q,
      author: artist || 'Audio track',
      thumbnailUrl: null,
      trackCount: 1,
      tracks: [{title, artist, query: cleanTrackQuery(title, artist)}],
    };
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    parsed = null;
  }

  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    const parts = trimmed.split(' - ');
    const artist = parts.length > 1 ? parts[0].trim() : '';
    const title = parts.length > 1 ? parts.slice(1).join(' - ').trim() : trimmed;
    return {
      provider: 'Song Search',
      isPlaylist: false,
      normalizedUrl: trimmed,
      title: trimmed,
      author: artist || 'Track search',
      thumbnailUrl: null,
      trackCount: 1,
      tracks: [{title, artist, query: cleanTrackQuery(title, artist)}],
    };
  }

  if (isBlockedHostname(parsed.hostname)) {
    throw new Error('Blocked host.');
  }

  const host = parsed.hostname.toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();

  if (host.includes('spotify.com')) {
    const spotify = await resolveSpotifyTarget(parsed);
    if (spotify) return spotify;
  }

  if (host.includes('music.apple.com')) {
    const apple = await resolveAppleMusicTarget(parsed);
    if (apple) return apple;
  }

  if (host.includes('soundcloud.com')) {
    const sc = await resolveWithYtDlpFlat(parsed.toString(), 'SoundCloud');
    if (sc) return sc;
  }

  if (host.includes('youtube.com') || host === 'youtu.be') {
    const provider = host.includes('music.') ? 'YouTube Music' : 'YouTube';
    const looksPlaylist = parsed.searchParams.has('list') || pathLower.includes('/playlist');
    if (looksPlaylist) {
      const ytPl = await resolveWithYtDlpFlat(parsed.toString(), provider);
      if (ytPl && ytPl.tracks.length > 0) return ytPl;
    }

    try {
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.toString())}&format=json`,
        {signal: AbortSignal.timeout(4000)}
      );
      if (oembedRes.ok) {
        const data = (await oembedRes.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        const title = data.title || 'YouTube Audio';
        const author = data.author_name || provider;
        return {
          provider,
          isPlaylist: looksPlaylist,
          normalizedUrl: parsed.toString(),
          title,
          author,
          thumbnailUrl: data.thumbnail_url || null,
          trackCount: 1,
          tracks: [{title, artist: author, query: cleanTrackQuery(title, author)}],
        };
      }
    } catch {
      // fall through
    }
  }

  // Generic oEmbed or direct URL fallback
  const isPlaylistFallback =
    parsed.searchParams.has('list') ||
    pathLower.includes('/playlist') ||
    pathLower.includes('/sets/') ||
    pathLower.includes('/album');

  return {
    provider: host.replace(/^www\./, ''),
    isPlaylist: isPlaylistFallback,
    normalizedUrl: parsed.toString(),
    title: isPlaylistFallback ? 'Audio Playlist' : 'Audio Track',
    author: host.replace(/^www\./, ''),
    thumbnailUrl: null,
    trackCount: 1,
    tracks: [
      {
        title: path.basename(parsed.pathname) || parsed.toString(),
        artist: '',
        query: parsed.toString(),
        directUrl: parsed.toString(),
      },
    ],
  };
}

interface JioSaavnSong {
  name?: string;
  primaryArtists?: string;
  duration?: string | number;
  downloadUrl?: Array<{quality?: string; link?: string}>;
}

async function searchJioSaavn(query: string): Promise<JioSaavnSong[]> {
  const endpoints = [
    `https://jiosaavn-api-privatecvc2.vercel.app/search/songs?query=${encodeURIComponent(query)}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: {'User-Agent': 'Cemify-App/1.0'},
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {data?: {results?: JioSaavnSong[]}};
      if (Array.isArray(json.data?.results) && json.data.results.length > 0) {
        return json.data.results;
      }
    } catch {
      // try next
    }
  }
  return [];
}

async function transcodeToMp3(
  inputPath: string,
  outputMp3Path: string,
  title: string,
  artist: string,
  bitrate = '192k'
): Promise<void> {
  await execFileAsync(
    FFMPEG_PATH,
    [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-codec:a',
      'libmp3lame',
      '-b:a',
      bitrate,
      '-metadata',
      `title=${title}`,
      '-metadata',
      `artist=${artist || 'Unknown Artist'}`,
      outputMp3Path,
    ],
    {timeout: 45000}
  );
}

async function downloadViaJioSaavn(
  track: ResolvedTrackItem,
  workDir: string,
  outMp3Path: string,
  bitrate: string
): Promise<boolean> {
  const queries = [track.query];
  const shortTitle = cleanTrackQuery(track.title, '');
  if (shortTitle && shortTitle !== track.query) {
    queries.push(shortTitle);
  }

  let bestSong: JioSaavnSong | null = null;
  let bestScore = -1;

  for (const q of queries) {
    const results = await searchJioSaavn(q);
    for (const candidate of results.slice(0, 6)) {
      if (!candidate.downloadUrl?.length) continue;
      const s = scoreCandidate(
        candidate.name || '',
        candidate.primaryArtists || '',
        shortTitle || track.title,
        track.artist
      );
      if (s > bestScore) {
        bestScore = s;
        bestSong = candidate;
      }
    }
    if (bestScore >= 70) break;
  }

  if (!bestSong || bestScore < 25) {
    return false;
  }

  const urls = bestSong.downloadUrl || [];
  const preferred =
    urls.find((u) => u.quality === '320kbps')?.link ||
    urls.find((u) => u.quality === '160kbps')?.link ||
    urls[urls.length - 1]?.link;

  if (!preferred) return false;

  const audioRes = await fetch(preferred, {
    headers: {'User-Agent': 'Cemify-App/1.0'},
    signal: AbortSignal.timeout(25000),
  });
  if (!audioRes.ok) return false;

  const rawBuf = Buffer.from(await audioRes.arrayBuffer());
  if (rawBuf.length < 16384) return false;

  const tempInput = path.join(workDir, `src_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`);
  fs.writeFileSync(tempInput, rawBuf);
  try {
    await transcodeToMp3(tempInput, outMp3Path, track.title, track.artist, bitrate);
    return fs.existsSync(outMp3Path) && fs.statSync(outMp3Path).size > 8192;
  } finally {
    try {
      fs.unlinkSync(tempInput);
    } catch {
      // ignore
    }
  }
}

async function downloadViaSoundCloud(
  target: string,
  outMp3Path: string,
  requireFullTrack: boolean,
  bitrate: string
): Promise<boolean> {
  try {
    const ytdlp = await ensureYtDlp();
    const outTemplate = outMp3Path.replace(/\.mp3$/i, '.%(ext)s');
    const formatArg = requireFullTrack ? 'bestaudio[format_id!*=preview]' : 'bestaudio';
    const qualityK = bitrate.toUpperCase();
    await execFileAsync(
      ytdlp,
      [
        '--no-playlist',
        '--no-warnings',
        '-f',
        formatArg,
        '--extract-audio',
        '--audio-format',
        'mp3',
        '--audio-quality',
        qualityK,
        '--output',
        outTemplate,
        target,
      ],
      {timeout: 45000}
    );
    return fs.existsSync(outMp3Path) && fs.statSync(outMp3Path).size > 16384;
  } catch {
    return false;
  }
}

async function downloadViaItunesFallback(
  track: ResolvedTrackItem,
  workDir: string,
  outMp3Path: string,
  bitrate: string
): Promise<boolean> {
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(track.query)}&media=music&entity=song&limit=3`,
      {signal: AbortSignal.timeout(6000)}
    );
    if (!res.ok) return false;
    const data = (await res.json()) as {results?: Array<{previewUrl?: string}>};
    const previewUrl = data.results?.[0]?.previewUrl;
    if (!previewUrl) return false;

    const audioRes = await fetch(previewUrl, {signal: AbortSignal.timeout(15000)});
    if (!audioRes.ok) return false;

    const rawBuf = Buffer.from(await audioRes.arrayBuffer());
    const tempInput = path.join(workDir, `itunes_${Date.now()}.m4a`);
    fs.writeFileSync(tempInput, rawBuf);
    try {
      await transcodeToMp3(tempInput, outMp3Path, track.title, track.artist, bitrate);
      return fs.existsSync(outMp3Path) && fs.statSync(outMp3Path).size > 8192;
    } finally {
      try {
        fs.unlinkSync(tempInput);
      } catch {
        // ignore
      }
    }
  } catch {
    return false;
  }
}

async function resolveAndDownloadSingleTrack(
  track: ResolvedTrackItem,
  workDir: string,
  outMp3Path: string,
  bitrate: string
): Promise<boolean> {
  // 1. Direct non-SoundCloud / direct audio file URL
  if (track.directUrl && /\.(mp3|m4a|wav|flac|ogg)(\?|$)/i.test(track.directUrl)) {
    try {
      const res = await fetch(track.directUrl, {signal: AbortSignal.timeout(20000)});
      if (res.ok) {
        const raw = Buffer.from(await res.arrayBuffer());
        const tmpIn = path.join(workDir, `direct_${Date.now()}.audio`);
        fs.writeFileSync(tmpIn, raw);
        try {
          await transcodeToMp3(tmpIn, outMp3Path, track.title, track.artist, bitrate);
          if (fs.existsSync(outMp3Path) && fs.statSync(outMp3Path).size > 8192) {
            return true;
          }
        } finally {
          try {
            fs.unlinkSync(tmpIn);
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Direct SoundCloud URL (prefer non-preview full track)
  if (track.directUrl && track.directUrl.includes('soundcloud')) {
    if (await downloadViaSoundCloud(track.directUrl, outMp3Path, true, bitrate)) {
      return true;
    }
  }

  // 3. Full studio track search
  if (await downloadViaJioSaavn(track, workDir, outMp3Path, bitrate)) {
    return true;
  }

  // 4. SoundCloud full track search fallback
  if (await downloadViaSoundCloud(`scsearch1:${track.query}`, outMp3Path, true, bitrate)) {
    return true;
  }

  // 5. SoundCloud any match (or direct SC URL including previews)
  if (track.directUrl && track.directUrl.includes('soundcloud')) {
    if (await downloadViaSoundCloud(track.directUrl, outMp3Path, false, bitrate)) {
      return true;
    }
  }

  // 6. Final iTunes preview fallback so playlists don't break
  return downloadViaItunesFallback(track, workDir, outMp3Path, bitrate);
}

function cleanupOldJobs() {
  const cutoff = Date.now() - 25 * 60 * 1000;
  for (const [id, job] of activeJobs.entries()) {
    if (job.createdAtMs < cutoff) {
      activeJobs.delete(id);
      const dir = path.join(JOBS_TMP_ROOT, id);
      try {
        fs.rmSync(dir, {recursive: true, force: true});
      } catch {
        // ignore
      }
    }
  }
}

export function getDownloadJob(jobId: string): LocalDownloadJobState | null {
  return activeJobs.get(jobId) || null;
}

export async function startLocalDownloadJob(params: {
  url: string;
  title?: string;
  artist?: string;
  artworkUrl?: string | null;
  isPlaylist?: boolean;
}): Promise<LocalDownloadJobState> {
  cleanupOldJobs();
  fs.mkdirSync(JOBS_TMP_ROOT, {recursive: true});

  const jobId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowIso = new Date().toISOString();

  const job: LocalDownloadJobState = {
    id: jobId,
    targetUrl: params.url,
    title: params.title || params.url.replace(/^ytsearch1:/, ''),
    artist: params.artist || 'Resolving audio...',
    artworkUrl: params.artworkUrl || null,
    isPlaylist: Boolean(params.isPlaylist),
    status: 'running',
    progressPct: 10,
    phaseLabel: 'Inspecting link...',
    etaSeconds: 20,
    totalTracks: 1,
    completedTracks: 0,
    createdAtMs: Date.now(),
    steps: [
      {
        number: 1,
        name: 'Inspect target & load tracklist',
        status: 'in_progress',
        conclusion: null,
        started_at: nowIso,
        completed_at: null,
      },
      {
        number: 2,
        name: 'Download & encode MP3 audio',
        status: 'pending',
        conclusion: null,
        started_at: null,
        completed_at: null,
      },
      {
        number: 3,
        name: 'Package final download',
        status: 'pending',
        conclusion: null,
        started_at: null,
        completed_at: null,
      },
    ],
    outputFilePath: null,
    outputFilename: null,
    outputContentType: null,
    outputSizeBytes: 0,
    errorMessage: null,
  };

  activeJobs.set(jobId, job);

  void (async () => {
    const workDir = path.join(JOBS_TMP_ROOT, jobId);
    fs.mkdirSync(workDir, {recursive: true});

    try {
      const inspected = await inspectMediaTarget(params.url);
      job.title = params.title && params.title !== params.url ? params.title : inspected.title;
      job.artist = inspected.author || job.artist;
      job.artworkUrl = job.artworkUrl || inspected.thumbnailUrl;
      job.isPlaylist = inspected.isPlaylist || inspected.tracks.length > 1;
      job.totalTracks = inspected.tracks.length;

      job.steps[0].status = 'completed';
      job.steps[0].conclusion = 'success';
      job.steps[0].completed_at = new Date().toISOString();

      job.steps[1].status = 'in_progress';
      job.steps[1].started_at = new Date().toISOString();
      job.steps[1].name = job.isPlaylist
        ? `Download & encode tracks (0 / ${job.totalTracks})`
        : 'Download & encode MP3 audio';

      job.progressPct = 20;
      job.phaseLabel = job.isPlaylist
        ? `Downloading 0 of ${job.totalTracks} tracks...`
        : 'Downloading full audio...';
      job.etaSeconds = Math.max(8, Math.min(90, Math.ceil(job.totalTracks * 2.5)));

      const tracks = inspected.tracks;
      const downloadedEntries: Array<{index: number; name: string; mp3Path: string}> = [];
      let nextIdx = 0;
      const concurrency = Math.min(3, Math.max(1, tracks.length));
      const targetBitrate = job.isPlaylist ? '128k' : '192k';
      const dlStartMs = Date.now();

      const worker = async () => {
        while (true) {
          const i = nextIdx++;
          if (i >= tracks.length) break;
          const track = tracks[i];
          const safeBase = sanitizeFileSegment(
            track.artist && !track.title.toLowerCase().includes(track.artist.toLowerCase())
              ? `${track.artist} - ${track.title}`
              : track.title,
            `Track_${i + 1}`
          );
          const numberedPrefix = job.isPlaylist ? `${String(i + 1).padStart(2, '0')} - ` : '';
          const mp3Path = path.join(workDir, `track_${i}.mp3`);

          const ok = await resolveAndDownloadSingleTrack(track, workDir, mp3Path, targetBitrate);
          if (ok && fs.existsSync(mp3Path)) {
            downloadedEntries.push({
              index: i,
              name: `${numberedPrefix}${safeBase}.mp3`,
              mp3Path,
            });
          }

          job.completedTracks += 1;
          const ratio = job.completedTracks / tracks.length;
          const elapsedSec = (Date.now() - dlStartMs) / 1000;
          const avgPerTrack = elapsedSec / Math.max(1, job.completedTracks);
          const remainingTracks = tracks.length - job.completedTracks;

          job.progressPct = Math.min(90, Math.round(20 + ratio * 70));
          job.etaSeconds = Math.max(2, Math.round(remainingTracks * avgPerTrack + 2));
          job.phaseLabel = job.isPlaylist
            ? `Downloading ${job.completedTracks} of ${tracks.length} tracks...`
            : 'Encoding MP3 audio...';
          job.steps[1].name = job.isPlaylist
            ? `Download & encode tracks (${job.completedTracks} / ${tracks.length})`
            : 'Download & encode MP3 audio';
        }
      };

      await Promise.all(Array.from({length: concurrency}, () => worker()));

      if (downloadedEntries.length === 0) {
        throw new Error('Could not extract playable audio from this link. Try a different link or song.');
      }

      downloadedEntries.sort((a, b) => a.index - b.index);

      job.steps[1].status = 'completed';
      job.steps[1].conclusion = 'success';
      job.steps[1].completed_at = new Date().toISOString();

      job.steps[2].status = 'in_progress';
      job.steps[2].started_at = new Date().toISOString();
      job.steps[2].name = job.isPlaylist ? 'Package playlist ZIP archive' : 'Finalize MP3 track';
      job.progressPct = 95;
      job.phaseLabel = job.isPlaylist ? 'Creating ZIP archive...' : 'Finalizing MP3...';
      job.etaSeconds = 2;

      if (!job.isPlaylist && downloadedEntries.length === 1) {
        const single = downloadedEntries[0];
        const stat = fs.statSync(single.mp3Path);
        job.outputFilePath = single.mp3Path;
        job.outputFilename = single.name;
        job.outputContentType = 'audio/mpeg';
        job.outputSizeBytes = stat.size;
      } else {
        const folderName = sanitizeFileSegment(job.title, 'Cemify_Playlist');
        const zipEntries = downloadedEntries.map((item) => ({
          name: `${folderName}/${item.name}`,
          filePath: item.mp3Path,
        }));
        const zipPath = path.join(workDir, `${folderName}.zip`);
        const zipSize = writeZipArchiveToFile(zipEntries, zipPath);

        job.outputFilePath = zipPath;
        job.outputFilename = `${folderName}.zip`;
        job.outputContentType = 'application/zip';
        job.outputSizeBytes = zipSize;
      }

      job.steps[2].status = 'completed';
      job.steps[2].conclusion = 'success';
      job.steps[2].completed_at = new Date().toISOString();
      job.status = 'ready';
      job.progressPct = 100;
      job.phaseLabel = 'Ready';
      job.etaSeconds = 0;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed.';
      for (const s of job.steps) {
        if (s.status === 'in_progress') {
          s.status = 'completed';
          s.conclusion = 'failure';
          s.completed_at = new Date().toISOString();
        }
      }
      job.status = 'failed';
      job.progressPct = 100;
      job.phaseLabel = 'Download failed';
      job.etaSeconds = 0;
      job.errorMessage = msg;
    }
  })();

  return job;
}
