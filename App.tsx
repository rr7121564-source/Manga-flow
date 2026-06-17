import React, { useState, useEffect } from 'react';
import { MangaChapter, ViewState, ReadingMode } from './types';
import { LibraryView } from './components/LibraryView';
import { Reader } from './components/Reader';
import { loadAllFontsToDocument } from './services/fontService';
import { getChapters, saveChapters, getNavState, saveNavState } from './services/storageService';
import { Loader2, Type } from 'lucide-react';
import { normalizeText } from './utils';

const App: React.FC = () => {
  const [viewState, setViewState] = useState<ViewState>(ViewState.LIBRARY);
  const [chapters, setChapters] = useState<MangaChapter[]>([]);
  const [selectedChapter, setSelectedChapter] = useState<MangaChapter | null>(null);
  const [readingMode, setReadingMode] = useState<ReadingMode>('webtoon');
  const [isLoaded, setIsLoaded] = useState(false);
  
  // --- Initial Setup ---
  useEffect(() => {
    loadAllFontsToDocument();
    
    // Load persisted data
    const savedChapters = getChapters();
    
    // Automatic normalization of all dialogues on load
    const cleanedChapters = savedChapters.map(chapter => {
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
    
    setChapters(cleanedChapters);
    
    const nav = getNavState();
    if (nav) {
        setViewState(nav.viewState);
        setReadingMode(nav.readingMode);
        if (nav.selectedChapterId) {
            const ch = savedChapters.find(c => c.id === nav.selectedChapterId);
            if (ch) setSelectedChapter(ch);
        }
    }
    setIsLoaded(true);
  }, []);

  // --- Data Management ---

  useEffect(() => {
    if (isLoaded) {
      saveChapters(chapters);
      
      // If we are in the reader, ensure we save the nav state too
      if (viewState === ViewState.READER && selectedChapter) {
          saveNavState({ 
              viewState: ViewState.READER, 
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

  const openReader = (chapter: MangaChapter, mode: ReadingMode) => {
    setSelectedChapter(chapter);
    setReadingMode(mode);
    setViewState(ViewState.READER);
    saveNavState({ viewState: ViewState.READER, selectedChapterId: chapter.id, readingMode: mode });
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
          onChapterSelect={openReader} 
        />
      )}

      {viewState === ViewState.READER && selectedChapter && (
        <Reader 
          chapter={selectedChapter}
          chapters={chapters} // Pass all chapters for script navigation
          mode={readingMode}
          onBack={goBackToLibrary}
          onUpdateChapter={updateChapter}
        />
      )}
    </div>
  );
};

export default App;