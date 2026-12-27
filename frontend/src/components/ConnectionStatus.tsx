import { LoaderCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkHealth } from '../lib/health';
import { offline } from '../lib/request';

export function ConnectionStatus() {
  const [connected, setConnected] = useState<boolean>();

  async function check() {
    if (offline()) return setConnected(false);
    setConnected(undefined);
    const healthy = await checkHealth().catch(() => false);
    setConnected(healthy && !offline());
  }

  useEffect(() => {
    void check();
    window.addEventListener('offline', check);
    window.addEventListener('online', check);
    return () => {
      window.removeEventListener('offline', check);
      window.removeEventListener('online', check);
    };
  }, []);

  return (
    <div role="status" className="text-sm font-medium">
      {connected === undefined ? (
        <span className="flex items-center gap-2">
          <LoaderCircle
            size={16}
            aria-hidden
            className="motion-safe:animate-spin"
          />{' '}
          Connecting
        </span>
      ) : connected ? (
        <span className="flex items-center gap-2 text-leaf">
          <span className="size-2 rounded-full bg-leaf" /> Connected
        </span>
      ) : (
        <button
          type="button"
          onClick={() => void check()}
          className="flex items-center gap-2 py-3 text-terracotta"
        >
          <RefreshCw size={16} aria-hidden /> Offline · Retry
        </button>
      )}
    </div>
  );
}
