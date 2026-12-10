import React, {useRef} from 'react';
import {Download, Pause, Play, RefreshCw, Rocket, Search, Upload, X} from 'lucide-react';
import {Track} from '../types';
import {GENRE_FILTERS} from '../data/catalog';
import {formatDuration} from './PlayerBar';

interface BrowseSongsViewProps {
  tracks: Track[];
  localTracks: Track[];
  isLoading: boolean;
  error: string | null;
  activeGenre: string;
  searchQuery: string;
  showMobileSearchInput: boolean;
  currentTrack: Track | null;
  isPlaying: boolean;
  onSearchChange: (q: string) => void;
  onSelectGenre: (genre: string) => void;
  onPlayTrack: (track: Track) => void;
  onDownloadPreview: (track: Track) => void;
  onDownloadFullMp3: (track: Track) => void;
  onImportLocalFiles: (files: FileList) => void;
  onRetry: () => void;
  downloadingPreviewId: string | null;
  dispatchingTrackId: string | null;
}

export const BrowseSongsView: React.FC<BrowseSongsViewProps> = ({
  tracks,
  localTracks,
  isLoading,
  error,
  activeGenre,
  searchQuery,
  showMobileSearchInput,
  currentTrack,
  isPlaying,
  onSearchChange,
  onSelectGenre,
  onPlayTrack,
  onDownloadPreview,
  onDownloadFullMp3,
  onImportLocalFiles,
  onRetry,
  downloadingPreviewId,
  dispatchingTrackId,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const displayedTracks = activeGenre === 'Local Files' && !searchQuery.trim() ? localTracks : tracks;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-3 pb-8 space-y-6">
      {/* Mobile Dedicated Search Bar when Search bottom tab is active */}
      {showMobileSearchInput && (
        <div className="md:hidden relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            autoFocus
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search songs, artists, albums..."
            aria-label="Search songs, artists, albums"
            className="w-full bg-[#16161C] border border-white/[0.12] rounded-xl pl-10 pr-9 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FA233B]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Header + Genre Strip */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              {searchQuery.trim()
                ? `Results for "${searchQuery.trim()}"`
                : activeGenre === 'Top Charts'
                ? 'Top Charts'
                : activeGenre}
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1">
              Instant 30-second previews powered by iTunes · 1-click full MP3 via GitHub Actions.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileRef}
              type="file"
              accept="audio/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  onImportLocalFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-[#FA233B]" />
              <span>Import Audio</span>
            </button>
          </div>
        </div>

        {/* Genre Filter Pills (Interactive Tabs) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {GENRE_FILTERS.map((genre) => {
            const active = activeGenre === genre && !searchQuery.trim();
            return (
              <button
                key={genre}
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onSelectGenre(genre);
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-black'
                    : 'bg-[#15151B] text-zinc-400 hover:text-white border border-white/[0.07]'
                }`}
              >
                {genre}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content States */}
      {error && displayedTracks.length === 0 ? (
        <div className="p-10 rounded-2xl border border-white/[0.08] bg-[#141419] text-center space-y-3">
          <div className="text-sm font-medium text-white">Could not load songs</div>
          <p className="text-xs text-zinc-400">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-white"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : isLoading && displayedTracks.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {Array.from({length: 8}).map((_, idx) => (
            <div key={idx} className="space-y-2.5 animate-pulse">
              <div className="aspect-square rounded-xl bg-white/[0.05]" />
              <div className="h-3.5 w-3/4 rounded bg-white/[0.05]" />
              <div className="h-3 w-1/2 rounded bg-white/[0.04]" />
            </div>
          ))}
        </div>
      ) : displayedTracks.length === 0 ? (
        <div className="p-10 rounded-2xl border border-white/[0.08] bg-[#141419] text-center space-y-2">
          <div className="text-sm font-medium text-white">
            {activeGenre === 'Local Files' ? 'No local audio imported yet' : 'No songs found'}
          </div>
          <p className="text-xs text-zinc-400">
            {activeGenre === 'Local Files'
              ? 'Use Import Audio above to play your downloaded MP3 or WAV files.'
              : 'Try searching another artist or song title.'}
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.08] bg-[#141419] overflow-hidden">
          <div className="divide-y divide-white/[0.05]">
            {displayedTracks.map((track, idx) => {
              const active = currentTrack?.id === track.id;
              const playingThis = active && isPlaying;
              const isSavingPreview = downloadingPreviewId === track.id;
              const isDispatchingFull = dispatchingTrackId === track.id;

              return (
                <div
                  key={track.id}
                  className={`group flex items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                    active ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      aria-label={playingThis ? `Pause ${track.title}` : `Play ${track.title}`}
                      className="w-7 h-7 rounded-md flex items-center justify-center text-xs font-mono tabular-nums text-zinc-500 hover:text-white hover:bg-white/[0.08] shrink-0"
                    >
                      {playingThis ? (
                        <Pause className="w-3.5 h-3.5 text-[#FA233B] fill-current" />
                      ) : (
                        <>
                          <span className="group-hover:hidden">{idx + 1}</span>
                          <Play className="w-3.5 h-3.5 hidden group-hover:block text-white fill-current" />
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-zinc-800 border border-white/[0.06]"
                    >
                      <img
                        src={track.coverUrl}
                        alt={track.title}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (img.src !== window.location.origin + track.fallbackCoverUrl) {
                            img.src = track.fallbackCoverUrl;
                          }
                        }}
                        className="w-full h-full object-cover"
                      />
                    </button>

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onPlayTrack(track)}
                        className={`block text-left text-sm font-medium truncate w-full ${
                          active ? 'text-[#FA233B]' : 'text-white'
                        }`}
                      >
                        {track.title}
                      </button>
                      <div className="text-xs text-zinc-400 truncate">
                        {track.artist} · {track.album}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                    <span className="hidden lg:inline text-xs text-zinc-500 whitespace-nowrap">
                      {track.genre}
                    </span>
                    <span className="hidden sm:inline font-mono text-xs tabular-nums text-zinc-400 w-10 text-right">
                      {formatDuration(track.durationSeconds)}
                    </span>

                    {track.sourceType === 'itunes-api' && (
                      <>
                        <button
                          type="button"
                          disabled={isSavingPreview}
                          onClick={() => onDownloadPreview(track)}
                          title="Download 30s Apple CDN preview (.m4a)"
                          className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-zinc-300 disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          <span>{isSavingPreview ? 'Saving...' : '30s'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isDispatchingFull}
                          onClick={() => onDownloadFullMp3(track)}
                          title="Download full MP3 via GitHub Actions"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FA233B]/15 hover:bg-[#FA233B]/25 border border-[#FA233B]/30 text-xs font-medium text-[#FF6B7B] disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          <Rocket className="w-3 h-3" />
                          <span>{isDispatchingFull ? 'Sending...' : 'Full MP3'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
