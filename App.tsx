import React, { useState, useEffect } from 'react';
import { BackgroundImportState, MangaChapter, ViewState, ReadingMode, ScriptScanState } from './types';
import { LibraryView } from './components/LibraryView';
import { PageListView } from './components/PageListView';
import { Reader } from './components/Reader';
import { getChapters, saveChapters, getNavState, saveNavState, getChaptersFromIDB, clearAllDataOnStart } from './services/storageService';
import { Loader2, Type } from 'lucide-react';
import { normalizeText } from './utils';
import { subscribeScriptScanState, registerScriptScanChapterUpdater } from './services/scriptScanService';
import { registerAutoMarkChapterUpdater, registerAutoMarkChapterGetter } from './services/autoMarkBackgroundService';

const App: React.FC = () => {
  const [viewState, setViewState] = useState<ViewState>(ViewState.LIBRARY);
  const [chapters, setChapters] = useState<MangaChapter[]>([]);
  const [selectedChapter, setSelectedChapter] = useState<MangaChapter | null>(null);
  const [readingMode, setReadingMode] = useState<ReadingMode>('webtoon');
  const [selectedPageIndex, setSelectedPageIndex] = useState<number>(0);
  const [isReadModeOn, setIsReadModeOn] = useState<boolean>(false);
  const [backgroundImportState, setBackgroundImportState] = useState<BackgroundImportState | null>(null);
  const [scriptScanState, setScriptScanState] = useState<ScriptScanState | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const chaptersRef = React.useRef<MangaChapter[]>(chapters);
  chaptersRef.current = chapters;
  
  // --- Initial Setup ---
  useEffect(() => {
    // Clear all browser storage on start/restart so no old data lingers across sessions
    clearAllDataOnStart();

    setChapters([]);
    setSelectedChapter(null);
    setViewState(ViewState.LIBRARY);
    setIsLoaded(true);
  }, []);

  // --- Data Management ---

  useEffect(() => {
    if (isLoaded) {
      saveChapters(chapters);
      
      // Save navigation state
      if (selectedChapter) {
          saveNavState({ 
              viewState, 
              selectedChapterId: selectedChapter.id, 
              readingMode 
          });
      }
    }
  }, [chapters, isLoaded, viewState, selectedChapter, readingMode]);

  const updateChapter = React.useCallback((id: string, data: Partial<MangaChapter>) => {
    setChapters(prev => {
        const next = prev.map(c => c.id === id ? { ...c, ...data } : c);
        return next;
    });
    
    // Also update selectedChapter if it matches, so UI updates immediately
    setSelectedChapter(prev => (prev && prev.id === id) ? { ...prev, ...data } : prev);
  }, []);

  // Register updaters and subscribe to background scan states
  useEffect(() => {
    registerScriptScanChapterUpdater(updateChapter);
    registerAutoMarkChapterUpdater(updateChapter);
    registerAutoMarkChapterGetter((id: string) => chaptersRef.current.find(c => c.id === id));
    const unsubscribe = subscribeScriptScanState(setScriptScanState);
    return () => unsubscribe();
  }, [updateChapter]);

  // --- Navigation Handlers ---

  const handleChapterSelect = (chapter: MangaChapter, mode: ReadingMode = 'webtoon') => {
    const latestChapter = chaptersRef.current.find(c => c.id === chapter.id) || chapter;
    const savedPageIndex = (typeof latestChapter.lastOpenedPageIndex === 'number' && latestChapter.lastOpenedPageIndex >= 0)
      ? latestChapter.lastOpenedPageIndex
      : 0;
    setSelectedChapter(latestChapter);
    setReadingMode('webtoon');
    setSelectedPageIndex(savedPageIndex);
    setViewState(ViewState.READER);
    saveNavState({ viewState: ViewState.READER, selectedChapterId: latestChapter.id, readingMode: 'webtoon' });
  };

  const handleSelectPage = (pageIndex: number) => {
    setSelectedPageIndex(pageIndex);
    if (selectedChapter) {
      updateChapter(selectedChapter.id, { lastOpenedPageIndex: pageIndex });
      saveNavState({ viewState: ViewState.READER, selectedChapterId: selectedChapter.id, readingMode: 'webtoon' });
    }
    setViewState(ViewState.READER);
  };

  const handleReaderBack = () => {
    goBackToLibrary();
  };

  const goBackToLibrary = () => {
    setViewState(ViewState.LIBRARY);
    setSelectedChapter(null);
    saveNavState({ viewState: ViewState.LIBRARY, selectedChapterId: null, readingMode });
  };

  // --- Render Logic ---

  if (!isLoaded) {
      return (
          <div className="h-full w-full bg-gray-900 flex items-center justify-center">
              <Loader2 className="w-12 h-12 text-blue-500 animate-spin" />
          </div>
      );
  }

  return (
    <div className="h-full w-full bg-gray-900 text-white font-sans relative">
      <div className={`h-full w-full ${viewState === ViewState.LIBRARY ? 'block' : 'hidden'}`}>
        <LibraryView 
          chapters={chapters} 
          setChapters={setChapters} 
          onChapterSelect={handleChapterSelect} 
          isReadModeOn={isReadModeOn}
          setIsReadModeOn={setIsReadModeOn}
          onBackgroundImportChange={setBackgroundImportState}
        />
      </div>

      {viewState === ViewState.PAGE_LIST && selectedChapter && (
        <PageListView 
          chapter={selectedChapter}
          onSelectPage={handleSelectPage}
          onBackToLibrary={goBackToLibrary}
        />
      )}

      {viewState === ViewState.READER && selectedChapter && (
        <Reader 
          key={selectedChapter.id}
          chapter={selectedChapter}
          chapters={chapters} // Pass all chapters for script navigation
          mode={readingMode}
          initialPageIndex={selectedPageIndex}
          onBack={handleReaderBack}
          onUpdateChapter={updateChapter}
          isReadModeOn={isReadModeOn}
        />
      )}

      {/* Floating Background AI Dialogue Scan Status Banner */}
      {scriptScanState && scriptScanState.statusMessage && (
        <aside aria-label="AI Scan Progress" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[12000] pointer-events-none max-w-lg w-[92%] sm:w-auto animate-in fade-in slide-in-from-bottom-2 duration-200">
          <div className="bg-[#1E293B]/95 border border-indigo-500/60 backdrop-blur-md text-white px-4 py-2.5 rounded-2xl shadow-2xl flex items-center gap-3 text-xs pointer-events-auto">
            {scriptScanState.isScanning ? (
              <span className="text-base animate-pulse">⚡</span>
            ) : (
              <span className="text-base">✨</span>
            )}
            <div className="flex-1 min-w-0 pr-1">
              <p className="font-semibold text-slate-100 truncate">
                {scriptScanState.statusMessage}
              </p>
              {scriptScanState.isScanning && scriptScanState.totalChapters > 1 && (
                <p className="text-[10px] text-indigo-300 font-mono mt-0.5">
                  Background Queue: Chapter {scriptScanState.completedChapters + 1} of {scriptScanState.totalChapters}
                </p>
              )}
            </div>
            {scriptScanState.isScanning && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-mono animate-pulse">
                Scanning...
              </span>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};

export default App;