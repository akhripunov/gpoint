import { useEffect, useRef, useState } from 'react';

type WidgetState = 'loading' | 'ready' | 'failed';
type TelegramCallback = (user: unknown) => void;

declare global {
  interface Window { onGPointTelegramAuth?: TelegramCallback }
}

export function TelegramLoginWidget({ onAuth }: { onAuth: TelegramCallback }) {
  const host = useRef<HTMLDivElement>(null);
  const callback = useRef(onAuth);
  callback.current = onAuth;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<WidgetState>('loading');

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let active = true;
    setState('loading');
    const fail = () => { if (active) setState('failed'); };
    const ready = () => {
      if (!active) return;
      clearTimeout(timeout);
      setState('ready');
    };
    const timeout = window.setTimeout(fail, 15000);
    window.onGPointTelegramAuth = user => { if (active) callback.current(user); };
    const observer = new MutationObserver(() => {
      const frame = container.querySelector('iframe');
      if (frame) {
        frame.addEventListener('load', ready, { once: true });
        observer.disconnect();
      }
    });
    observer.observe(container, { childList: true, subtree: true });
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.async = true;
    script.setAttribute('data-telegram-login', import.meta.env.VITE_TELEGRAM_BOT_NAME || 'gpointappbot');
    script.setAttribute('data-onauth', 'onGPointTelegramAuth(user)');
    script.setAttribute('data-size', 'large');
    script.onerror = fail;
    container.replaceChildren(script);
    return () => {
      active = false;
      clearTimeout(timeout);
      observer.disconnect();
      script.onerror = null;
      container.replaceChildren();
      delete window.onGPointTelegramAuth;
    };
  }, [attempt]);

  return <>
    <div ref={host} className="telegram-login-widget" />
    {state === 'loading' && <p role="status">Loading Telegram sign-in…</p>}
    {state === 'failed' && <div role="alert">
      <p>Telegram sign-in could not load. Check your connection and try again.</p>
      <button type="button" className="gpoint-dialog-button" onClick={() => setAttempt(n => n + 1)}>Try again</button>
    </div>}
  </>;
}
