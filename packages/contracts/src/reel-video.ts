import { createElement as h, useEffect, useRef, useState } from 'react';
import { Play, Volume2, VolumeX } from 'lucide-react';

// Retain the listener's sound choice while moving between reels in this session.
let preferredMuted = true;

/** Plays the visible reel inline and leaves the controls available for manual playback. */
export function ReelVideo({ src, poster, onVisible, onPlay, onComplete, labels }: {
  src: string;
  poster?: string;
  onVisible?: () => void;
  onPlay?: () => void;
  onComplete?: () => void;
  labels?: { play: string; pause: string; mute: string; unmute: string };
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const visibleRef = useRef(false);
  const manualPause = useRef(false);
  const started = useRef(false);
  const completed = useRef(false);
  const callbacks = useRef({ onVisible, onPlay, onComplete });
  callbacks.current = { onVisible, onPlay, onComplete };
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [failed, setFailed] = useState(false);
  const t = labels ?? { play: 'Play reel', pause: 'Pause reel', mute: 'Mute', unmute: 'Unmute' };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let active = true;
    const play = () => {
      if (!active || !visibleRef.current || manualPause.current || document.hidden) return;
      if (!video.getAttribute('src')) video.src = src;
      video.muted = preferredMuted;
      void video.play().catch(() => {
        if (!active || !visibleRef.current) return;
        // Some browsers require a fresh gesture for audible autoplay.
        if (!video.muted) {
          video.muted = true;
          void video.play().catch(() => { if (active && visibleRef.current) setPaused(true); });
        } else setPaused(true);
      });
    };
    const visibility = () => {
      if (document.hidden) video.pause();
      else play();
    };
    const update = (visible: boolean) => {
      if (visible && !visibleRef.current) {
        started.current = false;
        completed.current = false;
        callbacks.current.onVisible?.();
      }
      visibleRef.current = visible;
      if (visible) play();
      else video.pause();
    };
    let observer: IntersectionObserver | undefined;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(([entry]) => update(entry.isIntersecting && entry.intersectionRatio >= 0.65),
        { threshold: [0, 0.65] });
      observer.observe(video);
    } else update(true);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      active = false;
      observer?.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      video.pause();
      video.removeAttribute('src');
      video.load();
      visibleRef.current = false;
    };
  }, [src]);

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (!video.getAttribute('src')) video.src = src;
    if (video.paused) {
      manualPause.current = false;
      void video.play().catch(() => setPaused(true));
    } else {
      manualPause.current = true;
      video.pause();
    }
  };
  const toggleSound = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    preferredMuted = video.muted;
    setMuted(video.muted);
  };
  return h('div', { className: 'reel-player' },
    h('video', {
      ref: videoRef, poster, muted: true, playsInline: true, preload: 'metadata',
      onPlay: () => {
        setPaused(false);
        if (!started.current) { started.current = true; callbacks.current.onPlay?.(); }
      },
      onPause: () => setPaused(true),
      onEnded: () => {
        if (!completed.current) { completed.current = true; callbacks.current.onComplete?.(); }
        const video = videoRef.current;
        if (video && visibleRef.current && !manualPause.current && !document.hidden) {
          video.currentTime = 0;
          void video.play().catch(() => setPaused(true));
        } else setPaused(true);
      },
      onError: () => { setFailed(true); setPaused(false); },
      onVolumeChange: () => setMuted(videoRef.current?.muted ?? true),
    }),
    failed ? h('span', { className: 'reel-player-error', role: 'status' }, 'Video unavailable') :
      h('button', { type: 'button', className: 'reel-toggle', 'aria-label': paused ? t.play : t.pause, onClick: toggle },
        paused && h('span', { className: 'reel-resume', 'aria-hidden': true }, h(Play, { size: 28, fill: 'currentColor' }))),
    !failed && h('button', { type: 'button', className: 'reel-sound', 'aria-label': muted ? t.unmute : t.mute, onClick: toggleSound },
      h(muted ? VolumeX : Volume2, { size: 20, 'aria-hidden': true })));
}
