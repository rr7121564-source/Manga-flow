import React, { useState, useEffect } from 'react';
import { MangaChapter, ViewState, ReadingMode } from './types';
import { LibraryView } from './components/LibraryView';
import { PageListView } from './components/PageListView';
import { Reader } from './components/Reader';
import { loadAllFontsToDocument } from './services/fontService';
import { getChapters, saveChapters, getNavState, saveNavState, getChaptersFromIDB } from './services/storageService';
import { Loader2, Type } from 'lucide-react';
import { normalizeText } from './utils';

const App: React.FC = () => {
  const [viewState, setViewState] = useState<ViewState>(ViewState.LIBRARY);
  const [chapters, setChapters] = useState<MangaChapter[]>([]);
  const [selectedChapter, setSelectedChapter] = useState<MangaChapter | null>(null);
  const [readingMode, setReadingMode] = useState<ReadingMode>('webtoon');
  const [selectedPageIndex, setSelectedPageIndex] = useState<number>(0);
  const [isLoaded, setIsLoaded] = useState(false);
  
  // --- Initial Setup ---
  useEffect(() => {
    loadAllFontsToDocument();
    
    // Helper to normalize placed dialogues
    const cleanChapterList = (chList: MangaChapter[]) => {
      return chList.map(chapter => {
        if (!chapter.placedTexts) return chapter;
        const newPlacedTexts = { ...chapter.placedTexts };
        let changed = false;
        
        Object.keys(newPlacedTexts).forEach(pageName => {
            const pageTexts = newPlacedTexts[pageName];
            if (Array.isArray(pageTexts)) {
                newPlacedTexts[pageName] = pageTexts.map(t => {
                    const normalized = normalizeText(t.text);
                    if (normalized !== t.text) {
                        changed = true;
                        return { ...t, text: normalized };
                    }
                    return t;
                });
            }
        });
        
        return changed ? { ...chapter, placedTexts: newPlacedTexts } : chapter;
      });
    };

    // Fast synchronous start from localStorage
    const savedChapters = getChapters();
    const initialCleaned = cleanChapterList(savedChapters);
    setChapters(initialCleaned);

    // Asynchronously retrieve full data from IndexedDB
    getChaptersFromIDB().then(idbChapters => {
      if (idbChapters && idbChapters.length > 0) {
        const idbCleaned = cleanChapterList(idbChapters);
        setChapters(idbCleaned);
        const nav = getNavState();
        if (nav && nav.selectedChapterId) {
            const ch = idbCleaned.find(c => c.id === nav.selectedChapterId);
            if (ch) setSelectedChapter(ch);
        }
      }
    }).catch(err => {
      console.warn("Could not load chapters from IndexedDB", err);
    });
    
    const nav = getNavState();
    if (nav) {
        setViewState(nav.viewState);
        setReadingMode(nav.readingMode);
        if (nav.selectedChapterId) {
            const ch = initialCleaned.find(c => c.id === nav.selectedChapterId);
            if (ch) setSelectedChapter(ch);
        }
    }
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

  const updateChapter = (id: string, data: Partial<MangaChapter>) => {
    setChapters(prev => {
        const next = prev.map(c => c.id === id ? { ...c, ...data } : c);
        return next;
    });
    
    // Also update selectedChapter if it matches, so UI updates immediately
    if (selectedChapter && selectedChapter.id === id) {
        setSelectedChapter(prev => prev ? { ...prev, ...data } : null);
    }
  };

  // --- Navigation Handlers ---

  const handleChapterSelect = (chapter: MangaChapter, mode: ReadingMode) => {
    setSelectedChapter(chapter);
    setReadingMode(mode);
    setSelectedPageIndex(0);

    if (mode === 'manga') {
      setViewState(ViewState.PAGE_LIST);
      saveNavState({ viewState: ViewState.PAGE_LIST, selectedChapterId: chapter.id, readingMode: 'manga' });
    } else {
      setViewState(ViewState.READER);
      saveNavState({ viewState: ViewState.READER, selectedChapterId: chapter.id, readingMode: 'webtoon' });
    }
  };

  const handleSelectPage = (pageIndex: number) => {
    setSelectedPageIndex(pageIndex);
    if (selectedChapter) {
      updateChapter(selectedChapter.id, { lastOpenedPageIndex: pageIndex });
      saveNavState({ viewState: ViewState.READER, selectedChapterId: selectedChapter.id, readingMode: 'manga' });
    }
    setViewState(ViewState.READER);
  };

  const handleReaderBack = () => {
    if (readingMode === 'manga') {
      setViewState(ViewState.PAGE_LIST);
      if (selectedChapter) {
        saveNavState({ viewState: ViewState.PAGE_LIST, selectedChapterId: selectedChapter.id, readingMode: 'manga' });
      }
    } else {
      goBackToLibrary();
    }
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
    <div className="h-full w-full bg-gray-900 text-white font-sans">
      {viewState === ViewState.LIBRARY && (
        <LibraryView 
          chapters={chapters} 
          setChapters={setChapters} 
          onChapterSelect={handleChapterSelect} 
        />
      )}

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
        />
      )}
    </div>
  );
};

export default App;