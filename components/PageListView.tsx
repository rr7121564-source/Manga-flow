import React, { useEffect, useState } from 'react';
import { Home, Loader2, ChevronRight, BookOpen } from 'lucide-react';
import { MangaChapter } from '../types';
import { getZipFileNames, getImageBlob } from '../services/zipService';

interface PageListViewProps {
  chapter: MangaChapter;
  onSelectPage: (pageIndex: number, pageName: string) => void;
  onBackToLibrary: () => void;
}

interface PageItemState {
  pageName: string;
  blobUrl: string | null;
  loading: boolean;
}

interface CircularThumbnailProps {
  blobUrl: string | null;
  pageIndex: number;
}

const CircularPageThumbnail: React.FC<CircularThumbnailProps> = ({ blobUrl, pageIndex }) => {
  return (
    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full border-2 border-indigo-500/40 overflow-hidden shrink-0 bg-[#111827] flex items-center justify-center shadow-inner relative">
      {blobUrl ? (
        <img
          src={blobUrl}
          alt={`Page ${pageIndex + 1}`}
          className="w-full h-full object-cover"
          loading="lazy"
        />
      ) : (
        <div className="flex items-center justify-center text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
        </div>
      )}
    </div>
  );
};

export const PageListView: React.FC<PageListViewProps> = ({
  chapter,
  onSelectPage,
  onBackToLibrary
}) => {
  const [pages, setPages] = useState<PageItemState[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);

  const createdUrlsRef = React.useRef<string[]>([]);

  useEffect(() => {
    let isMounted = true;

    const loadPages = async () => {
      if (!chapter.file) {
        setIsLoadingList(false);
        return;
      }

      setIsLoadingList(true);
      const filenames = await getZipFileNames(chapter.file);
      
      // Sort filenames naturally (page1, page2, page10, etc.)
      const sortedFilenames = [...filenames].sort((a, b) => 
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );

      if (!isMounted) return;

      const pageStates: PageItemState[] = sortedFilenames.map(name => ({
        pageName: name,
        blobUrl: null,
        loading: true
      }));

      setPages(pageStates);
      setIsLoadingList(false);

      // Lazily load thumbnail blob URLs in parallel batches
      const batchSize = 6;
      for (let i = 0; i < sortedFilenames.length; i += batchSize) {
        if (!isMounted) break;
        const batch = sortedFilenames.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (name, batchIdx) => {
            const pageIdx = i + batchIdx;
            try {
              const blobUrl = await getImageBlob(chapter.file, name);
              if (!isMounted) return;
              if (blobUrl) {
                createdUrlsRef.current.push(blobUrl);
              }
              setPages(prev => prev.map((p, idx) => idx === pageIdx ? { ...p, blobUrl, loading: false } : p));
            } catch (e) {
              if (!isMounted) return;
              setPages(prev => prev.map((p, idx) => idx === pageIdx ? { ...p, loading: false } : p));
            }
          })
        );
      }
    };

    loadPages();

    return () => {
      isMounted = false;
      // Revoke all created blob URLs on unmount/chapter change
      createdUrlsRef.current.forEach(url => {
        try { URL.revokeObjectURL(url); } catch (e) {}
      });
      createdUrlsRef.current = [];
    };
  }, [chapter]);

  const chapterFormatted = `CHAPTER ${String(chapter.chapterNumber || 1).padStart(2, '0')}`;

  return (
    <div className="flex flex-col h-full w-full bg-[#0F172A] text-white relative overflow-hidden select-none">
      {/* Top Navigation Bar */}
      <div className="bg-[#111827] border-b border-slate-800 px-4 py-3.5 flex items-center justify-between shrink-0 shadow-lg z-20">
        <div className="flex items-center gap-3">
          <button
            onClick={onBackToLibrary}
            className="flex items-center gap-2 bg-[#1E293B] hover:bg-indigo-600/80 text-slate-200 hover:text-white px-3.5 py-2 rounded-xl transition-all active:scale-95 border border-white/10 text-xs font-bold"
            title="Go to Chapter List"
          >
            <Home className="w-4 h-4 text-indigo-400" />
            <span>🏠 Home</span>
          </button>
          
          <div className="flex flex-col min-w-0">
            <h1 className="font-bold text-base text-gray-100 truncate leading-tight">
              {chapterFormatted}
            </h1>
            <span className="text-[11px] text-indigo-400 font-mono leading-tight">
              📖 Manga Mode • Page Selection
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="bg-[#1E293B] border border-slate-700 text-slate-300 px-3 py-1.5 rounded-xl text-xs font-mono font-semibold">
            📄 {pages.length} Pages
          </span>
        </div>
      </div>

      {/* Main Content: List of Pages */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 no-scrollbar">
        {isLoadingList ? (
          <div className="flex flex-col items-center justify-center h-64 gap-3 text-slate-400">
            <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
            <p className="text-sm font-medium">Loading pages...</p>
          </div>
        ) : pages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 gap-3 text-slate-500">
            <BookOpen className="w-12 h-12 opacity-30" />
            <p className="text-sm font-medium">No page images found in this chapter ZIP.</p>
            <button
              onClick={onBackToLibrary}
              className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-500 transition-all"
            >
              Back to Chapter List
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 max-w-4xl mx-auto pb-12">
            {pages.map((p, idx) => {
              const dialogues = chapter.placedTexts?.[p.pageName] || [];
              const dialogueCount = dialogues.length;
              const isRecent = chapter.lastOpenedPageIndex === idx;

              return (
                <div
                  key={p.pageName}
                  onClick={() => onSelectPage(idx, p.pageName)}
                  className={`group rounded-2xl p-3.5 flex items-center justify-between cursor-pointer transition-all duration-200 active:scale-[0.99] shadow-md gap-3 border ${
                    isRecent 
                      ? 'bg-[#1E293B] hover:bg-[#253347] border-emerald-500/60 shadow-emerald-500/10' 
                      : 'bg-[#1E293B] hover:bg-[#253347] border-slate-800 hover:border-indigo-500/60 shadow-indigo-500/10'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    {/* Circular Thumbnail (raw page image, clean import view) */}
                    <CircularPageThumbnail blobUrl={p.blobUrl} pageIndex={idx} />

                    {/* Page Info */}
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm sm:text-base text-gray-100 truncate">
                          Page {idx + 1}
                        </span>
                        {isRecent && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center gap-1 shadow-sm">
                            ⚡ Recent
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400 font-mono truncate max-w-[150px] sm:max-w-xs mt-0.5">
                        {p.pageName.substring(p.pageName.lastIndexOf('/') + 1)}
                      </span>
                    </div>
                  </div>

                  {/* Right Section: Dialogue count badge + Action indicator */}
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold font-mono transition-colors ${
                      dialogueCount > 0 
                        ? 'bg-indigo-950/80 border-indigo-500/40 text-indigo-300 shadow-sm' 
                        : 'bg-slate-900/60 border-slate-800 text-slate-500'
                    }`}>
                      <span>💬</span>
                      <span>{dialogueCount} {dialogueCount === 1 ? 'Dialogue' : 'Dialogues'}</span>
                    </div>

                    <button className="hidden sm:flex items-center gap-1 bg-indigo-600 group-hover:bg-indigo-500 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition-all shadow-md">
                      <span>Edit</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <div className="sm:hidden text-slate-400 group-hover:text-white transition-colors">
                      <ChevronRight className="w-5 h-5" />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

