import React from 'react';
import { MangaChapter } from '../types';
import { getCustomWatermarkText } from '../services/watermarkService';

interface ChapterDownloadModalProps {
  isOpen: boolean;
  chapter: MangaChapter | null;
  exportPageCount?: number;
  watermarkText?: string;
  onClose: () => void;
  onSelectFormat: (chapter: MangaChapter, format: 'zip' | 'pdf') => void;
}

export const ChapterDownloadModal: React.FC<ChapterDownloadModalProps> = ({
  isOpen,
  chapter,
  exportPageCount = 0,
  watermarkText,
  onClose,
  onSelectFormat,
}) => {
  if (!isOpen || !chapter) return null;

  const chapTitle = chapter.displayName || `Chapter ${chapter.chapterNumber}`;
  const effectiveWatermark = watermarkText !== undefined ? watermarkText : getCustomWatermarkText();

  return (
    <div
      className="fixed inset-0 z-[10500] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="bg-[#111827] border border-slate-700/80 w-full max-w-md rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col gap-4 text-white animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 bg-indigo-600/20 text-indigo-400 rounded-xl flex items-center justify-center text-xl border border-indigo-500/30 shrink-0">
              ⬇️
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white truncate">{chapTitle}</h3>
              <p className="text-xs text-slate-400">Choose Download Format</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm font-bold transition-colors active:scale-95"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Status badges (Export Slice & Watermark) */}
        <div className="flex flex-col gap-2">
          {/* Export Slice status */}
          <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl px-3 py-2 text-xs text-slate-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 truncate">
              <span>✂️</span>
              <span className="truncate">Export Pages: <strong className="text-white font-mono">{exportPageCount > 0 ? `${exportPageCount} Pages (Auto-sliced)` : 'Same as Edit / Original'}</strong></span>
            </div>
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono shrink-0 font-semibold ${
              exportPageCount > 0 
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' 
                : 'bg-slate-700 text-slate-300'
            }`}>
              {exportPageCount > 0 ? `${exportPageCount} Pgs` : 'Original'}
            </span>
          </div>

          {/* Watermark notice */}
          <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl px-3 py-2 text-xs text-slate-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 truncate">
              <span>🛡️</span>
              <span className="truncate">Watermark: <strong className="text-white font-mono font-semibold truncate">{effectiveWatermark.trim() ? effectiveWatermark : '(None / Disabled)'}</strong></span>
            </div>
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono shrink-0 font-semibold ${
              effectiveWatermark.trim()
                ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                : 'bg-slate-700 text-slate-400'
            }`}>
              {effectiveWatermark.trim() ? 'Active' : 'Off'}
            </span>
          </div>
        </div>

        {/* Format Options */}
        <div className="flex flex-col gap-3">
          {/* Option 1: ZIP Archive */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onSelectFormat(chapter, 'zip');
            }}
            className="group relative p-4 bg-[#1E293B] hover:bg-slate-800/90 active:scale-[0.98] border border-slate-700/80 hover:border-indigo-500/60 rounded-2xl flex items-center gap-3.5 transition-all text-left shadow-lg min-h-[64px]"
          >
            <div className="w-12 h-12 bg-amber-500/15 border border-amber-500/30 rounded-xl flex items-center justify-center text-2xl shrink-0 group-hover:scale-105 transition-transform">
              📦
            </div>
            <div className="flex flex-col min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm text-white group-hover:text-indigo-300 transition-colors">
                  Download ZIP
                </span>
                <span className="text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30 font-semibold px-2 py-0.5 rounded-full font-mono uppercase">
                  .ZIP
                </span>
              </div>
              <span className="text-xs text-slate-400 mt-0.5 leading-snug">
                Folder of high-res image files (.jpg/.png)
              </span>
            </div>
          </button>

          {/* Option 2: PDF Document (Uncut pages) */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onSelectFormat(chapter, 'pdf');
            }}
            className="group relative p-4 bg-gradient-to-r from-indigo-950/60 to-purple-950/60 hover:from-indigo-900/80 hover:to-purple-900/80 active:scale-[0.98] border border-indigo-500/50 hover:border-indigo-400 rounded-2xl flex items-center gap-3.5 transition-all text-left shadow-lg min-h-[64px]"
          >
            <div className="w-12 h-12 bg-indigo-600/30 border border-indigo-500/40 rounded-xl flex items-center justify-center text-2xl shrink-0 group-hover:scale-105 transition-transform shadow-md">
              📄
            </div>
            <div className="flex flex-col min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm text-white group-hover:text-indigo-200 transition-colors">
                  Download PDF
                </span>
                <span className="text-[10px] bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 font-semibold px-2 py-0.5 rounded-full font-mono uppercase">
                  Uncut Pages
                </span>
              </div>
              <span className="text-xs text-slate-300 mt-0.5 leading-snug">
                Zero page cuts — custom natural height per page for seamless reading
              </span>
            </div>
          </button>
        </div>

        {/* Footer info note */}
        <div className="pt-2 border-t border-slate-800 text-center">
          <p className="text-[11px] text-slate-500">
            PDF uses continuous page dimensions to prevent manga & manhwa panels from getting cut.
          </p>
        </div>
      </div>
    </div>
  );
};
