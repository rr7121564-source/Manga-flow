import React, { useState, useEffect } from 'react';
import { BackgroundImportState, MangaChapter, ViewState, ReadingMode } from './types';
import { LibraryView } from './components/LibraryView';
import { PageListView } from './components/PageListView';
import { Reader } from './components/Reader';
import { loadAllFontsToDocument, initOnlineFonts } from './services/fontService';
import { getChapters, saveChapters, getNavState, saveNavState, getChaptersFromIDB, clearAllDataOnStart } from './services/storageService';
import { Loader2, Type } from 'lucide-react';
import { normalizeText } from './utils';

const App: React.FC = () => {
  const [viewState, setViewState] = useState<ViewState>(ViewState.LIBRARY);
  const [chapters, setChapters] = useState<MangaChapter[]>([]);
  const [selectedChapter, setSelectedChapter] = useState<MangaChapter | null>(null);
  const [readingMode, setReadingMode] = useState<ReadingMode>('webtoon');
  const [selectedPageIndex, setSelectedPageIndex] = useState<number>(0);
  const [isReadModeOn, setIsReadModeOn] = useState<boolean>(false);
  const [backgroundImportState, setBackgroundImportState] = useState<BackgroundImportState | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  
  // --- Initial Setup ---
  useEffect(() => {
    loadAllFontsToDocument();
    initOnlineFonts();
    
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

  // --- Navigation Handlers ---

  const handleChapterSelect = (chapter: MangaChapter, mode: ReadingMode = 'webtoon') => {
    const savedPageIndex = (typeof chapter.lastOpenedPageIndex === 'number' && chapter.lastOpenedPageIndex >= 0)
      ? chapter.lastOpenedPageIndex
      : 0;
    setSelectedChapter(chapter);
    setReadingMode('webtoon');
    setSelectedPageIndex(savedPageIndex);
    setViewState(ViewState.READER);
    saveNavState({ viewState: ViewState.READER, selectedChapterId: chapter.id, readingMode: 'webtoon' });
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
          chapter={selectedChapter}
          chapters={chapters} // Pass all chapters for script navigation
          mode={readingMode}
          initialPageIndex={selectedPageIndex}
          onBack={handleReaderBack}
          onUpdateChapter={updateChapter}
          isReadModeOn={isReadModeOn}
        />
      )}
    </div>
  );
};

export default App;