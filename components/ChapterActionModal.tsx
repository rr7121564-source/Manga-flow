import React from 'react';
import { MangaChapter } from '../types';
import { AiSettings } from '../services/geminiService';

interface ChapterActionModalProps {
  isOpen: boolean;
  chapter: MangaChapter | null;
  aiSettings: AiSettings;
  onClose: () => void;
  onTranslate: (chapter: MangaChapter) => void;
  onOpenManga: (chapter: MangaChapter) => void;
  onOpenManhwa: (chapter: MangaChapter) => void;
  onDownload: (chapter: MangaChapter) => void;
  onDelete: (chapter: MangaChapter) => void;
  onOpenSettings: () => void;
  onCleanScript?: (chapter: MangaChapter) => void;
}

export const ChapterActionModal: React.FC<ChapterActionModalProps> = ({
  isOpen,
  chapter,
  aiSettings,
  onClose,
  onTranslate,
  onOpenManga,
  onOpenManhwa,
  onDownload,
  onDelete,
  onOpenSettings,
  onCleanScript,
}) => {
  if (!isOpen || !chapter) return null;

  const chapTitle = chapter.displayName || `Chapter ${chapter.chapterNumber}`;

  return (
    <div 
      className="fixed inset-0 z-[10500] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div 
        className="bg-[#111827] border border-slate-700/80 w-full max-w-md rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col gap-4 text-white animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 bg-indigo-600/20 text-indigo-400 rounded-xl flex items-center justify-center text-xl border border-indigo-500/30 shrink-0">
              ⚡
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white truncate">{chapTitle}</h3>
              <p className="text-xs text-slate-400">Chapter Options & AI Actions</p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 flex items-center justify-center text-xs font-bold transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Primary AI OCR Action */}
        <button
          onClick={() => {
            onClose();
            onTranslate(chapter);
          }}
          className="group relative p-4 bg-gradient-to-r from-indigo-900/60 to-purple-900/60 hover:from-indigo-900/90 hover:to-purple-900/90 border border-indigo-500/50 hover:border-indigo-400 rounded-2xl flex items-center gap-4 transition-all text-left shadow-lg active:scale-[0.98]"
        >
          <div className="w-12 h-12 bg-indigo-600 rounded-xl flex items-center justify-center text-2xl shrink-0 shadow-md group-hover:scale-105 transition-transform">
            🔍
          </div>
          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-bold text-base text-white group-hover:text-indigo-200">
                Extract Dialogues (OCR)
              </span>
              <span className="text-[10px] bg-indigo-500/30 text-indigo-300 font-semibold px-2 py-0.5 rounded-full uppercase tracking-wider">
                Gemini OCR
              </span>
            </div>
            <div className="flex flex-col gap-0.5 text-xs text-slate-300 mt-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span>Model: <strong className="text-indigo-300 font-mono text-[11px]">{aiSettings.ocrModel}</strong></span>
                <span>•</span>
                <span>Batch: <strong className="text-purple-300 font-mono text-[11px]">{aiSettings.isUnlimitedBatch ? 'All at once' : `${aiSettings.batchSize} pgs`}</strong></span>
              </div>
              <span className="text-[11px] text-slate-400 truncate">
                Direct dialogue extraction with ASS timestamp format
              </span>
            </div>
          </div>
        </button>

        {/* AI Dialogue Purge Action if script is present */}
        {chapter.script && chapter.script.length > 0 && onCleanScript && (
          <button
            onClick={() => {
              onClose();
              onCleanScript(chapter);
            }}
            className="p-3.5 bg-[#1E293B] hover:bg-slate-800 border border-indigo-500/40 rounded-2xl flex items-center gap-3 transition-all text-left shadow-md active:scale-[0.98]"
          >
            <div className="w-10 h-10 bg-indigo-600/20 text-indigo-400 rounded-xl flex items-center justify-center text-xl shrink-0 border border-indigo-500/30">
              ✨
            </div>
            <div className="flex flex-col min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-bold text-xs text-white">AI Purge SFX & Moans</span>
                <span className="text-[10px] bg-indigo-500/20 text-indigo-300 font-mono px-2 py-0.5 rounded-full">
                  {chapter.script.length} lines
                </span>
              </div>
              <span className="text-[11px] text-slate-400 truncate mt-0.5">
                Scan whole chapter with {aiSettings.translateModel || 'gemini-3.5-flash-lite'}
              </span>
            </div>
          </button>
        )}

        {/* Reading Options */}
        <button
          onClick={() => {
            onClose();
            onOpenManhwa(chapter);
          }}
          className="p-3.5 bg-gradient-to-r from-purple-900/60 to-indigo-900/60 hover:from-purple-900/90 hover:to-indigo-900/90 border border-purple-500/50 hover:border-purple-400 rounded-2xl flex items-center justify-center gap-3 transition-all text-center shadow-lg active:scale-[0.98]"
        >
          <span className="text-xl">📜</span>
          <span className="font-bold text-sm text-white">Open Chapter (Manhwa Mode)</span>
        </button>

        {/* Secondary Utility Actions */}
        <div className="flex flex-col gap-1.5 pt-1 border-t border-slate-800/80">
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="flex-1 py-2 px-3 bg-[#1E293B] hover:bg-slate-800 border border-slate-700/60 rounded-xl text-xs text-slate-300 flex items-center justify-center gap-2 transition-colors"
            >
              <span>⚙️</span> Edit AI Settings
            </button>

            {chapter.file && (
              <button
                onClick={() => {
                  onClose();
                  onDownload(chapter);
                }}
                className="flex-1 py-2 px-3 bg-[#1E293B] hover:bg-slate-800 border border-slate-700/60 rounded-xl text-xs text-slate-300 flex items-center justify-center gap-1.5 transition-colors"
                title="Download Chapter as ZIP or PDF"
              >
                <span>⬇️</span> Download (ZIP/PDF)
              </button>
            )}

            <button
              onClick={() => {
                onClose();
                onDelete(chapter);
              }}
              className="py-2 px-3 bg-red-950/30 hover:bg-red-900/40 border border-red-800/40 text-red-400 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors"
              title="Delete Chapter"
            >
              <span>🗑️</span> Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
