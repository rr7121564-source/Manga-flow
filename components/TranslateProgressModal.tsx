import React, { useState } from 'react';
import { MangaChapter } from '../types';
import { TranslationProgress } from '../services/geminiService';

interface TranslateProgressModalProps {
  isOpen: boolean;
  chapter: MangaChapter | null;
  progress: TranslationProgress | null;
  error: string | null;
  srtContent?: string | null;
  srtFileName?: string | null;
  onDownloadSrt?: () => void;
  onCancel: () => void;
  onOpenSettings: () => void;
  onRetry: () => void;
}

export const TranslateProgressModal: React.FC<TranslateProgressModalProps> = ({
  isOpen,
  chapter,
  progress,
  error,
  srtContent,
  srtFileName,
  onDownloadSrt,
  onCancel,
  onOpenSettings,
  onRetry
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen || !chapter) return null;

  const isDone = progress?.phase === 'done';
  const isError = Boolean(error);

  const handleCopy = () => {
    if (srtContent) {
      navigator.clipboard.writeText(srtContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-[12000] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div 
        className="bg-[#111827] border border-slate-700 w-full max-w-md rounded-2xl p-6 shadow-2xl flex flex-col gap-5 text-white animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-col items-center text-center gap-1.5">
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center text-3xl mb-1 border border-slate-700 shadow-inner bg-[#1E293B]">
            {isDone ? '🎉' : isError ? '⚠️' : '🔍'}
          </div>
          <h3 className="text-xl font-bold tracking-tight text-white">
            {isDone 
              ? 'OCR Extraction Complete!' 
              : isError 
                ? 'OCR Failed' 
                : 'Extracting Dialogues (OCR)...'}
          </h3>
          <p className="text-xs text-slate-400">
            {chapter.displayName || `Chapter ${chapter.chapterNumber}`}
          </p>
        </div>

        {/* Progress Bar & Status */}
        {!isError && (
          <div className="flex flex-col gap-3 bg-[#1E293B] p-4 rounded-xl border border-slate-800">
            {/* Progress Percentage */}
            <div className="flex justify-between items-center text-xs">
              <span className="font-semibold text-slate-300">
                {isDone ? 'SRT File Ready' : 'Scanning & Extracting Text'}
              </span>
              <span className="font-mono text-indigo-400 font-bold">
                {progress?.percent || 0}%
              </span>
            </div>

            {/* Bar */}
            <div className="w-full h-2.5 bg-[#0F172A] rounded-full overflow-hidden border border-slate-700/60">
              <div 
                className="h-full bg-indigo-600 transition-all duration-300 rounded-full"
                style={{ width: `${progress?.percent || 0}%` }}
              />
            </div>

            {/* Message & Stats */}
            <p className="text-xs text-slate-400 text-center leading-relaxed">
              {progress?.message || 'Processing...'}
            </p>

            {/* When Done: Show SRT File Info Card */}
            {isDone && srtFileName && (
              <div className="mt-1 bg-[#0F172A] border border-slate-700/80 rounded-xl p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 truncate">
                    <span className="text-base">📄</span>
                    <span className="font-mono text-xs text-indigo-300 font-semibold truncate">
                      {srtFileName}
                    </span>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-400 font-bold uppercase">
                    .SRT
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800/80">
                  <span>Format: SubRip Subtitle</span>
                  <span className="text-slate-300 font-medium">Ready to Download</span>
                </div>
              </div>
            )}

            {/* Stats chips */}
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5">
                <span>📄</span>
                <span>Pages: <b className="text-slate-200">{progress?.processedPages || 0}/{progress?.totalPages || 0}</b></span>
              </div>
              <div className="flex items-center gap-1.5">
                <span>🔑</span>
                <span>API Keys: <b className="text-slate-200">{progress?.totalKeys || 1}</b></span>
              </div>
            </div>

            {/* Models in action */}
            <div className="flex flex-col gap-1 pt-1.5 border-t border-slate-800/50 text-[10px] text-slate-400 font-mono">
              <div className="flex items-center justify-between">
                <span>OCR Model:</span>
                <span className="text-indigo-300 font-semibold">{progress?.ocrModel || 'gemini-3.5-flash-lite'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Output Format:</span>
                <span className="text-emerald-400 font-semibold">00:00:02,367 --&gt; 00:00:03,887</span>
              </div>
            </div>
          </div>
        )}

        {/* Error Display */}
        {isError && (
          <div className="bg-red-950/40 border border-red-800/60 p-4 rounded-xl flex flex-col gap-2 text-xs">
            <span className="font-bold text-red-300">Error Details:</span>
            <p className="text-red-200/90 leading-relaxed break-words">{error}</p>
          </div>
        )}

        {/* Buttons / Actions */}
        <div className="flex flex-col gap-2 pt-1">
          {isDone ? (
            <>
              <button
                onClick={onDownloadSrt}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all shadow-lg flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
              >
                <span>⬇️</span> Download {srtFileName || 'Subtitles.srt'}
              </button>

              <div className="flex gap-2">
                {srtContent && (
                  <button
                    onClick={handleCopy}
                    className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition-colors border border-slate-700 flex items-center justify-center gap-1.5 active:scale-95"
                  >
                    <span>{copied ? '✅' : '📋'}</span> {copied ? 'Copied to Clipboard!' : 'Copy SRT'}
                  </button>
                )}
                <button
                  onClick={onCancel}
                  className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 rounded-xl text-xs font-medium transition-colors border border-slate-700"
                >
                  Close
                </button>
              </div>
            </>
          ) : isError ? (
            <div className="flex gap-2.5">
              <button
                onClick={onOpenSettings}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-medium transition-colors"
              >
                ⚙️ Check Settings
              </button>
              <button
                onClick={onRetry}
                className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-colors"
              >
                🔄 Retry
              </button>
              <button
                onClick={onCancel}
                className="py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-slate-400 rounded-xl text-xs font-medium transition-colors"
              >
                Close
              </button>
            </div>
          ) : (
            <button
              onClick={onCancel}
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition-colors border border-slate-700"
            >
              Cancel Process
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
