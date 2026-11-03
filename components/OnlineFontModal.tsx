import React, { useState, useEffect, useRef, useTransition } from 'react';
import {
  OnlineFontFamily,
  searchOnlineFonts,
  downloadAndRegisterFont,
  isFontCached,
} from '../services/onlineFontService';

interface OnlineFontModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectFont: (fontFamily: string) => void;
  onFontInstalled?: (fontFamily: string) => void;
  currentFontFamily?: string;
}

const POPULAR_TAGS = ['All', 'Wild', 'Comic', 'Anime', 'Brush', 'Action', 'SFX', 'Lettering'];

export const OnlineFontModal: React.FC<OnlineFontModalProps> = ({
  isOpen,
  onClose,
  onSelectFont,
  onFontInstalled,
  currentFontFamily,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('All');
  const [fontFamilies, setFontFamilies] = useState<OnlineFontFamily[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [installingId, setInstallingId] = useState<number | null>(null);
  const [installedSet, setInstalledSet] = useState<Set<string>>(new Set());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const modalContentRef = useRef<HTMLDivElement>(null);

  // Load initial fonts and check installed statuses when modal opens
  useEffect(() => {
    if (isOpen) {
      loadFonts(selectedTag === 'All' ? '' : selectedTag);
    }
  }, [isOpen]);

  const loadFonts = async (query: string) => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const results = await searchOnlineFonts(query, 28, 1);
      setFontFamilies(results);

      // Check which fonts are already cached
      const installed = new Set<string>();
      await Promise.all(
        results.map(async (f) => {
          const cached = await isFontCached(f.family);
          if (cached) {
            installed.add(f.family);
          }
        })
      );
      setInstalledSet(installed);
    } catch (err: any) {
      console.error('Error fetching online fonts:', err);
      setErrorMessage(err.message || 'Unable to connect to CarbonScans font library. Please verify internet connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleQueryChange = (val: string) => {
    setSearchQuery(val);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = setTimeout(() => {
      startTransition(() => {
        loadFonts(val);
      });
    }, 350);
  };

  const handleTagClick = (tag: string) => {
    setSelectedTag(tag);
    setSearchQuery(tag === 'All' ? '' : tag);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    loadFonts(tag === 'All' ? '' : tag);
  };

  const handleInstallAndUse = async (familyItem: OnlineFontFamily) => {
    const defaultFont =
      familyItem.fonts.find((f) => f.id === familyItem.default_font_id) ||
      familyItem.fonts[0];

    if (!defaultFont) {
      setErrorMessage(`No font file found for "${familyItem.family}"`);
      return;
    }

    setInstallingId(defaultFont.id);
    setErrorMessage(null);

    try {
      await downloadAndRegisterFont(
        defaultFont.id,
        familyItem.family,
        defaultFont.name
      );

      // Mark as installed
      setInstalledSet((prev) => new Set(prev).add(familyItem.family));
      onFontInstalled?.(familyItem.family);
      onSelectFont(familyItem.family);

      setSuccessToast(`"${familyItem.family}" successfully installed & applied!`);
      setTimeout(() => {
        setSuccessToast(null);
        onClose();
      }, 900);
    } catch (err: any) {
      console.error('Failed to install font:', err);
      setErrorMessage(
        err.message || `Failed to download "${familyItem.family}". Please try another font.`
      );
    } finally {
      setInstallingId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[4000] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        ref={modalContentRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#0F172A] border border-[#1E293B] rounded-3xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden text-white animate-in zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E293B] bg-[#111827] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl select-none">📖</span>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                Online Manga & Comic Fonts
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#6366F1]/20 text-[#6366F1] border border-[#6366F1]/30">
                  CarbonScans
                </span>
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Browse 3,000+ comic & scanlation lettering fonts with 1-click install
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-10 h-10 min-w-[40px] flex items-center justify-center text-[#94A3B8] hover:text-white hover:bg-[#1E293B] rounded-full transition-all active:scale-95"
            title="Close"
          >
            ✕
          </button>
        </div>

        {/* Search Bar & Tag Filter */}
        <div className="p-4 border-b border-[#1E293B] bg-[#0F172A] flex flex-col gap-3">
          <div className="relative flex items-center">
            <span className="absolute left-3.5 text-base select-none pointer-events-none">
              🔍
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Search manga fonts: e.g. wild, anime, comic, brush, action..."
              className="w-full bg-[#111827] text-white text-sm pl-11 pr-20 py-3 rounded-2xl border border-[#1E293B] focus:outline-none focus:border-[#6366F1] focus:ring-2 focus:ring-[#6366F1]/20 transition-all placeholder-[#94A3B8]"
              autoFocus
            />
            {searchQuery ? (
              <button
                onClick={() => handleQueryChange('')}
                className="absolute right-3 px-2 py-1 text-xs text-[#94A3B8] hover:text-white bg-[#1E293B] rounded-full transition-colors"
              >
                ✕ Clear
              </button>
            ) : null}
          </div>

          {/* Quick Filters */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            {POPULAR_TAGS.map((tag) => {
              const isActive = (selectedTag === tag && !searchQuery) || (searchQuery.toLowerCase() === tag.toLowerCase());
              return (
                <button
                  key={tag}
                  onClick={() => handleTagClick(tag)}
                  className={`text-xs px-3 py-1.5 rounded-full font-medium whitespace-nowrap transition-all active:scale-95 ${
                    isActive
                      ? 'bg-[#6366F1] text-white shadow-md shadow-[#6366F1]/20'
                      : 'bg-[#1E293B] text-[#94A3B8] hover:text-white hover:bg-[#334155]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        {/* Status Messages */}
        {errorMessage && (
          <div className="mx-4 mt-3 p-3 bg-red-950/60 border border-red-500/40 rounded-2xl flex items-center justify-between text-xs text-red-200">
            <div className="flex items-center gap-2">
              <span>⚠️</span>
              <span>{errorMessage}</span>
            </div>
            <button
              onClick={() => loadFonts(searchQuery)}
              className="px-2.5 py-1 bg-red-800/80 hover:bg-red-700 text-white rounded-lg font-bold text-[11px] transition-all ml-2 shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {successToast && (
          <div className="mx-4 mt-3 p-3 bg-emerald-950/80 border border-emerald-500/40 rounded-2xl flex items-center gap-2 text-xs text-emerald-200 animate-in fade-in">
            <span>✅</span>
            <span className="font-semibold">{successToast}</span>
          </div>
        )}

        {/* Font List Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 scrollbar-thin scrollbar-thumb-[#1E293B] scrollbar-track-transparent">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-[#94A3B8]">
              <div className="w-8 h-8 border-3 border-[#6366F1] border-t-transparent rounded-full animate-spin" />
              <span className="text-xs font-mono">Fetching manga fonts catalogue...</span>
            </div>
          ) : fontFamilies.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-center text-[#94A3B8]">
              <span className="text-3xl">🔍</span>
              <p className="text-sm font-semibold text-white">No fonts found</p>
              <p className="text-xs max-w-xs">
                No matching fonts found for "{searchQuery}". Try searching for keywords like "wild", "comic", "brush", or "sans".
              </p>
            </div>
          ) : (
            fontFamilies.map((fam) => {
              const defaultFont =
                fam.fonts.find((f) => f.id === fam.default_font_id) || fam.fonts[0];
              const isInstalled = installedSet.has(fam.family);
              const isCurrentlySelected = currentFontFamily === fam.family;
              const isBusy = defaultFont && installingId === defaultFont.id;
              const fileFormat = defaultFont?.file_name
                ? defaultFont.file_name.split('.').pop()?.toUpperCase()
                : 'TTF';

              return (
                <div
                  key={fam.id}
                  className={`p-3.5 sm:p-4 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isCurrentlySelected
                      ? 'bg-[#1E293B] border-[#6366F1] shadow-lg shadow-[#6366F1]/10'
                      : isInstalled
                      ? 'bg-[#111827] border-emerald-500/30 hover:border-emerald-500/60'
                      : 'bg-[#111827] border-[#1E293B] hover:border-[#334155] hover:bg-[#151e2e]'
                  }`}
                >
                  {/* Left Column: Font Information */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <h3
                        className="text-base sm:text-lg font-bold text-white truncate"
                        style={isInstalled ? { fontFamily: `'${fam.family}', sans-serif` } : undefined}
                      >
                        {fam.family}
                      </h3>
                      <span className="text-[10px] px-2 py-0.5 rounded-md font-mono bg-[#1E293B] text-[#94A3B8] border border-white/5">
                        .{fileFormat}
                      </span>
                      {isInstalled && (
                        <span className="text-[10px] px-2 py-0.5 rounded-md font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                          ✓ Installed
                        </span>
                      )}
                      {isCurrentlySelected && (
                        <span className="text-[10px] px-2 py-0.5 rounded-md font-bold bg-[#6366F1]/20 text-[#6366F1] border border-[#6366F1]/40">
                          Active
                        </span>
                      )}
                    </div>

                    {/* Font Preview Text */}
                    <div
                      className="text-xs text-[#94A3B8] truncate select-none mt-1"
                      style={isInstalled ? { fontFamily: `'${fam.family}', sans-serif`, color: '#e2e8f0' } : undefined}
                    >
                      "DON'T MOVE! WHO ARE YOU?!" • 12345
                    </div>

                    {/* Metadata Tags / Styles */}
                    <div className="flex items-center gap-2 mt-2 text-[10px] text-[#94A3B8]">
                      {fam.styles && fam.styles.length > 0 && (
                        <span>Styles: {fam.styles.slice(0, 3).join(', ')}</span>
                      )}
                      {fam.genres && fam.genres.length > 0 && (
                        <span className="hidden sm:inline">• {fam.genres.slice(0, 2).join(', ')}</span>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Install / Select Action */}
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    {isInstalled ? (
                      <button
                        onClick={() => {
                          onSelectFont(fam.family);
                          setSuccessToast(`Applied "${fam.family}"`);
                          setTimeout(() => {
                            setSuccessToast(null);
                            onClose();
                          }, 500);
                        }}
                        className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 ${
                          isCurrentlySelected
                            ? 'bg-[#6366F1] text-white shadow-md shadow-[#6366F1]/30'
                            : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        }`}
                      >
                        <span>✓</span>
                        <span>{isCurrentlySelected ? 'In Use' : 'Use Font'}</span>
                      </button>
                    ) : (
                      <button
                        disabled={isBusy}
                        onClick={() => handleInstallAndUse(fam)}
                        className="min-h-[44px] px-4 py-2 bg-[#6366F1] hover:bg-[#4F46E5] active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl shadow-lg shadow-[#6366F1]/20 transition-all flex items-center gap-1.5"
                      >
                        {isBusy ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>Installing...</span>
                          </>
                        ) : (
                          <>
                            <span>⬇️</span>
                            <span>Install & Use</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer info */}
        <div className="px-5 py-3 border-t border-[#1E293B] bg-[#111827] flex items-center justify-between text-[11px] text-[#94A3B8]">
          <div className="flex items-center gap-1.5">
            <span>💾</span>
            <span>Downloaded fonts are permanently cached offline in IndexedDB</span>
          </div>
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-xs text-[#94A3B8] hover:text-white transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
