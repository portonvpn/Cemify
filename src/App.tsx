import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AnimatePresence, motion} from 'motion/react';
import {COVER_IMAGES} from './data/catalog';
import {DownloadRecord, GitHubRunnerConfig, MainTab, MobileTab, Track} from './types';
import {CemifyAudioEngine} from './utils/audioEngine';
import {FloatingTopIslands, MobileBottomNav} from './components/FloatingTopIslands';
import {BrowseSongsView} from './components/BrowseSongsView';
import {DownloadsTabView} from './components/DownloadsTabView';
import {PlayerBar} from './components/PlayerBar';

function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'cemify-audio';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<MainTab>('browse');
  const [mobileTab, setMobileTab] = useState<MobileTab>('browse');

  const [apiTracks, setApiTracks] = useState<Track[]>([]);
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [activeGenre, setActiveGenre] = useState<string>('Top Charts');
  const [searchQuery, setSearchQuery] = useState('');

  const [isLoadingCatalog, setIsLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [queueTracks, setQueueTracks] = useState<Track[]>([]);
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.82);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);

  const [downloadingPreviewId, setDownloadingPreviewId] = useState<string | null>(null);
  const [dispatchingTrackId, setDispatchingTrackId] = useState<string | null>(null);
  const [prefillDownloadQuery, setPrefillDownloadQuery] = useState<string | null>(null);
  const [downloadRecords, setDownloadRecords] = useState<DownloadRecord[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [ghConfig, setGhConfig] = useState<GitHubRunnerConfig | null>(null);

  const engineRef = useRef<CemifyAudioEngine | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  useEffect(() => {
    fetch('/api/github/config')
      .then((r) => r.json())
      .then((d: GitHubRunnerConfig) => setGhConfig(d))
      .catch(() => {});
  }, []);

  const fetchChartsOrSearch = useCallback(async (genre: string, query: string) => {
    if (genre === 'Local Files' && !query.trim()) {
      setIsLoadingCatalog(false);
      setCatalogError(null);
      return;
    }

    setIsLoadingCatalog(true);
    setCatalogError(null);
    try {
      const url = query.trim()
        ? `/api/music/search?q=${encodeURIComponent(query.trim())}`
        : `/api/music/charts?genre=${encodeURIComponent(genre)}`;

      const res = await fetch(url);
      const data = (await res.json()) as {tracks?: Track[]; error?: string};
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load tracks.');
      }

      const fetched = data.tracks || [];
      setApiTracks(fetched);
      setQueueTracks((prev) => (prev.length === 0 ? fetched : prev));
      setCurrentTrack((prev) => prev || fetched[0] || null);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to fetch songs.');
    } finally {
      setIsLoadingCatalog(false);
    }
  }, []);

  // Debounced live iTunes search / instant chart switch
  useEffect(() => {
    const timer = setTimeout(
      () => {
        void fetchChartsOrSearch(activeGenre, searchQuery);
      },
      searchQuery.trim() ? 280 : 0
    );
    return () => clearTimeout(timer);
  }, [activeGenre, searchQuery, fetchChartsOrSearch]);

  const allKnownTracks = useMemo(() => [...localTracks, ...apiTracks], [localTracks, apiTracks]);

  const handlePlayTrack = useCallback(
    async (track: Track) => {
      const engine = engineRef.current;
      if (!engine) return;

      const list = activeGenre === 'Local Files' && !searchQuery.trim() ? localTracks : apiTracks;
      if (list.length > 0) {
        setQueueTracks(list);
      }

      if (currentTrack?.id === track.id) {
        if (isPlaying) {
          engine.pause();
          setIsPlaying(false);
        } else {
          setIsLoadingAudio(true);
          try {
            await engine.loadAndPlay(track);
            setIsPlaying(true);
          } catch {
            showToast('Unable to play audio preview.');
          } finally {
            setIsLoadingAudio(false);
          }
        }
        return;
      }

      setCurrentTrack(track);
      setCurrentTime(0);
      setDuration(track.sourceType === 'itunes-api' ? 30 : track.durationSeconds);
      setIsLoadingAudio(true);
      try {
        await engine.loadAndPlay(track);
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
        showToast('Audio preview unavailable for this track.');
      } finally {
        setIsLoadingAudio(false);
      }
    },
    [activeGenre, searchQuery, localTracks, apiTracks, currentTrack, isPlaying, showToast]
  );

  const activeQueue = queueTracks.length > 0 ? queueTracks : allKnownTracks;

  const handleNext = useCallback(() => {
    if (activeQueue.length === 0) return;
    if (shuffle && activeQueue.length > 1) {
      const pool = activeQueue.filter((t) => t.id !== currentTrack?.id);
      const nextTrack = pool[Math.floor(Math.random() * pool.length)];
      if (nextTrack) void handlePlayTrack(nextTrack);
      return;
    }
    const idx = activeQueue.findIndex((t) => t.id === currentTrack?.id);
    const nextIdx = idx >= 0 ? (idx + 1) % activeQueue.length : 0;
    void handlePlayTrack(activeQueue[nextIdx]);
  }, [activeQueue, shuffle, currentTrack, handlePlayTrack]);

  const handlePrev = useCallback(() => {
    if (activeQueue.length === 0) return;
    if (currentTime > 3 && engineRef.current) {
      engineRef.current.seek(0);
      setCurrentTime(0);
      return;
    }
    const idx = activeQueue.findIndex((t) => t.id === currentTrack?.id);
    const prevIdx = idx > 0 ? idx - 1 : activeQueue.length - 1;
    void handlePlayTrack(activeQueue[prevIdx]);
  }, [activeQueue, currentTrack, currentTime, handlePlayTrack]);

  const repeatRef = useRef(repeat);
  repeatRef.current = repeat;
  const handleNextRef = useRef(handleNext);
  handleNextRef.current = handleNext;
  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;

  useEffect(() => {
    const engine = new CemifyAudioEngine();
    engineRef.current = engine;

    engine.setCallbacks(
      (time, dur) => {
        setCurrentTime(time);
        if (dur > 0) setDuration(dur);
      },
      () => {
        if (repeatRef.current && currentTrackRef.current) {
          engine.seek(0);
          void engine.resume();
        } else {
          setIsPlaying(false);
          handleNextRef.current();
        }
      },
      (msg) => {
        setIsPlaying(false);
        setIsLoadingAudio(false);
        showToast(msg);
      }
    );

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [showToast]);

  const handleTogglePlay = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || !currentTrack) return;
    if (isPlaying) {
      engine.pause();
      setIsPlaying(false);
    } else {
      setIsLoadingAudio(true);
      try {
        await engine.loadAndPlay(currentTrack);
        setIsPlaying(true);
      } catch {
        showToast('Could not resume playback.');
      } finally {
        setIsLoadingAudio(false);
      }
    }
  }, [currentTrack, isPlaying, showToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      if (e.code === 'Space' && !isInput) {
        e.preventDefault();
        void handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay]);

  const handleDownloadPreview = async (track: Track) => {
    if (!track.previewUrl) return;
    setDownloadingPreviewId(track.id);
    try {
      const filename = `${sanitizeFilename(track.artist)} - ${sanitizeFilename(track.title)} (Preview)`;
      const res = await fetch(
        `/api/music/preview-download?url=${encodeURIComponent(track.previewUrl)}&filename=${encodeURIComponent(filename)}`
      );
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filename}.m4a`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setDownloadRecords((prev) => [
        {
          id: `dl-${Date.now()}`,
          title: `${track.title} (30s Preview)`,
          subtitle: track.artist,
          kind: 'Preview Clip (M4A)',
          format: 'M4A',
          timestamp: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
          status: 'Completed',
        },
        ...prev,
      ]);
      showToast(`Saved 30s preview for ${track.title}`);
    } catch {
      showToast('Could not download preview clip.');
    } finally {
      setDownloadingPreviewId(null);
    }
  };

  const handleDownloadFullMp3 = async (track: Track) => {
    const queryTarget = `ytsearch1:${track.artist} - ${track.title}`;

    if (!ghConfig?.configured) {
      setPrefillDownloadQuery(queryTarget);
      setActiveTab('downloads');
      setMobileTab('downloads');
      showToast('Connect your GitHub Repo & PAT in Downloads to fetch full MP3s.');
      return;
    }

    setDispatchingTrackId(track.id);
    try {
      const res = await fetch('/api/github/dispatch', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          url: queryTarget,
          format: 'mp3',
          quality: '320',
          mode: 'single',
          zipPlaylist: false,
        }),
      });
      if (!res.ok) {
        setPrefillDownloadQuery(queryTarget);
        setActiveTab('downloads');
        setMobileTab('downloads');
        showToast('Open Downloads tab to configure runner credentials.');
        return;
      }

      setDownloadRecords((prev) => [
        {
          id: `dl-${Date.now()}`,
          title: track.title,
          subtitle: `${track.artist} · Full MP3 queued`,
          kind: 'GitHub Action MP3',
          format: 'MP3',
          timestamp: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
          status: 'Queued',
        },
        ...prev,
      ]);
      showToast(`Sent "${track.title}" to GitHub Actions`);
    } finally {
      setDispatchingTrackId(null);
    }
  };

  const handleImportLocalFiles = (files: FileList) => {
    const coverPool = Object.values(COVER_IMAGES);
    const added: Track[] = [];

    Array.from(files).forEach((file, i) => {
      if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|flac|ogg|opus)$/i.test(file.name)) {
        return;
      }
      const objectUrl = URL.createObjectURL(file);
      const cleanName = file.name.replace(/\.[^/.]+$/, '');
      const fallback = coverPool[i % coverPool.length];
      const newTrack: Track = {
        id: `local-${Date.now()}-${i}`,
        title: cleanName,
        artist: 'Imported Audio',
        album: 'Local Files',
        genre: 'Local Files',
        year: new Date().getFullYear(),
        durationSeconds: 30,
        previewUrl: objectUrl,
        coverUrl: fallback,
        fallbackCoverUrl: fallback,
        sourceType: 'local-file',
      };
      added.push(newTrack);

      const probe = new Audio(objectUrl);
      probe.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(probe.duration) && probe.duration > 0) {
          setLocalTracks((prev) =>
            prev.map((t) =>
              t.id === newTrack.id ? {...t, durationSeconds: Math.round(probe.duration)} : t
            )
          );
        }
      });
    });

    if (added.length > 0) {
      setLocalTracks((prev) => [...added, ...prev]);
      setActiveGenre('Local Files');
      setActiveTab('browse');
      setMobileTab('browse');
      void handlePlayTrack(added[0]);
      showToast(`Imported ${added.length} audio file(s)`);
    }
  };

  const handleSelectDesktopTab = (tab: MainTab) => {
    setActiveTab(tab);
    setMobileTab(tab);
  };

  const handleSelectMobileTab = (tab: MobileTab) => {
    setMobileTab(tab);
    setActiveTab(tab === 'downloads' ? 'downloads' : 'browse');
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0B0B0F] text-[#F5F5F7]">
      {/* Desktop Floating Glass Islands + Mobile Compact Brand Bar */}
      <FloatingTopIslands
        activeTab={activeTab}
        onSelectTab={handleSelectDesktopTab}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSearchFocusOrSubmit={() => {
          setActiveTab('browse');
          void fetchChartsOrSearch(activeGenre, searchQuery);
        }}
        downloadsCount={downloadRecords.length}
      />

      {/* Main Scrollable Viewport */}
      <main className="flex-1 overflow-y-auto">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{opacity: 0, y: 6}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: -4}}
            transition={{duration: 0.16, ease: [0.16, 1, 0.3, 1]}}
          >
            {activeTab === 'browse' ? (
              <BrowseSongsView
                tracks={apiTracks}
                localTracks={localTracks}
                isLoading={isLoadingCatalog}
                error={catalogError}
                activeGenre={activeGenre}
                searchQuery={searchQuery}
                showMobileSearchInput={mobileTab === 'search'}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                onSearchChange={setSearchQuery}
                onSelectGenre={setActiveGenre}
                onPlayTrack={handlePlayTrack}
                onDownloadPreview={handleDownloadPreview}
                onDownloadFullMp3={handleDownloadFullMp3}
                onImportLocalFiles={handleImportLocalFiles}
                onRetry={() => void fetchChartsOrSearch(activeGenre, searchQuery)}
                downloadingPreviewId={downloadingPreviewId}
                dispatchingTrackId={dispatchingTrackId}
              />
            ) : (
              <DownloadsTabView
                prefillQuery={prefillDownloadQuery}
                onClearPrefill={() => setPrefillDownloadQuery(null)}
                records={downloadRecords}
                onAddDownloadRecord={(rec) => setDownloadRecords((prev) => [rec, ...prev])}
                onClearRecords={() => setDownloadRecords([])}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Transient Feedback Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{opacity: 0, y: 12}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: 8}}
            transition={{duration: 0.16}}
            className="fixed bottom-32 md:bottom-24 right-4 sm:right-6 z-40 px-4 py-2.5 rounded-xl bg-[#1C1C24] border border-white/[0.12] text-xs font-medium text-white shadow-xl"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Persistent Player Bar */}
      <PlayerBar
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        isLoadingAudio={isLoadingAudio}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        shuffle={shuffle}
        repeat={repeat}
        queue={activeQueue}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={(time) => {
          engineRef.current?.seek(time);
          setCurrentTime(time);
        }}
        onVolumeChange={(vol) => {
          setVolume(vol);
          engineRef.current?.setVolume(vol);
        }}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onToggleRepeat={() => setRepeat((r) => !r)}
        onDownloadFullMp3={handleDownloadFullMp3}
        onSelectTrackFromQueue={handlePlayTrack}
      />

      {/* Mobile 3-Section Bottom Navigation */}
      <MobileBottomNav
        activeMobileTab={mobileTab}
        onSelectMobileTab={handleSelectMobileTab}
        downloadsCount={downloadRecords.length}
      />
    </div>
  );
}
