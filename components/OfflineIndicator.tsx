import React, { useState, useEffect } from 'react';

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setDismissed(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setDismissed(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline || dismissed) {
    return null;
  }

  return (
    <div className="w-full bg-[#111827] border-b border-indigo-500/40 px-3.5 py-2.5 text-xs text-slate-200 shadow-lg flex items-center justify-between gap-3 z-50 animate-in slide-in-from-top duration-200">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-base select-none shrink-0">⚡</span>
        <div className="truncate">
          <span className="font-bold text-indigo-400 mr-1.5">Offline Mode Active:</span>
          <span className="text-slate-300 text-[11px] sm:text-xs">
            All 204 Fonts, Chapter Reader & Exports work 100% offline.
          </span>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0 text-sm font-bold"
        title="Dismiss notice"
      >
        ✕
      </button>
    </div>
  );
};
