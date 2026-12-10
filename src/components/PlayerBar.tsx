import React, {useEffect, useState} from 'react';
import {
  Download,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {Track} from '../types';
import {AnimatePresence, motion} from 'motion/react';

interface PlayerBarProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeat: boolean;
  queue: Track[];
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onDownloadFullMp3: (track: Track) => void;
  onSelectTrackFromQueue: (track: Track) => void;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const PlayerBar: React.FC<PlayerBarProps> = ({
  currentTrack,
  isPlaying,
  isLoadingAudio,
  currentTime,
  duration,
  volume,
  shuffle,
  repeat,
  queue,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleShuffle,
  onToggleRepeat,
  onDownloadFullMp3,
  onSelectTrackFromQueue,
}) => {
  const [queueOpen, setQueueOpen] = useState(false);
  const [bars, setBars] = useState<number[]>([0.2, 0.45, 0.3, 0.5]);

  useEffect(() => {
    if (!isPlaying) {
      setBars([0.16, 0.16, 0.16, 0.16]);
      return;
    }
    const id = window.setInterval(() => {
      setBars([
        0.25 + Math.random() * 0.75,
        0.25 + Math.random() * 0.75,
        0.25 + Math.random() * 0.75,
        0.25 + Math.random() * 0.75,
      ]);
    }, 150);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  const effectiveDuration = duration > 0 ? duration : 30;
  const progressPct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <>
      <AnimatePresence>
        {queueOpen && (
          <motion.div
            initial={{opacity: 0, x: 24}}
            animate={{opacity: 1, x: 0}}
            exit={{opacity: 0, x: 24}}
            transition={{duration: 0.18, ease: [0.16, 1, 0.3, 1]}}
            className="fixed right-4 bottom-24 z-40 w-80 max-h-[58vh] flex flex-col rounded-2xl bg-[#16161C]/95 backdrop-blur-2xl border border-white/[0.1] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08]">
              <span className="font-display text-sm font-semibold text-white">Up Next</span>
              <button
                type="button"
                onClick={() => setQueueOpen(false)}
                aria-label="Close queue"
                className="p-1 text-zinc-400 hover:text-white rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-white/[0.05]">
              {queue.map((track) => {
                const active = currentTrack?.id === track.id;
                return (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => onSelectTrackFromQueue(track)}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                      active ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                    }`}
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
                      className="w-9 h-9 rounded-md object-cover shrink-0 bg-zinc-800"
                    />
                    <div className="min-w-0 flex-1">
                      <div className={`text-xs font-medium truncate ${active ? 'text-[#FA233B]' : 'text-white'}`}>
                        {track.title}
                      </div>
                      <div className="text-xs text-zinc-400 truncate">{track.artist}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="shrink-0 h-14 md:h-[74px] bg-[#14141A]/92 backdrop-blur-2xl border-t border-white/[0.08] px-3 sm:px-6 flex items-center justify-between gap-3 z-30">
        {/* Left: Active Track */}
        <div className="flex items-center gap-3 min-w-0 flex-1 md:flex-initial md:w-1/3 md:max-w-[270px]">
          {currentTrack ? (
            <>
              <div className="relative w-9 h-9 md:w-11 md:h-11 rounded-lg overflow-hidden shrink-0 bg-zinc-800 border border-white/[0.08]">
                <img
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (img.src !== window.location.origin + currentTrack.fallbackCoverUrl) {
                      img.src = currentTrack.fallbackCoverUrl;
                    }
                  }}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs md:text-sm font-medium text-white truncate">
                    {currentTrack.title}
                  </span>
                  {isPlaying && (
                    <span className="flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
                      {bars.map((val, idx) => (
                        <span
                          key={idx}
                          style={{transform: `scaleY(${val})`}}
                          className="w-[2.5px] h-3 origin-bottom bg-[#FA233B] rounded-full transition-transform duration-100"
                        />
                      ))}
                    </span>
                  )}
                </div>
                <div className="text-[11px] md:text-xs text-zinc-400 truncate">
                  {currentTrack.artist}
                </div>
              </div>
            </>
          ) : (
            <div className="text-xs text-zinc-500">Select a song to preview</div>
          )}
        </div>

        {/* Mobile Compact Transport */}
        <div className="flex md:hidden items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            disabled={!currentTrack || isLoadingAudio}
            className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center disabled:opacity-40"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next track"
            disabled={!currentTrack}
            className="p-1.5 text-zinc-300 hover:text-white disabled:opacity-40"
          >
            <SkipForward className="w-4 h-4 fill-current" />
          </button>
        </div>

        {/* Desktop Center: Transport & Scrubber */}
        <div className="hidden md:flex flex-1 max-w-xl flex-col items-center gap-1.5">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-label="Toggle shuffle"
              className={`p-1.5 rounded-md transition-colors ${
                shuffle ? 'text-[#FA233B]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onPrev}
              aria-label="Previous track"
              disabled={!currentTrack}
              className="p-1.5 text-zinc-300 hover:text-white disabled:opacity-40 transition-colors"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={!currentTrack || isLoadingAudio}
              className="w-9 h-9 rounded-full bg-white text-black hover:scale-105 active:scale-95 disabled:opacity-40 flex items-center justify-center transition-transform duration-150"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              aria-label="Next track"
              disabled={!currentTrack}
              className="p-1.5 text-zinc-300 hover:text-white disabled:opacity-40 transition-colors"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onToggleRepeat}
              aria-label="Toggle repeat"
              className={`p-1.5 rounded-md transition-colors ${
                repeat ? 'text-[#FA233B]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="w-full flex items-center gap-2.5">
            <span className="font-mono text-[11px] tabular-nums text-zinc-400 w-9 text-right">
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={effectiveDuration || 30}
              step={0.1}
              value={Math.min(currentTime, effectiveDuration || 30)}
              onChange={(e) => onSeek(Number(e.target.value))}
              aria-label="Playback progress"
              style={{
                background: `linear-gradient(to right, #FA233B ${progressPct}%, rgba(255,255,255,0.14) ${progressPct}%)`,
              }}
              className="cemify-slider flex-1 h-1 rounded-full"
            />
            <span className="font-mono text-[11px] tabular-nums text-zinc-400 w-9">
              {formatDuration(effectiveDuration)}
            </span>
          </div>
        </div>

        {/* Desktop Right: Volume, Queue, Full MP3 */}
        <div className="hidden md:flex items-center justify-end gap-3 w-1/3 max-w-[260px]">
          <div className="flex items-center gap-2 w-24">
            <button
              type="button"
              onClick={() => onVolumeChange(volume > 0 ? 0 : 0.8)}
              aria-label={volume === 0 ? 'Unmute' : 'Mute'}
              className="text-zinc-400 hover:text-white transition-colors"
            >
              {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Volume"
              style={{
                background: `linear-gradient(to right, #FFFFFF ${volume * 100}%, rgba(255,255,255,0.16) ${volume * 100}%)`,
              }}
              className="cemify-slider w-full h-1 rounded-full"
            />
          </div>

          <button
            type="button"
            onClick={() => setQueueOpen((prev) => !prev)}
            aria-label="Toggle playback queue"
            className={`p-2 rounded-lg transition-colors ${
              queueOpen ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            <ListMusic className="w-4 h-4" />
          </button>

          {currentTrack && currentTrack.sourceType === 'itunes-api' && (
            <button
              type="button"
              onClick={() => onDownloadFullMp3(currentTrack)}
              aria-label={`Download full MP3 for ${currentTrack.title}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#FA233B]" />
              <span>Full MP3</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
};
