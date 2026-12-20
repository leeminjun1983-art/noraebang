/** The part of the YouTube IFrame Player API this module uses (https://developers.google.com/youtube/iframe_api_reference). */
export interface YTPlayerVars {
  autoplay?: 0 | 1;
  controls?: 0 | 1;
  playsinline?: 0 | 1;
  rel?: 0 | 1;
  enablejsapi?: 0 | 1;
  origin?: string;
  hl?: string;
  start?: number;
  mute?: 0 | 1;
}

export interface YTPlayerOptions {
  width?: string | number;
  height?: string | number;
  videoId?: string;
  playerVars?: YTPlayerVars;
  events?: {
    onReady?: (event: { target: YTPlayer }) => void;
    onStateChange?: (event: { target: YTPlayer; data: number }) => void;
    onError?: (event: { target: YTPlayer; data: number }) => void;
    onPlaybackRateChange?: (event: { target: YTPlayer; data: number }) => void;
  };
}

export interface YTPlayer {
  loadVideoById(options: { videoId: string; startSeconds?: number }): void;
  cueVideoById?(options: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoData?(): { video_id?: string; title?: string; author?: string } | undefined;
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  mute?(): void;
  unMute?(): void;
  isMuted?(): boolean;
  getIframe?(): HTMLElement;
  destroy(): void;
}

export interface YTNamespace {
  Player: new (target: HTMLElement | string, options: YTPlayerOptions) => YTPlayer;
  PlayerState?: Record<string, number>;
}
