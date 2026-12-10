import {Track} from '../types';

export class CemifyAudioEngine {
  private audioEl: HTMLAudioElement;
  private currentTrackId: string | null = null;
  private volume = 0.82;
  private onEndedCallback: (() => void) | null = null;
  private onTimeUpdateCallback: ((currentTime: number, duration: number) => void) | null = null;
  private onErrorCallback: ((message: string) => void) | null = null;

  constructor() {
    this.audioEl = new Audio();
    this.audioEl.preload = 'auto';
    this.audioEl.volume = this.volume;

    this.audioEl.addEventListener('timeupdate', () => {
      this.onTimeUpdateCallback?.(this.audioEl.currentTime, this.audioEl.duration || 0);
    });

    this.audioEl.addEventListener('ended', () => {
      this.onEndedCallback?.();
    });

    this.audioEl.addEventListener('error', () => {
      this.onErrorCallback?.('Could not play audio preview for this track.');
    });
  }

  public setCallbacks(
    onTimeUpdate: (currentTime: number, duration: number) => void,
    onEnded: () => void,
    onError?: (message: string) => void
  ) {
    this.onTimeUpdateCallback = onTimeUpdate;
    this.onEndedCallback = onEnded;
    this.onErrorCallback = onError || null;
  }

  public async loadAndPlay(track: Track): Promise<void> {
    if (!track.previewUrl) {
      throw new Error('No preview stream available for this track.');
    }

    if (this.currentTrackId !== track.id) {
      this.audioEl.pause();
      this.audioEl.src = track.previewUrl;
      this.currentTrackId = track.id;
      this.audioEl.currentTime = 0;
    }

    await this.audioEl.play();
  }

  public pause() {
    this.audioEl.pause();
  }

  public async resume() {
    if (this.audioEl.src) {
      await this.audioEl.play();
    }
  }

  public seek(seconds: number) {
    if (!Number.isFinite(seconds)) return;
    if (this.audioEl.duration) {
      this.audioEl.currentTime = Math.max(0, Math.min(seconds, this.audioEl.duration));
    }
  }

  public setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1, val));
    this.audioEl.volume = this.volume;
  }

  public destroy() {
    this.audioEl.pause();
    this.audioEl.removeAttribute('src');
  }
}
