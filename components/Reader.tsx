import React, { useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react';
import { ArrowLeft, Maximize, Maximize2, FileText, Loader2, Eye, EyeOff, X, Edit2, Undo2, Redo2, ArrowUp, ArrowDown, AlignLeft, AlignCenter, AlignRight, Wand2, Italic, Copy, ChevronLeft, ChevronRight, Type, Bold, Lock, Unlock, Circle, Square, CaseSensitive, Upload, Plus, Star, Move, Eraser, Trash2, ArrowRight, SkipForward, SkipBack, PenTool, Sparkles, Check, Palette, Ghost, WrapText, Minimize, ChevronDown, ChevronUp, Languages, AlertTriangle, List, Home, SlidersHorizontal, FoldVertical, UnfoldVertical, Scissors, MousePointerClick, Globe, Shapes, Cloud, Zap, Sun, MessageCircle, MoreHorizontal, Search, Replace } from 'lucide-react';
import { MangaChapter, PlacedDialogue, TextAlign, BackgroundColor, TextShape, PenStroke, ReadingMode, HistoryState, ScriptLine, BubbleSelection } from '../types';
import { getImageBlob, getZipFileNames, getCachedPatchImage, preloadPatchImage } from '../services/zipService';
import { detectBubbleArea, cleanBubbleAtPoint, CleanKnownRegion } from '../services/magicWand';
import { parseScript, parseScriptContent, mapPlacedTextsToPages, mapDrawingsToPages, sortPageNames, parseChapterName, normalizeText, convertToHinglish, convertHomoglyphs, scrambleDialogueText, getMaskedText, getWithoutTranslateText, cleanSfxText, isSfxText, filterAndRenumberScriptLines, calculateSmartDialogueWrap, clearWordWidthCache, computePerfectBubbleTextLayout, fitDialogueExactToRect, formatDialogueTextCase } from '../utils';
import { getAiSettings, saveAiSettings, hasTranslationApiKeyConfigured, matchOcrDialoguesWithScriptAI, resolveMergedScriptDialoguesAI } from '../services/geminiService';
import { DraggableText } from './DraggableText';
import { saveFont, saveWebFont, parseFontLinkInput, PREDEFINED_FONTS, isPredefinedFont, isOnlineCatalogFont, dedupeFontNames, loadCustomFontsFromDB, loadCachedOfflineFontsFromDB, preloadCatalogFontPreview, getCachedOfflineFonts, subscribeCachedOfflineFonts, deleteFontFromDB, formatFontFamilyCSS, ensureFontLoaded } from '../services/fontService';
import { getGlobalSettings, saveGlobalSettings, getFavoriteFonts, toggleFavoriteFont, getChapterProgress, saveChapterProgress, saveChapters } from '../services/storageService';
import { detectDialoguesOnPageWithTesseract, ocrTextAtManualMarkersOnPage, warmupPpOcrPipeline, AutoMarkProgress } from '../services/ocrAutoMarkService';
import {
  AutoMarkBatchState,
  cancelAutoMarkBatch,
  getAutoMarkBatchState,
  subscribeAutoMarkBatchState,
} from '../services/autoMarkBackgroundService';
import { enqueueChaptersForScriptScan, hasValidApiKey } from '../services/scriptScanService';

// --- Memoized Page Component ---
const PageItem = React.memo(({ 
    pageName, 
    imageSrc, 
    index, 
    placedTexts, 
    prevPageTexts,
    nextPageTexts,
    prevPageName,
    nextPageName,
    onImageClick, 
    onImageDoubleClick, 
    setPageRef, 
    setCanvasRef,
    setActiveCanvasRef,
    onImageLoad, 
    selectedTextId,
    isGlobalDragging,
    isResizingHandle,
    isDrawingMode,
    onTextSelect,
    onTextUpdate,
    onTextDoubleClick,
    onTextDragStart,
    onTextDragEnd,
    onTextResizeStart,
    onTextResizeEnd,
    onTextRotateStart,
    onTextRotateEnd,
    onDelete,
    hideControls,
    mode,
    scale,
    presets,
    activePresetId,
    onApplyPreset,
    onEditPreset,
    onNewPreset,
    filterString,
    removePageGap,
    isScrambleModeOn = false,
    scriptLines = [],
    bubbleSelections = [],
    isMarkerModeOn = false,
    onMarkerClick,
    isMarkRectMode = false,
    onUpdateMarkerRect,
    onMoveMarker,
    onCreateMarkerWithRect,
    onCustomRectDrawStateChange,
    hideCleanOverlays = false
}: any) => {
    
    const containerRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const imageWrapperRef = useRef<HTMLDivElement>(null);
    const [pageWidth, setPageWidth] = useState<number>(0);
    const [pageHeight, setPageHeight] = useState<number>(0);
    const [draggingRect, setDraggingRect] = useState<{ markerId: string; rect: { x: number; y: number; w: number; h: number } } | null>(null);
    const [drawRectPreview, setDrawRectPreview] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
    const suppressNextClickRef = useRef<boolean>(false);
    const drawRectRef = useRef<{
        timer: number | null;
        active: boolean;
        startClientX: number;
        startClientY: number;
        startPctX: number;
        startPctY: number;
        wrapperLeft: number;
        wrapperTop: number;
        wrapperW: number;
        wrapperH: number;
        currentRect: { x: number; y: number; w: number; h: number } | null;
    } | null>(null);
    const [draggingMarker, setDraggingMarker] = useState<{
        markerId: string;
        x: number;
        y: number;
        rect?: { x: number; y: number; w: number; h: number };
    } | null>(null);
    const suppressMarkerClickIdRef = useRef<string | null>(null);
    const markerHoldRef = useRef<{
        timer: number | null;
        markerId: string;
        startClientX: number;
        startClientY: number;
        startX: number;
        startY: number;
        startRect?: { x: number; y: number; w: number; h: number };
        containerW: number;
        containerH: number;
        isDragging: boolean;
        currentX: number;
        currentY: number;
        currentRect?: { x: number; y: number; w: number; h: number };
    } | null>(null);
    const rectDragRef = useRef<{
        markerId: string;
        edge: 'top' | 'bottom' | 'left' | 'right';
        startClientX: number;
        startClientY: number;
        startRect: { x: number; y: number; w: number; h: number };
        containerW: number;
        containerH: number;
        currentRect: { x: number; y: number; w: number; h: number };
    } | null>(null);

    useEffect(() => {
        return () => {
            if (markerHoldRef.current?.timer) {
                window.clearTimeout(markerHoldRef.current.timer);
                markerHoldRef.current.timer = null;
            }
        };
    }, []);

    useEffect(() => {
        if (!draggingRect) return;
        const onPointerMove = (ev: PointerEvent) => {
            const drag = rectDragRef.current;
            if (!drag || drag.containerW <= 0 || drag.containerH <= 0) return;
            ev.preventDefault();
            const dxPct = ((ev.clientX - drag.startClientX) / drag.containerW) * 100;
            const dyPct = ((ev.clientY - drag.startClientY) / drag.containerH) * 100;
            const minWPct = Math.max(4, Math.min(20, (36 / drag.containerW) * 100));
            const minHPct = Math.max(0.8, Math.min(18, (28 / drag.containerH) * 100));

            let x0 = drag.startRect.x;
            let y0 = drag.startRect.y;
            let x1 = drag.startRect.x + drag.startRect.w;
            let y1 = drag.startRect.y + drag.startRect.h;

            if (drag.edge === 'left') {
                x0 = Math.max(0, Math.min(x1 - minWPct, x0 + dxPct));
            } else if (drag.edge === 'right') {
                x1 = Math.min(100, Math.max(x0 + minWPct, x1 + dxPct));
            } else if (drag.edge === 'top') {
                y0 = Math.max(0, Math.min(y1 - minHPct, y0 + dyPct));
            } else if (drag.edge === 'bottom') {
                y1 = Math.min(100, Math.max(y0 + minHPct, y1 + dyPct));
            }

            const nextRect = {
                x: Number(x0.toFixed(3)),
                y: Number(y0.toFixed(3)),
                w: Number((x1 - x0).toFixed(3)),
                h: Number((y1 - y0).toFixed(3)),
            };
            drag.currentRect = nextRect;
            setDraggingRect({ markerId: drag.markerId, rect: nextRect });
        };

        const finishDrag = () => {
            const drag = rectDragRef.current;
            rectDragRef.current = null;
            setDraggingRect(null);
            if (drag && onUpdateMarkerRect) {
                onUpdateMarkerRect(pageName, drag.markerId, drag.currentRect);
            }
        };

        window.addEventListener('pointermove', onPointerMove, { passive: false });
        window.addEventListener('pointerup', finishDrag);
        window.addEventListener('pointercancel', finishDrag);
        return () => {
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', finishDrag);
            window.removeEventListener('pointercancel', finishDrag);
        };
    }, [draggingRect !== null, pageName, onUpdateMarkerRect]);

    const beginMarkerHold = React.useCallback((
        e: React.PointerEvent,
        marker: BubbleSelection,
        currentRect?: { x: number; y: number; w: number; h: number }
    ) => {
        if (!isMarkerModeOn) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();

        if (markerHoldRef.current?.timer) {
            window.clearTimeout(markerHoldRef.current.timer);
        }

        const wrapperRect = imageWrapperRef.current?.getBoundingClientRect();
        const cw = wrapperRect?.width || pageWidth || imgRef.current?.clientWidth || containerRef.current?.clientWidth || 1;
        const ch = wrapperRect?.height || pageHeight || imgRef.current?.clientHeight || containerRef.current?.clientHeight || 1;
        const startRect = isMarkRectMode && currentRect ? { ...currentRect } : undefined;
        const startX = startRect ? startRect.x + startRect.w / 2 : marker.x;
        const startY = startRect ? startRect.y + startRect.h / 2 : marker.y;

        const state = {
            timer: null as number | null,
            markerId: marker.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startX,
            startY,
            startRect,
            containerW: cw,
            containerH: ch,
            isDragging: false,
            currentX: startX,
            currentY: startY,
            currentRect: startRect ? { ...startRect } : undefined,
        };
        markerHoldRef.current = state;

        const cleanupListeners = () => {
            if (state.timer) {
                window.clearTimeout(state.timer);
                state.timer = null;
            }
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onEnd);
            window.removeEventListener('pointercancel', onEnd);
        };

        const onMove = (ev: PointerEvent) => {
            if (markerHoldRef.current !== state) return;
            const rawDx = ev.clientX - state.startClientX;
            const rawDy = ev.clientY - state.startClientY;
            if (!state.isDragging) {
                if (Math.hypot(rawDx, rawDy) > 10) {
                    cleanupListeners();
                    markerHoldRef.current = null;
                }
                return;
            }
            ev.preventDefault();
            const dxPct = (rawDx / Math.max(1, state.containerW)) * 100;
            const dyPct = (rawDy / Math.max(1, state.containerH)) * 100;

            if (state.startRect) {
                const nextRect = {
                    x: Number(Math.max(0, Math.min(100 - state.startRect.w, state.startRect.x + dxPct)).toFixed(3)),
                    y: Number(Math.max(0, Math.min(100 - state.startRect.h, state.startRect.y + dyPct)).toFixed(3)),
                    w: state.startRect.w,
                    h: state.startRect.h,
                };
                state.currentRect = nextRect;
                state.currentX = Number((nextRect.x + nextRect.w / 2).toFixed(3));
                state.currentY = Number((nextRect.y + nextRect.h / 2).toFixed(3));
                setDraggingMarker({
                    markerId: state.markerId,
                    x: state.currentX,
                    y: state.currentY,
                    rect: nextRect,
                });
            } else {
                state.currentX = Number(Math.max(1, Math.min(99, state.startX + dxPct)).toFixed(3));
                state.currentY = Number(Math.max(0.5, Math.min(99.5, state.startY + dyPct)).toFixed(3));
                setDraggingMarker({
                    markerId: state.markerId,
                    x: state.currentX,
                    y: state.currentY,
                });
            }
        };

        const onEnd = () => {
            cleanupListeners();
            if (markerHoldRef.current !== state) return;
            markerHoldRef.current = null;
            if (state.isDragging) {
                suppressMarkerClickIdRef.current = state.markerId;
                window.setTimeout(() => {
                    if (suppressMarkerClickIdRef.current === state.markerId) {
                        suppressMarkerClickIdRef.current = null;
                    }
                }, 260);
                setDraggingMarker(null);
                if (onMoveMarker) {
                    onMoveMarker(pageName, state.markerId, state.currentX, state.currentY, state.currentRect);
                }
            }
        };

        state.timer = window.setTimeout(() => {
            if (markerHoldRef.current !== state) return;
            state.timer = null;
            state.isDragging = true;
            try {
                if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                    navigator.vibrate(18);
                }
            } catch {}
            setDraggingMarker({
                markerId: state.markerId,
                x: state.currentX,
                y: state.currentY,
                rect: state.currentRect,
            });
        }, 260);

        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
    }, [isMarkerModeOn, isMarkRectMode, pageName, onMoveMarker, pageWidth, pageHeight]);

    // Keep ref callbacks stable across renders so React never tears down and re-initializes canvases on unrelated updates
    const setPageRefLatest = useRef(setPageRef);
    const setCanvasRefLatest = useRef(setCanvasRef);
    const setActiveCanvasRefLatest = useRef(setActiveCanvasRef);
    setPageRefLatest.current = setPageRef;
    setCanvasRefLatest.current = setCanvasRef;
    setActiveCanvasRefLatest.current = setActiveCanvasRef;

    const handleContainerRef = React.useCallback((el: HTMLDivElement | null) => {
        containerRef.current = el;
        setPageRefLatest.current(pageName, el);
    }, [pageName]);

    const handleBaseCanvasRef = React.useCallback((el: HTMLCanvasElement | null) => {
        setCanvasRefLatest.current(pageName, el);
    }, [pageName]);

    const handleActiveCanvasRef = React.useCallback((el: HTMLCanvasElement | null) => {
        setActiveCanvasRefLatest.current?.(pageName, el);
    }, [pageName]);

    // Synchronously track and update exact rendered image dimensions across mode switches
    useLayoutEffect(() => {
        const imgEl = imgRef.current;
        const wrapperEl = imageWrapperRef.current;
        if (!imgEl && !wrapperEl) return;

        const measure = () => {
            const w = imgEl?.clientWidth || wrapperEl?.clientWidth || containerRef.current?.clientWidth || 0;
            const h = imgEl?.clientHeight || wrapperEl?.clientHeight || containerRef.current?.clientHeight || 0;
            if (w > 0) setPageWidth(w);
            if (h > 0) setPageHeight(h);
        };

        measure();

        const target = imgEl || wrapperEl;
        if (target) {
            const ro = new ResizeObserver(() => {
                measure();
            });
            ro.observe(target);
            return () => ro.disconnect();
        }
    }, [imageSrc, mode]);

    // When text is selected, we keep touchAction enabled so 2-finger pinch/zoom works smoothly
    const shouldLockScroll = isDrawingMode;

    const sortedTexts = useMemo(() => {
        if (!placedTexts) return [];
        return [...placedTexts].sort((a, b) => {
            const aIsShape = !a.text;
            const bIsShape = !b.text;
            if (aIsShape && !bIsShape) return -1;
            if (!aIsShape && bIsShape) return 1;
            return 0;
        });
    }, [placedTexts]);

    const bleedingFromPrev = useMemo(() => {
        if (mode === 'manga' || !prevPageTexts || !prevPageName) return [];
        return prevPageTexts.filter((t: PlacedDialogue) => t.y > 40 || t.id === selectedTextId);
    }, [mode, prevPageTexts, prevPageName, selectedTextId]);

    const bleedingFromNext = useMemo(() => {
        if (mode === 'manga' || !nextPageTexts || !nextPageName) return [];
        return nextPageTexts.filter((t: PlacedDialogue) => t.y < 60 || t.id === selectedTextId);
    }, [mode, nextPageTexts, nextPageName, selectedTextId]);

    const containerStyle: React.CSSProperties = mode === 'manga' 
        ? { 
            flexShrink: 0, 
            height: '100%', 
            maxHeight: '100%',
            width: 'auto', 
            scrollSnapAlign: 'start',
            display: 'flex', 
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
            overflow: 'hidden', 
            backgroundColor: '#1e2430',
            touchAction: shouldLockScroll ? 'none' : 'manipulation'
          }
        : { 
            position: 'relative', 
            width: '100%', 
            marginBottom: '0', 
            marginTop: (index > 0 && removePageGap) ? '-1px' : '0',
            display: 'block',
            lineHeight: 0,
            fontSize: 0,
            overflow: 'hidden',
            contain: 'layout style paint',
            touchAction: shouldLockScroll ? 'none' : 'manipulation'
          };

    const imgStyle: React.CSSProperties = mode === 'manga'
        ? {
            height: '100%',
            maxHeight: '100%',
            width: 'auto',
            objectFit: 'contain',
            display: 'block',
            touchAction: shouldLockScroll ? 'none' : 'manipulation',
            WebkitTouchCallout: 'none',
            filter: filterString || undefined
          }
        : {
            width: '100%',
            height: 'auto',
            display: 'block',
            verticalAlign: 'bottom',
            margin: 0,
            padding: 0,
            border: 'none',
            outline: 'none',
            touchAction: shouldLockScroll ? 'none' : 'manipulation',
            WebkitTouchCallout: 'none',
            filter: filterString || undefined
          };

    const effectiveWidth = pageWidth || imgRef.current?.clientWidth || imageWrapperRef.current?.clientWidth || containerRef.current?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 800);
    const effectiveHeight = pageHeight || imgRef.current?.clientHeight || imageWrapperRef.current?.clientHeight || containerRef.current?.clientHeight || 1200;

    const beginDrawRectHold = React.useCallback((e: React.PointerEvent) => {
        if (!isMarkerModeOn || !isMarkRectMode || !onCreateMarkerWithRect) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const wrapper = imageWrapperRef.current;
        if (!wrapper) return;
        const wr = wrapper.getBoundingClientRect();
        if (wr.width <= 0 || wr.height <= 0) return;

        if (drawRectRef.current?.timer) {
            window.clearTimeout(drawRectRef.current.timer);
        }

        const startPctX = Math.max(0, Math.min(100, ((e.clientX - wr.left) / wr.width) * 100));
        const startPctY = Math.max(0, Math.min(100, ((e.clientY - wr.top) / wr.height) * 100));

        const state = {
            timer: null as number | null,
            active: false,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPctX,
            startPctY,
            wrapperLeft: wr.left,
            wrapperTop: wr.top,
            wrapperW: wr.width,
            wrapperH: wr.height,
            currentRect: null as { x: number; y: number; w: number; h: number } | null,
        };
        drawRectRef.current = state;

        const cleanup = () => {
            if (state.timer) {
                window.clearTimeout(state.timer);
                state.timer = null;
            }
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
        };

        const onMove = (ev: PointerEvent) => {
            if (drawRectRef.current !== state) return;
            if (!state.active) {
                const moveDist = Math.hypot(ev.clientX - state.startClientX, ev.clientY - state.startClientY);
                if (moveDist > 8) {
                    cleanup();
                    drawRectRef.current = null;
                }
                return;
            }
            ev.preventDefault();
            const curX = Math.max(0, Math.min(100, ((ev.clientX - state.wrapperLeft) / state.wrapperW) * 100));
            const curY = Math.max(0, Math.min(100, ((ev.clientY - state.wrapperTop) / state.wrapperH) * 100));
            const x = Math.min(state.startPctX, curX);
            const y = Math.min(state.startPctY, curY);
            const w = Math.abs(curX - state.startPctX);
            const h = Math.abs(curY - state.startPctY);
            const nextRect = {
                x: Number(x.toFixed(3)),
                y: Number(y.toFixed(3)),
                w: Number(w.toFixed(3)),
                h: Number(h.toFixed(3)),
            };
            state.currentRect = nextRect;
            setDrawRectPreview(nextRect);
        };

        const onUp = () => {
            const wasActive = state.active;
            const finalRect = state.currentRect;
            cleanup();
            drawRectRef.current = null;
            setDrawRectPreview(null);
            if (wasActive) {
                onCustomRectDrawStateChange?.(false);
                suppressNextClickRef.current = true;
                setTimeout(() => { suppressNextClickRef.current = false; }, 220);
                if (finalRect && finalRect.w >= 2.0 && finalRect.h >= 0.35) {
                    onCreateMarkerWithRect(pageName, finalRect);
                }
            }
        };

        state.timer = window.setTimeout(() => {
            if (drawRectRef.current !== state) return;
            state.active = true;
            state.timer = null;
            onCustomRectDrawStateChange?.(true);
            try { navigator.vibrate?.(18); } catch {}
            const initRect = { x: state.startPctX, y: state.startPctY, w: 0.5, h: 0.2 };
            state.currentRect = initRect;
            setDrawRectPreview(initRect);
        }, 320);

        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    }, [isMarkerModeOn, isMarkRectMode, onCreateMarkerWithRect, onCustomRectDrawStateChange, pageName]);

    return (
        <div 
            key={pageName} 
            data-page-name={pageName} 
            ref={handleContainerRef} 
            className={`overflow-hidden ${removePageGap ? '' : 'ring-1 ring-white/15'}`} 
            style={containerStyle}
        >
            {imageSrc ? (
                <div ref={imageWrapperRef} className="relative w-full leading-none text-[0px] overflow-hidden">
                    <img 
                        ref={imgRef}
                        src={imageSrc} 
                        alt="page" 
                        decoding="async"
                        className="select-none pointer-events-auto" 
                        onPointerDown={beginDrawRectHold}
                        onClick={(e) => {
                            if (suppressNextClickRef.current) {
                                suppressNextClickRef.current = false;
                                return;
                            }
                            onImageClick(e, pageName);
                        }} 
                        onDoubleClick={(e) => onImageDoubleClick(e, pageName)} 
                        onContextMenu={(e) => e.preventDefault()} 
                        onLoad={(e) => {
                            if (e.currentTarget) {
                                const w = e.currentTarget.clientWidth || e.currentTarget.getBoundingClientRect().width;
                                const h = e.currentTarget.clientHeight || e.currentTarget.getBoundingClientRect().height;
                                if (w > 0) setPageWidth(w);
                                if (h > 0) setPageHeight(h);
                            }
                            onImageLoad(pageName, e.currentTarget);
                        }} 
                        style={imgStyle} 
                    />
                    
                    {/* Layer 1: Base Drawing Canvas (Static Committed Drawings - 0x0 until drawn) */}
                    <canvas 
                        ref={handleBaseCanvasRef}
                        width={0}
                        height={0}
                        className="absolute inset-0 w-full h-full pointer-events-none"
                        style={{
                            zIndex: 5,
                            opacity: hideCleanOverlays ? 0.9 : 1,
                        }}
                    />

                    {/* Layer 2: Active Overlay Canvas (High-Speed Real-time Lasso & Brush - 0x0 when idle) */}
                    <canvas 
                        ref={handleActiveCanvasRef}
                        width={0}
                        height={0}
                        className="absolute inset-0 w-full h-full pointer-events-none"
                        style={{
                            zIndex: 6,
                            opacity: hideCleanOverlays ? 0.9 : 1,
                        }}
                    />

                    {/* Actual Texts (stay visible during Eye peek; only draw/lasso/clean overlays become translucent) */}
                    <div>
                    {sortedTexts?.map((t: PlacedDialogue) => (
                        <DraggableText 
                            key={t.id} 
                            textData={t} 
                            pageName={pageName} 
                            pageWidth={effectiveWidth} 
                            pageHeight={effectiveHeight} 
                            imageUrl={imageSrc}
                            isSelected={selectedTextId === t.id} 
                            isGlobalDragging={isGlobalDragging && selectedTextId === t.id} 
                            isResizing={false} 
                            hideControls={hideControls} 
                            onSelect={onTextSelect} 
                            onUpdate={onTextUpdate} 
                            onDoubleClick={onTextDoubleClick}
                            onDragStart={onTextDragStart}
                            onDragEnd={onTextDragEnd}
                            onResizeStart={onTextResizeStart}
                            onResizeEnd={onTextResizeEnd}
                            onRotateStart={onTextRotateStart}
                            onRotateEnd={onTextRotateEnd}
                            isDrawingMode={isDrawingMode}
                            presets={presets}
                            activePresetId={activePresetId}
                            onApplyPreset={onApplyPreset}
                            onEditPreset={onEditPreset}
                            onNewPreset={onNewPreset}
                            scale={scale}
                            isScrambleModeOn={isScrambleModeOn}
                            scriptLines={scriptLines}
                        />
                    ))}

                    {/* Bleed Texts from Previous Page */}
                    {bleedingFromPrev.map((t: PlacedDialogue) => (
                        <DraggableText 
                            key={`${t.id}-bleed-prev`} 
                            textData={t} 
                            pageName={prevPageName!} 
                            pageWidth={effectiveWidth} 
                            pageHeight={effectiveHeight} 
                            imageUrl={imageSrc}
                            isSelected={selectedTextId === t.id} 
                            isGlobalDragging={isGlobalDragging && selectedTextId === t.id} 
                            isResizing={false} 
                            hideControls={true} 
                            isGhost={true}
                            offsetY={-100}
                            onSelect={onTextSelect} 
                            onUpdate={onTextUpdate} 
                            onDoubleClick={onTextDoubleClick}
                            onDragStart={onTextDragStart}
                            onDragEnd={onTextDragEnd}
                            onResizeStart={onTextResizeStart}
                            onResizeEnd={onTextResizeEnd}
                            onRotateStart={onTextRotateStart}
                            onRotateEnd={onTextRotateEnd}
                            isDrawingMode={isDrawingMode}
                            presets={presets}
                            activePresetId={activePresetId}
                            onApplyPreset={onApplyPreset}
                            onEditPreset={onEditPreset}
                            onNewPreset={onNewPreset}
                            scale={scale}
                            isScrambleModeOn={isScrambleModeOn}
                            scriptLines={scriptLines}
                        />
                    ))}

                    {/* Bleed Texts from Next Page */}
                    {bleedingFromNext.map((t: PlacedDialogue) => (
                        <DraggableText 
                            key={`${t.id}-bleed-next`} 
                            textData={t} 
                            pageName={nextPageName!} 
                            pageWidth={effectiveWidth} 
                            pageHeight={effectiveHeight} 
                            imageUrl={imageSrc}
                            isSelected={selectedTextId === t.id} 
                            isGlobalDragging={isGlobalDragging && selectedTextId === t.id} 
                            isResizing={false} 
                            hideControls={true} 
                            isGhost={true}
                            offsetY={100}
                            onSelect={onTextSelect} 
                            onUpdate={onTextUpdate} 
                            onDoubleClick={onTextDoubleClick}
                            onDragStart={onTextDragStart}
                            onDragEnd={onTextDragEnd}
                            onResizeStart={onTextResizeStart}
                            onResizeEnd={onTextResizeEnd}
                            onRotateStart={onTextRotateStart}
                            onRotateEnd={onTextRotateEnd}
                            isDrawingMode={isDrawingMode}
                            presets={presets}
                            activePresetId={activePresetId}
                            onApplyPreset={onApplyPreset}
                            onEditPreset={onEditPreset}
                            onNewPreset={onNewPreset}
                            scale={scale}
                            isScrambleModeOn={isScrambleModeOn}
                            scriptLines={scriptLines}
                        />
                    ))}
                    </div>

                    {/* Live Custom Rectangle Draw Preview (Long-Press Drag in Rect Mode) */}
                    {drawRectPreview && (
                        <div
                            style={{
                                left: `${drawRectPreview.x}%`,
                                top: `${drawRectPreview.y}%`,
                                width: `${drawRectPreview.w}%`,
                                height: `${drawRectPreview.h}%`,
                                zIndex: 12,
                            }}
                            className="absolute pointer-events-none border-2 border-dashed border-[#6366F1] bg-[#6366F1]/18 shadow-sm"
                        />
                    )}

                    {/* Numbered Circle Markers & Optional Adjustable Rectangles (Below dialogues at zIndex: 8) */}
                    {bubbleSelections?.map((marker: BubbleSelection) => {
                        const invScale = scale && scale > 0.25 ? Math.min(2.2, Math.max(0.65, 1 / Math.sqrt(scale))) : 1;
                        const activeDefaultRect = (() => {
                            if (marker.cropRect && marker.cropRect.w > 0.5 && marker.cropRect.h > 0.2) {
                                return marker.cropRect;
                            }
                            const hasTightDims = marker.width > 1.2 && marker.height > 0.4;
                            const wPx = Math.max(64, Math.min(180, effectiveWidth * 0.26));
                            const hPx = Math.max(36, Math.min(96, effectiveWidth * 0.13));
                            const wPct = hasTightDims
                                ? Math.min(80, Math.max(5, marker.width * 1.12))
                                : (effectiveWidth > 0 ? Math.min(60, Math.max(8, (wPx / effectiveWidth) * 100)) : 24);
                            const hPct = hasTightDims
                                ? Math.min(45, Math.max(0.8, marker.height * 1.16))
                                : (effectiveHeight > 0 ? Math.min(30, Math.max(0.8, (hPx / effectiveHeight) * 100)) : 5);
                            const rx = Math.max(0, Math.min(100 - wPct, marker.x - wPct / 2));
                            const ry = Math.max(0, Math.min(100 - hPct, marker.y - hPct / 2));
                            return { x: rx, y: ry, w: wPct, h: hPct };
                        })();
                        const isDraggingThisMarker = draggingMarker?.markerId === marker.id;
                        const displayRect =
                            draggingRect && draggingRect.markerId === marker.id
                                ? draggingRect.rect
                                : isDraggingThisMarker && draggingMarker?.rect
                                    ? draggingMarker.rect
                                    : activeDefaultRect;
                        const displayMarkerX = isMarkRectMode
                            ? displayRect.x + displayRect.w / 2
                            : isDraggingThisMarker
                                ? draggingMarker!.x
                                : marker.x;
                        const displayMarkerY = isMarkRectMode
                            ? displayRect.y + displayRect.h / 2
                            : isDraggingThisMarker
                                ? draggingMarker!.y
                                : marker.y;

                        const startEdgeDrag = (
                            e: React.PointerEvent,
                            edge: 'top' | 'bottom' | 'left' | 'right'
                        ) => {
                            e.stopPropagation();
                            e.preventDefault();
                            const wrapperRect = imageWrapperRef.current?.getBoundingClientRect();
                            const cw = wrapperRect?.width || effectiveWidth || 1;
                            const ch = wrapperRect?.height || effectiveHeight || 1;
                            rectDragRef.current = {
                                markerId: marker.id,
                                edge,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                startRect: { ...displayRect },
                                containerW: cw,
                                containerH: ch,
                                currentRect: { ...displayRect },
                            };
                            setDraggingRect({ markerId: marker.id, rect: { ...displayRect } });
                        };

                        return (
                            <React.Fragment key={marker.id}>
                                {isMarkRectMode && (
                                    <div
                                        style={{
                                            left: `${displayRect.x}%`,
                                            top: `${displayRect.y}%`,
                                            width: `${displayRect.w}%`,
                                            height: `${displayRect.h}%`,
                                            zIndex: 7,
                                        }}
                                        className="absolute pointer-events-none border-2 border-[#6366F1] bg-[#6366F1]/10"
                                    >
                                        {/* Full-Length Draggable Border Lines (press anywhere along any line) */}
                                        <div
                                            onPointerDown={(e) => startEdgeDrag(e, 'top')}
                                            onClick={(e) => e.stopPropagation()}
                                            style={{ touchAction: 'none' }}
                                            className="pointer-events-auto absolute left-0 right-0 -top-[11px] h-[22px] cursor-ns-resize"
                                        />
                                        <div
                                            onPointerDown={(e) => startEdgeDrag(e, 'bottom')}
                                            onClick={(e) => e.stopPropagation()}
                                            style={{ touchAction: 'none' }}
                                            className="pointer-events-auto absolute left-0 right-0 -bottom-[11px] h-[22px] cursor-ns-resize"
                                        />
                                        <div
                                            onPointerDown={(e) => startEdgeDrag(e, 'left')}
                                            onClick={(e) => e.stopPropagation()}
                                            style={{ touchAction: 'none' }}
                                            className="pointer-events-auto absolute top-0 bottom-0 -left-[11px] w-[22px] cursor-ew-resize"
                                        />
                                        <div
                                            onPointerDown={(e) => startEdgeDrag(e, 'right')}
                                            onClick={(e) => e.stopPropagation()}
                                            style={{ touchAction: 'none' }}
                                            className="pointer-events-auto absolute top-0 bottom-0 -right-[11px] w-[22px] cursor-ew-resize"
                                        />
                                    </div>
                                )}
                                <div
                                    onPointerDown={(e) => beginMarkerHold(e, marker, isMarkRectMode ? displayRect : undefined)}
                                    onContextMenu={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                        if (suppressMarkerClickIdRef.current === marker.id) {
                                            e.stopPropagation();
                                            suppressMarkerClickIdRef.current = null;
                                            return;
                                        }
                                        if (isMarkerModeOn && onMarkerClick) {
                                            e.stopPropagation();
                                            onMarkerClick(pageName, marker.id);
                                        }
                                    }}
                                    style={{
                                        left: `${displayMarkerX}%`,
                                        top: `${displayMarkerY}%`,
                                        transform: `translate(-50%, -50%) scale(${invScale * (isDraggingThisMarker ? 1.18 : 1)})`,
                                        zIndex: isDraggingThisMarker ? 12 : 8,
                                        touchAction: isMarkerModeOn ? 'none' : 'auto',
                                    }}
                                    className={`absolute select-none w-6 h-6 rounded-full bg-[#6366F1] border-2 border-white text-white font-extrabold text-[11px] font-mono flex items-center justify-center shadow-lg shadow-black/50 before:content-[''] before:absolute before:-inset-3 ${isDraggingThisMarker ? 'ring-4 ring-white/60 shadow-2xl cursor-grabbing' : ''} ${isMarkerModeOn ? 'pointer-events-auto cursor-grab active:scale-95 transition-transform' : 'pointer-events-none'}`}
                                >
                                    {marker.number}
                                </div>
                            </React.Fragment>
                        );
                    })}
                </div>
            ) : (
                <div className="w-full flex flex-col items-center justify-center text-gray-600 bg-gray-900 gap-4 border-b border-gray-800" style={{ minHeight: '80vh' }}>
                    <Loader2 className="w-10 h-10 animate-spin text-blue-500" />
                    <p className="text-sm font-mono text-gray-500">Loading Page...</p>
                </div>
            )}


        </div>
    );
}, (prev, next) => {
    if (
        prev.pageName !== next.pageName ||
        prev.imageSrc !== next.imageSrc ||
        prev.placedTexts !== next.placedTexts ||
        prev.prevPageTexts !== next.prevPageTexts ||
        prev.nextPageTexts !== next.nextPageTexts ||
        prev.isDrawingMode !== next.isDrawingMode ||
        prev.mode !== next.mode ||
        prev.filterString !== next.filterString ||
        prev.removePageGap !== next.removePageGap ||
        prev.isScrambleModeOn !== next.isScrambleModeOn ||
        prev.bubbleSelections !== next.bubbleSelections ||
        prev.isMarkerModeOn !== next.isMarkerModeOn ||
        prev.isMarkRectMode !== next.isMarkRectMode ||
        prev.hideCleanOverlays !== next.hideCleanOverlays
    ) {
        return false;
    }

    // Only care about scriptLines when scramble mode is enabled
    if (next.isScrambleModeOn && prev.scriptLines !== next.scriptLines) {
        return false;
    }

    // Only re-render this page for selection/drag/control/scale changes if this page owns the selected text or has markers
    const hasIdOnPage = (id: string | null | undefined, pTexts?: PlacedDialogue[], prevTexts?: PlacedDialogue[], nextTexts?: PlacedDialogue[]) => {
        if (!id) return false;
        if (pTexts?.some(t => t.id === id)) return true;
        if (prevTexts?.some(t => t.id === id)) return true;
        if (nextTexts?.some(t => t.id === id)) return true;
        return false;
    };

    const prevOwned = hasIdOnPage(prev.selectedTextId, prev.placedTexts, prev.prevPageTexts, prev.nextPageTexts);
    const nextOwned = hasIdOnPage(next.selectedTextId, next.placedTexts, next.prevPageTexts, next.nextPageTexts);

    if (prevOwned !== nextOwned) return false;

    const hasMarkers = !!(next.bubbleSelections && next.bubbleSelections.length > 0);
    if (prev.scale !== next.scale && (nextOwned || hasMarkers)) {
        return false;
    }

    if (nextOwned) {
        if (
            prev.selectedTextId !== next.selectedTextId ||
            prev.isGlobalDragging !== next.isGlobalDragging ||
            prev.isResizingHandle !== next.isResizingHandle ||
            prev.hideControls !== next.hideControls
        ) {
            return false;
        }
    }

    return true;
});


interface ReaderProps {
  chapter: MangaChapter;
  chapters: MangaChapter[]; // Add chapters prop
  mode: ReadingMode;
  onBack: () => void;
  onUpdateChapter: (id: string, data: Partial<MangaChapter>) => void;
  initialPageIndex?: number;
}

const DEFAULT_PRESETS: import('../types').TextPreset[] = [];

const formatTextCase = (text: string, casing: 'uppercase' | 'lowercase' | 'sentence' = 'uppercase'): string => {
  if (!text) return '';
  const normalized = normalizeText(text);
  if (casing === 'uppercase') {
    return normalized.toUpperCase();
  } else if (casing === 'lowercase') {
    return normalized.toLowerCase();
  } else if (casing === 'sentence') {
    return normalized.charAt(0).toUpperCase() + normalized.slice(1).toLowerCase();
  }
  return normalized;
};

const isLightTextColor = (color?: string): boolean => {
  if (!color) return false;
  const c = color.trim().toLowerCase();
  if (c === 'white' || c === '#fff' || c === '#ffffff') return true;
  if (c === 'black' || c === '#000' || c === '#000000') return false;
  const hexMatch = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    const raw = hexMatch[1].length === 3
      ? hexMatch[1].split('').map((ch) => ch + ch).join('')
      : hexMatch[1];
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 >= 145;
  }
  const rgbMatch = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    const r = parseInt(rgbMatch[1], 10);
    const g = parseInt(rgbMatch[2], 10);
    const b = parseInt(rgbMatch[3], 10);
    return (r * 299 + g * 587 + b * 114) / 1000 >= 145;
  }
  return false;
};

interface SliderControlsPanelProps {
  selectedTextId: string;
  selectedPageName: string;
  currentTextData: any;
  defaultFontSize: number;
  defaultPaddingX: number;
  defaultPaddingY: number;
  paddingLocked: boolean;
  setPaddingLocked: (locked: boolean) => void;
  isWsMode: boolean;
  setIsWsMode: (mode: boolean) => void;
  handleStyleInteractionStart: (e: any) => void;
  handleStyleInteractionEnd: (e: any) => void;
  handleUpdateText: (pageName: string, id: string, updates: any, saveToHistory: boolean) => void;
  presets: any[];
  activePresetId: string | null;
  isBottomPresetDropdownOpen: boolean;
  setIsBottomPresetDropdownOpen: (open: boolean) => void;
  handlePresetDown: (id: string) => void;
  handlePresetUp: () => void;
  longPressTriggered: boolean;
  setLongPressTriggered: (triggered: boolean) => void;
  setIsCreatingPreset: (creating: boolean) => void;
  handleApplyPreset: (id: string) => void;
  setIsPresetSettingsExpanded: (expanded: boolean) => void;
  setIsPreviewingPresetSettings: (preview: boolean) => void;
}

const SliderControlsPanel: React.FC<SliderControlsPanelProps> = ({
  selectedTextId,
  selectedPageName,
  currentTextData,
  defaultFontSize,
  defaultPaddingX,
  defaultPaddingY,
  paddingLocked,
  setPaddingLocked,
  isWsMode,
  setIsWsMode,
  handleStyleInteractionStart,
  handleStyleInteractionEnd,
  handleUpdateText,
  presets,
  activePresetId,
  isBottomPresetDropdownOpen,
  setIsBottomPresetDropdownOpen,
  handlePresetDown,
  handlePresetUp,
  longPressTriggered,
  setLongPressTriggered,
  setIsCreatingPreset,
  handleApplyPreset,
  setIsPresetSettingsExpanded,
  setIsPreviewingPresetSettings,
}) => {
  const [localPadY, setLocalPadY] = useState(0);
  const [localPadX, setLocalPadX] = useState(0);
  const [localWidth, setLocalWidth] = useState(20);
  const [localScale, setLocalScale] = useState(1.0);

  useEffect(() => {
    if (currentTextData) {
      setLocalPadY(currentTextData.paddingY !== undefined ? currentTextData.paddingY : defaultPaddingY);
      setLocalPadX(currentTextData.paddingX !== undefined ? currentTextData.paddingX : defaultPaddingX);
      setLocalWidth(currentTextData.width !== undefined ? currentTextData.width : 20);
      setLocalScale(currentTextData.scale !== undefined ? currentTextData.scale : 1.0);
    } else {
      setLocalPadY(defaultPaddingY);
      setLocalPadX(defaultPaddingX);
      setLocalWidth(20);
      setLocalScale(1.0);
    }
  }, [selectedTextId, currentTextData, defaultPaddingX, defaultPaddingY]);

  const onLocalPadYChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value);
    setLocalPadY(val);
    
    const elements = document.querySelectorAll(`[data-text-id="${selectedTextId}"]`);
    elements.forEach((el) => {
      const htmlEl = el as HTMLElement;
      const bgShape = htmlEl.querySelector('.background-shape') as HTMLElement;
      if (bgShape) {
        const parentWidth = htmlEl.parentElement?.getBoundingClientRect().width || 400;
        const basePadding = parentWidth * 0.005;
        const paddingUnit = parentWidth * 0.001;
        
        const totalPadY = basePadding + (val * paddingUnit);
        bgShape.style.top = `-${totalPadY}px`;
        bgShape.style.bottom = `-${totalPadY}px`;
        
        if (paddingLocked) {
          setLocalPadX(val);
          const totalPadX = basePadding + (val * paddingUnit);
          bgShape.style.left = `-${totalPadX}px`;
          bgShape.style.right = `-${totalPadX}px`;
        }
      }
    });
  };

  const onLocalPadYRelease = (e: any) => {
    handleStyleInteractionEnd(e);
    const updates: any = { paddingY: localPadY };
    if (paddingLocked) {
      updates.paddingX = localPadY;
    }
    handleUpdateText(selectedPageName, selectedTextId, updates, false);
  };

  const onLocalPadXChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value);
    setLocalPadX(val);
    
    const elements = document.querySelectorAll(`[data-text-id="${selectedTextId}"]`);
    elements.forEach((el) => {
      const htmlEl = el as HTMLElement;
      const bgShape = htmlEl.querySelector('.background-shape') as HTMLElement;
      if (bgShape) {
        const parentWidth = htmlEl.parentElement?.getBoundingClientRect().width || 400;
        const basePadding = parentWidth * 0.005;
        const paddingUnit = parentWidth * 0.001;
        
        const totalPadX = basePadding + (val * paddingUnit);
        bgShape.style.left = `-${totalPadX}px`;
        bgShape.style.right = `-${totalPadX}px`;
        
        if (paddingLocked) {
          setLocalPadY(val);
          const totalPadY = basePadding + (val * paddingUnit);
          bgShape.style.top = `-${totalPadY}px`;
          bgShape.style.bottom = `-${totalPadY}px`;
        }
      }
    });
  };

  const onLocalPadXRelease = (e: any) => {
    handleStyleInteractionEnd(e);
    const updates: any = { paddingX: localPadX };
    if (paddingLocked) {
      updates.paddingY = localPadX;
    }
    handleUpdateText(selectedPageName, selectedTextId, updates, false);
  };

  const onLocalWidthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value);
    setLocalWidth(val);
    
    const elements = document.querySelectorAll(`[data-text-id="${selectedTextId}"]`);
    elements.forEach((el) => {
      const htmlEl = el as HTMLElement;
      htmlEl.style.width = `${val}%`;
      htmlEl.setAttribute('data-width', val.toString());
    });

    if (selectedTextId) {
      handleUpdateText(selectedPageName || '', selectedTextId, { width: val }, false);
    }
  };

  const onLocalWidthRelease = (e: any) => {
    handleStyleInteractionEnd(e);
    handleUpdateText(selectedPageName || '', selectedTextId, { width: localWidth }, true);
  };

  const onLocalScaleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setLocalScale(val);
    
    const elements = document.querySelectorAll(`[data-text-id="${selectedTextId}"]`);
    elements.forEach((el) => {
      const htmlEl = el as HTMLElement;
      const rotation = parseFloat(htmlEl.getAttribute('data-rotation') || '0');
      htmlEl.style.transform = `translate(-50%, -50%) scale(${val}) rotate(${rotation}deg)`;
      htmlEl.setAttribute('data-scale', val.toString());
      
      const handles = htmlEl.querySelectorAll('.control-handle');
      handles.forEach((h) => {
          (h as HTMLElement).style.transform = `scale(${1/val})`;
      });
      
      const bgShape = htmlEl.querySelector('.background-shape') as HTMLElement;
      if (bgShape && bgShape.classList.contains('has-outline')) {
          bgShape.style.boxShadow = `0 0 0 ${2/val}px #2563eb`;
      }
    });

    if (selectedTextId) {
      handleUpdateText(selectedPageName || '', selectedTextId, { scale: val }, false);
    }
  };

  const onLocalScaleRelease = (e: any) => {
    handleStyleInteractionEnd(e);
    handleUpdateText(selectedPageName || '', selectedTextId, { scale: localScale }, true);
  };

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[2500] w-[92%] max-w-md bg-slate-900/90 backdrop-blur-md border border-white/10 p-3 rounded-[24px] shadow-2xl animate-in slide-in-from-bottom-5 duration-300 flex flex-col gap-3">
        {/* Preset Selector & W-S Mode Toggle Row */}
        <div className="grid grid-cols-3 items-center gap-2 px-1 w-full">
            {/* Left Column: Mode Toggle Button */}
            <div className="flex justify-start">
                <button 
                    onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        setIsWsMode(!isWsMode);
                    }} 
                    className={`px-3 py-1.5 rounded-full text-[10px] font-bold border transition-all active:scale-95 flex items-center gap-1 shrink-0 ${isWsMode ? 'bg-emerald-600/25 text-emerald-400 border-emerald-500/30 shadow-lg shadow-emerald-500/5' : 'bg-slate-800 text-slate-400 border-white/5'}`}
                    title="Toggle slider function: Padding (H-W) or Wrap & Size (W-S)"
                >
                    <span>🔄 Mode: {isWsMode ? 'W - S' : 'H - W'}</span>
                </button>
            </div>

            {/* Center Column: Preset Selector Pill - Placed just above the sliders */}
            <div className="flex justify-center">
                <div className="relative">
                    <button
                        onPointerDown={() => {
                            if (activePresetId) handlePresetDown(activePresetId);
                        }}
                        onPointerUp={(e) => {
                            handlePresetUp();
                            if (longPressTriggered) {
                                e.preventDefault();
                                e.stopPropagation();
                                setLongPressTriggered(false);
                            }
                        }}
                        onPointerLeave={handlePresetUp}
                        onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            if (longPressTriggered) {
                                setLongPressTriggered(false);
                                return;
                            }
                            if (presets.length === 0) {
                                setIsCreatingPreset(true);
                            } else {
                                setIsBottomPresetDropdownOpen(!isBottomPresetDropdownOpen);
                            }
                        }}
                        className="bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/30 text-white font-bold text-[11px] px-3.5 py-1.5 rounded-full shadow-lg flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95"
                        title="Long press to edit active preset settings"
                    >
                        <span>{presets.length === 0 ? 'Create New' : (activePresetId ? presets.find(p => p.id === activePresetId)?.name || 'None' : 'None')}</span>
                        {presets.length > 0 && (isBottomPresetDropdownOpen ? <ChevronUp className="w-3.5 h-3.5 text-indigo-200" /> : <ChevronDown className="w-3.5 h-3.5 text-indigo-200" />)}
                    </button>

                    {isBottomPresetDropdownOpen && presets.length > 0 && (
                        <div 
                            className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-slate-950/95 backdrop-blur-md border border-slate-800 rounded-2xl shadow-2xl p-2 flex flex-col gap-1 w-60 max-h-56 overflow-y-auto z-[2600] animate-in fade-in slide-in-from-bottom-2 duration-150 no-scrollbar"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="text-[10px] text-slate-500 font-bold px-2.5 py-1.5 uppercase tracking-wider border-b border-slate-900 mb-1 flex items-center justify-between">
                                <span>Select Preset</span>
                                <span className="text-[9px] text-slate-600 normal-case font-normal">(Long press to edit)</span>
                            </div>
                            {presets.map(preset => {
                                const isSelected = activePresetId === preset.id;
                                return (
                                    <div
                                        key={preset.id}
                                        onPointerDown={() => handlePresetDown(preset.id)}
                                        onPointerUp={(e) => {
                                            handlePresetUp();
                                            if (longPressTriggered) {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setLongPressTriggered(false);
                                            }
                                        }}
                                        onPointerLeave={handlePresetUp}
                                        className="flex items-center gap-1 w-full"
                                    >
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                e.preventDefault();
                                                if (longPressTriggered) {
                                                     setLongPressTriggered(false);
                                                     return;
                                                }
                                                handleApplyPreset(preset.id);
                                                setIsBottomPresetDropdownOpen(false);
                                            }}
                                            className={`text-left flex-1 px-3 py-2 rounded-xl text-xs font-bold truncate transition-colors flex items-center justify-between ${isSelected ? 'bg-indigo-600 text-white' : 'hover:bg-slate-900 text-slate-300'}`}
                                        >
                                            <span className="truncate">{preset.name}</span>
                                            {isSelected && <span className="text-[10px] ml-1.5 flex-shrink-0">●</span>}
                                        </button>
                                        
                                        {/* Direct Settings gear button */}
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                e.preventDefault();
                                                handleApplyPreset(preset.id);
                                                setIsPresetSettingsExpanded(true);
                                                setIsPreviewingPresetSettings(false);
                                                setIsBottomPresetDropdownOpen(false);
                                            }}
                                            className="p-2 text-xs hover:bg-slate-850 rounded-xl transition-colors flex-shrink-0 active:scale-90"
                                            title="Edit Preset"
                                        >
                                            ⚙️
                                        </button>
                                    </div>
                                );
                            })}
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    setIsBottomPresetDropdownOpen(false);
                                    setIsCreatingPreset(true);
                                }}
                                className="text-left w-full px-3 py-2 rounded-xl hover:bg-indigo-950/40 text-indigo-400 font-bold text-xs truncate transition-colors mt-1 border border-indigo-500/20 bg-indigo-500/5 flex items-center gap-1"
                            >
                                <span>+ New Preset</span>
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Right Column: Empty column to balance the 3-column grid centering */}
            <div className="flex justify-end opacity-0 pointer-events-none select-none">
                <div className="w-[85px]"></div>
            </div>
        </div>

        <div className="flex items-center justify-between gap-4">
            {isWsMode ? (
                <>
                    {/* Text Wrap Width */}
                    <div className="flex-1 flex items-center gap-2 bg-slate-850 px-3 py-1.5 rounded-xl border border-white/5 min-w-0" title="Text Box Wrap Width (W)">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap">
                            W
                        </span>
                        <input 
                            type="range" 
                            min="5" 
                            max="100" 
                            step="1" 
                            value={localWidth} 
                            onPointerDown={handleStyleInteractionStart} 
                            onPointerUp={onLocalWidthRelease} 
                            onTouchStart={handleStyleInteractionStart} 
                            onTouchEnd={onLocalWidthRelease} 
                            onChange={onLocalWidthChange} 
                            className="w-full accent-emerald-500 bg-slate-750 rounded-lg cursor-pointer h-1.5 touch-none" 
                        />
                    </div>

                    {/* Mode Visual Cue */}
                    <div className="p-2.5 bg-slate-800 text-emerald-400 border border-white/5 rounded-xl shrink-0 flex items-center justify-center select-none" title="Wrap & Size Mode Active">
                        <span className="text-xs font-bold font-mono">📝</span>
                    </div>

                    {/* Text Scale */}
                    <div className="flex-1 flex items-center gap-2 bg-slate-850 px-3 py-1.5 rounded-xl border border-white/5 min-w-0" title="Text Box Scale (S)">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap">
                            S
                        </span>
                        <input 
                            type="range" 
                            min="0.2" 
                            max="5.0" 
                            step="0.05" 
                            value={localScale} 
                            onPointerDown={handleStyleInteractionStart} 
                            onPointerUp={onLocalScaleRelease} 
                            onTouchStart={handleStyleInteractionStart} 
                            onTouchEnd={onLocalScaleRelease} 
                            onChange={onLocalScaleChange} 
                            className="w-full accent-emerald-500 bg-slate-750 rounded-lg cursor-pointer h-1.5 touch-none" 
                        />
                    </div>
                </>
            ) : (
                <>
                    {/* Height/Padding Y */}
                    <div className="flex-1 flex items-center gap-2 bg-slate-850 px-3 py-1.5 rounded-xl border border-white/5 min-w-0">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap">
                            H
                        </span>
                        <input 
                            type="range" 
                            min="0" 
                            max="200" 
                            step="1" 
                            value={localPadY} 
                            onPointerDown={handleStyleInteractionStart} 
                            onPointerUp={onLocalPadYRelease} 
                            onTouchStart={handleStyleInteractionStart} 
                            onTouchEnd={onLocalPadYRelease} 
                            onChange={onLocalPadYChange} 
                            className="w-full accent-blue-500 bg-slate-750 rounded-lg cursor-pointer h-1.5 touch-none" 
                        />
                    </div>

                    {/* Padding Lock Button */}
                    <button 
                        onClick={() => setPaddingLocked(!paddingLocked)} 
                        className={`p-2.5 rounded-xl transition-colors border shrink-0 ${paddingLocked ? 'bg-indigo-600/25 text-indigo-400 border-indigo-500/30' : 'bg-slate-800 text-gray-400 hover:text-white border-white/5'}`}
                        title={paddingLocked ? "Unlock Padding Ratio" : "Lock Padding Ratio"}
                    >
                        {paddingLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                    </button>

                    {/* Width/Padding X */}
                    <div className="flex-1 flex items-center gap-2 bg-slate-850 px-3 py-1.5 rounded-xl border border-white/5 min-w-0">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap">
                            W
                        </span>
                        <input 
                            type="range" 
                            min="0" 
                            max="200" 
                            step="1" 
                            value={localPadX} 
                            onPointerDown={handleStyleInteractionStart} 
                            onPointerUp={onLocalPadXRelease} 
                            onTouchStart={handleStyleInteractionStart} 
                            onTouchEnd={onLocalPadXRelease} 
                            onChange={onLocalPadXChange} 
                            className="w-full accent-blue-500 bg-slate-750 rounded-lg cursor-pointer h-1.5 touch-none" 
                        />
                    </div>
                </>
            )}
        </div>
    </div>
  );
};

export const Reader: React.FC<ReaderProps> = ({ chapter, chapters, mode, onBack, onUpdateChapter, initialPageIndex }) => {
  // Page State
  const [allPages, setAllPages] = useState<string[]>([]);
  const [currentPageIndex, setCurrentPageIndex] = useState(initialPageIndex || 0); 
  const [isLoadingPages, setIsLoadingPages] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState(0); // 0 to 100
  const [images, setImages] = useState<Record<string, string>>({});
  
  // Script
  const [scriptLines, setScriptLines] = useState<ScriptLine[]>(() => filterAndRenumberScriptLines(chapter.script || []));
  const [currentScriptChapterId, setCurrentScriptChapterId] = useState<string>(chapter.scriptFileName || chapter.id);
  const [currentRawScriptText, setCurrentRawScriptText] = useState<string>(chapter.rawText || (chapter.availableScripts?.find(s => s.name === (chapter.scriptFileName || chapter.id))?.rawText) || '');
  const [showScriptSelector, setShowScriptSelector] = useState(false);
  const [currentScriptIndex, setCurrentScriptIndex] = useState(chapter.lastScriptIndex || 0); 
  const [isScriptMinimized, setScriptMinimized] = useState(true);
  const listOpenCooldownRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);

  const [scriptHistory, setScriptHistory] = useState<ScriptLine[][]>(() => [filterAndRenumberScriptLines(chapter.script || [])]);
  const [scriptHistoryIndex, setScriptHistoryIndex] = useState(0);

  // Content State
  const [placedTexts, setPlacedTexts] = useState<Record<string, PlacedDialogue[]>>(chapter.placedTexts || {});
  const [drawings, setDrawings] = useState<Record<string, PenStroke[]>>(chapter.drawings || {});
  const [bubbleSelections, setBubbleSelections] = useState<Record<string, BubbleSelection[]>>(chapter.bubbleSelections || {});
  const bubbleSelectionsRef = useRef<Record<string, BubbleSelection[]>>(chapter.bubbleSelections || {});
  const [isMarkerModeOn, setIsMarkerModeOn] = useState<boolean>(false);
  const isMarkerModeRef = useRef<boolean>(false);
  const setMarkerMode = (val: boolean) => {
    isMarkerModeRef.current = val;
    setIsMarkerModeOn(val);
  };
  const [isBubbleCleanModeOn, setIsBubbleCleanModeOn] = useState<boolean>(false);
  const isBubbleCleanModeRef = useRef<boolean>(false);
  const setBubbleCleanMode = (val: boolean) => {
    isBubbleCleanModeRef.current = val;
    setIsBubbleCleanModeOn(val);
  };
  
  // Tools
  const [isDrawingMode, setIsDrawingMode] = useState(false); 
  const isDrawingModeRef = useRef<boolean>(false);
  const setDrawingMode = (val: boolean) => {
    isDrawingModeRef.current = val;
    setIsDrawingMode(val);
  };
  const [activeStyleDropdown, setActiveStyleDropdown] = useState<'bgColor' | 'textColor' | 'shape' | null>(null);

  // Page Adjustments states
  const [showAdjustments, setShowAdjustments] = useState(false);
  const [hideCleanOverlays, setHideCleanOverlays] = useState(false);
  const isManualCleaningRef = useRef(false);
  const [grayscale, setGrayscale] = useState<number>(1000); 
  const [contrast, setContrast] = useState<number>(45); 
  const [brightness, setBrightness] = useState<number>(300); 
  const [isCleanupMode, setIsCleanupMode] = useState<boolean>(false);
  const [isFiltersActive, setIsFiltersActive] = useState<boolean>(false);
  const [applyFiltersToAll, setApplyFiltersToAll] = useState<boolean>(true);

  // Focus Spotlight Rectangle Mask State
  const [isSpotlightEnabled, setIsSpotlightEnabled] = useState<boolean>(false);
  const [isSpotlightLocked, setIsSpotlightLocked] = useState<boolean>(false);
  const [spotlightPos, setSpotlightPos] = useState<{ x: number; y: number; width: number; height: number }>(() => {
    try {
      const saved = localStorage.getItem('mangaFlow_spotlightPos');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed.x === 'number' && typeof parsed.width === 'number') {
          return parsed;
        }
      }
    } catch {}
    const vw = typeof window !== 'undefined' ? (window.innerWidth || 800) : 800;
    const vh = typeof window !== 'undefined' ? (window.innerHeight || 600) : 600;
    const w = Math.min(320, vw * 0.8);
    const h = Math.min(220, vh * 0.4);
    return { x: (vw - w) / 2, y: (vh - h) / 2, width: w, height: h };
  });
  const [isDraggingSpotlight, setIsDraggingSpotlight] = useState<boolean>(false);
  const [spotlightDragMode, setSpotlightDragMode] = useState<'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w' | null>(null);
  const spotlightStartRef = useRef<{ startX: number; startY: number; initialX: number; initialY: number; initialW: number; initialH: number }>({
    startX: 0, startY: 0, initialX: 100, initialY: 200, initialW: 320, initialH: 220
  });

  const handleSpotlightPointerDown = (e: React.PointerEvent, mode: 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w') => {
    e.stopPropagation();
    e.preventDefault();

    setIsDraggingSpotlight(true);
    setSpotlightDragMode(mode);

    spotlightStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: spotlightPos.x,
      initialY: spotlightPos.y,
      initialW: spotlightPos.width,
      initialH: spotlightPos.height
    };
  };

  useEffect(() => {
    if (!isDraggingSpotlight) return;

    const onPointerMove = (e: PointerEvent) => {
      const mode = spotlightDragMode;
      if (!mode) return;

      const dx = e.clientX - spotlightStartRef.current.startX;
      const dy = e.clientY - spotlightStartRef.current.startY;
      const { initialX, initialY, initialW, initialH } = spotlightStartRef.current;

      const minSize = 40;
      const vw = window.innerWidth || 800;
      const vh = window.innerHeight || 600;

      let newX = initialX;
      let newY = initialY;
      let newW = initialW;
      let newH = initialH;

      if (mode === 'move') {
        newX = Math.max(0, Math.min(vw - initialW, initialX + dx));
        newY = Math.max(0, Math.min(vh - initialH, initialY + dy));
      } else {
        if (mode.includes('e')) {
          newW = Math.max(minSize, Math.min(vw - initialX, initialW + dx));
        }
        if (mode.includes('s')) {
          newH = Math.max(minSize, Math.min(vh - initialY, initialH + dy));
        }
        if (mode.includes('w')) {
          const possibleW = Math.max(minSize, initialW - dx);
          newX = initialX + (initialW - possibleW);
          newW = possibleW;
        }
        if (mode.includes('n')) {
          const possibleH = Math.max(minSize, initialH - dy);
          newY = initialY + (initialH - possibleH);
          newH = possibleH;
        }
      }

      const nextPos = { x: newX, y: newY, width: newW, height: newH };
      setSpotlightPos(nextPos);
      try {
        localStorage.setItem('mangaFlow_spotlightPos', JSON.stringify(nextPos));
      } catch {}
    };

    const onPointerUp = () => {
      setIsDraggingSpotlight(false);
      setSpotlightDragMode(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [isDraggingSpotlight, spotlightDragMode]);

  const [activeTool, setActiveTool] = useState<'brush' | 'eraser' | 'lasso'>('lasso');
  const [brushSize, setBrushSize] = useState(20);
  const [isResizingBrush, setIsResizingBrush] = useState(false);
  const [isProcessingWand, setIsProcessingWand] = useState(false);
  const [showImportToast, setShowImportToast] = useState<string | null>(null);
  
  const [isGlobalDragging, setIsGlobalDragging] = useState(false); 
  const [isResizingHandle, setIsResizingHandle] = useState(false);
  const [isUiReduced, setIsUiReduced] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showSizeMenu, setShowSizeMenu] = useState(false);
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [removePageGap, setRemovePageGap] = useState(true);

  // Tools Menu Long Press
  const adjustmentLongPressTimer = useRef<NodeJS.Timeout | null>(null);
  const adjustmentLongPressHandled = useRef(false);

  const drawLongPressTimer = useRef<NodeJS.Timeout | null>(null);
  const drawLongPressHandled = useRef(false);
  const [showDrawSettings, setShowDrawSettings] = useState(false);

  const presetLongPressTimer = useRef<NodeJS.Timeout | null>(null);
  const presetLongPressHandled = useRef(false);

  // Text Tools State
  const [isTextToolsMinimized, setIsTextToolsMinimized] = useState(true);
  const [isPresetSettingsExpanded, setIsPresetSettingsExpanded] = useState(false);
  const [isPreviewingPresetSettings, setIsPreviewingPresetSettings] = useState(false);
  const [isExtraToolsExpanded, setIsExtraToolsExpanded] = useState(false);
  const [isShapeMode, setIsShapeMode] = useState(false);
  const [isEyedropperMode, setIsEyedropperMode] = useState(false);
  const [isAutoPasteEnabled, setIsAutoPasteEnabled] = useState(true);
  const [showShapesManager, setShowShapesManager] = useState(false);
  const [isAdjustingFromManager, setIsAdjustingFromManager] = useState(false);
  const [shapeDefaultShape, setShapeDefaultShape] = useState<TextShape>('rectangle');
  const [shapeDefaultBgColor, setShapeDefaultBgColor] = useState<BackgroundColor>('white');
  const [defaultShapeWidth, setDefaultShapeWidth] = useState<number | null>(null);
  const [defaultShapeHeight, setDefaultShapeHeight] = useState<number | null>(null);
  const [defaultShapePaddingX, setDefaultShapePaddingX] = useState<number | null>(null);
  const [defaultShapePaddingY, setDefaultShapePaddingY] = useState<number | null>(null);

  // Find & Replace Modal State
  const [showFindReplaceModal, setShowFindReplaceModal] = useState(false);
  const [findWord, setFindWord] = useState('');
  const [replaceWord, setReplaceWord] = useState('');
  const [isCaseSensitive, setIsCaseSensitive] = useState(false);
  const [isMatchWholeWord, setIsMatchWholeWord] = useState(false);

  // Scramble / Mask Mode State
  const [isScrambleModeOn, setIsScrambleModeOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mangaFlow_isScrambleModeOn') === 'true';
    } catch {
      return false;
    }
  });

  // Clear Mode State (pasting transparent text box background)
  const [isClearModeOn, setIsClearModeOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mangaFlow_isClearModeOn') === 'true';
    } catch {
      return false;
    }
  });

  const toggleClearMode = () => {
    setIsClearModeOn(prev => {
      const next = !prev;
      try {
        localStorage.setItem('mangaFlow_isClearModeOn', String(next));
      } catch {}
      if (selectedTextId && selectedPageName) {
        handleUpdateText(selectedPageName, selectedTextId, {
          backgroundColor: next ? 'transparent' : 'auto'
        }, true);
      }
      return next;
    });
  };

  // Available Scripts Batch Dialogues Delete Modal State
  const [batchDeleteScriptName, setBatchDeleteScriptName] = useState<string | null>(null);
  const [selectedBatchIndices, setSelectedBatchIndices] = useState<Set<number>>(new Set());
  const [batchDialoguesSearch, setBatchDialoguesSearch] = useState<string>('');
  const [dialogueSearchQuery, setDialogueSearchQuery] = useState<string>('');
  const scriptItemLongPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const scriptItemLongPressHandledRef = useRef<boolean>(false);

  const openBatchDeleteModal = (scriptName: string) => {
    setBatchDeleteScriptName(scriptName);
    setSelectedBatchIndices(new Set());
    setBatchDialoguesSearch('');
    setShowScriptSelector(false);
  };

  const handleToggleSelectDialogue = (index: number) => {
    setSelectedBatchIndices(prev => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  const handleSelectAllBatch = (allIndices: number[]) => {
    if (selectedBatchIndices.size === allIndices.length) {
      setSelectedBatchIndices(new Set());
    } else {
      setSelectedBatchIndices(new Set(allIndices));
    }
  };

  const [scriptDeleteConfirmIndex, setScriptDeleteConfirmIndex] = useState<number | null>(null);
  const [deleteDialogIsEditing, setDeleteDialogIsEditing] = useState<boolean>(false);
  const [deleteDialogEditText, setDeleteDialogEditText] = useState<string>('');
  const [batchEditingIndex, setBatchEditingIndex] = useState<number | null>(null);
  const [batchEditingText, setBatchEditingText] = useState<string>('');
  const scriptLongPressTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleDeleteScriptLine = (indexToDelete: number) => {
    const remaining = scriptLines.filter((_, idx) => idx !== indexToDelete);
    const newScript = filterAndRenumberScriptLines(remaining);
    updateScriptWithHistory(newScript);
    if (currentScriptIndex >= newScript.length) {
      setCurrentScriptIndex(Math.max(0, newScript.length - 1));
    }
    setScriptDeleteConfirmIndex(null);
    setDeleteDialogIsEditing(false);
    setShowImportToast("Dialogue line deleted");
    setTimeout(() => setShowImportToast(null), 2000);
  };

  const toggleScrambleMode = () => {
    setIsScrambleModeOn(prev => {
      const next = !prev;
      try {
        localStorage.setItem('mangaFlow_isScrambleModeOn', String(next));
      } catch {}
      return next;
    });
  };

  // Fonts & Settings
  const [availableFonts, setAvailableFonts] = useState<string[]>(PREDEFINED_FONTS);
  const [cachedOfflineFonts, setCachedOfflineFonts] = useState<Set<string>>(() => getCachedOfflineFonts());
  const [favoriteFonts, setFavoriteFonts] = useState<string[]>([]);
  const [showFontList, setShowFontList] = useState(false);
  const [fontSearchQuery, setFontSearchQuery] = useState("");
  const [fontToDelete, setFontToDelete] = useState<string | null>(null);
  const [showSaveToast, setShowSaveToast] = useState(false);
  const fontListRef = useRef<HTMLDivElement>(null);
  const [showUploadOptions, setShowUploadOptions] = useState(false);
  const [showWebFontModal, setShowWebFontModal] = useState(false);
  const [webFontUrl, setWebFontUrl] = useState('');
  const [webFontName, setWebFontName] = useState('');
  const [isWebFontSubmitting, setIsWebFontSubmitting] = useState(false);
  const [webFontError, setWebFontError] = useState<string | null>(null);
  const fontFileInputRef = useRef<HTMLInputElement>(null);

  const initialSettings = getGlobalSettings();
  const [defaultFontSize, setDefaultFontSize] = useState<number>(initialSettings.fontSize); 
  const [defaultStrokeWidth, setDefaultStrokeWidth] = useState<number>(initialSettings.strokeWidth);
  const [defaultBgColor, setDefaultBgColor] = useState<BackgroundColor>(initialSettings.backgroundColor);
  const [defaultTextColor, setDefaultTextColor] = useState<string>('auto');
  const [defaultPaddingX, setDefaultPaddingX] = useState<number>(initialSettings.paddingX);
  const [defaultPaddingY, setDefaultPaddingY] = useState<number>(initialSettings.paddingY);
  const [defaultFontStyle, setDefaultFontStyle] = useState<'normal' | 'italic'>(initialSettings.fontStyle);
  const [defaultFontWeight, setDefaultFontWeight] = useState<'normal' | 'bold'>(initialSettings.fontWeight);
  const [defaultFontFamily, setDefaultFontFamily] = useState<string>(initialSettings.fontFamily); 
  const [defaultLineHeight, setDefaultLineHeight] = useState<number>(initialSettings.lineHeight); 
  const [defaultShape, setDefaultShape] = useState<TextShape>(initialSettings.shape);
  const [defaultLineWrap, setDefaultLineWrap] = useState<number | 'auto'>(initialSettings.lineWrap); 
  const [defaultTextAlign, setDefaultTextAlign] = useState<TextAlign>(initialSettings.textAlign || 'center');
  const [defaultTextCase, setDefaultTextCase] = useState<'uppercase' | 'lowercase' | 'sentence'>(initialSettings.textCase || 'uppercase');
  const [defaultWidth, setDefaultWidth] = useState<number>((initialSettings as any).width !== undefined ? (initialSettings as any).width : 20);
  const [defaultHeight, setDefaultHeight] = useState<number | undefined>((initialSettings as any).height);
  const [defaultScale, setDefaultScale] = useState<number>((initialSettings as any).scale !== undefined ? (initialSettings as any).scale : 1.0);
  const [presets, setPresets] = useState<import('../types').TextPreset[]>(initialSettings.presets || DEFAULT_PRESETS);
  const [activePresetId, setActivePresetId] = useState<string | null>(
    initialSettings.activePresetId || (initialSettings.presets && initialSettings.presets.length > 0 ? initialSettings.presets[0].id : null)
  );

  const [paddingLocked, setPaddingLocked] = useState(false);
  const [isWsMode, setIsWsMode] = useState(false);
  const [isAdjustingStyle, setIsAdjustingStyle] = useState(false);
  const [isCreatingPreset, setIsCreatingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [isBottomPresetDropdownOpen, setIsBottomPresetDropdownOpen] = useState(false);

  const presetLongPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [longPressTriggered, setLongPressTriggered] = useState(false);

  const handlePresetDown = (presetId: string) => {
      setLongPressTriggered(false);
      if (presetLongPressTimerRef.current) clearTimeout(presetLongPressTimerRef.current);
      presetLongPressTimerRef.current = setTimeout(() => {
          setLongPressTriggered(true);
          setActivePresetId(presetId);
          setIsPresetSettingsExpanded(true);
          setIsPreviewingPresetSettings(false);
          setIsBottomPresetDropdownOpen(false);
      }, 600);
  };

  const handlePresetUp = () => {
      if (presetLongPressTimerRef.current) {
          clearTimeout(presetLongPressTimerRef.current);
          presetLongPressTimerRef.current = null;
      }
  };

  const closePresetCreation = () => {
      if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
      }
      setTimeout(() => {
          window.scrollTo(window.scrollX, window.scrollY);
      }, 80);
      setIsCreatingPreset(false);
      setNewPresetName('');
  };

  const handleCreatePreset = () => {
      if (!newPresetName.trim()) return;
      const newPreset: import('../types').TextPreset = {
          id: 'preset_' + Date.now(),
          name: newPresetName.trim(),
          fontSize: defaultFontSize,
          strokeWidth: defaultStrokeWidth,
          backgroundColor: defaultBgColor,
          paddingX: 12,
          paddingY: 8,
          fontStyle: defaultFontStyle,
          fontWeight: defaultFontWeight,
          fontFamily: defaultFontFamily,
          lineHeight: defaultLineHeight,
          shape: defaultShape,
          lineWrap: defaultLineWrap,
          textAlign: defaultTextAlign,
          textCase: defaultTextCase
      };
      const updatedPresets = [...presets, newPreset];
      setPresets(updatedPresets);
      setActivePresetId(newPreset.id);
      saveGlobalSettings({ presets: updatedPresets, activePresetId: newPreset.id });
      if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
      }
      setTimeout(() => {
          window.scrollTo(window.scrollX, window.scrollY);
      }, 80);
      setNewPresetName('');
      setIsCreatingPreset(false);
      setIsPresetSettingsExpanded(true);
      setIsPreviewingPresetSettings(false);
  };

  const handleSaveToPreset = () => {
    if (!activePresetId) return;
    
    let currentData = null;
    if (selectedTextId && selectedPageName) {
        currentData = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
    }
    
    const updatedPresets = presets.map(p => {
      if (p.id === activePresetId) {
        return {
          ...p,
          fontSize: currentData ? currentData.fontSize : defaultFontSize,
          strokeWidth: currentData ? (currentData.strokeWidth || 0) : defaultStrokeWidth,
          backgroundColor: currentData ? (currentData.backgroundColor || 'white') : defaultBgColor,
          paddingX: p.paddingX,
          paddingY: p.paddingY,
          fontStyle: currentData ? (currentData.fontStyle || 'normal') : defaultFontStyle,
          fontWeight: currentData ? (currentData.fontWeight || 'normal') : defaultFontWeight,
          fontFamily: currentData ? (currentData.fontFamily || 'Inter') : defaultFontFamily,
          lineHeight: currentData ? (currentData.lineHeight || 1.2) : defaultLineHeight,
          shape: currentData ? (currentData.shape || 'rectangle') : defaultShape,
          lineWrap: currentData ? (currentData.lineWrap || 'auto') : defaultLineWrap,
          textAlign: currentData ? (currentData.textAlign || 'center') : defaultTextAlign,
          textCase: defaultTextCase
        };
      }
      return p;
    });
    setPresets(updatedPresets);
    saveGlobalSettings({ presets: updatedPresets });
    
    // Show success toast
    setShowSaveToast(true);
    setTimeout(() => setShowSaveToast(false), 2000);
    setIsPresetSettingsExpanded(false);
  };

  const handleCyclePreset = (dir: 1 | -1) => {
      if (presets.length === 0) return;
      const idx = presets.findIndex(p => p.id === activePresetId);
      const newIdx = (idx + dir + presets.length) % presets.length;
      handleApplyPreset(presets[newIdx].id);
  };

  const handlePresetPointerDown = (presetId: string) => {
      presetLongPressHandled.current = false;
      presetLongPressTimer.current = setTimeout(() => {
          presetLongPressHandled.current = true;
          handleApplyPreset(presetId);
          setIsPresetSettingsExpanded(true);
      }, 500);
  };
  const handlePresetPointerUp = (presetId: string) => {
      if (presetLongPressTimer.current) {
          clearTimeout(presetLongPressTimer.current);
          presetLongPressTimer.current = null;
      }
      if (!presetLongPressHandled.current) {
          handleApplyPreset(presetId);
      }
  };
  const handlePresetPointerLeave = () => {
      if (presetLongPressTimer.current) {
          clearTimeout(presetLongPressTimer.current);
          presetLongPressTimer.current = null;
      }
  };

  const handleApplyPreset = (presetId: string) => {
      setActivePresetId(presetId);
      if (!presetId) return;
      const preset = presets.find(p => p.id === presetId);
      if (!preset) return;

      setDefaultFontSize(preset.fontSize);
      setDefaultStrokeWidth(preset.strokeWidth);
      // Keep user's custom layout adjustments for padding/width/height intact
      setDefaultFontStyle(preset.fontStyle);
      setDefaultFontWeight(preset.fontWeight);
      setDefaultFontFamily(preset.fontFamily);
      if (preset.fontFamily) {
          ensureFontLoaded(preset.fontFamily, { cacheOffline: true }).then((ok) => {
              if (ok) clearWordWidthCache();
          });
      }
      setDefaultLineHeight(preset.lineHeight);
      setDefaultShape(preset.shape);
      setDefaultLineWrap(preset.lineWrap);
      setDefaultTextAlign(preset.textAlign);
      
      const nextCase = preset.textCase || 'uppercase';
      setDefaultTextCase(nextCase);

      // Only update text immediately if NOT in the edit modal
      if (selectedTextId && selectedPageName && !isEditingText) {
          const currentText = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
          const updatedFields: any = {
              fontSize: preset.fontSize,
              strokeWidth: preset.strokeWidth,
              // Keep current padding values intact
              fontStyle: preset.fontStyle,
              fontWeight: preset.fontWeight,
              fontFamily: preset.fontFamily,
              lineHeight: preset.lineHeight,
              shape: preset.shape,
              textAlign: preset.textAlign
          };
          if (currentText) {
              const formattedTxt = formatTextCase(currentText.text, nextCase);
              updatedFields.text = formattedTxt;
              const smartWrap = calculateSmartDialogueWrap(formattedTxt, {
                  fontSize: preset.fontSize,
                  fontFamily: preset.fontFamily,
                  fontWeight: preset.fontWeight,
                  fontStyle: preset.fontStyle,
                  lineHeight: preset.lineHeight,
                  targetLines: 'auto'
              });
              updatedFields.width = smartWrap.width;
              updatedFields.lineWrap = smartWrap.lineWrap;
          }
          handleUpdateText(selectedPageName, selectedTextId, updatedFields, true);
      }
  };

  const handleDeletePreset = (presetId: string) => {
      const updatedPresets = presets.filter(p => p.id !== presetId);
      setPresets(updatedPresets);
      const newActiveId = activePresetId === presetId ? (updatedPresets.length > 0 ? updatedPresets[0].id : null) : activePresetId;
      setActivePresetId(newActiveId);
      saveGlobalSettings({ presets: updatedPresets, activePresetId: newActiveId });
  };

  // History - Initialized from Chapter Data
  const [history, setHistory] = useState<HistoryState[]>(
      chapter.history || [{ texts: chapter.placedTexts || {}, drawings: chapter.drawings || {}, bubbleSelections: chapter.bubbleSelections || {} }]
  );
  const [historyIndex, setHistoryIndex] = useState(chapter.historyIndex || 0);
  const [showClearMarkersConfirm, setShowClearMarkersConfirm] = useState(false);
  const [autoCleanOnAutoMark, setAutoCleanOnAutoMark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mangaFlow_autoCleanOnAutoMark') === 'true';
    } catch {
      return false;
    }
  });
  const autoCleanOnAutoMarkRef = useRef<boolean>(autoCleanOnAutoMark);
  useEffect(() => {
    autoCleanOnAutoMarkRef.current = autoCleanOnAutoMark;
    try {
      localStorage.setItem('mangaFlow_autoCleanOnAutoMark', String(autoCleanOnAutoMark));
    } catch {}
  }, [autoCleanOnAutoMark]);
  const [autoPasteOnAutoMark, setAutoPasteOnAutoMark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mangaFlow_autoPasteOnAutoMark') === 'true';
    } catch {
      return false;
    }
  });
  const autoPasteOnAutoMarkRef = useRef<boolean>(autoPasteOnAutoMark);
  useEffect(() => {
    autoPasteOnAutoMarkRef.current = autoPasteOnAutoMark;
    try {
      localStorage.setItem('mangaFlow_autoPasteOnAutoMark', String(autoPasteOnAutoMark));
    } catch {}
  }, [autoPasteOnAutoMark]);
  const [markRectMode, setMarkRectMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mangaFlow_markRectMode') === 'true';
    } catch {
      return false;
    }
  });
  const markRectModeRef = useRef<boolean>(markRectMode);
  useEffect(() => {
    markRectModeRef.current = markRectMode;
    try {
      localStorage.setItem('mangaFlow_markRectMode', String(markRectMode));
    } catch {}
  }, [markRectMode]);
  const [autoPasteOnCleanMode, setAutoPasteOnCleanMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('mangaFlow_autoPasteOnCleanMode');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const autoPasteOnCleanModeRef = useRef<boolean>(autoPasteOnCleanMode);
  useEffect(() => {
    autoPasteOnCleanModeRef.current = autoPasteOnCleanMode;
    try {
      localStorage.setItem('mangaFlow_autoPasteOnCleanMode', String(autoPasteOnCleanMode));
    } catch {}
  }, [autoPasteOnCleanMode]);
  const [showCleanModeOptions, setShowCleanModeOptions] = useState<boolean>(false);
  const cleanLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cleanLongPressHandledRef = useRef<boolean>(false);
  const markerLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markerLongPressHandledRef = useRef<boolean>(false);
  const [isAutoMarking, setIsAutoMarking] = useState<boolean>(false);
  const [autoMarkProgress, setAutoMarkProgress] = useState<AutoMarkProgress | null>(null);
  const cancelAutoMarkRef = useRef<boolean>(false);
  const autoMarkRunIdRef = useRef<number>(0);
  const [autoMarkBatchState, setAutoMarkBatchState] = useState<AutoMarkBatchState>(() => getAutoMarkBatchState());
  const readerMountedAtRef = useRef<number>(Date.now());
  const appliedBatchKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    // Warm up & cache ONNX OCR models silently after Reader settles so first Auto-Mark is instant
    const timer = window.setTimeout(() => warmupPpOcrPipeline(), 1200);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    return subscribeAutoMarkBatchState((nextState) => {
      setAutoMarkBatchState(nextState);
    });
  }, []);

  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [selectedPageName, setSelectedPageName] = useState<string | null>(null);
  
  // Editor State
  const [isEditingText, setIsEditingText] = useState(false);
  const [editingTextValue, setEditingTextValue] = useState('');
  const [editingScriptIndex, setEditingScriptIndex] = useState<number | null>(null);
  const [editingScriptTargetName, setEditingScriptTargetName] = useState<string | null>(null);
  const [editWordMode, setEditWordMode] = useState(false);
  const [editDeleteMode, setEditDeleteMode] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);

  const handleTranslate = async () => {
      if (!editingTextValue.trim()) return;
      setIsTranslating(true);
      try {
          const aiSettings = getAiSettings();
          const validKeys = Array.from(
              new Set((aiSettings.apiKeys || []).map(k => k.trim()).filter(Boolean))
          );

          const prompt = `Translate the following manga/manhwa dialogue text into natural Hinglish (Hindi written in Roman/Latin script). Return ONLY the translated Hinglish text without quote marks, comments, or extra explanation.\n\nText: "${editingTextValue}"`;

          let translatedText = '';
          try {
              const res = await fetch('/api/gemini/translate-text', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                      prompt,
                      model: 'gemini-3.5-flash-lite',
                      apiKey: validKeys[0] || undefined,
                      apiKeys: validKeys.length > 0 ? validKeys : undefined,
                  })
              });
              if (res.ok) {
                  const data = await res.json();
                  translatedText = data?.text || '';
              } else {
                  console.warn('Gemini server translate-text error:', res.status);
              }
          } catch (geminiErr) {
              console.error("Gemini API call failed", geminiErr);
          }

          if (translatedText && translatedText.trim()) {
              const cleaned = translatedText.trim().replace(/^["']|["']$/g, '');
              setEditingTextValue(cleaned);
              setIsTranslating(false);
              return;
          }

          const response = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(editingTextValue)}&langpair=Autodetect|hi`);
          const data = await response.json();
          if (data && data.responseData && data.responseData.translatedText) {
              const hindiText = data.responseData.translatedText;
              const hinglish = convertToHinglish(hindiText);
              setEditingTextValue(hinglish);
          } else {
              console.error("Translation error", data);
              alert("Translation failed.");
          }
      } catch (e) {
          console.error("Failed to translate", e);
          alert("Failed to translate.");
      } finally {
          setIsTranslating(false);
      }
  };
  const [isPointerSelectionMode, setIsPointerSelectionMode] = useState(false);
  const [pointerSelectionStart, setPointerSelectionStart] = useState<number | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
      if (isEditingText && editTextareaRef.current) {
          const ta = editTextareaRef.current;
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(ta.value.length, ta.value.length);
      } else if (!isEditingText) {
          setHasSelection(false);
          setIsPointerSelectionMode(false);
          setPointerSelectionStart(null);
      }
  }, [isEditingText]);

  // Drawing Refs
  const currentStrokeRef = useRef<{x: number, y: number}[]>([]);
  const canvasRefs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const activeCanvasRefs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const overlayDirtyRectRef = useRef<{ minX: number, minY: number, maxX: number, maxY: number } | null>(null);
  const activeLassoOverlayPagesRef = useRef<Set<string>>(new Set());
  const placedOrderRef = useRef<Map<number, number>>(new Map());
  const placedSeqRef = useRef<number>(0);
  const isDrawingCustomRectRef = useRef<boolean>(false);
  const drawingRafIdRef = useRef<number | null>(null);
  const transformRafIdRef = useRef<number | null>(null);

  // View State (Ref-based for performance)
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  
  const viewStateRef = useRef({ scale: 1, translate: { x: 0, y: 0 }, rotation: 0 });
  
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  
  const placedTextsRef = useRef(placedTexts);
  const drawingsRef = useRef(drawings);
  const scriptIndexRef = useRef(currentScriptIndex);
  const historyRef = useRef(history);
  const historyIndexRef = useRef(historyIndex);
  const clickTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pendingTextPosition, setPendingTextPosition] = useState<{pageName: string, x: number, y: number} | null>(null);
  const imagesRef = useRef<Record<string, string>>({});

  useEffect(() => {
      const clean = filterAndRenumberScriptLines(chapter.script || []);
      setScriptLines(clean);
      setCurrentScriptChapterId(chapter.scriptFileName || chapter.id);
      setCurrentRawScriptText(chapter.rawText || (chapter.availableScripts?.find(s => s.name === (chapter.scriptFileName || chapter.id))?.rawText) || '');
  }, [chapter.id, chapter.scriptFileName, chapter.rawText, chapter.script]);

  const prevPageIndexRef = useRef<number | undefined>(currentPageIndex);
  const prevModeRef = useRef<string>(mode);

  useEffect(() => { viewStateRef.current = { scale, translate, rotation }; }, [scale, translate, rotation]);
  
  // Reset zoom & rotation ONLY when reading mode changes (Page flips retain custom zoom/rotation; fresh view opens fitted)
  useEffect(() => {
    if (prevModeRef.current !== mode) {
      setScale(1);
      setTranslate({ x: 0, y: 0 });
      setRotation(0);
      viewStateRef.current = { scale: 1, translate: { x: 0, y: 0 }, rotation: 0 };
      if (contentRef.current) {
        contentRef.current.style.transform = 'translate(0px, 0px) scale(1) rotate(0deg)';
      }
      prevModeRef.current = mode;
    }
  }, [mode]);

  useEffect(() => {
    if (chapter?.id && currentPageIndex !== undefined && chapter.lastOpenedPageIndex !== currentPageIndex) {
      onUpdateChapter(chapter.id, { lastOpenedPageIndex: currentPageIndex });
    }
  }, [currentPageIndex, chapter?.id, chapter?.lastOpenedPageIndex, onUpdateChapter]);
  useEffect(() => { placedTextsRef.current = placedTexts; }, [placedTexts]);
  useEffect(() => { drawingsRef.current = drawings; }, [drawings]);
  useEffect(() => { scriptIndexRef.current = currentScriptIndex; }, [currentScriptIndex]);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { historyIndexRef.current = historyIndex; }, [historyIndex]);
  useEffect(() => { imagesRef.current = images; }, [images]);
  useEffect(() => { isBubbleCleanModeRef.current = isBubbleCleanModeOn; }, [isBubbleCleanModeOn]);
  useEffect(() => { isMarkerModeRef.current = isMarkerModeOn; }, [isMarkerModeOn]);
  useEffect(() => { isDrawingModeRef.current = isDrawingMode; }, [isDrawingMode]);
  useEffect(() => {
    setBubbleCleanMode(false);
    setMarkerMode(false);
    setDrawingMode(false);
  }, [chapter.id]);
  useEffect(() => { setShowQuickActions(false); }, [selectedTextId]);

  useEffect(() => { setFavoriteFonts(getFavoriteFonts()); }, []);

  const pillDragStartRef = useRef<{ x: number; time: number } | null>(null);
  const [pillSwipeOffset, setPillSwipeOffset] = useState(0);

  const handlePillPointerDown = (e: React.PointerEvent) => {
      e.stopPropagation();
      pillDragStartRef.current = { x: e.clientX, time: Date.now() };
      setPillSwipeOffset(0);
      try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {}
  };

  const handlePillPointerMove = (e: React.PointerEvent) => {
      if (!pillDragStartRef.current) return;
      e.stopPropagation();
      const dx = e.clientX - pillDragStartRef.current.x;
      setPillSwipeOffset(Math.max(-80, Math.min(80, dx)));
  };

  const handlePillPointerUp = (e: React.PointerEvent) => {
      if (!pillDragStartRef.current) return;
      e.stopPropagation();
      try {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}

      const dx = e.clientX - pillDragStartRef.current.x;
      const duration = Date.now() - pillDragStartRef.current.time;
      pillDragStartRef.current = null;
      setPillSwipeOffset(0);

      if (Math.abs(dx) > 28) {
          if (dx < 0) {
              // Swiped Left -> Exactly 1 Next Dialogue (no skipping)
              setCurrentScriptIndex(prev => Math.min(scriptLines.length - 1, prev + 1));
          } else {
              // Swiped Right -> Exactly 1 Previous Dialogue (no skipping)
              setCurrentScriptIndex(prev => Math.max(0, prev - 1));
          }
      } else if (Math.abs(dx) < 18) {
          // Simple tap -> Open full script list with ghost-click protection
          listOpenCooldownRef.current = Date.now() + 450;
          setScriptMinimized(false);
      }
  };

  // Auto-scroll selected font into center when the font list opens
  useEffect(() => {
    if (showFontList && fontListRef.current) {
      const timer = setTimeout(() => {
        const selectedElement = fontListRef.current?.querySelector('[data-selected="true"]');
        if (selectedElement) {
          selectedElement.scrollIntoView({ block: 'center', behavior: 'auto' });
        }
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [showFontList]);

  // Global Horizontal Swipe logic for Script Navigation
  useEffect(() => {
      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let swipeHandled = false;

      const handleTouchStart = (e: TouchEvent) => {
          const target = e.target as HTMLElement | null;
          // Never double-handle touches from the navigation pill or bottom drawer
          if (target?.closest('[data-pill="true"]') || target?.closest('.fixed.bottom-6') || target?.closest('.fixed.bottom-0')) {
              swipeHandled = true;
              return;
          }
          if (e.touches.length === 1) {
              startX = e.touches[0].clientX;
              startY = e.touches[0].clientY;
              startTime = Date.now();
              swipeHandled = false;
          } else {
              swipeHandled = true;
          }
      };

      const handleTouchEnd = (e: TouchEvent) => {
          if (swipeHandled) return;
          swipeHandled = true;
          
          if (!isScriptMinimized || isDrawingMode || isGlobalDragging || isEditingText || isResizingHandle || activePointers.current.size > 1) {
              return;
          }
          
          // Don't swipe script if canvas is zoomed or panned significantly
          if (Math.abs(viewStateRef.current.scale - 1) > 0.001) return;

          const endX = e.changedTouches[0].clientX;
          const endY = e.changedTouches[0].clientY;
          
          const dx = endX - startX;
          const dy = endY - startY;
          const dt = Date.now() - startTime;

          // Detect fast horizontal swipe (less than 400ms, mostly horizontal)
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 2 && dt < 400) {
              if (dx > 0) {
                  // Swipe right -> Previous script log
                  setCurrentScriptIndex(prev => Math.max(0, prev - 1));
              } else {
                  // Swipe left -> Next script log
                  setCurrentScriptIndex(prev => Math.min(scriptLines.length - 1, prev + 1));
              }
          }
      };

      const handleTouchCancel = () => {
          swipeHandled = true;
      };

      window.addEventListener('touchstart', handleTouchStart, { passive: true });
      window.addEventListener('touchend', handleTouchEnd, { passive: true });
      window.addEventListener('touchcancel', handleTouchCancel, { passive: true });

      return () => {
          window.removeEventListener('touchstart', handleTouchStart);
          window.removeEventListener('touchend', handleTouchEnd);
          window.removeEventListener('touchcancel', handleTouchCancel);
      };
  }, [scriptLines.length, isDrawingMode, isGlobalDragging, isEditingText, isResizingHandle]);


  useEffect(() => {
    saveGlobalSettings({
        fontSize: defaultFontSize, strokeWidth: defaultStrokeWidth, backgroundColor: defaultBgColor,
        paddingX: defaultPaddingX, paddingY: defaultPaddingY, fontStyle: defaultFontStyle,
        fontWeight: defaultFontWeight, fontFamily: defaultFontFamily, lineHeight: defaultLineHeight, 
        shape: defaultShape, lineWrap: defaultLineWrap, textAlign: defaultTextAlign,
        presets, activePresetId, textCase: defaultTextCase
    });
  }, [defaultFontSize, defaultStrokeWidth, defaultBgColor, defaultPaddingX, defaultPaddingY, defaultFontStyle, defaultFontWeight, defaultFontFamily, defaultLineHeight, defaultShape, defaultLineWrap, defaultTextAlign, presets, activePresetId, defaultTextCase]);

  useEffect(() => {
      bubbleSelectionsRef.current = bubbleSelections;
      onUpdateChapter(chapter.id, { bubbleSelections });
  }, [bubbleSelections, chapter.id, onUpdateChapter]);

  // Persist History on Unmount
  useEffect(() => {
      return () => {
          onUpdateChapter(chapter.id, { 
              placedTexts: placedTextsRef.current, 
              drawings: drawingsRef.current, 
              bubbleSelections: bubbleSelectionsRef.current,
              lastScriptIndex: scriptIndexRef.current,
              history: historyRef.current, // Save stack
              historyIndex: historyIndexRef.current // Save position
          });

          // Memory Cleanup: Revoke all blob URLs created in this session for this chapter
          Object.values(imagesRef.current).forEach(url => {
              if (typeof url === 'string' && url.startsWith('blob:')) {
                  URL.revokeObjectURL(url);
              }
          });
      };
  }, []);

  // Update History in Parent whenever it changes (Safe redundancy)
  useEffect(() => {
      const handler = setTimeout(() => {
          onUpdateChapter(chapter.id, { 
              history: history, 
              historyIndex: historyIndex 
          });
      }, 500);
      return () => clearTimeout(handler);
  }, [history, historyIndex, chapter.id, onUpdateChapter]);

  useEffect(() => {
    return subscribeCachedOfflineFonts((updated) => {
      setCachedOfflineFonts(updated);
    });
  }, []);

  useEffect(() => {
    const initFonts = async () => {
      try {
        const [, customFonts] = await Promise.all([
          loadCachedOfflineFontsFromDB(),
          loadCustomFontsFromDB(),
        ]);
        if (customFonts.length > 0) {
          setAvailableFonts(prev => dedupeFontNames([...customFonts, ...prev]));
        }
      } catch (err) {
        console.error("Failed to load fonts from DB", err);
      }

      const usedFonts = new Set<string>();
      if (initialSettings.fontFamily) {
        usedFonts.add(initialSettings.fontFamily);
      }
      if (Array.isArray(initialSettings.presets)) {
        for (const p of initialSettings.presets) {
          if (p?.fontFamily) usedFonts.add(p.fontFamily);
        }
      }
      if (chapter.placedTexts) {
        for (const list of Object.values(chapter.placedTexts)) {
          if (!Array.isArray(list)) continue;
          for (const item of list) {
            if (item?.fontFamily) usedFonts.add(item.fontFamily);
          }
        }
      }
      if (usedFonts.size > 0) {
        await Promise.all(
          Array.from(usedFonts).map(font => ensureFontLoaded(font, { cacheOffline: true }))
        );
        clearWordWidthCache();
      }
    };
    initFonts();
  }, []);

  useEffect(() => {
    scriptIndexRef.current = currentScriptIndex;
    const handler = setTimeout(() => {
        onUpdateChapter(chapter.id, { lastScriptIndex: currentScriptIndex });
    }, 500);
    return () => clearTimeout(handler);
  }, [currentScriptIndex, chapter.id, onUpdateChapter]);

  const scrollToActiveScriptLine = React.useCallback((targetIndex = currentScriptIndex) => {
      const scrollItemInContainer = (prefix: string) => {
          let itemEl = document.getElementById(`${prefix}-${targetIndex}`);
          if (!itemEl && scriptLines.length > 0) {
              for (let i = targetIndex + 1; i < scriptLines.length; i++) {
                  const candidate = document.getElementById(`${prefix}-${i}`);
                  if (candidate) { itemEl = candidate; break; }
              }
              if (!itemEl) {
                  for (let i = targetIndex - 1; i >= 0; i--) {
                      const candidate = document.getElementById(`${prefix}-${i}`);
                      if (candidate) { itemEl = candidate; break; }
                  }
              }
          }

          if (!itemEl) return;
          const container = itemEl.closest('.overflow-y-auto') as HTMLElement | null;
          if (container) {
              const containerRect = container.getBoundingClientRect();
              const itemRect = itemEl.getBoundingClientRect();
              if (containerRect.height > 0) {
                  const relativeTop = itemRect.top - containerRect.top + container.scrollTop;
                  // Scroll so the dialogue shown in the pill appears right at the TOP of the list
                  const targetScrollTop = Math.max(0, relativeTop - 12);
                  container.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
              }
          } else {
              itemEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
          }
      };

      scrollItemInContainer('script-line');
      scrollItemInContainer('manager-script-line');
  }, [currentScriptIndex, scriptLines.length]);

  useEffect(() => {
    if (!isScriptMinimized && scriptLines.length > 0) {
        scrollToActiveScriptLine(currentScriptIndex);
        const t0 = setTimeout(() => scrollToActiveScriptLine(currentScriptIndex), 50);
        const t1 = setTimeout(() => scrollToActiveScriptLine(currentScriptIndex), 150);
        const t2 = setTimeout(() => scrollToActiveScriptLine(currentScriptIndex), 350);
        const t3 = setTimeout(() => scrollToActiveScriptLine(currentScriptIndex), 600);
        return () => {
            clearTimeout(t0);
            clearTimeout(t1);
            clearTimeout(t2);
            clearTimeout(t3);
        };
    }
  }, [currentScriptIndex, isScriptMinimized, scriptLines.length, scrollToActiveScriptLine]);

  useEffect(() => {
    if (showFontList && fontListRef.current) {
        const activeFont = selectedTextId && selectedPageName ? placedTexts[selectedPageName]?.find(t => t.id === selectedTextId)?.fontFamily : defaultFontFamily;
        if (activeFont) {
            const sorted = getSortedFonts();
            const index = sorted.indexOf(activeFont);
            if (index > -1) fontListRef.current.scrollTop = index * 40;
        }
    }
  }, [showFontList]);

  // --- PROGRESSIVE LOADING SYSTEM ---
  useEffect(() => {
    let isMounted = true;
    const loadContent = async () => {
        // Initial Setup: Get file names first
        setIsLoadingPages(true);
        setLoadError(null);
        setLoadProgress(0);
        
        try {
            if (!chapter.file) {
                setLoadError("File missing. Please re-upload the ZIP file from the library.");
                setIsLoadingPages(false);
                return;
            }
            const fileNames = await getZipFileNames(chapter.file);
            if (!isMounted) return;
            const sorted = sortPageNames(fileNames);
            
            if (sorted.length === 0) {
                alert("Error: No images found in this ZIP file.");
                setIsLoadingPages(false);
                return;
            }

            // IMMEDIATE UI RENDER: Set pages so structure renders (loader placeholders)
            setAllPages(sorted);
            setIsLoadingPages(false); 

            // Background Loading Loop (Progressive)
            for (let i = 0; i < sorted.length; i++) {
                if (!isMounted) break;
                const page = sorted[i];
                if (!chapter.file) break;
                const url = await getImageBlob(chapter.file, page);
                
                if (url && isMounted) {
                    // Update React state incrementally to show images as they load
                    setImages(prev => ({ ...prev, [page]: url }));
                }
                
                // Small yield to let React render updates
                await new Promise(r => setTimeout(r, 10));
            }

        } catch (error) {
            if (isMounted) {
                console.error("Failed to load zip content", error);
                setLoadError(error instanceof Error ? error.message : "Failed to read ZIP file.");
                setIsLoadingPages(false);
            }
        }
    };

    loadContent();
    return () => { isMounted = false; };
  }, [chapter.file]);

  useEffect(() => {
    if (!isLoadingPages && allPages.length > 0) {
        restoreScrollPosition();
    }
  }, [isLoadingPages]);

  const restoreScrollPosition = () => {
      const progress = getChapterProgress(chapter.id);
      if (progress && containerRef.current) {
          const { pageName, offsetY, mode: savedMode } = progress;
          if (savedMode !== mode) return; // Don't restore if mode changed

          const el = pageRefs.current[pageName];
          if (el) {
              const container = containerRef.current;
              if (mode === 'webtoon') {
                  const targetScroll = el.offsetTop + (el.offsetHeight * offsetY);
                  container.scrollTop = targetScroll;
              } else {
                  el.scrollIntoView({ behavior: 'auto', inline: 'start' });
              }
          }
      }
  };

  // --- HIGH-PERFORMANCE DRAWING & LASSO LOGIC ---
  // Ultra fast Bezier / smooth path generator without heap allocations inside the loop
  const drawSmoothClosedPath = (ctx: CanvasRenderingContext2D, pts: {x: number, y: number}[], width: number, height: number) => {
      const len = pts.length;
      if (len === 0) return;
      ctx.beginPath();
      
      if (len < 3) {
          ctx.moveTo((pts[0].x / 100) * width, (pts[0].y / 100) * height);
          for (let i = 1; i < len; i++) {
              ctx.lineTo((pts[i].x / 100) * width, (pts[i].y / 100) * height);
          }
          ctx.closePath();
          return;
      }
      
      const firstX = (pts[0].x / 100) * width;
      const firstY = (pts[0].y / 100) * height;
      const lastX = (pts[len - 1].x / 100) * width;
      const lastY = (pts[len - 1].y / 100) * height;
      
      const startX = (lastX + firstX) * 0.5;
      const startY = (lastY + firstY) * 0.5;
      ctx.moveTo(startX, startY);
      
      for (let i = 0; i < len; i++) {
          const current = pts[i];
          const next = pts[(i + 1) % len];
          const currX = (current.x / 100) * width;
          const currY = (current.y / 100) * height;
          const nextX = (next.x / 100) * width;
          const nextY = (next.y / 100) * height;
          const midX = (currX + nextX) * 0.5;
          const midY = (currY + nextY) * 0.5;
          ctx.quadraticCurveTo(currX, currY, midX, midY);
      }
      ctx.closePath();
  };

  // Simplifies stroke points by removing redundant micro-jitter points (RDP algorithm / min-dist filtering)
  const simplifyPoints = (pts: {x: number, y: number}[], tolerance = 0.08): {x: number, y: number}[] => {
      if (pts.length <= 4) return pts;
      const result: {x: number, y: number}[] = [pts[0]];
      let prev = pts[0];
      for (let i = 1; i < pts.length - 1; i++) {
          const curr = pts[i];
          const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
          if (dist >= tolerance) {
              result.push(curr);
              prev = curr;
          }
      }
      result.push(pts[pts.length - 1]);
      return result;
  };

  // Helper to get clean dialogue to paste and advance past any empty/SFX line
  const getNextCleanDialogueToPaste = () => {
    let validIndex = scriptIndexRef.current;
    while (validIndex < scriptLines.length) {
      const line = scriptLines[validIndex];
      const cleaned = cleanSfxText(line?.text || '');
      if (cleaned && !isSfxText(cleaned)) {
        return {
          found: true,
          index: validIndex,
          text: cleaned,
          lText: line.lText ? cleanSfxText(line.lText) : undefined
        };
      }
      validIndex++;
    }
    return {
      found: false,
      index: scriptLines.length,
      text: "TEXT",
      lText: undefined
    };
  };

  const pasteDialogueAtPointsCenter = (
      pageName: string, 
      points: {x: number, y: number}[],
      existingDrawings?: Record<string, PenStroke[]>,
      overrideBgColor?: string
  ) => {
      if (!points || points.length === 0) return;

      let minX = 100, maxX = 0, minY = 100, maxY = 0;
      points.forEach(p => {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
      });

      const strokeWidthPct = maxX - minX;
      const strokeHeightPct = maxY - minY;
      const centerX = minX + strokeWidthPct / 2;
      const centerY = minY + strokeHeightPct / 2;

      let textToPaste = "TEXT";
      let autoAdvance = false;
      let lTextToPaste: string | undefined = undefined;
      let usedScriptIndex = scriptIndexRef.current;

      const nextItem = getNextCleanDialogueToPaste();
      if (nextItem.found) {
          textToPaste = nextItem.text;
          lTextToPaste = nextItem.lText;
          autoAdvance = true;
          usedScriptIndex = nextItem.index;
          scriptIndexRef.current = nextItem.index;
      }

      const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
      const formattedText = formatTextCase(textToPaste, defaultTextCase);
      const wordCount = formattedText.trim().split(/\s+/).length;

      const baseSettings = {
          fontSize: activePreset ? activePreset.fontSize : defaultFontSize,
          strokeWidth: activePreset ? activePreset.strokeWidth : defaultStrokeWidth,
          backgroundColor: overrideBgColor || gestureState.current.activeDrawColor || defaultBgColor,
          textColor: defaultTextColor,
          paddingX: defaultPaddingX,
          paddingY: defaultPaddingY,
          fontStyle: activePreset ? activePreset.fontStyle : defaultFontStyle,
          fontWeight: activePreset ? activePreset.fontWeight : defaultFontWeight,
          fontFamily: activePreset ? activePreset.fontFamily : defaultFontFamily,
          lineHeight: activePreset ? activePreset.lineHeight : defaultLineHeight,
          shape: activePreset ? activePreset.shape : defaultShape,
          textAlign: activePreset ? activePreset.textAlign : defaultTextAlign,
          lineWrap: activePreset ? activePreset.lineWrap : defaultLineWrap
      };

      const smartWrap = calculateSmartDialogueWrap(formattedText, {
          fontSize: baseSettings.fontSize,
          fontFamily: baseSettings.fontFamily,
          fontWeight: baseSettings.fontWeight,
          fontStyle: baseSettings.fontStyle,
          lineHeight: baseSettings.lineHeight,
          targetLines: 'auto'
      });

      const newText: PlacedDialogue = {
          id: Math.random().toString(36).substr(2, 9),
          text: formattedText,
          lText: lTextToPaste,
          x: centerX,
          y: centerY,
          fontSize: baseSettings.fontSize,
          scale: 1.0,
          width: smartWrap.width,
          height: undefined,
          rotation: 0,
          shape: baseSettings.shape,
          textAlign: baseSettings.textAlign,
          strokeWidth: baseSettings.strokeWidth,
          backgroundColor: baseSettings.backgroundColor,
          textColor: baseSettings.textColor,
          paddingX: baseSettings.paddingX,
          paddingY: baseSettings.paddingY,
          fontStyle: baseSettings.fontStyle,
          fontWeight: baseSettings.fontWeight,
          fontFamily: baseSettings.fontFamily,
          lineHeight: baseSettings.lineHeight,
          lineWrap: smartWrap.lineWrap
      };

      const currentPlaced = placedTextsRef.current;
      const updatedTexts = { ...currentPlaced, [pageName]: [...(currentPlaced[pageName] || []), newText] };

      setPlacedTexts(updatedTexts);
      placedTextsRef.current = updatedTexts;

      const activeDrawings = existingDrawings || drawingsRef.current;
      addToHistory(updatedTexts, activeDrawings);

      setSelectedTextId(newText.id);
      setSelectedPageName(pageName);
      setIsTextToolsMinimized(true);
      if (activePreset) setActivePresetId(activePreset.id);
      if (autoAdvance) {
          setCurrentScriptIndex(prev => {
              let nextIdx = Math.max(prev, usedScriptIndex) + 1;
              while (nextIdx < scriptLines.length && isSfxText(scriptLines[nextIdx]?.text || '')) {
                  nextIdx++;
              }
              return Math.min(nextIdx, scriptLines.length);
          });
      }

      setDrawingMode(false);
      redrawCanvas(pageName);
  };

  const findPageAtClientY = (clientY: number, fallbackPageName: string): string => {
      const pageNames = Object.keys(pageRefs.current);
      for (let i = 0; i < pageNames.length; i++) {
          const pName = pageNames[i];
          const el = pageRefs.current[pName];
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (r.height > 0 && clientY >= r.top && clientY <= r.bottom) {
              return pName;
          }
      }
      return fallbackPageName;
  };

  const commitActiveStrokeSegment = (pageName: string) => {
      const segPoints = [...currentStrokeRef.current];
      if (segPoints.length === 0) return;
      const drawColor = gestureState.current.activeDrawColor || defaultBgColor;
      const isEraserSeg = activeTool === 'eraser';
      const newStroke: PenStroke = {
          points: segPoints,
          color: isEraserSeg
              ? (defaultBgColor === 'transparent' ? 'white' : (defaultBgColor as 'white' | 'black'))
              : drawColor,
          size: brushSize,
          isEraser: isEraserSeg,
      };
      drawingsRef.current = {
          ...drawingsRef.current,
          [pageName]: [...(drawingsRef.current[pageName] || []), newStroke],
      };
      redrawCanvas(pageName);
  };

  const handleLassoComplete = (pageName: string) => {
      if (drawingRafIdRef.current) {
          cancelAnimationFrame(drawingRafIdRef.current);
          drawingRafIdRef.current = null;
      }
      clearActiveOverlay(pageName);
      // Clear any secondary pages that displayed a live cross-page lasso preview
      activeLassoOverlayPagesRef.current.forEach((p) => {
          if (p !== pageName) clearActiveOverlay(p);
      });
      activeLassoOverlayPagesRef.current.clear();
      const rawPoints = [...currentStrokeRef.current];
      gestureState.current.isDrawing = false;
      gestureState.current.drawingPageName = null;
      currentStrokeRef.current = [];
      
      const drawColor = gestureState.current.activeDrawColor || defaultBgColor;
      
      if (rawPoints.length > 2) {
          const pagePoints = simplifyPoints(rawPoints, 0.06);
          const startPt = pagePoints[0];
          const endPt = pagePoints[pagePoints.length - 1];
          if (Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) > 0.01) {
              pagePoints.push({ ...startPt });
          }

          // Cross-Page Lasso Support:
          // Project the lasso polygon from `pageName` into viewport space and apply it to EVERY
          // page it vertically overlaps (e.g. a speech bubble split across a webtoon page seam).
          const originEl = pageRefs.current[pageName];
          const originRect = originEl?.getBoundingClientRect();
          const hasCrossPage = Boolean(
              originRect &&
              originRect.height > 0 &&
              pagePoints.some((p) => p.y < 0 || p.y > 100)
          );

          let updatedDrawings: Record<string, PenStroke[]> = { ...drawingsRef.current };
          const affectedPages: string[] = [];

          if (hasCrossPage && originRect) {
              const clientPts = pagePoints.map((p) => ({
                  cx: originRect.left + (p.x / 100) * originRect.width,
                  cy: originRect.top + (p.y / 100) * originRect.height,
              }));
              let minCy = Infinity;
              let maxCy = -Infinity;
              for (const cp of clientPts) {
                  if (cp.cy < minCy) minCy = cp.cy;
                  if (cp.cy > maxCy) maxCy = cp.cy;
              }

              for (const targetPage of Object.keys(pageRefs.current)) {
                  const tEl = pageRefs.current[targetPage];
                  if (!tEl) continue;
                  const tRect = tEl.getBoundingClientRect();
                  if (tRect.width <= 0 || tRect.height <= 0) continue;
                  if (tRect.bottom < minCy || tRect.top > maxCy) continue;

                  const mappedPoints = clientPts.map((cp) => ({
                      x: ((cp.cx - tRect.left) / tRect.width) * 100,
                      y: ((cp.cy - tRect.top) / tRect.height) * 100,
                  }));
                  const targetStroke: PenStroke = {
                      points: mappedPoints,
                      color: drawColor,
                      size: brushSize,
                      isEraser: false,
                      isLasso: true,
                  };
                  updatedDrawings[targetPage] = [...(updatedDrawings[targetPage] || []), targetStroke];
                  affectedPages.push(targetPage);
              }
          } else {
              const newStroke: PenStroke = {
                  points: pagePoints,
                  color: drawColor,
                  size: brushSize,
                  isEraser: false,
                  isLasso: true,
              };
              updatedDrawings[pageName] = [...(updatedDrawings[pageName] || []), newStroke];
              affectedPages.push(pageName);
          }

          drawingsRef.current = updatedDrawings;
          setDrawings(updatedDrawings);

          const clampedRaw = rawPoints.map((p) => ({
              x: Math.max(0, Math.min(100, p.x)),
              y: Math.max(0, Math.min(100, p.y)),
          }));
          pasteDialogueAtPointsCenter(pageName, clampedRaw, updatedDrawings, drawColor);
          affectedPages.forEach((p) => redrawCanvas(p));
      } else if (rawPoints.length > 0 && !gestureState.current.longPressTriggered) {
          pasteDialogueAtPointsCenter(pageName, rawPoints, undefined, drawColor);
          redrawCanvas(pageName);
      } else {
          redrawCanvas(pageName);
      }
  };

  const getCappedCanvasSize = (parent: HTMLElement | null) => {
      if (!parent) return { width: 0, height: 0 };
      const img = parent.querySelector('img');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rawW = (img && img.naturalWidth > 0) ? img.naturalWidth : Math.round(parent.clientWidth * dpr);
      const rawH = (img && img.naturalHeight > 0) ? img.naturalHeight : Math.round(parent.clientHeight * dpr);
      if (rawW <= 0 || rawH <= 0) return { width: 0, height: 0 };
      const MAX_W = 1400;
      const MAX_H = 3600;
      const ratio = Math.min(1, MAX_W / rawW, MAX_H / rawH);
      return {
          width: Math.max(1, Math.round(rawW * ratio)),
          height: Math.max(1, Math.round(rawH * ratio))
      };
  };

  const redrawCanvas = (pageName: string) => {
      const canvas = canvasRefs.current[pageName];
      const pageDrawings = drawingsRef.current[pageName] || [];
      if (!canvas) return;

      // Keep empty canvases at 0x0 to allocate zero GPU VRAM
      if (pageDrawings.length === 0) {
          if (canvas.width !== 0 || canvas.height !== 0) {
              canvas.width = 0;
              canvas.height = 0;
          }
          return;
      }

      if (canvas.width === 0 || canvas.height === 0) {
          const size = getCappedCanvasSize(canvas.parentElement);
          if (size.width === 0 || size.height === 0) return;
          canvas.width = size.width;
          canvas.height = size.height;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      
      const getActualStrokeColor = (c: string) => {
          if (c === 'black') return '#000000';
          if (c === 'white' || c === 'transparent') return '#FFFFFF';
          return c;
      };

      // Batch Render completed drawings only (Base Layer)
      const numDrawings = pageDrawings.length;
      for (let d = 0; d < numDrawings; d++) {
          const stroke = pageDrawings[d];
          if (stroke.isImagePatch && stroke.patchDataUrl && stroke.rect) {
              const r = stroke.rect;
              const cachedImg = getCachedPatchImage(stroke.patchDataUrl);
              if (cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0) {
                  ctx.globalCompositeOperation = 'source-over';
                  ctx.drawImage(
                      cachedImg,
                      (r.x / 100) * canvas.width,
                      (r.y / 100) * canvas.height,
                      (r.w / 100) * canvas.width,
                      (r.h / 100) * canvas.height
                  );
              } else {
                  preloadPatchImage(stroke.patchDataUrl).then((loadedImg) => {
                      if (loadedImg) redrawCanvas(pageName);
                  });
              }
              continue;
          }
          if (stroke.isLasso) {
              ctx.globalCompositeOperation = stroke.isEraser ? 'destination-out' : 'source-over';
              ctx.fillStyle = getActualStrokeColor(stroke.color);
              drawSmoothClosedPath(ctx, stroke.points, canvas.width, canvas.height);
              ctx.fill();
              continue;
          }
          if (stroke.isRect && stroke.rect) {
              const r = stroke.rect;
              ctx.globalCompositeOperation = stroke.isEraser ? 'destination-out' : 'source-over';
              ctx.fillStyle = getActualStrokeColor(stroke.color);
              ctx.fillRect(
                  (r.x / 100) * canvas.width,
                  (r.y / 100) * canvas.height,
                  (r.w / 100) * canvas.width,
                  (r.h / 100) * canvas.height
              );
              continue;
          }
          const sPts = stroke.points;
          const sLen = sPts.length;
          if (sLen < 2) continue;
          ctx.beginPath();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = (stroke.size / 1000) * canvas.width;
          if (stroke.isEraser) { 
              ctx.globalCompositeOperation = 'destination-out'; 
          } else { 
              ctx.globalCompositeOperation = 'source-over'; 
              ctx.strokeStyle = getActualStrokeColor(stroke.color); 
          }
          ctx.moveTo((sPts[0].x / 100) * canvas.width, (sPts[0].y / 100) * canvas.height);
          for (let i = 1; i < sLen - 1; i++) {
              const p1 = sPts[i];
              const p2 = sPts[i + 1];
              const p1x = (p1.x / 100) * canvas.width;
              const p1y = (p1.y / 100) * canvas.height;
              const p2x = (p2.x / 100) * canvas.width;
              const p2y = (p2.y / 100) * canvas.height;
              ctx.quadraticCurveTo(p1x, p1y, (p1x + p2x) * 0.5, (p1y + p2y) * 0.5);
          }
          const last = sPts[sLen - 1];
          ctx.lineTo((last.x / 100) * canvas.width, (last.y / 100) * canvas.height);
          ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
  };

  // High-Speed Active Overlay Renderer (Zero Lag 60fps Transient Layer, lazily allocated)
  const renderActiveOverlay = (pageName: string) => {
      const activeCanvas = activeCanvasRefs.current[pageName];
      if (!activeCanvas) return;

      const points = currentStrokeRef.current;
      const pLen = points.length;
      if (pLen < 1) {
          if (activeCanvas.width !== 0 || activeCanvas.height !== 0) {
              activeCanvas.width = 0;
              activeCanvas.height = 0;
          }
          overlayDirtyRectRef.current = null;
          return;
      }

      if (activeCanvas.width === 0 || activeCanvas.height === 0) {
          const base = canvasRefs.current[pageName];
          if (base && base.width > 0 && base.height > 0) {
              activeCanvas.width = base.width;
              activeCanvas.height = base.height;
          } else {
              const size = getCappedCanvasSize(activeCanvas.parentElement);
              if (size.width === 0 || size.height === 0) return;
              activeCanvas.width = size.width;
              activeCanvas.height = size.height;
          }
      }

      const ctx = activeCanvas.getContext('2d');
      if (!ctx) return;

      // Efficient dirty rect clear to eliminate GPU fill bottlenecks on high-res pages
      if (overlayDirtyRectRef.current) {
          const r = overlayDirtyRectRef.current;
          ctx.clearRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
          overlayDirtyRectRef.current = null;
      } else {
          ctx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
      }

      const getActualStrokeColor = (c: string) => {
          if (c === 'black') return '#000000';
          if (c === 'white' || c === 'transparent') return '#FFFFFF';
          return c;
      };

      const currentActiveDrawColor = gestureState.current.activeDrawColor || defaultBgColor;
      const actualPreviewColor = getActualStrokeColor(currentActiveDrawColor);

      // Track bounding box of the active stroke plus safety margin for next frame clear
      let minX = activeCanvas.width, minY = activeCanvas.height, maxX = 0, maxY = 0;
      for (let i = 0; i < pLen; i++) {
          const px = (points[i].x / 100) * activeCanvas.width;
          const py = (points[i].y / 100) * activeCanvas.height;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
      }
      const padding = Math.max(30, (brushSize / 1000) * activeCanvas.width + 25);
      overlayDirtyRectRef.current = {
          minX: Math.max(0, minX - padding),
          minY: Math.max(0, minY - padding),
          maxX: Math.min(activeCanvas.width, maxX + padding),
          maxY: Math.min(activeCanvas.height, maxY + padding)
      };

      if (activeTool === 'eraser') {
          // Real-time 60fps Eraser Fix:
          // Previously `destination-out` was drawn onto the EMPTY `activeCanvas` overlay (and missing `strokeStyle`),
          // so nothing visibly erased while dragging until pointerup triggered a full redrawCanvas().
          // Now we apply an incremental O(1) `destination-out` segment directly on the real base canvas under the finger,
          // and draw only a lightweight translucent red cursor ring on `activeCanvas`.
          const baseCanvas = canvasRefs.current[pageName];
          if (baseCanvas && baseCanvas.width > 0 && baseCanvas.height > 0) {
              const baseCtx = baseCanvas.getContext('2d');
              if (baseCtx) {
                  baseCtx.save();
                  baseCtx.globalCompositeOperation = 'destination-out';
                  baseCtx.lineCap = 'round';
                  baseCtx.lineJoin = 'round';
                  baseCtx.strokeStyle = '#000000';
                  baseCtx.fillStyle = '#000000';
                  baseCtx.lineWidth = (brushSize / 1000) * baseCanvas.width;

                  if (pLen === 1) {
                      (renderActiveOverlay as any)._lastErasedLen = 1;
                      const px = (points[0].x / 100) * baseCanvas.width;
                      const py = (points[0].y / 100) * baseCanvas.height;
                      baseCtx.beginPath();
                      baseCtx.arc(px, py, baseCtx.lineWidth / 2, 0, Math.PI * 2);
                      baseCtx.fill();
                  } else {
                      const prevLen = Math.min(pLen - 1, Math.max(1, (renderActiveOverlay as any)._lastErasedLen || 1));
                      baseCtx.beginPath();
                      baseCtx.moveTo((points[prevLen - 1].x / 100) * baseCanvas.width, (points[prevLen - 1].y / 100) * baseCanvas.height);
                      for (let i = prevLen; i < pLen; i++) {
                          baseCtx.lineTo((points[i].x / 100) * baseCanvas.width, (points[i].y / 100) * baseCanvas.height);
                      }
                      baseCtx.stroke();
                      (renderActiveOverlay as any)._lastErasedLen = pLen;
                  }
                  baseCtx.restore();
              }
          }

          // Lightweight finger cursor ring on activeCanvas so user sees exact eraser size smoothly
          const tip = points[pLen - 1];
          const tx = (tip.x / 100) * activeCanvas.width;
          const ty = (tip.y / 100) * activeCanvas.height;
          const r = Math.max(4, ((brushSize / 1000) * activeCanvas.width) / 2);
          ctx.globalCompositeOperation = 'source-over';
          ctx.beginPath();
          ctx.arc(tx, ty, r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
          ctx.fill();
          ctx.lineWidth = Math.max(1.5, activeCanvas.width / 500);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
          ctx.stroke();
          return;
      }

      if (activeTool === 'lasso') {
          ctx.globalCompositeOperation = 'source-over';
          ctx.fillStyle = actualPreviewColor;
          if (pLen === 1) {
              const px = (points[0].x / 100) * activeCanvas.width;
              const py = (points[0].y / 100) * activeCanvas.height;
              ctx.beginPath();
              ctx.arc(px, py, Math.max(3, (4 / 1000) * activeCanvas.width), 0, Math.PI * 2);
              ctx.fill();
          } else {
              drawSmoothClosedPath(ctx, points, activeCanvas.width, activeCanvas.height);
              ctx.fill();
          }

          // Live Cross-Page Lasso Preview:
          // While dragging across a webtoon page seam (y < 0 or y > 100), project and draw
          // the live lasso fill onto every overlapping page's activeCanvas in real time!
          if (pLen > 1 && points.some((p) => p.y < 0 || p.y > 100)) {
              const originEl = pageRefs.current[pageName];
              const originRect = originEl?.getBoundingClientRect();
              if (originRect && originRect.width > 0 && originRect.height > 0) {
                  const clientPts = points.map((p) => ({
                      cx: originRect.left + (p.x / 100) * originRect.width,
                      cy: originRect.top + (p.y / 100) * originRect.height,
                  }));
                  let minCy = Infinity;
                  let maxCy = -Infinity;
                  for (const cp of clientPts) {
                      if (cp.cy < minCy) minCy = cp.cy;
                      if (cp.cy > maxCy) maxCy = cp.cy;
                  }

                  const nextPreviewPages = new Set<string>();
                  for (const targetPage of Object.keys(pageRefs.current)) {
                      if (targetPage === pageName) continue;
                      const tEl = pageRefs.current[targetPage];
                      const tCanvas = activeCanvasRefs.current[targetPage];
                      if (!tEl || !tCanvas) continue;
                      const tRect = tEl.getBoundingClientRect();
                      if (tRect.width <= 0 || tRect.height <= 0) continue;
                      if (tRect.bottom < minCy || tRect.top > maxCy) continue;

                      if (tCanvas.width === 0 || tCanvas.height === 0) {
                          const tBase = canvasRefs.current[targetPage];
                          if (tBase && tBase.width > 0 && tBase.height > 0) {
                              tCanvas.width = tBase.width;
                              tCanvas.height = tBase.height;
                          } else {
                              const size = getCappedCanvasSize(tCanvas.parentElement);
                              if (size.width === 0 || size.height === 0) continue;
                              tCanvas.width = size.width;
                              tCanvas.height = size.height;
                          }
                      }

                      const tCtx = tCanvas.getContext('2d');
                      if (!tCtx) continue;
                      tCtx.clearRect(0, 0, tCanvas.width, tCanvas.height);
                      tCtx.globalCompositeOperation = 'source-over';
                      tCtx.fillStyle = actualPreviewColor;
                      const mappedPts = clientPts.map((cp) => ({
                          x: ((cp.cx - tRect.left) / tRect.width) * 100,
                          y: ((cp.cy - tRect.top) / tRect.height) * 100,
                      }));
                      drawSmoothClosedPath(tCtx, mappedPts, tCanvas.width, tCanvas.height);
                      tCtx.fill();
                      nextPreviewPages.add(targetPage);
                  }

                  // Clear any pages that are no longer overlapped
                  activeLassoOverlayPagesRef.current.forEach((oldPage) => {
                      if (!nextPreviewPages.has(oldPage)) {
                          clearActiveOverlay(oldPage);
                      }
                  });
                  activeLassoOverlayPagesRef.current = nextPreviewPages;
              }
          } else if (activeLassoOverlayPagesRef.current.size > 0) {
              activeLassoOverlayPagesRef.current.forEach((oldPage) => clearActiveOverlay(oldPage));
              activeLassoOverlayPagesRef.current.clear();
          }
      } else {
          ctx.beginPath();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = (brushSize / 1000) * activeCanvas.width;
          ctx.globalCompositeOperation = 'source-over';
          ctx.strokeStyle = actualPreviewColor;

          if (pLen === 1) {
              const px = (points[0].x / 100) * activeCanvas.width;
              const py = (points[0].y / 100) * activeCanvas.height;
              const radius = ctx.lineWidth / 2;
              ctx.arc(px, py, radius, 0, Math.PI * 2);
              ctx.fill();
          } else {
              const first = points[0];
              ctx.moveTo((first.x / 100) * activeCanvas.width, (first.y / 100) * activeCanvas.height);
              for (let i = 1; i < pLen - 1; i++) {
                  const p1 = points[i];
                  const p2 = points[i + 1];
                  const p1x = (p1.x / 100) * activeCanvas.width;
                  const p1y = (p1.y / 100) * activeCanvas.height;
                  const p2x = (p2.x / 100) * activeCanvas.width;
                  const p2y = (p2.y / 100) * activeCanvas.height;
                  ctx.quadraticCurveTo(p1x, p1y, (p1x + p2x) * 0.5, (p1y + p2y) * 0.5);
              }
              const last = points[pLen - 1];
              ctx.lineTo((last.x / 100) * activeCanvas.width, (last.y / 100) * activeCanvas.height);
              ctx.stroke();
          }
      }
      ctx.globalCompositeOperation = 'source-over';
  };

  const clearActiveOverlay = (pageName: string) => {
      const activeCanvas = activeCanvasRefs.current[pageName];
      if (!activeCanvas) return;
      if (activeCanvas.width !== 0 || activeCanvas.height !== 0) {
          activeCanvas.width = 0;
          activeCanvas.height = 0;
      }
      overlayDirtyRectRef.current = null;
  };

  const setupCanvas = (canvas: HTMLCanvasElement, pageName: string) => {
      const pageDrawings = drawingsRef.current[pageName];
      if (!pageDrawings || pageDrawings.length === 0) {
          if (canvas.width !== 0 || canvas.height !== 0) {
              canvas.width = 0;
              canvas.height = 0;
          }
          return;
      }
      const size = getCappedCanvasSize(canvas.parentElement);
      if (size.width > 0 && size.height > 0) {
          canvas.width = size.width;
          canvas.height = size.height;
          redrawCanvas(pageName);
      }
  };

  const setupActiveCanvas = (canvas: HTMLCanvasElement, _pageName: string) => {
      // Keep active overlay canvas unallocated (0x0) until actively drawing
      if (canvas.width !== 0 || canvas.height !== 0) {
          canvas.width = 0;
          canvas.height = 0;
      }
  };

  const handleImageLoad = (pageName: string, _img: HTMLImageElement) => {
      const pageDrawings = drawingsRef.current[pageName];
      const canvas = canvasRefs.current[pageName];
      if (canvas && pageDrawings && pageDrawings.length > 0) {
          const size = getCappedCanvasSize(canvas.parentElement);
          if (size.width > 0 && size.height > 0) {
              canvas.width = size.width;
              canvas.height = size.height;
              redrawCanvas(pageName);
          }
      }
  };

  useEffect(() => { 
      allPages.forEach(page => { 
          redrawCanvas(page); 
      }); 
  }, [drawings]);  

  // --- Scroll Logic (rAF-throttled + debounced progress persistence for 60fps mobile scrolling) ---
  const scrollRafRef = useRef<number | null>(null);
  const scrollSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
      return () => {
          if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
          if (scrollSaveTimerRef.current !== null) window.clearTimeout(scrollSaveTimerRef.current);
      };
  }, []);

  const handleScroll = () => {
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
          scrollRafRef.current = null;
          if (!containerRef.current) return;
          if (containerRef.current.style.overflow === 'hidden') return;
          // In Manga mode, only one page is displayed and it is navigated manually, not via onScroll
          if (mode === 'manga') return;
          // Do not recalculate pages or fire scroll progress during pinch zoom, dragging or when zoomed
          if (gestureState.current.isPinching || gestureState.current.isDragging || activePointers.current.size > 1) return;
          if (Math.abs(viewStateRef.current.scale - 1) > 0.02) return;
          if (Math.abs(viewStateRef.current.translate.y) > 5) return;

          const container = containerRef.current;
          const containerTop = container.scrollTop;
          const containerHeight = container.clientHeight;
          const center = containerTop + (containerHeight / 3);
          let foundIndex = -1;
          let closestDist = Infinity;
          for (let idx = 0; idx < allPages.length; idx++) {
              const el = pageRefs.current[allPages[idx]];
              if (el) {
                  const offsetTop = el.offsetTop;
                  const offsetHeight = el.offsetHeight;
                  if (center >= offsetTop && center <= offsetTop + offsetHeight) {
                      foundIndex = idx;
                      break;
                  }
                  const dist = Math.abs(containerTop - offsetTop);
                  if (dist < closestDist) {
                      closestDist = dist;
                      foundIndex = idx;
                  }
              }
          }
          if (foundIndex !== -1) {
              if (foundIndex !== currentPageIndex) setCurrentPageIndex(foundIndex);
              const pageName = allPages[foundIndex];
              const el = pageRefs.current[pageName];
              if (el && el.offsetHeight > 0) {
                  const offsetY = mode === 'webtoon' ? (containerTop - el.offsetTop) / el.offsetHeight : 0;
                  const clampedOffset = Math.max(0, offsetY);
                  if (scrollSaveTimerRef.current !== null) window.clearTimeout(scrollSaveTimerRef.current);
                  scrollSaveTimerRef.current = window.setTimeout(() => {
                      saveChapterProgress(chapter.id, pageName, clampedOffset, mode);
                  }, 400);
              }
          }
      });
  };

  const addToHistory = React.useCallback((newTexts: Record<string, PlacedDialogue[]>, newDrawings: Record<string, PenStroke[]>, newBubbles?: Record<string, BubbleSelection[]>) => { 
      const cloneRecord = <T,>(rec: Record<string, T[]> | undefined): Record<string, T[]> => {
          const out: Record<string, T[]> = {};
          if (!rec) return out;
          for (const key of Object.keys(rec)) {
              const arr = rec[key];
              out[key] = Array.isArray(arr) ? arr.slice() : [];
          }
          return out;
      };

      const currentHistory = historyRef.current;
      const currentIndex = historyIndexRef.current;
      const bubblesToSave = newBubbles !== undefined ? newBubbles : bubbleSelectionsRef.current;

      const snapshot: HistoryState = {
          texts: cloneRecord(newTexts),
          drawings: cloneRecord(newDrawings),
          bubbleSelections: cloneRecord(bubblesToSave),
      };

      const newHistory = currentHistory.slice(0, currentIndex + 1); 
      newHistory.push(snapshot); 
      if (newHistory.length > 30) {
          newHistory.shift();
      }
      const nextIndex = newHistory.length - 1;
      // Sync refs IMMEDIATELY so back-to-back actions in the same tick/async flow NEVER overwrite the previous history entry!
      historyRef.current = newHistory;
      historyIndexRef.current = nextIndex;
      setHistory(newHistory); 
      setHistoryIndex(nextIndex); 
  }, []);
  const handleUndo = () => { 
      const currentHistory = historyRef.current;
      const currentIndex = historyIndexRef.current;
      if (currentIndex > 0 && currentHistory[currentIndex - 1]) { 
          const newIndex = currentIndex - 1; 
          const targetState = currentHistory[newIndex];
          historyIndexRef.current = newIndex;
          placedTextsRef.current = targetState.texts;
          drawingsRef.current = targetState.drawings;
          setHistoryIndex(newIndex); 
          setPlacedTexts(targetState.texts); 
          setDrawings(targetState.drawings); 
          if (targetState.bubbleSelections !== undefined) {
              bubbleSelectionsRef.current = targetState.bubbleSelections;
              setBubbleSelections(targetState.bubbleSelections);
          }
          setSelectedTextId(null); 
      } 
  };
  const handleRedo = () => { 
      const currentHistory = historyRef.current;
      const currentIndex = historyIndexRef.current;
      if (currentIndex < currentHistory.length - 1 && currentHistory[currentIndex + 1]) { 
          const newIndex = currentIndex + 1; 
          const targetState = currentHistory[newIndex];
          historyIndexRef.current = newIndex;
          placedTextsRef.current = targetState.texts;
          drawingsRef.current = targetState.drawings;
          setHistoryIndex(newIndex); 
          setPlacedTexts(targetState.texts); 
          setDrawings(targetState.drawings); 
          if (targetState.bubbleSelections !== undefined) {
              bubbleSelectionsRef.current = targetState.bubbleSelections;
              setBubbleSelections(targetState.bubbleSelections);
          }
          setSelectedTextId(null); 
      } 
  };
  const updateScriptWithHistory = (newScript: ScriptLine[]) => { const cleanedScript = filterAndRenumberScriptLines(newScript); const newHistory = scriptHistory.slice(0, scriptHistoryIndex + 1); newHistory.push(cleanedScript); setScriptHistory(newHistory); setScriptHistoryIndex(newHistory.length - 1); setScriptLines(cleanedScript); onUpdateChapter(chapter.id, { script: cleanedScript }); };
  const handleScriptUndo = () => { if (scriptHistoryIndex > 0) { const newIndex = scriptHistoryIndex - 1; setScriptHistoryIndex(newIndex); setScriptLines(scriptHistory[newIndex]); onUpdateChapter(chapter.id, { script: scriptHistory[newIndex] }); } };
  const handleScriptRedo = () => { if (scriptHistoryIndex < scriptHistory.length - 1) { const newIndex = scriptHistoryIndex + 1; setScriptHistoryIndex(newIndex); setScriptLines(scriptHistory[newIndex]); onUpdateChapter(chapter.id, { script: scriptHistory[newIndex] }); } };

  const handleSelectScript = (content: ScriptLine[], name: string) => {
      const cleanContent = filterAndRenumberScriptLines(content);
      setScriptLines(cleanContent);
      setCurrentScriptChapterId(name);
      setShowScriptSelector(false);
      const selectedScriptObj = chapter.availableScripts?.find(s => s.name === name);
      const rawText = selectedScriptObj?.rawText || '';
      setCurrentRawScriptText(rawText);
      setCurrentScriptIndex(0);
      // Persist the selected script to the chapter data
      onUpdateChapter(chapter.id, { script: cleanContent, scriptFileName: name, rawText });
  };

  const handleExecuteBatchDelete = () => {
      if (!batchDeleteScriptName || selectedBatchIndices.size === 0) return;
      
      const targetScript = chapter.availableScripts?.find(s => s.name === batchDeleteScriptName);
      const existingLines: ScriptLine[] = (batchDeleteScriptName === currentScriptChapterId && scriptLines.length > 0)
        ? scriptLines
        : (targetScript?.content || []);
      const cleanExisting = filterAndRenumberScriptLines(existingLines);
      
      const countToDelete = selectedBatchIndices.size;
      const remainingLines = cleanExisting.filter((_, idx) => !selectedBatchIndices.has(idx));
      const renumberedLines = filterAndRenumberScriptLines(remainingLines);
      
      // 1. Update availableScripts in chapter
      const updatedAvailableScripts = (chapter.availableScripts || []).map(s => {
        if (s.name === batchDeleteScriptName) {
          return {
            ...s,
            content: renumberedLines
          };
        }
        return s;
      });
      
      // 2. If it's the currently active script in the reader, update live reader state
      if (batchDeleteScriptName === currentScriptChapterId) {
        updateScriptWithHistory(renumberedLines);
        if (currentScriptIndex >= renumberedLines.length) {
          setCurrentScriptIndex(Math.max(0, renumberedLines.length - 1));
        }
      }
      
      // 3. Update chapter
      const chapterUpdates: Partial<MangaChapter> = {
        availableScripts: updatedAvailableScripts,
      };
      if (batchDeleteScriptName === currentScriptChapterId) {
        chapterUpdates.script = renumberedLines;
      }
      onUpdateChapter(chapter.id, chapterUpdates);
      
      // 4. Show toast notification
      setShowImportToast(`Deleted ${countToDelete} dialogue${countToDelete > 1 ? 's' : ''}`);
      setTimeout(() => setShowImportToast(null), 2500);
      
      // 5. Automatic close window
      setBatchDeleteScriptName(null);
      setSelectedBatchIndices(new Set());
  };
  const handleMergeUp = (e: React.MouseEvent, index: number) => { e.stopPropagation(); if (index <= 0) return; const newScript = [...scriptLines]; newScript[index - 1] = { ...newScript[index - 1], text: `${newScript[index - 1].text} ${newScript[index].text}` }; newScript.splice(index, 1); updateScriptWithHistory(newScript); if (currentScriptIndex >= index) setCurrentScriptIndex(Math.max(0, currentScriptIndex - 1)); };
  const handleMergeDown = (e: React.MouseEvent, index: number) => { e.stopPropagation(); if (index >= scriptLines.length - 1) return; const newScript = [...scriptLines]; newScript[index] = { ...newScript[index], text: `${newScript[index].text} ${newScript[index + 1].text}` }; newScript.splice(index + 1, 1); updateScriptWithHistory(newScript); };
  const handleScriptNavigate = (direction: -1 | 1) => {
      const currentIndex = chapters.findIndex(c => c.id === chapter.id);
      const targetIndex = currentIndex + direction;
      
      if (targetIndex >= 0 && targetIndex < chapters.length) {
          const targetChapter = chapters[targetIndex];
          const newScript = targetChapter.script || [];
          
          if (confirm(`Replace current script with script from "${targetChapter.displayName}"?`)) {
              updateScriptWithHistory(newScript);
              setCurrentScriptIndex(0);
          }
      }
  };

  const handleAutoPaste = () => {
    const rawTextToUse = currentRawScriptText || (chapter.availableScripts?.find(s => s.name === currentScriptChapterId)?.rawText) || '';

    const { placedTextsMap } = parseScriptContent(rawTextToUse, {
      defaultFontFamily,
      defaultFontSize,
      defaultTextColor,
      defaultBgColor,
      defaultFontWeight,
      defaultFontStyle,
      defaultTextAlign,
      defaultShape,
      defaultStrokeWidth,
      defaultPaddingX,
      defaultPaddingY,
      defaultLineHeight
    });

    const hasPositionData = placedTextsMap && Object.keys(placedTextsMap).length > 0 && Object.values(placedTextsMap).some(list => list.length > 0);

    if (!hasPositionData) {
      setShowImportToast("Is dialogue file me position nahi hai");
      setTimeout(() => setShowImportToast(null), 3500);
      return;
    }

    const pageMapped = mapPlacedTextsToPages(placedTextsMap, allPages);
    let placedCount = 0;
    const updatedPlacedTexts = { ...placedTexts };

    Object.entries(pageMapped).forEach(([pageName, dialogues]) => {
      if (dialogues.length > 0) {
        updatedPlacedTexts[pageName] = [
          ...(updatedPlacedTexts[pageName] || []),
          ...dialogues
        ];
        placedCount += dialogues.length;
      }
    });

    setPlacedTexts(updatedPlacedTexts);
    addToHistory(updatedPlacedTexts, drawings);

    onUpdateChapter(chapter.id, {
      placedTexts: updatedPlacedTexts
    });

    setShowImportToast(`Auto-pasted ${placedCount} dialogues onto pages!`);
    setTimeout(() => setShowImportToast(null), 3000);
  };

  const handleScriptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => { 
    const file = e.target.files?.[0]; 
    if (!file) return; 
    const text = await file.text(); 
    const { scriptLines: parsedLines } = parseScriptContent(text, { 
      defaultFontFamily,
      defaultFontSize,
      defaultTextColor,
      defaultBgColor,
      defaultFontWeight,
      defaultFontStyle,
      defaultTextAlign,
      defaultShape,
      defaultStrokeWidth,
      defaultPaddingX,
      defaultPaddingY,
      defaultLineHeight
    }); 
    const scriptLines = filterAndRenumberScriptLines(parsedLines);
    setScriptHistory([scriptLines]); 
    setScriptHistoryIndex(0); 
    setScriptLines(scriptLines); // Update local state immediately
    setCurrentScriptChapterId(file.name); // Update the header to show the new script's name/number
    setCurrentRawScriptText(text);
    
    onUpdateChapter(chapter.id, { 
      script: scriptLines, 
      scriptFileName: file.name,
      rawText: text
    }); 
    setCurrentScriptIndex(0); 

    if (hasValidApiKey() && scriptLines.length > 0) {
      enqueueChaptersForScriptScan(
        [
          {
            chapterId: chapter.id,
            chapterName: chapter.displayName || chapter.originalName || file.name,
            scriptLines,
            scriptFileName: file.name,
            rawText: text,
            onSuccess: (chapId, cleaned, removedCount) => {
              if (chapId !== chapter.id) return;
              setScriptLines(cleaned);
              setScriptHistory([cleaned]);
              setScriptHistoryIndex(0);
              setShowImportToast(
                removedCount > 0
                  ? `✨ AI Scan done! Removed ${removedCount} SFX/moan line(s).`
                  : `✨ AI Scan verified ${cleaned.length} dialogues!`
              );
              setTimeout(() => setShowImportToast(null), 3200);
            },
          },
        ],
        onUpdateChapter
      );
      setShowImportToast(`Imported ${scriptLines.length} dialogues! AI Scan started...`);
    } else {
      setShowImportToast(`Imported ${scriptLines.length} dialogues successfully!`);
    }
    setTimeout(() => setShowImportToast(null), 3000);
    if (fileInputRef.current) fileInputRef.current.value = ''; 
  };

  // Find occurrences across all imported scripts AND placed dialogues across all chapters
  const findOccurrencesCount = useMemo(() => {
    if (!findWord || !findWord.trim()) return 0;
    const searchTarget = findWord.trim();
    let count = 0;

    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let regex: RegExp;
    try {
      if (isMatchWholeWord) {
        regex = new RegExp(`\\b${escapeRegex(searchTarget)}\\b`, isCaseSensitive ? 'g' : 'gi');
      } else {
        regex = new RegExp(escapeRegex(searchTarget), isCaseSensitive ? 'g' : 'gi');
      }
    } catch {
      return 0;
    }

    // 1. Search across ALL chapters and ALL their imported scripts (availableScripts + script)
    const targetChapters = (chapters && chapters.length > 0) ? chapters : [chapter];
    targetChapters.forEach(ch => {
      const checkedScriptNames = new Set<string>();

      // Check availableScripts
      if (ch.availableScripts && ch.availableScripts.length > 0) {
        ch.availableScripts.forEach(s => {
          checkedScriptNames.add(s.name);
          if (Array.isArray(s.content)) {
            s.content.forEach(line => {
              if (line && line.text) {
                const matches = line.text.match(regex);
                if (matches) count += matches.length;
              }
            });
          }
        });
      }

      // Also check primary chapter.script if not already in availableScripts
      if (ch.script && Array.isArray(ch.script) && (!ch.scriptFileName || !checkedScriptNames.has(ch.scriptFileName))) {
        ch.script.forEach(line => {
          if (line && line.text) {
            const matches = line.text.match(regex);
            if (matches) count += matches.length;
          }
        });
      }

      // 2. Search in placed dialogues on pages (for current chapter, use active placedTexts state; for others use ch.placedTexts)
      const placedSource = ch.id === chapter.id ? placedTexts : ch.placedTexts;
      if (placedSource) {
        Object.values(placedSource).forEach(dialoguesList => {
          if (Array.isArray(dialoguesList)) {
            dialoguesList.forEach((item: PlacedDialogue) => {
              if (item && item.text) {
                const matches = item.text.match(regex);
                if (matches) count += matches.length;
              }
            });
          }
        });
      }
    });

    return count;
  }, [findWord, isCaseSensitive, isMatchWholeWord, chapters, chapter, placedTexts]);

  const handleGlobalFindAndReplace = () => {
    if (!findWord || !findWord.trim()) {
      setShowImportToast("Please enter a word to find");
      setTimeout(() => setShowImportToast(null), 2500);
      return;
    }

    const searchTarget = findWord.trim();
    const replacement = replaceWord;
    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    let regex: RegExp;
    try {
      if (isMatchWholeWord) {
        regex = new RegExp(`\\b${escapeRegex(searchTarget)}\\b`, isCaseSensitive ? 'g' : 'gi');
      } else {
        regex = new RegExp(escapeRegex(searchTarget), isCaseSensitive ? 'g' : 'gi');
      }
    } catch {
      setShowImportToast("Invalid search pattern");
      setTimeout(() => setShowImportToast(null), 2500);
      return;
    }

    let totalReplacedOccurrences = 0;
    let placedReplacedCount = 0;

    const targetChapters = (chapters && chapters.length > 0) ? chapters : [chapter];
    const updatedChaptersList: MangaChapter[] = [];

    targetChapters.forEach(ch => {
      let chapterModified = false;
      const updatedCh: MangaChapter = { ...ch };

      // 1. Replace in availableScripts
      if (updatedCh.availableScripts && updatedCh.availableScripts.length > 0) {
        const newAvailable = updatedCh.availableScripts.map(s => {
          let scriptModified = false;
          const newContent = (s.content || []).map(line => {
            if (line && line.text && regex.test(line.text)) {
              regex.lastIndex = 0;
              const matches = line.text.match(regex);
              if (matches) totalReplacedOccurrences += matches.length;
              regex.lastIndex = 0;
              const newText = line.text.replace(regex, replacement);
              scriptModified = true;
              return { ...line, text: newText };
            }
            return line;
          });

          let newRawText = s.rawText;
          if (s.rawText && regex.test(s.rawText)) {
            regex.lastIndex = 0;
            newRawText = s.rawText.replace(regex, replacement);
            scriptModified = true;
          }

          if (scriptModified) {
            chapterModified = true;
            return { ...s, content: newContent, rawText: newRawText };
          }
          return s;
        });

        if (chapterModified) {
          updatedCh.availableScripts = newAvailable;
        }
      }

      // 2. Replace in primary script
      if (updatedCh.script && Array.isArray(updatedCh.script)) {
        let primScriptModified = false;
        const newScript = updatedCh.script.map(line => {
          if (line && line.text && regex.test(line.text)) {
            regex.lastIndex = 0;
            if (!updatedCh.availableScripts || updatedCh.availableScripts.length === 0) {
              const matches = line.text.match(regex);
              if (matches) totalReplacedOccurrences += matches.length;
            }
            regex.lastIndex = 0;
            const newText = line.text.replace(regex, replacement);
            primScriptModified = true;
            return { ...line, text: newText };
          }
          return line;
        });

        let newRawText = updatedCh.rawText;
        if (updatedCh.rawText && regex.test(updatedCh.rawText)) {
          regex.lastIndex = 0;
          newRawText = updatedCh.rawText.replace(regex, replacement);
          primScriptModified = true;
        }

        if (primScriptModified) {
          chapterModified = true;
          updatedCh.script = newScript;
          updatedCh.rawText = newRawText;
        }
      }

      // 3. Replace in placed dialogues on pages (paste hue dialogues)
      const placedSource: Record<string, PlacedDialogue[]> = ch.id === chapter.id ? placedTexts : (updatedCh.placedTexts || {});
      if (placedSource && Object.keys(placedSource).length > 0) {
        let placedModified = false;
        const newPlaced: Record<string, PlacedDialogue[]> = {};
        Object.entries(placedSource).forEach(([pageName, list]) => {
          if (Array.isArray(list)) {
            newPlaced[pageName] = list.map((item: PlacedDialogue) => {
              if (item && item.text && regex.test(item.text)) {
                regex.lastIndex = 0;
                const matches = item.text.match(regex);
                if (matches) {
                  totalReplacedOccurrences += matches.length;
                  placedReplacedCount += matches.length;
                }
                regex.lastIndex = 0;
                const newText = item.text.replace(regex, replacement);
                placedModified = true;
                return { ...item, text: newText };
              }
              return item;
            });
          }
        });

        if (placedModified) {
          chapterModified = true;
          updatedCh.placedTexts = newPlaced;
        }
      }

      if (chapterModified) {
        onUpdateChapter(ch.id, updatedCh);
      }
      updatedChaptersList.push(updatedCh);
    });

    // Update active current Reader states if current chapter was modified
    const currentUpdated = updatedChaptersList.find(c => c.id === chapter.id);
    if (currentUpdated) {
      if (currentUpdated.script) {
        setScriptLines(currentUpdated.script);
        setScriptHistory([currentUpdated.script]);
        setScriptHistoryIndex(0);
      }
      if (currentUpdated.rawText) {
        setCurrentRawScriptText(currentUpdated.rawText);
      }
      if (currentUpdated.placedTexts) {
        setPlacedTexts(currentUpdated.placedTexts);
        placedTextsRef.current = currentUpdated.placedTexts;
        addToHistory(currentUpdated.placedTexts, drawingsRef.current);
      }
    }

    // Persist full chapters list to local storage
    saveChapters(updatedChaptersList);

    setShowImportToast(`Replaced ${totalReplacedOccurrences} occurrence(s) (including ${placedReplacedCount} placed dialogue${placedReplacedCount === 1 ? '' : 's'})!`);
    setTimeout(() => setShowImportToast(null), 3500);
    setShowFindReplaceModal(false);
  };

  const handleCustomFontUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const fontName = await saveFont(file);
      setAvailableFonts(prev => dedupeFontNames([fontName, ...prev]));
      setDefaultFontFamily(fontName);
      if (selectedTextId && selectedPageName) {
        const currentText = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
        if (currentText && currentText.text) {
          const smartWrap = calculateSmartDialogueWrap(currentText.text, {
            fontSize: currentText.fontSize,
            fontFamily: fontName,
            fontWeight: currentText.fontWeight,
            fontStyle: currentText.fontStyle,
            lineHeight: currentText.lineHeight,
            targetLines: 'auto'
          });
          handleUpdateText(selectedPageName, selectedTextId, { fontFamily: fontName, width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true);
        } else {
          handleUpdateText(selectedPageName, selectedTextId, { fontFamily: fontName }, true);
        }
      }
      setShowImportToast(`Font "${fontName}" loaded successfully!`);
      setTimeout(() => setShowImportToast(null), 3000);
    } catch (err) {
      console.error(err);
      setShowImportToast("Failed to load font file.");
      setTimeout(() => setShowImportToast(null), 3000);
    }
  };

  const handleWebFontUrlChange = (val: string) => {
    setWebFontUrl(val);
    setWebFontError(null);
    const parsed = parseFontLinkInput(val);
    if (parsed.familyName && (!webFontName || webFontName === 'Custom Web Font')) {
      setWebFontName(parsed.familyName);
    }
  };

  const handleAddWebFont = async () => {
    if (!webFontUrl.trim()) {
      setWebFontError("Please enter a font web link or URL.");
      return;
    }
    setIsWebFontSubmitting(true);
    setWebFontError(null);
    try {
      const addedName = await saveWebFont(webFontName, webFontUrl);
      setAvailableFonts(prev => dedupeFontNames([addedName, ...prev]));
      setDefaultFontFamily(addedName);
      if (selectedTextId && selectedPageName) {
        const currentText = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
        if (currentText && currentText.text) {
          const smartWrap = calculateSmartDialogueWrap(currentText.text, {
            fontSize: currentText.fontSize,
            fontFamily: addedName,
            fontWeight: currentText.fontWeight,
            fontStyle: currentText.fontStyle,
            lineHeight: currentText.lineHeight,
            targetLines: 'auto'
          });
          handleUpdateText(selectedPageName, selectedTextId, { fontFamily: addedName, width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true);
        } else {
          handleUpdateText(selectedPageName, selectedTextId, { fontFamily: addedName }, true);
        }
      }
      setShowWebFontModal(false);
      setWebFontUrl('');
      setWebFontName('');
      setShowImportToast(`Font "${addedName}" added and saved successfully!`);
      setTimeout(() => setShowImportToast(null), 3000);
    } catch (err: any) {
      console.error(err);
      setWebFontError(err?.message || "Failed to load web font. Please check the URL.");
    } finally {
      setIsWebFontSubmitting(false);
    }
  };

  const handleFontSelect = (fontName: string) => {
    setDefaultFontFamily(fontName);
    const activePage = selectedPageName;
    const activeId = selectedTextId;
    if (activeId && activePage) {
      const currentText = placedTexts[activePage]?.find(t => t.id === activeId);
      if (currentText && currentText.text) {
        const smartWrap = calculateSmartDialogueWrap(currentText.text, {
          fontSize: currentText.fontSize,
          fontFamily: fontName,
          fontWeight: currentText.fontWeight,
          fontStyle: currentText.fontStyle,
          lineHeight: currentText.lineHeight,
          targetLines: 'auto'
        });
        handleUpdateText(activePage, activeId, { fontFamily: fontName, width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true);
      } else {
        handleUpdateText(activePage, activeId, { fontFamily: fontName }, true);
      }
    }
    setShowFontList(false);

    // Ensure the chosen font is loaded AND permanently cached in IndexedDB for offline use
    ensureFontLoaded(fontName, { cacheOffline: true }).then((loaded) => {
      if (!loaded) return;
      clearWordWidthCache();
      if (activeId && activePage) {
        const latestText = placedTexts[activePage]?.find(t => t.id === activeId);
        if (latestText && latestText.text) {
          const updatedWrap = calculateSmartDialogueWrap(latestText.text, {
            fontSize: latestText.fontSize,
            fontFamily: fontName,
            fontWeight: latestText.fontWeight,
            fontStyle: latestText.fontStyle,
            lineHeight: latestText.lineHeight,
            targetLines: 'auto'
          });
          handleUpdateText(activePage, activeId, { fontFamily: fontName, width: updatedWrap.width, lineWrap: updatedWrap.lineWrap }, false);
        }
      }
    });
  };
  
  const handleCycleFont = (dir: 1 | -1) => {
    const sorted = getSortedFonts();
    const currFont = (selectedTextId && selectedPageName) ? (placedTexts[selectedPageName]?.find(t => t.id === selectedTextId)?.fontFamily || defaultFontFamily) : defaultFontFamily;
    const idx = sorted.indexOf(currFont);
    const newIdx = (idx + dir + sorted.length) % sorted.length;
    handleFontSelect(sorted[newIdx]);
  };

  const handleToggleFavorite = (e: React.MouseEvent, font: string) => { e.stopPropagation(); const newFavs = toggleFavoriteFont(font); setFavoriteFonts(newFavs); };
  
  useEffect(() => {
    if (!showFontList) {
      setFontSearchQuery("");
    }
  }, [showFontList]);

  const sortedFontsList = useMemo(() => {
    const imported = availableFonts.filter(f => !isPredefinedFont(f));
    const system = availableFonts.filter(f => isPredefinedFont(f));
    
    const sortFontsWithRules = (fonts: string[]) => {
      return [...fonts].sort((a, b) => {
        const cleanA = a.trim();
        const cleanB = b.trim();
        const firstA = cleanA.charAt(0);
        const firstB = cleanB.charAt(0);
        const isAlphaA = /[a-zA-Z]/.test(firstA);
        const isAlphaB = /[a-zA-Z]/.test(firstB);
        if (isAlphaA && !isAlphaB) return -1;
        if (!isAlphaA && isAlphaB) return 1;
        return cleanA.localeCompare(cleanB, undefined, { sensitivity: 'base' });
      });
    };
    
    return [...sortFontsWithRules(imported), ...sortFontsWithRules(system)];
  }, [availableFonts]);

  const filteredSortedFontsList = useMemo(() => {
    if (!fontSearchQuery.trim()) return sortedFontsList;
    const query = fontSearchQuery.toLowerCase().trim();
    return sortedFontsList.filter(f => f.toLowerCase().includes(query));
  }, [sortedFontsList, fontSearchQuery]);

  const filteredImportedFonts = useMemo(() => {
    return filteredSortedFontsList.filter(f => !isPredefinedFont(f));
  }, [filteredSortedFontsList]);

  const filteredSystemFonts = useMemo(() => {
    return filteredSortedFontsList.filter(f => isPredefinedFont(f));
  }, [filteredSortedFontsList]);

  // Lazy-load online catalog font previews ONLY for rows currently visible in the Font List modal
  useEffect(() => {
    if (!showFontList || !fontListRef.current) return;
    const container = fontListRef.current;
    const rows = container.querySelectorAll<HTMLElement>('[data-catalog-font]');
    if (rows.length === 0) return;

    if (typeof IntersectionObserver === 'undefined') {
      rows.forEach((el, idx) => {
        if (idx < 25) {
          const name = el.getAttribute('data-catalog-font');
          if (name) preloadCatalogFontPreview(name);
        }
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const fontName = entry.target.getAttribute('data-catalog-font');
          if (fontName) {
            preloadCatalogFontPreview(fontName);
          }
          observer.unobserve(entry.target);
        }
      },
      {
        root: container,
        rootMargin: '180px 0px',
        threshold: 0.01,
      }
    );

    rows.forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [showFontList, filteredSystemFonts]);

  const getSortedFonts = () => sortedFontsList;
  const getFilteredSortedFonts = () => filteredSortedFontsList;
  const calculateWidthForLines = (text: string, lines: number, fSize: number) => {
      return calculateSmartDialogueWrap(text, {
          fontSize: fSize,
          fontFamily: defaultFontFamily,
          fontWeight: defaultFontWeight,
          fontStyle: defaultFontStyle,
          lineHeight: defaultLineHeight,
          targetLines: lines
      }).width;
  };

  const handleDeleteText = (id: string, pageName: string) => {
      const updatedTexts = { ...placedTexts, [pageName]: (placedTexts[pageName] || []).filter(t => t.id !== id) };
      setPlacedTexts(updatedTexts);
      addToHistory(updatedTexts, drawings);
      if (selectedTextId === id) {
          setSelectedTextId(null);
          setSelectedPageName(null);
      }
  };

  const getDrawingOverlayHit = (
    pageName: string,
    xPct: number,
    yPct: number
  ): { hit: boolean; color?: string } => {
    const pageDrawings = drawingsRef.current[pageName];
    if (!pageDrawings || pageDrawings.length === 0) return { hit: false };

    const pointInPoly = (px: number, py: number, pts: { x: number; y: number }[]) => {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x, yi = pts[i].y;
        const xj = pts[j].x, yj = pts[j].y;
        const intersect =
          yi > py !== yj > py &&
          px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-6) + xi;
        if (intersect) inside = !inside;
      }
      return inside;
    };

    const distToSegSq = (
      px: number,
      py: number,
      ax: number,
      ay: number,
      bx: number,
      by: number
    ) => {
      const abx = bx - ax;
      const aby = by - ay;
      const lenSq = abx * abx + aby * aby;
      if (lenSq <= 1e-6) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
      const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
      const cx = ax + t * abx;
      const cy = ay + t * aby;
      return (px - cx) * (px - cx) + (py - cy) * (py - cy);
    };

    const normalizeStrokeHex = (c?: string): string | undefined => {
      if (!c) return undefined;
      if (c === 'white' || c === 'transparent') return '#ffffff';
      if (c === 'black') return '#000000';
      return c;
    };

    // Walk topmost-first so eraser strokes accurately reveal bare page underneath
    for (let i = pageDrawings.length - 1; i >= 0; i--) {
      const stroke = pageDrawings[i];
      if (!stroke) continue;

      if (stroke.isImagePatch && stroke.rect) {
        const r = stroke.rect;
        const pad = 0.35;
        if (
          xPct >= r.x - pad &&
          xPct <= r.x + r.w + pad &&
          yPct >= r.y - pad &&
          yPct <= r.y + r.h + pad
        ) {
          return { hit: true, color: normalizeStrokeHex(stroke.color) };
        }
        continue;
      }

      if (stroke.isRect && stroke.rect) {
        const r = stroke.rect;
        const minX = Math.min(r.x, r.x + r.w);
        const maxX = Math.max(r.x, r.x + r.w);
        const minY = Math.min(r.y, r.y + r.h);
        const maxY = Math.max(r.y, r.y + r.h);
        if (xPct >= minX && xPct <= maxX && yPct >= minY && yPct <= maxY) {
          if (stroke.isEraser) return { hit: false };
          return { hit: true, color: normalizeStrokeHex(stroke.color) };
        }
        continue;
      }

      if (stroke.isLasso && stroke.points && stroke.points.length >= 3) {
        if (pointInPoly(xPct, yPct, stroke.points)) {
          if (stroke.isEraser) return { hit: false };
          return { hit: true, color: normalizeStrokeHex(stroke.color) };
        }
        continue;
      }

      if (stroke.points && stroke.points.length >= 1) {
        const tol = Math.max(0.9, (stroke.size || 10) * 0.14);
        const tolSq = tol * tol;
        if (stroke.points.length === 1) {
          const dx = xPct - stroke.points[0].x;
          const dy = yPct - stroke.points[0].y;
          if (dx * dx + dy * dy <= tolSq) {
            if (stroke.isEraser) return { hit: false };
            return { hit: true, color: normalizeStrokeHex(stroke.color) };
          }
        } else {
          for (let j = 1; j < stroke.points.length; j++) {
            const a = stroke.points[j - 1];
            const b = stroke.points[j];
            if (distToSegSq(xPct, yPct, a.x, a.y, b.x, b.y) <= tolSq) {
              if (stroke.isEraser) return { hit: false };
              return { hit: true, color: normalizeStrokeHex(stroke.color) };
            }
          }
        }
      }
    }

    return { hit: false };
  };

  const samplePageColorFast = (pageName: string, xPct: number, yPct: number): { bgColor: BackgroundColor; textColor: string; isFromOverlay: boolean } | null => {
    try {
      const getBrightness = (red: number, green: number, blue: number) => (red * 299 + green * 587 + blue * 114) / 1000;
      const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
      const parseColorToRgb = (col: string): [number, number, number] | null => {
        const c = col.trim().toLowerCase();
        if (c === 'white' || c === 'transparent') return [255, 255, 255];
        if (c === 'black') return [0, 0, 0];
        if (c.startsWith('#')) {
          const h = c.slice(1);
          if (h.length === 3) {
            return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
          }
          if (h.length >= 6) {
            return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
          }
        }
        const m = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
        return null;
      };

      // 1. Sample committed drawing/lasso/brush/clean overlay canvas FIRST (always full opacity in canvas buffer, even when Eye button lowers CSS opacity)
      const overlayCanvas = canvasRefs.current[pageName];
      if (overlayCanvas && overlayCanvas.width > 0 && overlayCanvas.height > 0) {
        const oCtx = overlayCanvas.getContext('2d', { willReadFrequently: true });
        if (oCtx) {
          const ow = overlayCanvas.width;
          const oh = overlayCanvas.height;
          const ox = Math.max(0, Math.min(ow - 1, Math.floor((xPct / 100) * ow)));
          const oy = Math.max(0, Math.min(oh - 1, Math.floor((yPct / 100) * oh)));
          const sx = Math.max(0, ox - 2);
          const sy = Math.max(0, oy - 2);
          const sw = Math.min(5, ow - sx);
          const sh = Math.min(5, oh - sy);
          const oData = oCtx.getImageData(sx, sy, sw, sh).data;

          let strongR = 0, strongG = 0, strongB = 0, strongW = 0, strongCount = 0;
          let softR = 0, softG = 0, softB = 0, softW = 0, softCount = 0;
          let centerAlpha = 0;

          for (let py = 0; py < sh; py++) {
            for (let px = 0; px < sw; px++) {
              const idx = (py * sw + px) * 4;
              const a = oData[idx + 3];
              if (sx + px === ox && sy + py === oy) {
                centerAlpha = a;
              }
              if (a >= 120) {
                strongR += oData[idx] * a;
                strongG += oData[idx + 1] * a;
                strongB += oData[idx + 2] * a;
                strongW += a;
                strongCount++;
              } else if (a >= 30) {
                softR += oData[idx] * a;
                softG += oData[idx + 1] * a;
                softB += oData[idx + 2] * a;
                softW += a;
                softCount++;
              }
            }
          }

          if (centerAlpha >= 30 || strongCount >= 2 || softCount >= 4) {
            const useStrong = strongW > 0;
            const totalW = useStrong ? strongW : softW;
            if (totalW > 0 && (useStrong || softCount > 0)) {
              const avgR = Math.round((useStrong ? strongR : softR) / totalW);
              const avgG = Math.round((useStrong ? strongG : softG) / totalW);
              const avgB = Math.round((useStrong ? strongB : softB) / totalW);
              const isDark = getBrightness(avgR, avgG, avgB) < 128;
              return {
                bgColor: `#${toHex(avgR)}${toHex(avgG)}${toHex(avgB)}`,
                textColor: isDark ? '#ffffff' : '#000000',
                isFromOverlay: true,
              };
            }
          }
        }
      }

      // 1b. Geometry hit-test fallback (catches transparent gaps inside auto-clean letter patches & works even while Eye button is ON or canvas is still decoding)
      const overlayHit = getDrawingOverlayHit(pageName, xPct, yPct);
      if (overlayHit.hit) {
        const rgb = overlayHit.color ? parseColorToRgb(overlayHit.color) : null;
        const avgR = rgb ? rgb[0] : 255;
        const avgG = rgb ? rgb[1] : 255;
        const avgB = rgb ? rgb[2] : 255;
        const isDark = getBrightness(avgR, avgG, avgB) < 128;
        return {
          bgColor: `#${toHex(avgR)}${toHex(avgG)}${toHex(avgB)}`,
          textColor: isDark ? '#ffffff' : '#000000',
          isFromOverlay: true,
        };
      }

      // 2. Fallback to underlying comic page image only when click is outside drawings/lasso/clean patches
      const pageEl = pageRefs.current[pageName];
      if (!pageEl) return null;
      const img = pageEl.querySelector('img') as HTMLImageElement | null;
      if (!img || !img.naturalWidth || !img.naturalHeight) return null;

      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(img, 0, 0);

      let startX = Math.floor((xPct / 100) * w);
      let startY = Math.floor((yPct / 100) * h);

      startX = Math.max(0, Math.min(w - 1, startX));
      startY = Math.max(0, Math.min(h - 1, startY));

      let sumR = 0, sumG = 0, sumB = 0, sampleCount = 0;
      const sampleData = ctx.getImageData(Math.max(0, startX - 1), Math.max(0, startY - 1), Math.min(3, w - startX), Math.min(3, h - startY)).data;
      for (let i = 0; i < sampleData.length; i += 4) {
        sumR += sampleData[i];
        sumG += sampleData[i + 1];
        sumB += sampleData[i + 2];
        sampleCount++;
      }

      if (sampleCount === 0) return null;

      let avgR = Math.round(sumR / sampleCount);
      let avgG = Math.round(sumG / sampleCount);
      let avgB = Math.round(sumB / sampleCount);

      if (getBrightness(avgR, avgG, avgB) < 90) {
        let found = false;
        for (let radius = 2; radius <= 20; radius += 3) {
          for (let dx = -radius; dx <= radius; dx += radius) {
            for (let dy = -radius; dy <= radius; dy += radius) {
              const tx = Math.max(0, Math.min(w - 1, startX + dx));
              const ty = Math.max(0, Math.min(h - 1, startY + dy));
              const pData = ctx.getImageData(tx, ty, 1, 1).data;
              if (getBrightness(pData[0], pData[1], pData[2]) >= 90) {
                avgR = pData[0];
                avgG = pData[1];
                avgB = pData[2];
                found = true;
                break;
              }
            }
            if (found) break;
          }
          if (found) break;
        }
      }

      const brightness = getBrightness(avgR, avgG, avgB);
      const isDark = brightness < 128;
      const hexBg = `#${toHex(avgR)}${toHex(avgG)}${toHex(avgB)}`;
      const autoText = isDark ? '#ffffff' : '#000000';

      return { bgColor: hexBg, textColor: autoText, isFromOverlay: false };
    } catch {
      return null;
    }
  };

  const jumpToMarker = (marker: BubbleSelection) => {
      const container = containerRef.current;
      const content = contentRef.current;
      if (!container || !content) return;

      const currentScale = viewStateRef.current.scale || scale || 1;
      const currentTx = viewStateRef.current.translate.x;
      const currentTy = viewStateRef.current.translate.y;
      const currentRot = viewStateRef.current.rotation || 0;

      if (mode === 'manga') {
          const targetIdx = allPages.indexOf(marker.pageName);
          if (targetIdx !== -1 && targetIdx !== currentPageIndex) {
              setCurrentPageIndex(targetIdx);
          }
          setTimeout(() => {
              const pageEl = pageRefs.current[marker.pageName];
              const cont = containerRef.current;
              const cnt = contentRef.current;
              if (!pageEl || !cont || !cnt) return;

              const containerRect = cont.getBoundingClientRect();
              const pageRect = pageEl.getBoundingClientRect();

              const targetScreenX = pageRect.left + (marker.x / 100) * pageRect.width;
              const targetScreenY = pageRect.top + (marker.y / 100) * pageRect.height;

              const centerScreenX = containerRect.left + containerRect.width / 2;
              const centerScreenY = containerRect.top + containerRect.height / 2;

              const s = viewStateRef.current.scale || 1;
              if (Math.abs(s - 1) > 0.01 || Math.abs(viewStateRef.current.translate.x) > 1 || Math.abs(viewStateRef.current.translate.y) > 1) {
                  const newTx = viewStateRef.current.translate.x + (centerScreenX - targetScreenX);
                  const newTy = viewStateRef.current.translate.y + (centerScreenY - targetScreenY);
                  viewStateRef.current = { scale: s, translate: { x: newTx, y: newTy }, rotation: currentRot };
                  setTranslate({ x: newTx, y: newTy });
                  cnt.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
                  cnt.style.transform = `translate3d(${newTx}px, ${newTy}px, 0px) scale(${s}) rotate(${currentRot}deg)`;
                  setTimeout(() => {
                      if (contentRef.current) contentRef.current.style.transition = 'none';
                  }, 300);
              }
          }, 50);
          return;
      }

      // Webtoon mode: preserve exact zoom scale & horizontal pan if zoomed, or smooth scroll if scale === 1
      const pageEl = pageRefs.current[marker.pageName];
      if (!pageEl) return;

      const containerRect = container.getBoundingClientRect();
      const pageRect = pageEl.getBoundingClientRect();

      const targetScreenY = pageRect.top + (marker.y / 100) * pageRect.height;
      const desiredScreenY = containerRect.top + containerRect.height * 0.42;
      const deltaScreenY = targetScreenY - desiredScreenY;

      const isZoomedOrTranslated = Math.abs(currentScale - 1) > 0.01 || Math.abs(currentTy) > 1 || Math.abs(currentTx) > 1;

      if (isZoomedOrTranslated) {
          let newTx = currentTx;
          if (currentScale > 1.05) {
              const targetScreenX = pageRect.left + (marker.x / 100) * pageRect.width;
              const desiredScreenX = containerRect.left + containerRect.width / 2;
              newTx = currentTx - (targetScreenX - desiredScreenX);
          }
          const newTy = currentTy - deltaScreenY;
          viewStateRef.current = { scale: currentScale, translate: { x: newTx, y: newTy }, rotation: currentRot };
          setTranslate({ x: newTx, y: newTy });
          content.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
          content.style.transform = `translate3d(${newTx}px, ${newTy}px, 0px) scale(${currentScale}) rotate(${currentRot}deg)`;
          setTimeout(() => {
              if (contentRef.current) contentRef.current.style.transition = 'none';
          }, 300);
      } else {
          container.scrollBy({
              top: deltaScreenY,
              behavior: 'smooth'
          });
      }
  };

  const handleRemoveAndRenumberMarker = React.useCallback((pageName: string, markerId: string) => {
      if (clickTimeoutRef.current) {
          clearTimeout(clickTimeoutRef.current);
          clickTimeoutRef.current = null;
      }

      const currentMap = bubbleSelectionsRef.current || {};
      const allMarkers: BubbleSelection[] = [];
      Object.values(currentMap).forEach(arr => {
          if (Array.isArray(arr)) {
              arr.forEach(m => {
                  if (m.id !== markerId) {
                      allMarkers.push({ ...m });
                  }
              });
          }
      });

      // Renumber sequentially 1, 2, 3...
      allMarkers.sort((a, b) => a.number - b.number);
      allMarkers.forEach((m, idx) => {
          m.number = idx + 1;
      });

      const updatedMap: Record<string, BubbleSelection[]> = {};
      allMarkers.forEach(m => {
          if (!updatedMap[m.pageName]) updatedMap[m.pageName] = [];
          updatedMap[m.pageName].push(m);
      });

      bubbleSelectionsRef.current = updatedMap;
      setBubbleSelections(updatedMap);
      addToHistory(placedTextsRef.current, drawingsRef.current, updatedMap);
  }, [addToHistory]);

  const handleUpdateMarkerRect = React.useCallback((
      pageName: string,
      markerId: string,
      nextRect: { x: number; y: number; w: number; h: number }
  ) => {
      const currentMap = bubbleSelectionsRef.current || {};
      const pageList = currentMap[pageName];
      if (!Array.isArray(pageList) || pageList.length === 0) return;

      const updatedList = pageList.map((m) =>
          m.id === markerId
              ? {
                    ...m,
                    x: Number((nextRect.x + nextRect.w / 2).toFixed(3)),
                    y: Number((nextRect.y + nextRect.h / 2).toFixed(3)),
                    width: Number(nextRect.w.toFixed(3)),
                    height: Number(nextRect.h.toFixed(3)),
                    cropRect: { ...nextRect },
                }
              : m
      );

      const updatedMap: Record<string, BubbleSelection[]> = {
          ...currentMap,
          [pageName]: updatedList,
      };
      bubbleSelectionsRef.current = updatedMap;
      setBubbleSelections(updatedMap);
      addToHistory(placedTextsRef.current, drawingsRef.current, updatedMap);
  }, [addToHistory]);

  const handleMoveMarker = React.useCallback((
      pageName: string,
      markerId: string,
      nextX: number,
      nextY: number,
      nextRect?: { x: number; y: number; w: number; h: number }
  ) => {
      const currentMap = bubbleSelectionsRef.current || {};
      const pageList = currentMap[pageName];
      if (!Array.isArray(pageList) || pageList.length === 0) return;

      const updatedList = pageList.map((m) =>
          m.id === markerId
              ? {
                    ...m,
                    x: Number(Math.max(0, Math.min(100, nextX)).toFixed(3)),
                    y: Number(Math.max(0, Math.min(100, nextY)).toFixed(3)),
                    ...(nextRect ? { cropRect: { ...nextRect } } : {}),
                }
              : m
      );

      const updatedMap: Record<string, BubbleSelection[]> = {
          ...currentMap,
          [pageName]: updatedList,
      };
      bubbleSelectionsRef.current = updatedMap;
      setBubbleSelections(updatedMap);
      addToHistory(placedTextsRef.current, drawingsRef.current, updatedMap);
  }, [addToHistory]);

  const handleClearAllMarkers = () => {
      const emptyMap: Record<string, BubbleSelection[]> = {};
      bubbleSelectionsRef.current = emptyMap;
      setBubbleSelections(emptyMap);
      addToHistory(placedTextsRef.current, drawingsRef.current, emptyMap);
      setShowClearMarkersConfirm(false);
      setShowImportToast("All circle markers cleared");
      setTimeout(() => setShowImportToast(null), 2000);
  };

  const handleAutoCircleMark = async (scope: 'current' | 'all') => {
      if (isAutoMarking) return;
      setShowClearMarkersConfirm(false);

      const targetPages = scope === 'current'
          ? (allPages[currentPageIndex] ? [allPages[currentPageIndex]] : allPages.slice(0, 1))
          : allPages;

      if (targetPages.length === 0) return;

      cancelAutoMarkRef.current = false;
      const runId = ++autoMarkRunIdRef.current;
      const isCancelled = () => cancelAutoMarkRef.current || autoMarkRunIdRef.current !== runId;
      setIsAutoMarking(true);

      try {
          const baseMap: Record<string, BubbleSelection[]> = scope === 'all'
              ? {}
              : { ...(bubbleSelectionsRef.current || {}) };

          if (scope === 'current' && targetPages[0]) {
              baseMap[targetPages[0]] = [];
          }

          type ScannedMarkerMeta = {
              isInsideBubble?: boolean;
              lineBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
              origFontSizePct?: number;
              origLineCount?: number;
              edgeCut?: 'top' | 'bottom';
              seamMate?: {
                  pageName: string;
                  x: number;
                  y: number;
                  width: number;
                  height: number;
                  isInsideBubble?: boolean;
                  lineBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
              };
          };

          const scannedEntries: Array<{ pageName: string; marker: BubbleSelection; ocrText: string }> = [];
          const scannedMetaByMarkerId = new Map<string, ScannedMarkerMeta>();

          for (let i = 0; i < targetPages.length; i++) {
              if (isCancelled()) break;

              const pageName = targetPages[i];
              const imgSrc = images[pageName];
              if (!imgSrc) continue;

              setAutoMarkProgress({
                  currentPage: i + 1,
                  totalPages: targetPages.length,
                  pageName,
                  pageProgress: 0,
                  statusText: i === 0 ? `Loading OCR models (Page ${i + 1}/${targetPages.length})...` : `Scanning Page ${i + 1} of ${targetPages.length}...`
              });

              const detectedBoxes = await detectDialoguesOnPageWithTesseract(
                  imgSrc,
                  pageName,
                  mode,
                  (pct) => {
                      if (isCancelled()) return;
                      setAutoMarkProgress({
                          currentPage: i + 1,
                          totalPages: targetPages.length,
                          pageName,
                          pageProgress: pct,
                          statusText: `Scanning Page ${i + 1} / ${targetPages.length} (${pct}%)`
                      });
                  },
                  isCancelled
              );

              if (isCancelled()) break;

              const existingTextsOnPage = placedTextsRef.current[pageName] || [];
              const pageSelections: BubbleSelection[] = [];

              for (const box of detectedBoxes) {
                  // Skip if a placed dialogue already overlaps this detected spot
                  const alreadyCovered = existingTextsOnPage.some(t =>
                      Math.hypot(t.x - box.x, t.y - box.y) < 4.5
                  );
                  if (alreadyCovered) continue;

                  // Compute tight text-hugging cropRect from detected OCR lineBoxes (fits text cleanly, NOT the whole bubble!)
                  const tightCropRect = (() => {
                      const lbs = Array.isArray(box.lineBoxes) ? box.lineBoxes.filter((lb) => lb && lb.width > 0.2 && lb.height > 0.1) : [];
                      if (lbs.length > 0) {
                          let minX = 100;
                          let minY = 100;
                          let maxX = 0;
                          let maxY = 0;
                          for (const lb of lbs) {
                              const x0 = lb.x - lb.width / 2;
                              const x1 = lb.x + lb.width / 2;
                              const y0 = lb.y - lb.height / 2;
                              const y1 = lb.y + lb.height / 2;
                              if (x0 < minX) minX = x0;
                              if (x1 > maxX) maxX = x1;
                              if (y0 < minY) minY = y0;
                              if (y1 > maxY) maxY = y1;
                          }
                          const rawW = Math.max(1.5, maxX - minX);
                          const rawH = Math.max(0.5, maxY - minY);
                          const padX = Math.max(0.9, Math.min(3.0, rawW * 0.14));
                          const padY = Math.max(0.22, Math.min(1.8, rawH * 0.18));
                          const x = Math.max(0, minX - padX);
                          const y = Math.max(0, minY - padY);
                          const w = Math.min(100 - x, rawW + padX * 2);
                          const h = Math.min(100 - y, rawH + padY * 2);
                          return {
                              x: Number(x.toFixed(3)),
                              y: Number(y.toFixed(3)),
                              w: Number(w.toFixed(3)),
                              h: Number(h.toFixed(3)),
                          };
                      }
                      const rawW = Math.max(4, box.width * 0.92);
                      const rawH = Math.max(0.8, box.height * 0.92);
                      const x = Math.max(0, Math.min(100 - rawW, box.x - rawW / 2));
                      const y = Math.max(0, Math.min(100 - rawH, box.y - rawH / 2));
                      return {
                          x: Number(x.toFixed(3)),
                          y: Number(y.toFixed(3)),
                          w: Number(rawW.toFixed(3)),
                          h: Number(rawH.toFixed(3)),
                      };
                  })();

                  const marker: BubbleSelection = {
                      id: `auto_marker_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                      number: 0, // Assigned below (script position via AI match, or sequential fallback)
                      x: tightCropRect.x + tightCropRect.w / 2,
                      y: tightCropRect.y + tightCropRect.h / 2,
                      width: tightCropRect.w,
                      height: tightCropRect.h,
                      pageName,
                      cropRect: tightCropRect,
                  };
                  scannedMetaByMarkerId.set(marker.id, {
                      isInsideBubble: box.isInsideBubble,
                      lineBoxes: box.lineBoxes,
                      origFontSizePct: box.origFontSizePct,
                      origLineCount: box.origLineCount,
                      edgeCut: box.edgeCut,
                  });
                  pageSelections.push(marker);
                  scannedEntries.push({
                      pageName,
                      marker,
                      ocrText: (box.text || '').trim()
                  });
              }

              baseMap[pageName] = pageSelections;
          }

          if (isCancelled()) return;

          // Merge half-cut split bubbles straddling consecutive pages (bottom of Page N + top of Page N+1)
          if (targetPages.length > 1) {
              const removedSeamIds = new Set<string>();
              for (let i = 0; i < targetPages.length - 1; i++) {
                  const pBot = targetPages[i];
                  const pTop = targetPages[i + 1];
                  const botEntries = scannedEntries.filter(
                      (e) =>
                          e.pageName === pBot &&
                          !removedSeamIds.has(e.marker.id) &&
                          (scannedMetaByMarkerId.get(e.marker.id)?.edgeCut === 'bottom' ||
                              e.marker.y + e.marker.height / 2 >= 96)
                  );
                  const topEntries = scannedEntries.filter(
                      (e) =>
                          e.pageName === pTop &&
                          !removedSeamIds.has(e.marker.id) &&
                          (scannedMetaByMarkerId.get(e.marker.id)?.edgeCut === 'top' ||
                              e.marker.y - e.marker.height / 2 <= 4)
                  );
                  for (const bEnt of botEntries) {
                      if (removedSeamIds.has(bEnt.marker.id)) continue;
                      const matchTop = topEntries.find((tEnt) => {
                          if (removedSeamIds.has(tEnt.marker.id)) return false;
                          const dx = Math.abs(bEnt.marker.x - tEnt.marker.x);
                          const maxOverlapDist = Math.max(18, (bEnt.marker.width + tEnt.marker.width) * 0.48);
                          return dx <= maxOverlapDist;
                      });
                      if (!matchTop) continue;

                      const bArea = bEnt.marker.width * bEnt.marker.height;
                      const tArea = matchTop.marker.width * matchTop.marker.height;
                      const primary = bArea >= tArea ? bEnt : matchTop;
                      const secondary = bArea >= tArea ? matchTop : bEnt;
                      const primaryMeta = scannedMetaByMarkerId.get(primary.marker.id) || {};
                      const secondaryMeta = scannedMetaByMarkerId.get(secondary.marker.id) || {};

                      // Keep combined OCR text in reading order (bottom of Page N then top of Page N+1)
                      primary.ocrText = [bEnt.ocrText, matchTop.ocrText].filter(Boolean).join(' ').trim();
                      primaryMeta.seamMate = {
                          pageName: secondary.pageName,
                          x: secondary.marker.x,
                          y: secondary.marker.y,
                          width: secondary.marker.width,
                          height: secondary.marker.height,
                          isInsideBubble: secondaryMeta.isInsideBubble,
                          lineBoxes: secondaryMeta.lineBoxes,
                      };
                      scannedMetaByMarkerId.set(primary.marker.id, primaryMeta);
                      removedSeamIds.add(secondary.marker.id);
                  }
              }
              if (removedSeamIds.size > 0) {
                  for (let idx = scannedEntries.length - 1; idx >= 0; idx--) {
                      if (removedSeamIds.has(scannedEntries[idx].marker.id)) {
                          scannedEntries.splice(idx, 1);
                      }
                  }
                  for (const pName of targetPages) {
                      if (baseMap[pName]) {
                          baseMap[pName] = baseMap[pName].filter((m) => !removedSeamIds.has(m.id));
                      }
                  }
              }
          }

          let activeScriptLines = filterAndRenumberScriptLines(scriptLines || []);
          const rawFallbackScript =
            currentRawScriptText ||
            chapter.rawText ||
            chapter.availableScripts?.find((s) => s.name === currentScriptChapterId)?.rawText ||
            '';
          if (
            rawFallbackScript &&
            (activeScriptLines.length === 0 ||
              activeScriptLines.some((l) =>
                /(?:TL|TR|TRANS|TRANSLATE|TRANSLATION)\s*[_]?\d+\s*[:=]/i.test(l.lText || l.text || '')
              ))
          ) {
            const reparsed = filterAndRenumberScriptLines(parseScriptContent(rawFallbackScript).scriptLines);
            if (reparsed.length > 0) {
              activeScriptLines = reparsed;
            }
          }
          const canMatchWithAi =
              hasTranslationApiKeyConfigured() &&
              activeScriptLines.length > 0 &&
              scannedEntries.length > 0;

          let finalMap: Record<string, BubbleSelection[]> = {};
          let addedCount = 0;
          let usedAiScriptMatch = false;
          let aiMatchFailedFallback = false;
          let aiMatchErrorMsg = '';
          const autoOverrideTextByMarkerId = new Map<string, string>();

          if (canMatchWithAi) {
              setAutoMarkProgress({
                  currentPage: targetPages.length,
                  totalPages: targetPages.length,
                  pageName: targetPages[targetPages.length - 1] || '',
                  pageProgress: 100,
                  statusText: '🤖 AI matching OCR dialogues with English script...'
              });

              try {
                  const ocrInputs = scannedEntries
                      .map((entry, idx) => ({ id: idx, page: entry.pageName, text: entry.ocrText }))
                      .filter(item => item.text.length > 0);

                  const singlePageRatio =
                      scope === 'current' && allPages.length > 0
                          ? (Math.max(0, allPages.indexOf(targetPages[0])) + 0.5) / allPages.length
                          : 0.5;

                  const matchedMap = await matchOcrDialoguesWithScriptAI({
                      ocrDialogues: ocrInputs,
                      scriptLines: activeScriptLines,
                      isSinglePage: scope === 'current',
                      pageOrderHint: singlePageRatio
                  });

                  if (isCancelled()) return;

                  if (matchedMap) {
                      usedAiScriptMatch = true;
                      if (scope === 'current' && targetPages[0]) {
                          // Preserve markers on other pages untouched; replace scanned page with matched script-numbered markers
                          for (const pName of allPages) {
                              if (pName === targetPages[0]) continue;
                              const existingList = baseMap[pName] || [];
                              if (existingList.length > 0) {
                                  finalMap[pName] = existingList;
                              }
                          }
                      }

                      const normToks = (s: string) =>
                          String(s || '')
                              .toLowerCase()
                              .replace(/[^a-z0-9\s]/g, ' ')
                              .split(/\s+/)
                              .filter(Boolean);
                      const tokenCoverage = (subToks: string[], hostToks: Set<string>) => {
                          if (subToks.length === 0) return 0;
                          let hit = 0;
                          for (const tk of subToks) {
                              if (hostToks.has(tk)) hit++;
                          }
                          return hit / subToks.length;
                      };
                      const joinSplitDialogues = (first: string, second: string) => {
                          const a = String(first || '').trim().replace(/\.{2,}$/, '').trim();
                          const b = String(second || '').trim().replace(/^\.{2,}/, '').trim();
                          if (!a) return b;
                          if (!b) return a;
                          return `${a} ${b}`;
                      };

                      const matchedEntryIndices = new Set<number>();
                      const usedScriptPositions = new Set<number>();
                      const splitCandidatesByPos = new Map<number, Array<{ ocrId: number; markerId: string; text: string; y: number }>>();

                      // 1 -> 2 AUTO-SPLIT (Exact existing engine with Vercel direct Gemini fallback):
                      // Detects connected/adjacent unmatched bubble lobes belonging to the same merged script line
                      // (e.g. "HEHE..." + "THAT'S NOT..." or "I-IT'S..." + "...EMBARRASSING.") and splits the TL cleanly!
                      let effectiveMatchedMap = new Map<number, number>(matchedMap.entries());
                      const splitOverrideByOcrId = new Map<number, string>();
                      try {
                          setAutoMarkProgress({
                              currentPage: targetPages.length,
                              totalPages: targetPages.length,
                              pageName: targetPages[targetPages.length - 1] || '',
                              pageProgress: 100,
                              statusText: '✂️ Checking & splitting merged dialogues across connected bubbles...',
                          });
                          const mergedResolved = await resolveMergedScriptDialoguesAI({
                              ocrDialogues: ocrInputs,
                              scriptLines: activeScriptLines,
                              matchedMap,
                          });
                          if (isCancelled()) return;
                          if (mergedResolved.splitGroupCount > 0) {
                              effectiveMatchedMap = mergedResolved.updatedMatches;
                              mergedResolved.overrideTextByOcrId.forEach((val, oId) => {
                                  if (val && val.trim()) {
                                      splitOverrideByOcrId.set(oId, val.trim());
                                  }
                              });
                          }
                      } catch (splitErr) {
                          console.warn('resolveMergedScriptDialoguesAI failed (keeping 1-to-1 match):', splitErr);
                      }

                      for (let idx = 0; idx < scannedEntries.length; idx++) {
                          const scriptPos = effectiveMatchedMap.get(idx);
                          if (scriptPos === undefined) continue;
                          const entry = scannedEntries[idx];
                          if (!finalMap[entry.pageName]) finalMap[entry.pageName] = [];
                          finalMap[entry.pageName].push({
                              ...entry.marker,
                              number: scriptPos
                          });
                          matchedEntryIndices.add(idx);
                          usedScriptPositions.add(scriptPos);
                          const splitTxt = splitOverrideByOcrId.get(idx);
                          if (splitTxt) {
                              autoOverrideTextByMarkerId.set(entry.marker.id, splitTxt);
                          }
                          if (!splitCandidatesByPos.has(scriptPos)) splitCandidatesByPos.set(scriptPos, []);
                          splitCandidatesByPos.get(scriptPos)!.push({
                              ocrId: idx,
                              markerId: entry.marker.id,
                              text: entry.ocrText,
                              y: entry.marker.y,
                          });
                          addedCount++;
                      }

                      // Hard anti-duplicate guard: if a scriptPos somehow maps to 2+ bubbles WITHOUT distinct split overrides,
                      // keep ONLY the primary bubble (originally in matchedMap) so the same full dialogue is NEVER pasted twice!
                      for (const [pos, arr] of splitCandidatesByPos.entries()) {
                          if (arr.length < 2) continue;
                          const allHaveSplitText = arr.every((b) => Boolean(autoOverrideTextByMarkerId.get(b.markerId)));
                          const uniqueTexts = new Set(
                              arr.map((b) => (autoOverrideTextByMarkerId.get(b.markerId) || '').toLowerCase().trim()).filter(Boolean)
                          );
                          if (!allHaveSplitText || uniqueTexts.size < 2) {
                              const primary = arr.find((b) => matchedMap.get(b.ocrId) === pos) || arr[0];
                              const dropIds = new Set(arr.filter((b) => b.markerId !== primary.markerId).map((b) => b.markerId));
                              for (const pName of Object.keys(finalMap)) {
                                  finalMap[pName] = finalMap[pName].filter((m) => !dropIds.has(m.id));
                              }
                              for (const b of arr) {
                                  if (dropIds.has(b.markerId)) {
                                      matchedEntryIndices.delete(b.ocrId);
                                      autoOverrideTextByMarkerId.delete(b.markerId);
                                  }
                              }
                              autoOverrideTextByMarkerId.delete(primary.markerId);
                              splitCandidatesByPos.set(pos, [primary]);
                          }
                      }

                      // 2 -> 1 AUTO-MERGE:
                      // If a single bubble's OCR text covers both its matched scriptPos AND an adjacent unmatched
                      // consecutive script line (e.g. L1: "I-IT'S..." + L2: "...EMBARRASSING."), merge their TL cleanly!
                      for (const mIdx of matchedEntryIndices) {
                          const pos = effectiveMatchedMap.get(mIdx);
                          if (pos === undefined) continue;
                          const group = splitCandidatesByPos.get(pos);
                          if (group && group.length >= 2) continue; // Already split across 2+ bubbles
                          const entry = scannedEntries[mIdx];
                          const ocrTokSet = new Set(normToks(entry.ocrText));
                          if (ocrTokSet.size < 2) continue;
                          const curLine = activeScriptLines[pos - 1];
                          if (!curLine?.text) continue;

                          let mergedTl = String(curLine.text).trim();
                          const prevPos = pos - 1;
                          if (prevPos >= 1 && !usedScriptPositions.has(prevPos)) {
                              const pLine = activeScriptLines[prevPos - 1];
                              const pEnToks = normToks(pLine?.lText || pLine?.text || '');
                              if (pEnToks.length >= 1 && tokenCoverage(pEnToks, ocrTokSet) >= 0.72) {
                                  usedScriptPositions.add(prevPos);
                                  mergedTl = joinSplitDialogues(pLine?.text || '', mergedTl);
                              }
                          }
                          const nextPos = pos + 1;
                          if (nextPos <= activeScriptLines.length && !usedScriptPositions.has(nextPos)) {
                              const nLine = activeScriptLines[nextPos - 1];
                              const nEnToks = normToks(nLine?.lText || nLine?.text || '');
                              if (nEnToks.length >= 1 && tokenCoverage(nEnToks, ocrTokSet) >= 0.72) {
                                  usedScriptPositions.add(nextPos);
                                  mergedTl = joinSplitDialogues(mergedTl, nLine?.text || '');
                              }
                          }
                          if (mergedTl !== String(curLine.text).trim()) {
                              autoOverrideTextByMarkerId.set(entry.marker.id, mergedTl);
                          }
                      }
                  }
              } catch (aiErr: any) {
                  if (isCancelled()) return;
                  console.warn('AI OCR-script matching failed, falling back to OCR sequential marks:', aiErr);
                  aiMatchFailedFallback = true;
                  aiMatchErrorMsg = String(aiErr?.message || aiErr || '').slice(0, 110);
              }
          }

          if (isCancelled()) return;

          if (!usedAiScriptMatch) {
              // No API key added, no script imported, or AI error fallback: global 1, 2, 3... sequential numbering
              let serial = 1;
              finalMap = {};
              for (const pName of allPages) {
                  const list = baseMap[pName] || [];
                  if (list.length > 0) {
                      finalMap[pName] = list.map(m => ({
                          ...m,
                          number: serial++
                      }));
                  }
              }
              addedCount = scannedEntries.length;
          }

          let cleanedCount = 0;
          let pastedCount = 0;
          let maxPastedScriptPos = 0;
          let latestDrawings = drawingsRef.current;
          let latestPlacedTexts = placedTextsRef.current;

          const doAutoClean = autoCleanOnAutoMarkRef.current;
          const doAutoPaste = autoPasteOnAutoMarkRef.current;

          if ((doAutoClean || doAutoPaste) && usedAiScriptMatch && addedCount > 0) {
              const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
              const baseSettings = {
                  fontSize: activePreset ? activePreset.fontSize : defaultFontSize,
                  strokeWidth: activePreset ? activePreset.strokeWidth : defaultStrokeWidth,
                  textColor: defaultTextColor,
                  fontStyle: activePreset ? activePreset.fontStyle : defaultFontStyle,
                  fontWeight: activePreset ? activePreset.fontWeight : defaultFontWeight,
                  fontFamily: activePreset ? activePreset.fontFamily : defaultFontFamily,
                  lineHeight: activePreset ? activePreset.lineHeight : defaultLineHeight,
                  textAlign: activePreset ? activePreset.textAlign : defaultTextAlign,
                  textCase: activePreset?.textCase || defaultTextCase,
              };

              if (doAutoPaste && baseSettings.fontFamily) {
                  try {
                      const fontLoaded = await ensureFontLoaded(baseSettings.fontFamily, { cacheOffline: true });
                      if (fontLoaded) clearWordWidthCache();
                  } catch {}
              }

              const matchedPageEntries = targetPages
                  .map((pName) => ({ pageName: pName, markers: finalMap[pName] || [] }))
                  .filter((entry) => entry.markers.length > 0 && (!doAutoClean || Boolean(imagesRef.current[entry.pageName])));

              const totalToClean = matchedPageEntries.reduce((sum, entry) => sum + entry.markers.length, 0);
              let processedClean = 0;
              const nextDrawings: Record<string, PenStroke[]> = { ...(drawingsRef.current || {}) };
              const nextPlacedTexts: Record<string, PlacedDialogue[]> = { ...(placedTextsRef.current || {}) };
              const cleanedPages: string[] = [];

              for (const entry of matchedPageEntries) {
                  if (isCancelled()) return;
                  const imgSrc = imagesRef.current[entry.pageName];
                  if (doAutoClean && !imgSrc) continue;
                  const currentPageDrawings = [...(nextDrawings[entry.pageName] || [])];
                  const currentPageTexts = [...(nextPlacedTexts[entry.pageName] || [])];
                  const preExistingTextIds = new Set(currentPageTexts.map((t) => t.id));
                  const remainingMarkers: BubbleSelection[] = [];
                  let pageDrawingsModified = false;
                  let pageTextsModified = false;

                  for (const marker of entry.markers) {
                      if (isCancelled()) return;
                      processedClean++;
                      const progressActionLabel = doAutoClean && doAutoPaste
                          ? '🧼 Cleaning & pasting'
                          : doAutoClean
                              ? '🧼 Cleaning bubbles'
                              : '📋 Pasting dialogues';
                      setAutoMarkProgress({
                          currentPage: targetPages.length,
                          totalPages: targetPages.length,
                          pageName: entry.pageName,
                          pageProgress: Math.round((processedClean / Math.max(1, totalToClean)) * 100),
                          statusText: `${progressActionLabel} (${processedClean}/${totalToClean})...`
                      });

                      const markerMeta = scannedMetaByMarkerId.get(marker.id);
                      const activeCropRect =
                          markRectModeRef.current && marker.cropRect && marker.cropRect.w > 0.5 && marker.cropRect.h > 0.2
                              ? marker.cropRect
                              : null;
                      let cleanedPatch: Awaited<ReturnType<typeof cleanBubbleAtPoint>> = null;

                      if (doAutoClean && imgSrc) {
                          const knownRegion: CleanKnownRegion = activeCropRect
                              ? {
                                    x: activeCropRect.x + activeCropRect.w / 2,
                                    y: activeCropRect.y + activeCropRect.h / 2,
                                    width: activeCropRect.w,
                                    height: activeCropRect.h,
                                    clipRect: activeCropRect,
                                }
                              : {
                                    x: marker.x,
                                    y: marker.y,
                                    width: marker.width,
                                    height: marker.height,
                                    isInsideBubble: markerMeta?.isInsideBubble,
                                    lineBoxes: markerMeta?.lineBoxes,
                                };

                          try {
                              cleanedPatch = await cleanBubbleAtPoint(
                                  imgSrc,
                                  activeCropRect ? activeCropRect.x + activeCropRect.w / 2 : marker.x,
                                  activeCropRect ? activeCropRect.y + activeCropRect.h / 2 : marker.y,
                                  knownRegion
                              );
                              if (isCancelled()) return;
                              if (cleanedPatch && cleanedPatch.patchDataUrl) {
                                  const mHalfW = Math.max(2.5, marker.width * 0.5 + 1.5);
                                  const mHalfH = Math.max(1.2, marker.height * 0.5 + 1.0);
                                  const coversMarker =
                                      cleanedPatch.rect.x <= marker.x + mHalfW &&
                                      cleanedPatch.rect.x + cleanedPatch.rect.w >= marker.x - mHalfW &&
                                      cleanedPatch.rect.y <= marker.y + mHalfH &&
                                      cleanedPatch.rect.y + cleanedPatch.rect.h >= marker.y - mHalfH;
                                  const alreadyCleaned = currentPageDrawings.some(
                                      (s) =>
                                          s.isImagePatch &&
                                          s.rect &&
                                          Math.abs(s.rect.x - cleanedPatch!.rect.x) < 0.4 &&
                                          Math.abs(s.rect.y - cleanedPatch!.rect.y) < 0.4 &&
                                          Math.abs(s.rect.w - cleanedPatch!.rect.w) < 0.6 &&
                                          Math.abs(s.rect.h - cleanedPatch!.rect.h) < 0.6
                                  );
                                  if (coversMarker && !alreadyCleaned) {
                                      await preloadPatchImage(cleanedPatch.patchDataUrl);
                                      currentPageDrawings.push({
                                          points: [],
                                          color: cleanedPatch.sampledColor,
                                          size: 1,
                                          isEraser: false,
                                          isImagePatch: true,
                                          patchDataUrl: cleanedPatch.patchDataUrl,
                                          rect: cleanedPatch.rect,
                                      });
                                      cleanedCount++;
                                      pageDrawingsModified = true;
                                  } else if (!coversMarker) {
                                      cleanedPatch = null;
                                  }
                              }
                          } catch (cleanErr) {
                              console.warn(`Auto-clean failed on ${entry.pageName} marker #${marker.number}:`, cleanErr);
                          }
                      }

                      if (!doAutoPaste) {
                          // Keep marker intact when Auto Paste is OFF (even when Auto Clean is ON)
                          remainingMarkers.push(marker);
                          continue;
                      }

                      // Snap matched dialogue dead center to bubbleInterior when available (tail-free optical center!)
                      const scriptLine = marker.number >= 1 ? activeScriptLines[marker.number - 1] : undefined;
                      const autoOverrideSplitOrMerge = autoOverrideTextByMarkerId.get(marker.id);
                      const rawDialogue = cleanSfxText(autoOverrideSplitOrMerge || scriptLine?.text || '');
                      if (rawDialogue && !isSfxText(rawDialogue)) {
                          const isOpenBg = cleanedPatch
                              ? cleanedPatch.cleanType === 'text-cluster'
                              : markerMeta?.isInsideBubble === false;
                          const bi = cleanedPatch?.bubbleInterior;
                          const pageAspect = cleanedPatch?.pageAspectRatio || 1.4;
                          const siblingMarkers = entry.markers.filter((m) => m.id !== marker.id);
                          const biDriftedToSibling =
                              bi &&
                              siblingMarkers.some((other) => {
                                  const dSelf = Math.hypot(bi.centerX - marker.x, (bi.centerY - marker.y) * pageAspect);
                                  const dOther = Math.hypot(bi.centerX - other.x, (bi.centerY - other.y) * pageAspect);
                                  return dOther < dSelf * 1.08;
                              });
                          const interiorNearMarker =
                              bi &&
                              !biDriftedToSibling &&
                              Math.abs(bi.centerX - marker.x) <= Math.max(14, bi.widthPct * 0.72) &&
                              Math.abs(bi.centerY - marker.y) <= Math.max(12, bi.heightPct * 0.72)
                                  ? bi
                                  : null;
                          let posX: number;
                          let posY: number;
                          let targetW: number;
                          let targetH: number;
                          if (activeCropRect) {
                              // Match OCR Marked Parts EXACTLY when Rectangle Mode is ON:
                              // paste centered inside the tight text-hugging rectangle with exact rectangle width & height!
                              posX = activeCropRect.x + activeCropRect.w / 2;
                              posY = activeCropRect.y + activeCropRect.h / 2;
                              targetW = Math.max(4, activeCropRect.w);
                              targetH = Math.max(0.8, activeCropRect.h);
                          } else {
                              posX = interiorNearMarker ? interiorNearMarker.centerX : marker.x;
                              posY = interiorNearMarker ? interiorNearMarker.centerY : marker.y;
                              targetW = interiorNearMarker
                                  ? (!isOpenBg
                                      ? Math.max(8, Math.min(84, interiorNearMarker.widthPct))
                                      : Math.max(marker.width, interiorNearMarker.widthPct, cleanedPatch?.rect ? cleanedPatch.rect.w * 1.12 : 0))
                                  : Math.max(marker.width, cleanedPatch?.rect ? cleanedPatch.rect.w * 1.12 : marker.width);
                              targetH = interiorNearMarker
                                  ? (!isOpenBg
                                      ? Math.max(4.5, Math.min(72, interiorNearMarker.heightPct))
                                      : Math.max(marker.height, interiorNearMarker.heightPct, cleanedPatch?.rect ? cleanedPatch.rect.h * 1.18 : 0))
                                  : Math.max(marker.height, cleanedPatch?.rect ? cleanedPatch.rect.h * 1.18 : marker.height);

                              // Bound width/height so closely connected sibling bubbles don't overlap each other
                              for (const other of siblingMarkers) {
                                  const dxPair = Math.abs(other.x - posX);
                                  const dyPair = Math.abs(other.y - posY);
                                  if (dyPair * pageAspect < 16 && dxPair > 4 && dxPair < targetW * 1.1) {
                                      targetW = Math.max(7, Math.min(targetW, dxPair * 0.92));
                                  }
                                  if (dxPair < 16 && dyPair > 2 && dyPair < targetH * 1.1) {
                                      targetH = Math.max(4, Math.min(targetH, dyPair * 0.92));
                                  }
                              }
                          }

                          // Only skip if a PRE-EXISTING dialogue already occupies this exact spot — never let two distinct markers in the same batch block each other!
                          const alreadyHasDialogue = currentPageTexts.some(
                              (t) => !t.isShape && preExistingTextIds.has(t.id) && Math.hypot(t.x - posX, t.y - posY) < 2.8
                          );

                          if (!alreadyHasDialogue) {
                              const formattedText = formatDialogueTextCase(rawDialogue, baseSettings.textCase);
                              const layout = activeCropRect
                                  ? fitDialogueExactToRect({
                                        text: formattedText,
                                        rectWidthPct: activeCropRect.w,
                                        rectHeightPct: activeCropRect.h,
                                        pageAspectRatio: cleanedPatch?.pageAspectRatio,
                                        fontFamily: baseSettings.fontFamily,
                                        fontWeight: baseSettings.fontWeight,
                                        fontStyle: baseSettings.fontStyle,
                                        lineHeightOffset: baseSettings.lineHeight,
                                        origLineCount: markerMeta?.origLineCount,
                                        origFontSizePct: markerMeta?.origFontSizePct,
                                    })
                                  : computePerfectBubbleTextLayout({
                                        text: formattedText,
                                        targetWidthPct: targetW,
                                        targetHeightPct: targetH,
                                        pageAspectRatio: cleanedPatch?.pageAspectRatio,
                                        baseFontSize: baseSettings.fontSize,
                                        fontFamily: baseSettings.fontFamily,
                                        fontWeight: baseSettings.fontWeight,
                                        fontStyle: baseSettings.fontStyle,
                                        lineHeightOffset: baseSettings.lineHeight,
                                        origFontSizePct: markerMeta?.origFontSizePct,
                                        origWidthPct: interiorNearMarker ? targetW : Math.max(marker.width, cleanedPatch?.rect?.w || 0),
                                        origHeightPct: interiorNearMarker ? targetH : Math.max(marker.height, cleanedPatch?.rect?.h || 0),
                                        origLineCount: markerMeta?.origLineCount,
                                        isOpenBackground: isOpenBg,
                                        centerX: posX,
                                    });

                              if (isOpenBg) {
                                  const minSafeX = Math.min(48, layout.width / 2 + 2.5);
                                  const maxSafeX = Math.max(52, 100 - layout.width / 2 - 2.5);
                                  posX = Math.max(minSafeX, Math.min(maxSafeX, posX));
                              }

                              const useAutoContrastText =
                                  !baseSettings.textColor ||
                                  baseSettings.textColor === 'auto' ||
                                  baseSettings.textColor === 'black' ||
                                  baseSettings.textColor === 'white';
                              const sampledForPaste = !cleanedPatch && useAutoContrastText
                                  ? samplePageColorFast(entry.pageName, posX, posY)
                                  : null;
                              const isDarkBg = cleanedPatch
                                  ? cleanedPatch.isDark
                                  : sampledForPaste?.textColor.toLowerCase() === '#ffffff';
                              const finalTextColor = useAutoContrastText
                                  ? (isDarkBg ? '#FFFFFF' : '#000000')
                                  : baseSettings.textColor;
                              const autoPasteStrokeWidth = isLightTextColor(finalTextColor)
                                  ? 0
                                  : (isOpenBg && cleanedPatch?.hasTexturedArtBg)
                                      ? Math.max(2, baseSettings.strokeWidth || 0)
                                      : (baseSettings.strokeWidth || 0);

                              const newDialogue: PlacedDialogue = {
                                  id: `auto_clean_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                                  text: formattedText,
                                  lText: scriptLine?.lText ? cleanSfxText(scriptLine.lText) : undefined,
                                  x: Number(posX.toFixed(3)),
                                  y: Number(posY.toFixed(3)),
                                  fontSize: layout.fontSize,
                                  scale: 1.0,
                                  width: layout.width,
                                  height: undefined,
                                  rotation: 0,
                                  shape: 'rectangle',
                                  textAlign: baseSettings.textAlign || 'center',
                                  strokeWidth: autoPasteStrokeWidth,
                                  backgroundColor: 'transparent',
                                  textColor: finalTextColor,
                                  paddingX: 0,
                                  paddingY: 0,
                                  fontStyle: baseSettings.fontStyle,
                                  fontWeight: baseSettings.fontWeight,
                                  fontFamily: baseSettings.fontFamily,
                                  lineHeight: baseSettings.lineHeight,
                                  lineWrap: layout.lineWrap,
                              };

                              currentPageTexts.push(newDialogue);
                              pastedCount++;
                              pageTextsModified = true;
                              if (marker.number > maxPastedScriptPos) {
                                  maxPastedScriptPos = marker.number;
                              }
                          }
                      } else {
                          remainingMarkers.push(marker);
                      }
                  }

                  if (pageDrawingsModified) {
                      nextDrawings[entry.pageName] = currentPageDrawings;
                      cleanedPages.push(entry.pageName);
                  }
                  if (pageTextsModified) {
                      nextPlacedTexts[entry.pageName] = currentPageTexts;
                  }
                  if (remainingMarkers.length > 0) {
                      finalMap[entry.pageName] = remainingMarkers;
                  } else {
                      delete finalMap[entry.pageName];
                  }
              }

              if (cleanedCount > 0) {
                  latestDrawings = nextDrawings;
                  drawingsRef.current = nextDrawings;
                  setDrawings(nextDrawings);
                  cleanedPages.forEach((pName) => redrawCanvas(pName));
              }
              if (pastedCount > 0) {
                  latestPlacedTexts = nextPlacedTexts;
                  placedTextsRef.current = nextPlacedTexts;
                  setPlacedTexts(nextPlacedTexts);
                  if (maxPastedScriptPos > 0) {
                      setCurrentScriptIndex((prev) => Math.max(prev, Math.min(activeScriptLines.length, maxPastedScriptPos)));
                  }
              }
          }

          if (isCancelled()) return;

          bubbleSelectionsRef.current = finalMap;
          setBubbleSelections(finalMap);
          addToHistory(latestPlacedTexts, latestDrawings, finalMap);

          // Turn OFF manual marker mode so user can immediately paste & auto-jump, and jump to Circle #1
          setMarkerMode(false);

          const allFinalMarkers: BubbleSelection[] = [];
          Object.values(finalMap).forEach(arr => {
              if (Array.isArray(arr)) allFinalMarkers.push(...arr);
          });

          if (allFinalMarkers.length > 0) {
              allFinalMarkers.sort((a, b) => a.number - b.number);
              const firstMarker = allFinalMarkers[0];
              if (firstMarker) {
                  setTimeout(() => {
                      jumpToMarker(firstMarker);
                  }, 80);
              }
          }

          if (usedAiScriptMatch) {
              const removedNoise = Math.max(0, scannedEntries.length - addedCount);
              const cleanPasteSummary = [
                  cleanedCount > 0 ? `cleaned ${cleanedCount} bubble${cleanedCount > 1 ? 's' : ''}` : '',
                  pastedCount > 0 ? `pasted ${pastedCount} dialogue${pastedCount > 1 ? 's' : ''}` : '',
              ].filter(Boolean).join(' & ');
              setShowImportToast(
                  addedCount > 0
                      ? `✨ AI matched ${addedCount} dialogue${addedCount > 1 ? 's' : ''}${cleanPasteSummary ? ` (${cleanPasteSummary})` : ''}${removedNoise > 0 ? ` · ${removedNoise} unmatched removed` : ''}!`
                      : `No OCR dialogues matched the chapter script`
              );
          } else if (aiMatchFailedFallback) {
              setShowImportToast(
                  addedCount > 0
                      ? `⚠️ AI script match failed${aiMatchErrorMsg ? ` (${aiMatchErrorMsg})` : ''} — kept ${addedCount} OCR mark${addedCount > 1 ? 's' : ''}`
                      : `No dialogues detected`
              );
          } else {
              setShowImportToast(
                  addedCount > 0
                      ? `✨ Auto-marked ${addedCount} dialogue${addedCount > 1 ? 's' : ''}!`
                      : `No dialogues detected on ${scope === 'current' ? 'this page' : 'pages'}`
              );
          }
          setTimeout(() => setShowImportToast(null), aiMatchFailedFallback ? 6000 : 3200);
      } catch (err: any) {
          if (isCancelled()) return;
          console.error('Tesseract Auto-Mark Error:', err);
          const shortErr = String(err?.message || err || '').slice(0, 80);
          setShowImportToast(shortErr ? `Auto-mark failed: ${shortErr}` : 'Auto-mark scan failed. Please try again.');
          setTimeout(() => setShowImportToast(null), 3500);
      } finally {
          if (autoMarkRunIdRef.current === runId) {
              setIsAutoMarking(false);
              setAutoMarkProgress(null);
          }
      }
  };

  const handleMatchManualMarkersWithScript = async () => {
      if (isAutoMarking) return;

      const currentMap = bubbleSelectionsRef.current || {};
      const markedPages = allPages.filter((pName) => (currentMap[pName]?.length || 0) > 0);
      const totalMarkerCount = markedPages.reduce((sum, pName) => sum + (currentMap[pName]?.length || 0), 0);

      if (totalMarkerCount === 0) {
          setShowImportToast("Pehle pages par circles mark karo");
          setTimeout(() => setShowImportToast(null), 2600);
          return;
      }

      let activeScriptLines = filterAndRenumberScriptLines(scriptLines || []);
      const rawFallbackScript =
        currentRawScriptText ||
        chapter.rawText ||
        chapter.availableScripts?.find((s) => s.name === currentScriptChapterId)?.rawText ||
        '';
      if (
        rawFallbackScript &&
        (activeScriptLines.length === 0 ||
          activeScriptLines.some((l) =>
            /(?:TL|TR|TRANS|TRANSLATE|TRANSLATION)\s*[_]?\d+\s*[:=]/i.test(l.lText || l.text || '')
          ))
      ) {
        const reparsed = filterAndRenumberScriptLines(parseScriptContent(rawFallbackScript).scriptLines);
        if (reparsed.length > 0) {
          activeScriptLines = reparsed;
        }
      }

      if (activeScriptLines.length === 0) {
          setShowImportToast("Script match ke liye pehle chapter script import karo");
          setTimeout(() => setShowImportToast(null), 3200);
          return;
      }
      if (!hasTranslationApiKeyConfigured()) {
          setShowImportToast("AI script match ke liye Settings me API key add karo");
          setTimeout(() => setShowImportToast(null), 3200);
          return;
      }

      setShowClearMarkersConfirm(false);
      cancelAutoMarkRef.current = false;
      const runId = ++autoMarkRunIdRef.current;
      const isCancelled = () => cancelAutoMarkRef.current || autoMarkRunIdRef.current !== runId;
      setIsAutoMarking(true);

      try {
          type ManualMeta = {
              width: number;
              height: number;
              textCenterX?: number;
              textCenterY?: number;
              lineBoxes: Array<{ x: number; y: number; width: number; height: number }>;
              origFontSizePct: number;
              origLineCount: number;
          };

          type ManualOcrEntry = {
              pageName: string;
              marker: BubbleSelection;
              ocrText: string;
              meta: ManualMeta;
          };

          const rawOcrEntries: ManualOcrEntry[] = [];
          const metaByMarkerId = new Map<string, ManualMeta>();
          let ocrMissedCount = 0;

          for (let i = 0; i < markedPages.length; i++) {
              if (isCancelled()) return;
              const pageName = markedPages[i];
              // Sort by visual reading order (top-to-bottom row, then left-to-right), NOT tap order!
              const pageMarkers = [...(currentMap[pageName] || [])].sort((a, b) => {
                  if (Math.abs(a.y - b.y) > 3.5) return a.y - b.y;
                  return a.x - b.x;
              });
              const imgSrc = imagesRef.current[pageName] || images[pageName];
              if (!imgSrc || pageMarkers.length === 0) continue;

              setAutoMarkProgress({
                  currentPage: i + 1,
                  totalPages: markedPages.length,
                  pageName,
                  pageProgress: 0,
                  statusText: i === 0
                      ? `Loading OCR models (Marks ${i + 1}/${markedPages.length})...`
                      : `Reading ${pageMarkers.length} mark${pageMarkers.length > 1 ? 's' : ''} (Page ${i + 1}/${markedPages.length})...`
              });

              const useRectMode = markRectModeRef.current;
              const ocrInputMarkers = useRectMode
                  ? pageMarkers.map((m) => {
                        if (m.cropRect && m.cropRect.w > 0.5 && m.cropRect.h > 0.2) {
                            return m;
                        }
                        const pageEl = pageRefs.current[pageName];
                        const pw = pageEl?.clientWidth || 800;
                        const ph = pageEl?.clientHeight || 1200;
                        const hasTextDims = m.width > 1.5 && m.height > 0.8;
                        const wPct = hasTextDims
                            ? Math.min(80, Math.max(8, m.width * 1.12))
                            : Math.min(60, Math.max(10, (Math.max(76, Math.min(180, pw * 0.26)) / pw) * 100));
                        const hPct = hasTextDims
                            ? Math.min(45, Math.max(2, m.height * 1.16))
                            : Math.min(30, Math.max(2, (Math.max(44, Math.min(100, pw * 0.13)) / ph) * 100));
                        const rx = Math.max(0, Math.min(100 - wPct, m.x - wPct / 2));
                        const ry = Math.max(0, Math.min(100 - hPct, m.y - hPct / 2));
                        return { ...m, cropRect: { x: rx, y: ry, w: wPct, h: hPct } };
                    })
                  : pageMarkers.map(({ cropRect: _ignored, ...rest }) => rest);

              const ocrResults = await ocrTextAtManualMarkersOnPage(
                  imgSrc,
                  ocrInputMarkers,
                  (pct) => {
                      if (isCancelled()) return;
                      setAutoMarkProgress({
                          currentPage: i + 1,
                          totalPages: markedPages.length,
                          pageName,
                          pageProgress: pct,
                          statusText: `OCR marked parts (Page ${i + 1}/${markedPages.length})...`
                      });
                  },
                  isCancelled
              );
              if (isCancelled()) return;

              const resultById = new Map(ocrResults.map((r) => [r.markerId, r]));
              for (const m of pageMarkers) {
                  const res = resultById.get(m.id);
                  if (!res || !res.text) {
                      ocrMissedCount++;
                      continue;
                  }
                  const meta: ManualMeta = {
                      width: res.width,
                      height: res.height,
                      textCenterX: res.textCenterX,
                      textCenterY: res.textCenterY,
                      lineBoxes: res.lineBoxes,
                      origFontSizePct: res.origFontSizePct,
                      origLineCount: res.origLineCount,
                  };
                  metaByMarkerId.set(m.id, meta);
                  rawOcrEntries.push({
                      pageName,
                      marker: { ...m },
                      ocrText: res.text,
                      meta,
                  });
              }
          }

          if (isCancelled()) return;

          const doAutoClean = autoCleanOnAutoMarkRef.current;
          const doAutoPaste = autoPasteOnAutoMarkRef.current;

          if (rawOcrEntries.length === 0 && !doAutoClean) {
              setShowImportToast("Marked circles ke paas koi readable text nahi mila");
              setTimeout(() => setShowImportToast(null), 3200);
              return;
          }

          // Every manual mark stays independent (split-bubble 2-mark auto-merge removed)
          const ocrEntries = rawOcrEntries;

          let matchedMap: Map<number, number> | null = null;
          const overrideTextByMarkerId = new Map<string, string>();
          let splitBubbleCount = 0;
          if (ocrEntries.length > 0) {
              setAutoMarkProgress({
                  currentPage: markedPages.length,
                  totalPages: markedPages.length,
                  pageName: markedPages[markedPages.length - 1] || '',
                  pageProgress: 100,
                  statusText: `Matching ${ocrEntries.length} marked OCR dialogue${ocrEntries.length > 1 ? 's' : ''} with script...`
              });

              const isSinglePage = markedPages.length === 1;
              const singlePageRatio =
                  isSinglePage && allPages.length > 0
                      ? (Math.max(0, allPages.indexOf(markedPages[0])) + 0.5) / allPages.length
                      : 0.5;
              const ocrPayload = ocrEntries.map((entry, idx) => ({ id: idx, page: entry.pageName, text: entry.ocrText }));

              try {
                  matchedMap = await matchOcrDialoguesWithScriptAI({
                      ocrDialogues: ocrPayload,
                      scriptLines: activeScriptLines,
                      isSinglePage,
                      pageOrderHint: singlePageRatio,
                      manualMode: true,
                  });
              } catch (matchErr) {
                  if (!doAutoClean) throw matchErr;
                  console.warn('Manual mark AI script match failed, continuing to clean all marked bubbles:', matchErr);
                  matchedMap = null;
              }
              if (isCancelled()) return;

              // Detect 2+ separately marked connected bubbles whose dialogues were mistakenly merged into ONE script line
              if (ocrPayload.length >= 2 && activeScriptLines.length > 0) {
                  const hasAnyUnmatched = ocrPayload.some((item) => !matchedMap?.has(item.id));
                  if (hasAnyUnmatched) {
                      try {
                          setAutoMarkProgress({
                              currentPage: markedPages.length,
                              totalPages: markedPages.length,
                              pageName: markedPages[markedPages.length - 1] || '',
                              pageProgress: 100,
                              statusText: 'Checking merged script dialogues...'
                          });
                          const mergedResolved = await resolveMergedScriptDialoguesAI({
                              ocrDialogues: ocrPayload,
                              scriptLines: activeScriptLines,
                              matchedMap,
                          });
                          if (isCancelled()) return;
                          if (mergedResolved.splitBubbleCount > 0) {
                              matchedMap = mergedResolved.updatedMatches;
                              splitBubbleCount = mergedResolved.splitBubbleCount;
                              for (const [ocrIdx, splitText] of mergedResolved.overrideTextByOcrId.entries()) {
                                  const entry = ocrEntries[ocrIdx];
                                  if (entry && splitText) {
                                      overrideTextByMarkerId.set(entry.marker.id, splitText);
                                  }
                              }
                          }
                      } catch (splitErr) {
                          console.warn('Merged script dialogue split skipped:', splitErr);
                      }
                  }
              }
          }

          if ((!matchedMap || matchedMap.size === 0) && !doAutoClean) {
              setShowImportToast("OCR text script ki kisi line se match nahi hua");
              setTimeout(() => setShowImportToast(null), 3200);
              return;
          }

          const finalMap: Record<string, BubbleSelection[]> = {};
          const matchedMarkerIds = new Set<string>();
          let matchedCount = 0;

          // Keep any markers on pages not scanned untouched
          for (const [pName, arr] of Object.entries(currentMap)) {
              if (!markedPages.includes(pName) && Array.isArray(arr) && arr.length > 0) {
                  finalMap[pName] = arr.map((m) => ({ ...m }));
              }
          }

          // Update matched markers with script numbers; keep unmatched markers untouched
          const matchedById = new Map<string, BubbleSelection>();
          if (matchedMap) {
              for (let idx = 0; idx < ocrEntries.length; idx++) {
                  const scriptPos = matchedMap.get(idx);
                  if (scriptPos === undefined) continue;
                  const entry = ocrEntries[idx];
                  matchedById.set(entry.marker.id, { ...entry.marker, number: scriptPos });
                  matchedMarkerIds.add(entry.marker.id);
                  matchedCount++;
              }
          }

          for (const pName of markedPages) {
              const pageMarkers = currentMap[pName] || [];
              if (pageMarkers.length === 0) continue;
              const nextList = pageMarkers.map((m) => matchedById.get(m.id) || { ...m });
              if (nextList.length > 0) {
                  finalMap[pName] = nextList;
              }
          }

          let cleanedCount = 0;
          let pastedCount = 0;
          let maxPastedScriptPos = 0;
          let latestDrawings = drawingsRef.current;
          let latestPlacedTexts = placedTextsRef.current;

          if (doAutoClean || (doAutoPaste && matchedCount > 0)) {
              const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
              const baseSettings = {
                  fontSize: activePreset ? activePreset.fontSize : defaultFontSize,
                  strokeWidth: activePreset ? activePreset.strokeWidth : defaultStrokeWidth,
                  textColor: defaultTextColor,
                  fontStyle: activePreset ? activePreset.fontStyle : defaultFontStyle,
                  fontWeight: activePreset ? activePreset.fontWeight : defaultFontWeight,
                  fontFamily: activePreset ? activePreset.fontFamily : defaultFontFamily,
                  lineHeight: activePreset ? activePreset.lineHeight : defaultLineHeight,
                  textAlign: activePreset ? activePreset.textAlign : defaultTextAlign,
                  textCase: activePreset?.textCase || defaultTextCase,
              };

              if (doAutoPaste && matchedCount > 0 && baseSettings.fontFamily) {
                  try {
                      const fontLoaded = await ensureFontLoaded(baseSettings.fontFamily, { cacheOffline: true });
                      if (fontLoaded) clearWordWidthCache();
                  } catch {}
              }

              const nextDrawings: Record<string, PenStroke[]> = { ...(drawingsRef.current || {}) };
              const nextPlacedTexts: Record<string, PlacedDialogue[]> = { ...(placedTextsRef.current || {}) };
              const cleanedPages: string[] = [];
              const totalWorkCount = doAutoClean ? totalMarkerCount : matchedCount;
              let processedClean = 0;

              for (const pName of markedPages) {
                  if (isCancelled()) return;
                  const pageMarkers = finalMap[pName] || [];
                  // When Auto Clean is ON, process EVERY marked spot (matched OR unmatched OR no OCR).
                  // When Auto Clean is OFF, only paste matched markers.
                  const targetMarkers = doAutoClean
                      ? pageMarkers
                      : pageMarkers.filter((m) => matchedMarkerIds.has(m.id));
                  if (targetMarkers.length === 0) continue;

                  const imgSrc = imagesRef.current[pName];
                  const currentPageDrawings = [...(nextDrawings[pName] || [])];
                  const currentPageTexts = [...(nextPlacedTexts[pName] || [])];
                  const preExistingTextIds = new Set(currentPageTexts.map((t) => t.id));
                  const pastedIds = new Set<string>();
                  let pageDrawingsModified = false;
                  let pageTextsModified = false;

                  for (const marker of targetMarkers) {
                      if (isCancelled()) return;
                      processedClean++;
                      setAutoMarkProgress({
                          currentPage: markedPages.length,
                          totalPages: markedPages.length,
                          pageName: pName,
                          pageProgress: Math.round((processedClean / Math.max(1, totalWorkCount)) * 100),
                          statusText: `${doAutoClean && doAutoPaste ? 'Cleaning & pasting' : doAutoClean ? 'Cleaning bubbles' : 'Pasting dialogues'} (${processedClean}/${totalWorkCount})...`
                      });

                      const isMatched = matchedMarkerIds.has(marker.id);
                      const meta = metaByMarkerId.get(marker.id);
                      // Only trust detected textCenter if it's genuinely near the user's actual mark
                      // so cleaning/pasting NEVER drifts onto unrelated artwork or another bubble!
                      const metaNearMarker =
                          meta &&
                          typeof meta.textCenterX === 'number' &&
                          typeof meta.textCenterY === 'number' &&
                          Math.abs(meta.textCenterX - marker.x) <= 10 &&
                          Math.abs(meta.textCenterY - marker.y) <= 7;
                      const safeAnchorX = metaNearMarker ? meta!.textCenterX! : marker.x;
                      const safeAnchorY = metaNearMarker ? meta!.textCenterY! : marker.y;
                      let cleanedPatch: Awaited<ReturnType<typeof cleanBubbleAtPoint>> = null;

                      const activeCropRect = markRectModeRef.current
                          ? (marker.cropRect && marker.cropRect.w > 0.5 && marker.cropRect.h > 0.2
                              ? marker.cropRect
                              : (() => {
                                    const pageEl = pageRefs.current[pName];
                                    const pw = pageEl?.clientWidth || 800;
                                    const ph = pageEl?.clientHeight || 1200;
                                    const hasTextDims = marker.width > 1.5 && marker.height > 0.8;
                                    const wPct = hasTextDims
                                        ? Math.min(80, Math.max(8, marker.width * 1.12))
                                        : Math.min(60, Math.max(10, (Math.max(76, Math.min(180, pw * 0.26)) / pw) * 100));
                                    const hPct = hasTextDims
                                        ? Math.min(45, Math.max(2, marker.height * 1.16))
                                        : Math.min(30, Math.max(2, (Math.max(44, Math.min(100, pw * 0.13)) / ph) * 100));
                                    return {
                                        x: Math.max(0, Math.min(100 - wPct, marker.x - wPct / 2)),
                                        y: Math.max(0, Math.min(100 - hPct, marker.y - hPct / 2)),
                                        w: wPct,
                                        h: hPct,
                                    };
                                })())
                          : undefined;

                      if (doAutoClean && imgSrc) {
                          const coversUserMarker = (patch: NonNullable<Awaited<ReturnType<typeof cleanBubbleAtPoint>>>) => {
                              const mHalfW = Math.max(4.5, (metaNearMarker ? meta!.width : marker.width) * 0.55 + 2.0);
                              const mHalfH = Math.max(2.5, (metaNearMarker ? meta!.height : marker.height) * 0.55 + 1.5);
                              return (
                                  patch.rect.x <= marker.x + mHalfW &&
                                  patch.rect.x + patch.rect.w >= marker.x - mHalfW &&
                                  patch.rect.y <= marker.y + mHalfH &&
                                  patch.rect.y + patch.rect.h >= marker.y - mHalfH
                              );
                          };

                          try {
                              if (activeCropRect) {
                                  // Strict Rectangle Mode: NEVER restrict cleaning to partial OCR lineBoxes —
                                  // always clean 100% of dialogue pixels inside activeCropRect and 0px outside!
                                  const rectCx = activeCropRect.x + activeCropRect.w / 2;
                                  const rectCy = activeCropRect.y + activeCropRect.h / 2;
                                  const rectPatch = await cleanBubbleAtPoint(imgSrc, rectCx, rectCy, {
                                      x: rectCx,
                                      y: rectCy,
                                      width: activeCropRect.w,
                                      height: activeCropRect.h,
                                      clipRect: activeCropRect,
                                  });
                                  if (isCancelled()) return;
                                  if (rectPatch?.patchDataUrl) {
                                      cleanedPatch = rectPatch;
                                  }
                              } else {
                                  if (metaNearMarker && meta!.lineBoxes && meta!.lineBoxes.length > 0) {
                                      cleanedPatch = await cleanBubbleAtPoint(imgSrc, marker.x, marker.y, {
                                          x: safeAnchorX,
                                          y: safeAnchorY,
                                          width: meta!.width,
                                          height: meta!.height,
                                          lineBoxes: meta!.lineBoxes,
                                      });
                                      if (isCancelled()) return;
                                      if (cleanedPatch?.patchDataUrl && !coversUserMarker(cleanedPatch)) {
                                          cleanedPatch = null;
                                      }
                                  }

                                  // Fallback / guaranteed clean right where the user placed the mark
                                  if (!cleanedPatch?.patchDataUrl) {
                                      const directPatch = await cleanBubbleAtPoint(imgSrc, marker.x, marker.y);
                                      if (isCancelled()) return;
                                      if (directPatch?.patchDataUrl) {
                                          cleanedPatch = directPatch;
                                      }
                                  }
                              }

                              if (cleanedPatch?.patchDataUrl) {
                                  const alreadyCleaned = currentPageDrawings.some(
                                      (s) =>
                                          s.isImagePatch &&
                                          s.rect &&
                                          Math.abs(s.rect.x - cleanedPatch!.rect.x) < 0.4 &&
                                          Math.abs(s.rect.y - cleanedPatch!.rect.y) < 0.4 &&
                                          Math.abs(s.rect.w - cleanedPatch!.rect.w) < 0.6 &&
                                          Math.abs(s.rect.h - cleanedPatch!.rect.h) < 0.6
                                  );
                                  if (!alreadyCleaned) {
                                      await preloadPatchImage(cleanedPatch.patchDataUrl);
                                      currentPageDrawings.push({
                                          points: [],
                                          color: cleanedPatch.sampledColor,
                                          size: 1,
                                          isEraser: false,
                                          isImagePatch: true,
                                          patchDataUrl: cleanedPatch.patchDataUrl,
                                          rect: cleanedPatch.rect,
                                      });
                                      cleanedCount++;
                                      pageDrawingsModified = true;
                                  }
                              }
                          } catch (cleanErr) {
                              console.warn(`Manual-mark clean failed on ${pName} #${marker.number}:`, cleanErr);
                          }
                      }

                      // Only paste if Auto Paste is ON AND this marker matched a line in the script.
                      // If NOT pasted, marker stays on the page!
                      if (!doAutoPaste || !isMatched) continue;

                      const scriptLine = marker.number >= 1 ? activeScriptLines[marker.number - 1] : undefined;
                      const overrideSplit = overrideTextByMarkerId.get(marker.id);
                      const rawDialogue = cleanSfxText(overrideSplit || scriptLine?.text || '');
                      if (rawDialogue && !isSfxText(rawDialogue)) {
                          const isOpenBg = cleanedPatch ? cleanedPatch.cleanType === 'text-cluster' : false;
                          const bi = cleanedPatch?.bubbleInterior;
                          const pageAspect = cleanedPatch?.pageAspectRatio || 1.4;
                          const siblingMarkers = pageMarkers.filter((m) => m.id !== marker.id);
                          const biDriftedToSibling =
                              bi &&
                              siblingMarkers.some((other) => {
                                  const dSelf = Math.hypot(bi.centerX - marker.x, (bi.centerY - marker.y) * pageAspect);
                                  const dOther = Math.hypot(bi.centerX - other.x, (bi.centerY - other.y) * pageAspect);
                                  return dOther < dSelf * 1.08;
                              });
                          const interiorNearMarker =
                              bi &&
                              !biDriftedToSibling &&
                              Math.abs(bi.centerX - marker.x) <= Math.max(14, bi.widthPct * 0.72) &&
                              Math.abs(bi.centerY - marker.y) <= Math.max(12, bi.heightPct * 0.72)
                                  ? bi
                                  : null;

                          let posX: number;
                          let posY: number;
                          let targetW: number;
                          let targetH: number;
                          let shapeHint: 'oval' | 'box' | 'open' = isOpenBg ? 'open' : 'oval';

                          if (activeCropRect) {
                              // Match the tight text-hugging rectangle's EXACT center, width & height for auto-paste
                              // so size & wrap mirror the original dialogue cleanly inside the rectangle!
                              const rectCx = activeCropRect.x + activeCropRect.w / 2;
                              const rectCy = activeCropRect.y + activeCropRect.h / 2;
                              shapeHint = isOpenBg ? 'open' : 'box';
                              posX = rectCx;
                              posY = rectCy;
                              targetW = Math.max(4, activeCropRect.w);
                              targetH = Math.max(0.8, activeCropRect.h);
                          } else {
                              posX = interiorNearMarker ? interiorNearMarker.centerX : safeAnchorX;
                              posY = interiorNearMarker ? interiorNearMarker.centerY : safeAnchorY;
                              targetW = interiorNearMarker
                                  ? (!isOpenBg
                                      ? Math.max(6, Math.min(82, interiorNearMarker.widthPct * 0.84))
                                      : Math.max(marker.width, interiorNearMarker.widthPct, cleanedPatch?.rect ? cleanedPatch.rect.w * 1.08 : 0))
                                  : Math.max(marker.width, cleanedPatch?.rect ? cleanedPatch.rect.w * 1.06 : marker.width);
                              targetH = interiorNearMarker
                                  ? (!isOpenBg
                                      ? Math.max(3.5, Math.min(70, interiorNearMarker.heightPct * 0.80))
                                      : Math.max(marker.height, interiorNearMarker.heightPct, cleanedPatch?.rect ? cleanedPatch.rect.h * 1.12 : 0))
                                  : Math.max(marker.height, cleanedPatch?.rect ? cleanedPatch.rect.h * 1.08 : marker.height);

                              // Bound width/height so closely connected sibling bubbles don't overlap each other
                              for (const other of siblingMarkers) {
                                  const dxPair = Math.abs(other.x - posX);
                                  const dyPair = Math.abs(other.y - posY);
                                  if (dyPair * pageAspect < 16 && dxPair > 4 && dxPair < targetW * 1.1) {
                                      targetW = Math.max(7, Math.min(targetW, dxPair * 0.92));
                                  }
                                  if (dxPair < 16 && dyPair > 2 && dyPair < targetH * 1.1) {
                                      targetH = Math.max(4, Math.min(targetH, dyPair * 0.92));
                                  }
                              }
                          }

                          // Only skip if a PRE-EXISTING dialogue already occupies this exact spot — never let two distinct markers in the same batch block each other!
                          const alreadyHasDialogue = currentPageTexts.some(
                              (t) => !t.isShape && preExistingTextIds.has(t.id) && Math.hypot(t.x - posX, t.y - posY) < 2.2
                          );

                          if (!alreadyHasDialogue) {
                              const formattedText = formatDialogueTextCase(rawDialogue, baseSettings.textCase);
                              const layout = activeCropRect
                                  ? fitDialogueExactToRect({
                                        text: formattedText,
                                        rectWidthPct: activeCropRect.w,
                                        rectHeightPct: activeCropRect.h,
                                        pageAspectRatio: cleanedPatch?.pageAspectRatio,
                                        fontFamily: baseSettings.fontFamily,
                                        fontWeight: baseSettings.fontWeight,
                                        fontStyle: baseSettings.fontStyle,
                                        lineHeightOffset: baseSettings.lineHeight,
                                        origLineCount: meta?.origLineCount,
                                        origFontSizePct: meta?.origFontSizePct,
                                    })
                                  : computePerfectBubbleTextLayout({
                                        text: formattedText,
                                        targetWidthPct: targetW,
                                        targetHeightPct: targetH,
                                        pageAspectRatio: cleanedPatch?.pageAspectRatio,
                                        baseFontSize: baseSettings.fontSize,
                                        fontFamily: baseSettings.fontFamily,
                                        fontWeight: baseSettings.fontWeight,
                                        fontStyle: baseSettings.fontStyle,
                                        lineHeightOffset: baseSettings.lineHeight,
                                        origFontSizePct: meta?.origFontSizePct,
                                        origWidthPct: cleanedPatch?.rect?.w && cleanedPatch.rect.w > 1.2
                                            ? cleanedPatch.rect.w
                                            : (interiorNearMarker ? targetW : Math.max(marker.width, targetW)),
                                        origHeightPct: cleanedPatch?.rect?.h && cleanedPatch.rect.h > 0.6
                                            ? cleanedPatch.rect.h
                                            : (interiorNearMarker ? targetH : Math.max(marker.height, targetH)),
                                        origLineCount: meta?.origLineCount,
                                        isOpenBackground: isOpenBg,
                                        centerX: posX,
                                        bubbleShapeHint: shapeHint,
                                    });

                              if (isOpenBg && !activeCropRect) {
                                  const minSafeX = Math.min(48, layout.width / 2 + 2.5);
                                  const maxSafeX = Math.max(52, 100 - layout.width / 2 - 2.5);
                                  posX = Math.max(minSafeX, Math.min(maxSafeX, posX));
                              }

                              const useAutoContrastText =
                                  !baseSettings.textColor ||
                                  baseSettings.textColor === 'auto' ||
                                  baseSettings.textColor === 'black' ||
                                  baseSettings.textColor === 'white';
                              const sampledForPaste = !cleanedPatch && useAutoContrastText
                                  ? samplePageColorFast(pName, posX, posY)
                                  : null;
                              const isDarkBg = cleanedPatch
                                  ? cleanedPatch.isDark
                                  : sampledForPaste?.textColor.toLowerCase() === '#ffffff';
                              const finalTextColor = useAutoContrastText
                                  ? (isDarkBg ? '#FFFFFF' : '#000000')
                                  : baseSettings.textColor;
                              const finalStrokeWidth = isLightTextColor(finalTextColor)
                                  ? 0
                                  : (isOpenBg && cleanedPatch?.hasTexturedArtBg)
                                      ? Math.max(2, baseSettings.strokeWidth || 0)
                                      : (baseSettings.strokeWidth || 0);

                              currentPageTexts.push({
                                  id: `manual_ocr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                                  text: formattedText,
                                  lText: scriptLine?.lText ? cleanSfxText(scriptLine.lText) : undefined,
                                  x: Number(posX.toFixed(3)),
                                  y: Number(posY.toFixed(3)),
                                  fontSize: layout.fontSize,
                                  scale: 1.0,
                                  width: activeCropRect ? Math.min(layout.width, targetW) : layout.width,
                                  height: undefined,
                                  rotation: 0,
                                  shape: 'rectangle',
                                  textAlign: activeCropRect ? 'center' : (baseSettings.textAlign || 'center'),
                                  strokeWidth: finalStrokeWidth,
                                  backgroundColor: 'transparent',
                                  textColor: finalTextColor,
                                  paddingX: 0,
                                  paddingY: 0,
                                  fontStyle: baseSettings.fontStyle,
                                  fontWeight: baseSettings.fontWeight,
                                  fontFamily: baseSettings.fontFamily,
                                  lineHeight: baseSettings.lineHeight,
                                  lineWrap: layout.lineWrap,
                              });
                              pastedCount++;
                              pageTextsModified = true;
                              pastedIds.add(marker.id);
                              if (marker.number > maxPastedScriptPos) {
                                  maxPastedScriptPos = marker.number;
                              }
                          }
                      }
                  }

                  if (pageDrawingsModified) {
                      nextDrawings[pName] = currentPageDrawings;
                      cleanedPages.push(pName);
                  }
                  if (pageTextsModified) {
                      nextPlacedTexts[pName] = currentPageTexts;
                  }
                  if (pastedIds.size > 0) {
                      const left = pageMarkers.filter((m) => !pastedIds.has(m.id));
                      if (left.length > 0) finalMap[pName] = left;
                      else delete finalMap[pName];
                  }
              }

              if (cleanedCount > 0) {
                  latestDrawings = nextDrawings;
                  drawingsRef.current = nextDrawings;
                  setDrawings(nextDrawings);
                  cleanedPages.forEach((pName) => redrawCanvas(pName));
              }
              if (pastedCount > 0) {
                  latestPlacedTexts = nextPlacedTexts;
                  placedTextsRef.current = nextPlacedTexts;
                  setPlacedTexts(nextPlacedTexts);
                  if (maxPastedScriptPos > 0) {
                      setCurrentScriptIndex((prev) => Math.max(prev, Math.min(activeScriptLines.length, maxPastedScriptPos)));
                  }
              }
          }

          if (isCancelled()) return;

          bubbleSelectionsRef.current = finalMap;
          setBubbleSelections(finalMap);
          addToHistory(latestPlacedTexts, latestDrawings, finalMap);
          setMarkerMode(false);

          const remainingAll: BubbleSelection[] = [];
          Object.values(finalMap).forEach((arr) => {
              if (Array.isArray(arr)) remainingAll.push(...arr);
          });
          if (remainingAll.length > 0) {
              remainingAll.sort((a, b) => a.number - b.number);
              const first = remainingAll[0];
              setTimeout(() => jumpToMarker(first), 80);
          }

          const unmatchedCount = Math.max(0, ocrEntries.length - matchedCount);
          const summaryParts = [
              cleanedCount > 0 ? `cleaned ${cleanedCount}` : '',
              pastedCount > 0 ? `pasted ${pastedCount}` : '',
              splitBubbleCount > 0 ? `${splitBubbleCount} split` : '',
          ].filter(Boolean).join(' & ');
          const missParts = [
              unmatchedCount > 0 ? `${unmatchedCount} unmatched` : '',
              ocrMissedCount > 0 ? `${ocrMissedCount} no OCR` : '',
          ].filter(Boolean).join(', ');
          setShowImportToast(
              `Matched ${matchedCount}/${ocrEntries.length} dialogue${ocrEntries.length > 1 ? 's' : ''}${summaryParts ? ` (${summaryParts})` : ''}${missParts ? ` · ${missParts} kept` : ''}`
          );
          setTimeout(() => setShowImportToast(null), 3800);
      } catch (err: any) {
          if (isCancelled()) return;
          console.error('Manual Marker OCR Match Error:', err);
          const shortErr = String(err?.message || err || '').slice(0, 80);
          setShowImportToast(shortErr ? `OCR match failed: ${shortErr}` : 'OCR match failed. Please try again.');
          setTimeout(() => setShowImportToast(null), 3500);
      } finally {
          if (autoMarkRunIdRef.current === runId) {
              setIsAutoMarking(false);
              setAutoMarkProgress(null);
          }
      }
  };

  useEffect(() => {
      const batchId = autoMarkBatchState.batchId;
      const chapterState = autoMarkBatchState.chapterStates[chapter.id];
      if (!batchId || !chapterState || chapterState.status !== 'completed') return;
      const key = `${batchId}:${chapter.id}`;
      if (appliedBatchKeysRef.current.has(key)) return;
      if (!chapterState.completedAt || chapterState.completedAt <= readerMountedAtRef.current) return;

      appliedBatchKeysRef.current.add(key);
      const finalMap = chapterState.bubbleSelections || {};
      let latestDrawings = drawingsRef.current;
      if (chapterState.drawings) {
          latestDrawings = { ...drawingsRef.current, ...chapterState.drawings };
          drawingsRef.current = latestDrawings;
          setDrawings(latestDrawings);
          Object.keys(chapterState.drawings).forEach((pName) => redrawCanvas(pName));
      }
      let latestTexts = placedTextsRef.current;
      if (chapterState.placedTexts) {
          latestTexts = { ...placedTextsRef.current, ...chapterState.placedTexts };
          placedTextsRef.current = latestTexts;
          setPlacedTexts(latestTexts);
      }
      bubbleSelectionsRef.current = finalMap;
      setBubbleSelections(finalMap);
      addToHistory(latestTexts, latestDrawings, finalMap);
      setMarkerMode(false);

      if (!selectedTextId && !isEditingText) {
          const allFinalMarkers: BubbleSelection[] = [];
          Object.values(finalMap).forEach((arr) => {
              if (Array.isArray(arr)) allFinalMarkers.push(...arr);
          });
          if (allFinalMarkers.length > 0) {
              allFinalMarkers.sort((a, b) => a.number - b.number);
              const firstMarker = allFinalMarkers[0];
              if (firstMarker) {
                  setTimeout(() => {
                      jumpToMarker(firstMarker);
                  }, 80);
              }
          }
      }

      const remaining = Math.max(0, autoMarkBatchState.totalChapters - autoMarkBatchState.completedChapters);
      const extraParts = [
          chapterState.cleanedCount && chapterState.cleanedCount > 0
              ? `cleaned ${chapterState.cleanedCount} bubble${chapterState.cleanedCount > 1 ? 's' : ''}`
              : '',
          chapterState.pastedCount && chapterState.pastedCount > 0
              ? `pasted ${chapterState.pastedCount} dialogue${chapterState.pastedCount > 1 ? 's' : ''}`
              : '',
      ].filter(Boolean);
      const cleanedText = extraParts.length > 0 ? ` (${extraParts.join(' & ')})` : '';
      setShowImportToast(
          chapterState.addedCount > 0
              ? (remaining > 0
                  ? `✨ Auto-marked ${chapterState.addedCount} dialogue${chapterState.addedCount > 1 ? 's' : ''}${cleanedText}! (${remaining} chapter${remaining > 1 ? 's' : ''} continuing in background)`
                  : `✨ Auto-marked ${chapterState.addedCount} dialogue${chapterState.addedCount > 1 ? 's' : ''}${cleanedText} across all chapters!`)
              : (remaining > 0
                  ? `No dialogues detected here. (${remaining} chapter${remaining > 1 ? 's' : ''} continuing in background)`
                  : `Auto-mark complete across all chapters!`)
      );
      setTimeout(() => setShowImportToast(null), 3200);
  }, [autoMarkBatchState, chapter.id]);

  const processMarkerDeselectionAndJump = (deselectedDialogue: PlacedDialogue | null | undefined, deselectedPageName: string | null) => {
      if (!deselectedDialogue || !deselectedPageName || !deselectedDialogue.text) return;

      const currentMap = bubbleSelectionsRef.current || {};
      const pageMarkers = currentMap[deselectedPageName] || [];
      if (pageMarkers.length === 0) return;

      // Check if the dialogue actually touches/overlaps any circle marker on this page
      let matchedMarker: BubbleSelection | null = null;
      let minDistance = Infinity;

      const pageEl = pageRefs.current[deselectedPageName];
      const textEl = pageEl?.querySelector(`[data-text-id="${deselectedDialogue.id}"]`) as HTMLElement | null;
      const shapeEl = (textEl?.querySelector('.background-shape') as HTMLElement | null) || textEl;

      if (pageEl && shapeEl) {
          const pageRect = pageEl.getBoundingClientRect();
          const boxRect = shapeEl.getBoundingClientRect();
          if (pageRect.width > 0 && pageRect.height > 0) {
              // Circle marker radius in screen pixels (~14px including border)
              const circleRadiusPx = 14;
              for (const m of pageMarkers) {
                  const markerScreenX = pageRect.left + (m.x / 100) * pageRect.width;
                  const markerScreenY = pageRect.top + (m.y / 100) * pageRect.height;

                  const touchesX = markerScreenX + circleRadiusPx >= boxRect.left && markerScreenX - circleRadiusPx <= boxRect.right;
                  const touchesY = markerScreenY + circleRadiusPx >= boxRect.top && markerScreenY - circleRadiusPx <= boxRect.bottom;

                  if (touchesX && touchesY) {
                      const dist = Math.hypot(m.x - deselectedDialogue.x, m.y - deselectedDialogue.y);
                      if (dist < minDistance) {
                          minDistance = dist;
                          matchedMarker = m;
                      }
                  }
              }
          }
      } else {
          // Fallback bounding box check in percentage coordinates
          const halfW = ((deselectedDialogue.width || 22) * (deselectedDialogue.scale || 1)) / 2 + 2.5;
          const halfH = ((deselectedDialogue.height || 8) * (deselectedDialogue.scale || 1)) / 2 + 2.5;
          for (const m of pageMarkers) {
              const dx = Math.abs(m.x - deselectedDialogue.x);
              const dy = Math.abs(m.y - deselectedDialogue.y);
              if (dx <= halfW && dy <= halfH) {
                  const dist = Math.hypot(dx, dy);
                  if (dist < minDistance) {
                      minDistance = dist;
                      matchedMarker = m;
                  }
              }
          }
      }

      // Only remove and jump if the dialogue actually touches a circle marker!
      if (!matchedMarker) return;

      const removedNumber = matchedMarker.number;
      const removedId = matchedMarker.id;

      // Remove this circle marker
      const updatedPageMarkers = pageMarkers.filter(m => m.id !== removedId);
      const updatedMap: Record<string, BubbleSelection[]> = {
          ...currentMap,
          [deselectedPageName]: updatedPageMarkers
      };

      bubbleSelectionsRef.current = updatedMap;
      setBubbleSelections(updatedMap);
      addToHistory(placedTextsRef.current, drawingsRef.current, updatedMap);

      // Find the next numbered circle across all pages
      const allRemaining: BubbleSelection[] = [];
      Object.values(updatedMap).forEach(arr => {
          if (Array.isArray(arr)) allRemaining.push(...arr);
      });

      if (allRemaining.length === 0) return;

      allRemaining.sort((a, b) => a.number - b.number);
      const nextMarker = allRemaining.find(m => m.number > removedNumber) || allRemaining[0];

      if (nextMarker) {
          jumpToMarker(nextMarker);
      }
  };

  const handleImageClick = async (e: React.MouseEvent, pageName: string) => {
      // Logic for deselection: If we were dragging text, don't deselect.
      if (gestureState.current.isDragging || gestureState.current.isPinching || gestureState.current.isDraggingText || (gestureState.current as any).justFinishedDragging || isDrawingModeRef.current) return;

      // Numbered Circle Marker Mode: Add sequential numbered circle on tap, or remove & renumber if tapping an existing circle
      if (isMarkerModeRef.current) {
          if (clickTimeoutRef.current) {
              clearTimeout(clickTimeoutRef.current);
              clickTimeoutRef.current = null;
          }
          if (selectedTextId) {
              setSelectedTextId(null);
              setSelectedPageName(null);
          }
          const rect = e.currentTarget.getBoundingClientRect();
          const xPercent = ((e.clientX - rect.left) / rect.width) * 100;
          const yPercent = ((e.clientY - rect.top) / rect.height) * 100;

          const currentMap = bubbleSelectionsRef.current || {};
          const pageMarkers = currentMap[pageName] || [];

          // Check if user tapped on or very close to an existing circle marker on this page to remove it
          const hitRadiusPx = 18;
          let hitMarker: BubbleSelection | null = null;
          let closestHitDist = Infinity;

          for (const m of pageMarkers) {
              const mPxX = (m.x / 100) * rect.width;
              const mPxY = (m.y / 100) * rect.height;
              const tapPxX = e.clientX - rect.left;
              const tapPxY = e.clientY - rect.top;
              const distPx = Math.hypot(mPxX - tapPxX, mPxY - tapPxY);
              if (distPx <= hitRadiusPx && distPx < closestHitDist) {
                  closestHitDist = distPx;
                  hitMarker = m;
              }
          }

          if (hitMarker) {
              handleRemoveAndRenumberMarker(pageName, hitMarker.id);
              return;
          }

          let maxNum = 0;
          Object.values(currentMap).forEach(arr => {
              if (Array.isArray(arr)) {
                  arr.forEach(m => {
                      if (m.number > maxNum) maxNum = m.number;
                  });
              }
          });

          const defaultCropRect = markRectModeRef.current
              ? (() => {
                    const wPct = Math.min(60, Math.max(10, (Math.max(76, Math.min(180, rect.width * 0.26)) / Math.max(1, rect.width)) * 100));
                    const hPct = Math.min(30, Math.max(2, (Math.max(44, Math.min(100, rect.width * 0.13)) / Math.max(1, rect.height)) * 100));
                    return {
                        x: Number(Math.max(0, Math.min(100 - wPct, xPercent - wPct / 2)).toFixed(3)),
                        y: Number(Math.max(0, Math.min(100 - hPct, yPercent - hPct / 2)).toFixed(3)),
                        w: Number(wPct.toFixed(3)),
                        h: Number(hPct.toFixed(3)),
                    };
                })()
              : undefined;

          const newMarker: BubbleSelection = {
              id: `marker_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              number: maxNum + 1,
              x: xPercent,
              y: yPercent,
              width: defaultCropRect ? defaultCropRect.w : 6,
              height: defaultCropRect ? defaultCropRect.h : 6,
              pageName,
              ...(defaultCropRect ? { cropRect: defaultCropRect } : {}),
          };

          const updatedMap: Record<string, BubbleSelection[]> = {
              ...currentMap,
              [pageName]: [...pageMarkers, newMarker]
          };

          bubbleSelectionsRef.current = updatedMap;
          setBubbleSelections(updatedMap);
          addToHistory(placedTextsRef.current, drawingsRef.current, updatedMap);
          return;
      }

      // 1-Tap Bubble Clean Mode: Pixel-exact text glyph removal inside tapped bubble
      if (isBubbleCleanModeRef.current) {
          if (clickTimeoutRef.current) {
              clearTimeout(clickTimeoutRef.current);
              clickTimeoutRef.current = null;
          }
          if (gestureState.current.longPressTriggered) {
              gestureState.current.longPressTriggered = false;
              return;
          }
          if (selectedTextId) {
              setSelectedTextId(null);
              setSelectedPageName(null);
              setIsTextToolsMinimized(true);
              return;
          }

          const imgSrc = imagesRef.current[pageName] || images[pageName];
          if (!imgSrc) return;

          const rect = e.currentTarget.getBoundingClientRect();
          const xPercent = ((e.clientX - rect.left) / (rect.width || 1)) * 100;
          const yPercent = ((e.clientY - rect.top) / (rect.height || 1)) * 100;

          const liveImg = (e.currentTarget.querySelector?.('img') as HTMLImageElement | null) || null;
          if (isManualCleaningRef.current) return;
          isManualCleaningRef.current = true;
          try {
              const cleaned = await cleanBubbleAtPoint(imgSrc, xPercent, yPercent, undefined, liveImg);
              if (!cleaned || !cleaned.patchDataUrl) {
                  setShowImportToast("No dialogue text detected at tap point");
                  setTimeout(() => setShowImportToast(null), 1800);
                  return;
              }

              const currentPageDrawings = drawingsRef.current[pageName] || [];
              const alreadyCleaned = currentPageDrawings.some(
                  (s) =>
                      s.isImagePatch &&
                      s.rect &&
                      Math.abs(s.rect.x - cleaned.rect.x) < 0.4 &&
                      Math.abs(s.rect.y - cleaned.rect.y) < 0.4 &&
                      Math.abs(s.rect.w - cleaned.rect.w) < 0.6 &&
                      Math.abs(s.rect.h - cleaned.rect.h) < 0.6
              );
              if (alreadyCleaned) {
                  return;
              }

              await preloadPatchImage(cleaned.patchDataUrl);

              const cleanStroke: PenStroke = {
                  points: [],
                  color: cleaned.sampledColor,
                  size: 1,
                  isEraser: false,
                  isImagePatch: true,
                  patchDataUrl: cleaned.patchDataUrl,
                  rect: cleaned.rect,
              };

              let updatedDrawings = {
                  ...drawingsRef.current,
                  [pageName]: [...currentPageDrawings, cleanStroke],
              };

              // Seam Auto-Clean Continuation (Webtoon Mode):
              // If the cleaned bubble/patch touches the top or bottom seam of the page,
              // automatically continue cleaning the matching split half on the adjacent page in 1 click!
              const seamRedrawPages: string[] = [pageName];
              if (mode === 'webtoon' && cleaned.rect) {
                  const pIdx = allPages.indexOf(pageName);
                  const seamX = Math.max(2, Math.min(98, cleaned.rect.x + cleaned.rect.w / 2));
                  const seamChecks: Array<{ adjPage: string; probeY: number; edge: 'top' | 'bottom' }> = [];
                  if (pIdx !== -1 && pIdx < allPages.length - 1 && cleaned.rect.y + cleaned.rect.h >= 96.5) {
                      seamChecks.push({ adjPage: allPages[pIdx + 1], probeY: 2.5, edge: 'top' });
                  }
                  if (pIdx > 0 && cleaned.rect.y <= 3.5) {
                      seamChecks.push({ adjPage: allPages[pIdx - 1], probeY: 97.5, edge: 'bottom' });
                  }
                  for (const sc of seamChecks) {
                      const adjSrc = imagesRef.current[sc.adjPage] || images[sc.adjPage];
                      if (!adjSrc) continue;
                      try {
                          const adjCleaned = await cleanBubbleAtPoint(adjSrc, seamX, sc.probeY);
                          if (!adjCleaned || !adjCleaned.patchDataUrl || !adjCleaned.rect) continue;
                          const touchesSeam =
                              sc.edge === 'top'
                                  ? adjCleaned.rect.y <= 6.5
                                  : adjCleaned.rect.y + adjCleaned.rect.h >= 93.5;
                          if (!touchesSeam) continue;

                          const adjDrawings = updatedDrawings[sc.adjPage] || [];
                          const dupAdj = adjDrawings.some(
                              (s) =>
                                  s.isImagePatch &&
                                  s.rect &&
                                  Math.abs(s.rect.x - adjCleaned.rect.x) < 0.6 &&
                                  Math.abs(s.rect.y - adjCleaned.rect.y) < 0.6
                          );
                          if (dupAdj) continue;

                          await preloadPatchImage(adjCleaned.patchDataUrl);
                          updatedDrawings = {
                              ...updatedDrawings,
                              [sc.adjPage]: [
                                  ...adjDrawings,
                                  {
                                      points: [],
                                      color: adjCleaned.sampledColor,
                                      size: 1,
                                      isEraser: false,
                                      isImagePatch: true,
                                      patchDataUrl: adjCleaned.patchDataUrl,
                                      rect: adjCleaned.rect,
                                  },
                              ],
                          };
                          seamRedrawPages.push(sc.adjPage);
                      } catch {
                          // Never block the primary page clean if neighbor continuation fails
                      }
                  }
              }

              drawingsRef.current = updatedDrawings;

              // When Clean Mode auto-paste switch is OFF, only clean the tapped bubble/dialogue (no paste, no script advance)
              if (!autoPasteOnCleanModeRef.current) {
                  setDrawings(updatedDrawings);
                  addToHistory(placedTextsRef.current, updatedDrawings);
                  seamRedrawPages.forEach((p) => redrawCanvas(p));
                  return;
              }

              // Paste current script dialogue ONLY after bubble cleaning actually succeeded
              let updatedTexts = placedTextsRef.current;
              let textToPaste = "TEXT";
              let autoAdvance = false;
              let lTextToPaste: string | undefined = undefined;
              let usedScriptIndex = scriptIndexRef.current;
              const nextItem = getNextCleanDialogueToPaste();
              if (nextItem.found) {
                  textToPaste = nextItem.text;
                  lTextToPaste = nextItem.lText;
                  autoAdvance = true;
                  usedScriptIndex = nextItem.index;
                  scriptIndexRef.current = nextItem.index;
              }

              const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
              const baseSettings = {
                  fontSize: activePreset ? activePreset.fontSize : defaultFontSize,
                  strokeWidth: activePreset ? activePreset.strokeWidth : defaultStrokeWidth,
                  textColor: defaultTextColor,
                  fontStyle: activePreset ? activePreset.fontStyle : defaultFontStyle,
                  fontWeight: activePreset ? activePreset.fontWeight : defaultFontWeight,
                  fontFamily: activePreset ? activePreset.fontFamily : defaultFontFamily,
                  lineHeight: activePreset ? activePreset.lineHeight : defaultLineHeight,
                  textAlign: activePreset ? activePreset.textAlign : defaultTextAlign,
                  textCase: activePreset?.textCase || defaultTextCase,
              };

              // Never block instant paste on font download/IndexedDB — warm font in background instead
              if (baseSettings.fontFamily) {
                  ensureFontLoaded(baseSettings.fontFamily, { cacheOffline: true })
                      .then((fontLoaded) => {
                          if (fontLoaded) clearWordWidthCache();
                      })
                      .catch(() => {});
              }

              const isOpenBg = cleaned.cleanType === 'text-cluster';
              const bi = cleaned.bubbleInterior;
              // Accept bubbleInterior whenever the user tapped anywhere inside that bubble/lobe ellipse
              // (even near an edge or corner of a tall connected bubble) so pasted dialogue always snaps dead-center!
              const tapInBubbleEllipse = (() => {
                  if (!bi) return false;
                  const halfW = Math.max(12, bi.widthPct * 0.78);
                  const halfH = Math.max(10, bi.heightPct * 0.85);
                  const dxN = (xPercent - bi.centerX) / halfW;
                  const dyN = (yPercent - bi.centerY) / halfH;
                  return dxN * dxN + dyN * dyN <= 1.25;
              })();
              const interiorNearTap = tapInBubbleEllipse ? bi! : null;
              let posX = interiorNearTap
                  ? interiorNearTap.centerX
                  : (cleaned.rect ? cleaned.rect.x + cleaned.rect.w / 2 : xPercent);
              const posY = interiorNearTap
                  ? interiorNearTap.centerY
                  : (cleaned.rect ? cleaned.rect.y + cleaned.rect.h / 2 : yPercent);
              const targetW = interiorNearTap
                  ? Math.max(8, Math.min(84, interiorNearTap.widthPct * 0.90))
                  : (cleaned.rect ? Math.max(isOpenBg ? 14 : 10, Math.min(82, cleaned.rect.w * 1.12)) : 18);
              const targetH = interiorNearTap
                  ? Math.max(4.5, Math.min(72, interiorNearTap.heightPct * 0.86))
                  : (cleaned.rect ? Math.max(5.5, Math.min(70, cleaned.rect.h * 1.18)) : 8);

              const formattedText = formatDialogueTextCase(textToPaste, baseSettings.textCase);
              const layout = computePerfectBubbleTextLayout({
                  text: formattedText,
                  targetWidthPct: targetW,
                  targetHeightPct: targetH,
                  pageAspectRatio: cleaned.pageAspectRatio,
                  baseFontSize: baseSettings.fontSize,
                  fontFamily: baseSettings.fontFamily,
                  fontWeight: baseSettings.fontWeight,
                  fontStyle: baseSettings.fontStyle,
                  lineHeightOffset: baseSettings.lineHeight,
                  origWidthPct: interiorNearTap ? targetW : (cleaned.rect?.w || 0),
                  origHeightPct: interiorNearTap ? targetH : (cleaned.rect?.h || 0),
                  isOpenBackground: isOpenBg,
                  centerX: posX,
              });

              if (isOpenBg) {
                  const minSafeX = Math.min(48, layout.width / 2 + 2.5);
                  const maxSafeX = Math.max(52, 100 - layout.width / 2 - 2.5);
                  posX = Math.max(minSafeX, Math.min(maxSafeX, posX));
              }

              const useAutoContrastText =
                  !baseSettings.textColor ||
                  baseSettings.textColor === 'auto' ||
                  baseSettings.textColor === 'black' ||
                  baseSettings.textColor === 'white';
              const finalTextColor: string = useAutoContrastText
                  ? (cleaned.isDark ? '#FFFFFF' : '#000000')
                  : baseSettings.textColor;
              const finalStrokeWidth: number = isLightTextColor(finalTextColor)
                  ? 0
                  : (isOpenBg && cleaned.hasTexturedArtBg)
                      ? Math.max(2, baseSettings.strokeWidth || 0)
                      : (baseSettings.strokeWidth || 0);

              const newText: PlacedDialogue = {
                  id: `auto_clean_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                  text: formattedText,
                  lText: lTextToPaste,
                  x: Number(posX.toFixed(3)),
                  y: Number(posY.toFixed(3)),
                  fontSize: layout.fontSize,
                  scale: 1.0,
                  width: layout.width,
                  height: undefined,
                  rotation: 0,
                  shape: 'rectangle',
                  textAlign: baseSettings.textAlign || 'center',
                  strokeWidth: finalStrokeWidth,
                  backgroundColor: 'transparent',
                  textColor: finalTextColor,
                  paddingX: 0,
                  paddingY: 0,
                  fontStyle: baseSettings.fontStyle,
                  fontWeight: baseSettings.fontWeight,
                  fontFamily: baseSettings.fontFamily,
                  lineHeight: baseSettings.lineHeight,
                  lineWrap: layout.lineWrap
              };

              updatedTexts = {
                  ...placedTextsRef.current,
                  [pageName]: [...(placedTextsRef.current[pageName] || []), newText]
              };
              placedTextsRef.current = updatedTexts;
              setPlacedTexts(updatedTexts);
              addToHistory(updatedTexts, updatedDrawings);
              redrawCanvas(pageName);
              setSelectedTextId(newText.id);
              setSelectedPageName(pageName);
              setIsTextToolsMinimized(true);
              if (activePreset) setActivePresetId(activePreset.id);
              if (autoAdvance) {
                  setCurrentScriptIndex(prev => {
                      let nextIdx = Math.max(prev, usedScriptIndex) + 1;
                      while (nextIdx < scriptLines.length && isSfxText(scriptLines[nextIdx]?.text || '')) {
                          nextIdx++;
                      }
                      return Math.min(nextIdx, scriptLines.length);
                  });
              }
          } finally {
              isManualCleaningRef.current = false;
          }
          return;
      }

      if (selectedTextId) {
          const selectedText = selectedPageName ? placedTextsRef.current[selectedPageName]?.find(t => t.id === selectedTextId) : null;
          const isShape = selectedText && (selectedText.isShape || selectedText.text === "");
          
          if (isShape && selectedText.text === "" && selectedPageName) {
              const x = selectedText.x;
              const y = selectedText.y;
              const page = selectedPageName;
              
              setSelectedTextId(null);
              setSelectedPageName(null);
              
              if (isAutoPasteEnabled) {
                  let textToPaste = "TEXT"; let autoAdvance = false; let lTextToPaste: string | undefined = undefined;
                  let usedScriptIndex = scriptIndexRef.current;
                  const nextItem = getNextCleanDialogueToPaste();
                  if (nextItem.found) { 
                      textToPaste = nextItem.text; 
                      lTextToPaste = nextItem.lText;
                      autoAdvance = true; 
                      usedScriptIndex = nextItem.index;
                      scriptIndexRef.current = nextItem.index;
                  }
                  
                  const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
                  const wordCount = textToPaste.trim().split(/\s+/).length;
                  const isShortText = wordCount <= 3;

                  const baseSettings = {
                      fontSize: defaultFontSize,
                      strokeWidth: defaultStrokeWidth,
                      backgroundColor: defaultBgColor,
                      textColor: defaultTextColor,
                      paddingX: defaultPaddingX,
                      paddingY: defaultPaddingY,
                      fontStyle: defaultFontStyle,
                      fontWeight: defaultFontWeight,
                      fontFamily: defaultFontFamily,
                      lineHeight: defaultLineHeight,
                      shape: defaultShape,
                      textAlign: defaultTextAlign,
                      lineWrap: defaultLineWrap
                  };

                  const formattedShapeText = formatTextCase(textToPaste, defaultTextCase);
                  const effectiveWidth = selectedText.width * (selectedText.scale || 1.0);
                  const calculatedFontSize = Math.max(1.2, Math.min(baseSettings.fontSize, effectiveWidth * 0.12));
                  const shapeSmartWrap = calculateSmartDialogueWrap(formattedShapeText, {
                      fontSize: calculatedFontSize,
                      fontFamily: baseSettings.fontFamily,
                      fontWeight: baseSettings.fontWeight,
                      fontStyle: baseSettings.fontStyle,
                      lineHeight: baseSettings.lineHeight,
                      targetLines: 'auto'
                  });

                  // Create a NEW dialogue object on top of the shape
                  const newId = Math.random().toString(36).substr(2, 9);
                  const newText: PlacedDialogue = {
                      id: newId,
                      text: formattedShapeText,
                      lText: lTextToPaste,
                      x: selectedText.x,
                      y: selectedText.y,
                      fontSize: calculatedFontSize,
                      scale: 1.0,
                      width: shapeSmartWrap.width,
                      rotation: selectedText.rotation || 0,
                      shape: selectedText.shape || baseSettings.shape,
                      textAlign: baseSettings.textAlign,
                      strokeWidth: baseSettings.strokeWidth,
                      backgroundColor: baseSettings.backgroundColor,
                      textColor: baseSettings.textColor,
                      paddingX: baseSettings.paddingX,
                      paddingY: baseSettings.paddingY,
                      fontStyle: baseSettings.fontStyle,
                      fontWeight: baseSettings.fontWeight,
                      fontFamily: baseSettings.fontFamily,
                      lineHeight: baseSettings.lineHeight,
                      lineWrap: shapeSmartWrap.lineWrap
                  };

                  // Mark the shape as "filled" in the manager without changing its text
                  const updatedTexts = { 
                      ...placedTextsRef.current, 
                      [page]: [
                          ...(placedTextsRef.current[page] || []).map(t => 
                              t.id === selectedTextId ? { ...t, isUsedInManager: true } : t
                          ),
                          newText
                      ]
                  };
                  
                  setPlacedTexts(updatedTexts); 
                  addToHistory(updatedTexts, drawings); 
                  
                  // Disable auto-selection as requested
                  setSelectedTextId(null);
                  setSelectedPageName(null); 
                  
                  setIsTextToolsMinimized(true); 
                  if (activePreset) setActivePresetId(activePreset.id);
                  if (autoAdvance) {
                      setCurrentScriptIndex(prev => {
                          let nextIdx = Math.max(prev, usedScriptIndex) + 1;
                          while (nextIdx < scriptLines.length && isSfxText(scriptLines[nextIdx]?.text || '')) {
                              nextIdx++;
                          }
                          return Math.min(nextIdx, scriptLines.length);
                      });
                  }
              }
              return;
          }

          const deselectedDialogue = selectedText;
          const deselectedPage = selectedPageName;

          setSelectedTextId(null); 
          setSelectedPageName(null); 
          setIsTextToolsMinimized(true); 

          processMarkerDeselectionAndJump(deselectedDialogue, deselectedPage);
          return; 
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const xPercent = ((e.clientX - rect.left) / rect.width) * 100;
      const yPercent = ((e.clientY - rect.top) / rect.height) * 100;

      if (clickTimeoutRef.current) {
          clearTimeout(clickTimeoutRef.current);
          clickTimeoutRef.current = null;
      }
      
      if (gestureState.current.longPressTriggered) {
          gestureState.current.longPressTriggered = false;
          return;
      }

      clickTimeoutRef.current = setTimeout(() => {
          clickTimeoutRef.current = null;

          let textToPaste = "TEXT"; let autoAdvance = false; let lTextToPaste: string | undefined = undefined;
          let usedScriptIndex = scriptIndexRef.current;
          const nextItem = getNextCleanDialogueToPaste();
          if (nextItem.found) { 
              textToPaste = nextItem.text; 
              lTextToPaste = nextItem.lText;
              autoAdvance = true; 
              usedScriptIndex = nextItem.index;
              scriptIndexRef.current = nextItem.index;
          }
          
          const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
          const isShortText = textToPaste.trim().split(/\s+/).length <= 3;
          
          const baseSettings = {
              fontSize: activePreset ? activePreset.fontSize : defaultFontSize,
              strokeWidth: activePreset ? activePreset.strokeWidth : defaultStrokeWidth,
              backgroundColor: defaultBgColor,
              textColor: defaultTextColor,
              paddingX: defaultPaddingX,
              paddingY: defaultPaddingY,
              fontStyle: activePreset ? activePreset.fontStyle : defaultFontStyle,
              fontWeight: activePreset ? activePreset.fontWeight : defaultFontWeight,
              fontFamily: activePreset ? activePreset.fontFamily : defaultFontFamily,
              lineHeight: activePreset ? activePreset.lineHeight : defaultLineHeight,
              shape: activePreset ? activePreset.shape : defaultShape,
              textAlign: activePreset ? activePreset.textAlign : defaultTextAlign,
              lineWrap: activePreset ? activePreset.lineWrap : defaultLineWrap
          };

          const formattedText = formatTextCase(textToPaste, defaultTextCase);
          const smartWrap = calculateSmartDialogueWrap(formattedText, {
              fontSize: baseSettings.fontSize,
              fontFamily: baseSettings.fontFamily,
              fontWeight: baseSettings.fontWeight,
              fontStyle: baseSettings.fontStyle,
              lineHeight: baseSettings.lineHeight,
              targetLines: 'auto'
          });

          let finalBgColor: BackgroundColor = isClearModeOn ? 'transparent' : baseSettings.backgroundColor;
          let finalTextColor: string = baseSettings.textColor;
          let finalStrokeWidth: number = baseSettings.strokeWidth;

          if (!isClearModeOn) {
              const sampled = samplePageColorFast(pageName, xPercent, yPercent);
              const overlayHitFallback = !sampled && getDrawingOverlayHit(pageName, xPercent, yPercent).hit;
              if (sampled) {
                  if (baseSettings.textColor === 'auto' || !baseSettings.textColor || baseSettings.textColor === 'black' || baseSettings.textColor === 'white') {
                      finalTextColor = sampled.textColor;
                  }
                  if (sampled.isFromOverlay || (hideCleanOverlays && getDrawingOverlayHit(pageName, xPercent, yPercent).hit)) {
                      finalBgColor = 'transparent';
                      finalStrokeWidth = isLightTextColor(finalTextColor) ? 0 : Math.max(2, baseSettings.strokeWidth || 0);
                  } else {
                      finalBgColor = sampled.bgColor;
                  }
              } else if (overlayHitFallback) {
                  finalBgColor = 'transparent';
                  finalStrokeWidth = isLightTextColor(finalTextColor) ? 0 : Math.max(2, baseSettings.strokeWidth || 0);
              }
          }
          if (isLightTextColor(finalTextColor)) {
              finalStrokeWidth = 0;
          }

          const newText: PlacedDialogue = { 
              id: Math.random().toString(36).substr(2, 9), 
              text: formattedText, 
              lText: lTextToPaste,
              x: xPercent, 
              y: yPercent, 
              fontSize: baseSettings.fontSize, 
              scale: 1.0, 
              width: smartWrap.width, 
              height: undefined,
              rotation: 0, 
              shape: baseSettings.shape, 
              textAlign: baseSettings.textAlign, 
              strokeWidth: finalStrokeWidth, 
              backgroundColor: finalBgColor, 
              textColor: finalTextColor,
              paddingX: baseSettings.paddingX, 
              paddingY: baseSettings.paddingY, 
              fontStyle: baseSettings.fontStyle, 
              fontWeight: baseSettings.fontWeight, 
              fontFamily: baseSettings.fontFamily, 
              lineHeight: baseSettings.lineHeight,
              lineWrap: smartWrap.lineWrap
          };
          const currentPlaced = placedTextsRef.current;
          const updatedTexts = { ...currentPlaced, [pageName]: [...(currentPlaced[pageName] || []), newText] };
          setPlacedTexts(updatedTexts); 
          addToHistory(updatedTexts, drawingsRef.current); 
          setSelectedTextId(newText.id); 
          setSelectedPageName(pageName); 
          setIsTextToolsMinimized(true); 
          if (activePreset) setActivePresetId(activePreset.id);
          if (autoAdvance) {
              setCurrentScriptIndex(prev => {
                  let nextIdx = Math.max(prev, usedScriptIndex) + 1;
                  while (nextIdx < scriptLines.length && isSfxText(scriptLines[nextIdx]?.text || '')) {
                      nextIdx++;
                  }
                  return Math.min(nextIdx, scriptLines.length);
              });
          }
      }, 250);
  };

  const handleZoomReset = () => {
      const container = containerRef.current;
      const content = contentRef.current;
      if (!container || !content) return;

      if (mode === 'manga') {
          content.style.transition = 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)';
          viewStateRef.current = { scale: 1, translate: { x: 0, y: 0 }, rotation: 0 };
          setScale(1);
          setTranslate({ x: 0, y: 0 });
          setRotation(0);
          content.style.transform = `translate3d(0px, 0px, 0px) scale(1) rotate(0deg)`;
          setTimeout(() => {
              if (contentRef.current) {
                  contentRef.current.style.transition = 'none';
                  contentRef.current.style.transform = 'none';
                  contentRef.current.style.willChange = 'auto';
              }
          }, 220);
          return;
      }

      const currentScale = viewStateRef.current.scale || scale || 1;
      const containerRect = container.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();

      // Distance from top of content to center of viewport in screen space
      const distFromContentTop = (containerRect.height / 2) - (contentRect.top - containerRect.top);

      // Convert distance to unscaled content space
      const unscaledDistFromTop = distFromContentTop / currentScale;

      // Target scroll top so unscaledDistFromTop sits exactly at center of viewport
      const targetScrollTop = unscaledDistFromTop - (containerRect.height / 2);
      const newScrollTop = Math.max(0, targetScrollTop);

      content.style.transition = 'none';

      // Reset scale to 1 and translate to (0,0) for perfect fit and no horizontal offset
      viewStateRef.current = { scale: 1, translate: { x: 0, y: 0 }, rotation: 0 };
      setScale(1);
      setTranslate({ x: 0, y: 0 });
      setRotation(0);
      content.style.transform = 'none';
      content.style.willChange = 'auto';

      // Set container scroll top immediately
      container.scrollTop = newScrollTop;
  };

  const handleImageDoubleClick = (e: React.MouseEvent, pageName: string) => { 
      if (isDrawingModeRef.current || isMarkerModeRef.current || isBubbleCleanModeRef.current) return; 
      if (clickTimeoutRef.current) { clearTimeout(clickTimeoutRef.current); clickTimeoutRef.current = null; } 
      const rect = e.currentTarget.getBoundingClientRect(); 
      const x = ((e.clientX - rect.left) / rect.width) * 100; 
      const y = ((e.clientY - rect.top) / rect.height) * 100; 
      
      // Use active preset if available, otherwise default to first
      const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
      if (activePreset) setActivePresetId(activePreset.id);
      
      setSelectedTextId(null);
      setSelectedPageName(null);

      setPendingTextPosition({ pageName, x, y }); 
      setEditingTextValue(''); 
      setIsEditingText(true); 
  };

  const handleCreateMarkerWithRect = React.useCallback((pageName: string, cropRect: { x: number; y: number; w: number; h: number }) => {
      const currentMap = bubbleSelectionsRef.current || {};
      const pageMarkers = currentMap[pageName] || [];
      let maxNum = 0;
      Object.values(currentMap).forEach((arr) => {
          if (Array.isArray(arr)) {
              arr.forEach((m) => {
                  if (m.number > maxNum) maxNum = m.number;
              });
          }
      });

      const newMarker: BubbleSelection = {
          id: `marker_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          number: maxNum + 1,
          x: Number((cropRect.x + cropRect.w / 2).toFixed(3)),
          y: Number((cropRect.y + cropRect.h / 2).toFixed(3)),
          width: cropRect.w,
          height: cropRect.h,
          pageName,
          cropRect: { ...cropRect },
      };

      const updatedMap: Record<string, BubbleSelection[]> = {
          ...currentMap,
          [pageName]: [...pageMarkers, newMarker],
      };
      bubbleSelectionsRef.current = updatedMap;
      setBubbleSelections(updatedMap);
      addToHistory(placedTextsRef.current, drawingsRef.current, updatedMap);
  }, [addToHistory]);

  const handleCustomRectDrawStateChange = React.useCallback((active: boolean) => {
      isDrawingCustomRectRef.current = active;
      if (active) {
          gestureState.current.isDragging = false;
          gestureState.current.isPinching = false;
      }
  }, []);

  const handleImageClickRef = useRef(handleImageClick);
  handleImageClickRef.current = handleImageClick;
  const onPageImageClick = React.useCallback((e: React.MouseEvent, pageName: string) => {
      return handleImageClickRef.current(e, pageName);
  }, []);

  const handleImageDoubleClickRef = useRef(handleImageDoubleClick);
  handleImageDoubleClickRef.current = handleImageDoubleClick;
  const onPageImageDoubleClick = React.useCallback((e: React.MouseEvent, pageName: string) => {
      return handleImageDoubleClickRef.current(e, pageName);
  }, []);

  const handleUpdateText = React.useCallback((pageName: string, id: string, updates: Partial<PlacedDialogue>, saveToHistory = false) => { 
      // Update global defaults if dimensional updates are received
      if (updates.width !== undefined) {
          setDefaultWidth(updates.width);
          saveGlobalSettings({ width: updates.width } as any);
      }
      if (updates.height !== undefined) {
          setDefaultHeight(updates.height);
          saveGlobalSettings({ height: updates.height } as any);
      }
      if (updates.scale !== undefined) {
          setDefaultScale(updates.scale);
          saveGlobalSettings({ scale: updates.scale } as any);
      }
      if (updates.paddingX !== undefined) {
          setDefaultPaddingX(updates.paddingX);
          saveGlobalSettings({ paddingX: updates.paddingX });
      }
      if (updates.paddingY !== undefined) {
          setDefaultPaddingY(updates.paddingY);
          saveGlobalSettings({ paddingY: updates.paddingY });
      }

      setPlacedTexts(prev => { 
          let targetPage = pageName;
          if (!targetPage || !prev[targetPage]?.some(t => t.id === id)) {
              for (const [p, texts] of Object.entries(prev)) {
                  if ((texts as PlacedDialogue[]).some(t => t.id === id)) {
                      targetPage = p;
                      break;
                  }
              }
          }
          if (!targetPage) return prev;

          const pageTexts = prev[targetPage] || [];
          const updatedPageTexts = pageTexts.map(t => {
              if (t.id === id) {
                  const updated = { ...t, ...updates };
                  // If it's a shape (empty text), update the default shape properties too
                  if (updated.text === "") {
                      if (updates.width !== undefined) setDefaultShapeWidth(updates.width);
                      if (updates.height !== undefined) setDefaultShapeHeight(updates.height);
                      if (updates.paddingX !== undefined) setDefaultShapePaddingX(updates.paddingX);
                      if (updates.paddingY !== undefined) setDefaultShapePaddingY(updates.paddingY);
                      if (updates.shape !== undefined) setShapeDefaultShape(updates.shape);
                      if (updates.backgroundColor !== undefined) setShapeDefaultBgColor(updates.backgroundColor);
                  }
                  return updated;
              }
              return t;
          });
          const newState = { ...prev, [targetPage]: updatedPageTexts }; 
          if (saveToHistory) {
              // Use functional update for drawings to ensure latest state
              setDrawings(currentDrawings => {
                  addToHistory(newState, currentDrawings);
                  return currentDrawings;
              });
          }
          return newState; 
      }); 
  }, [addToHistory]);
  const updatePlacedTextsWithDialogueChange = (oldText: string, newText: string) => {
      if (!oldText || !oldText.trim() || oldText === newText) return;

      const trimmedOld = oldText.trim();
      const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      let regex: RegExp | null = null;
      try {
          regex = new RegExp(escapeRegex(trimmedOld), 'gi');
      } catch {
          regex = null;
      }

      let placedModified = false;
      const newPlaced: Record<string, PlacedDialogue[]> = {};

      Object.entries(placedTexts).forEach(([pageName, list]) => {
          if (Array.isArray(list)) {
              newPlaced[pageName] = list.map((item) => {
                  if (!item || !item.text) return item;

                  const curText = item.text;
                  const curNorm = normalizeText(curText).toLowerCase();
                  const oldNorm = normalizeText(oldText).toLowerCase();
                  const trimmedOldNorm = normalizeText(trimmedOld).toLowerCase();

                  // 1. Direct or normalized match
                  const isMatch = (
                      curText === oldText ||
                      curText.trim() === trimmedOld ||
                      curNorm === oldNorm ||
                      curNorm === trimmedOldNorm
                  );

                  if (isMatch) {
                      placedModified = true;
                      const isAllUpper = curText === curText.toUpperCase() && curText !== curText.toLowerCase();
                      const replacementText = isAllUpper ? newText.toUpperCase() : newText;
                      const smartWrap = calculateSmartDialogueWrap(replacementText, {
                          fontSize: item.fontSize,
                          fontFamily: item.fontFamily,
                          fontWeight: item.fontWeight,
                          fontStyle: item.fontStyle,
                          lineHeight: item.lineHeight
                      });
                      return { ...item, text: replacementText, width: smartWrap.width, lineWrap: smartWrap.lineWrap };
                  }

                  // 2. Substring regex match (Find & Replace style)
                  if (regex && regex.test(curText)) {
                      regex.lastIndex = 0;
                      placedModified = true;
                      const isAllUpper = curText === curText.toUpperCase() && curText !== curText.toLowerCase();
                      const replacementText = isAllUpper ? newText.toUpperCase() : newText;
                      const updatedText = curText.replace(regex, replacementText);
                      const smartWrap = calculateSmartDialogueWrap(updatedText, {
                          fontSize: item.fontSize,
                          fontFamily: item.fontFamily,
                          fontWeight: item.fontWeight,
                          fontStyle: item.fontStyle,
                          lineHeight: item.lineHeight
                      });
                      return { ...item, text: updatedText, width: smartWrap.width, lineWrap: smartWrap.lineWrap };
                  }

                  return item;
              });
          } else if (Array.isArray(list)) {
              newPlaced[pageName] = list;
          }
      });

      if (placedModified) {
          setPlacedTexts(newPlaced);
          placedTextsRef.current = newPlaced;
          addToHistory(newPlaced, drawings);
          onUpdateChapter(chapter.id, { placedTexts: newPlaced });
      }
  };

  const saveEditedText = async () => { 
      if (editingScriptIndex !== null) { 
          const targetScriptName = editingScriptTargetName || currentScriptChapterId;

          if (targetScriptName && chapter.availableScripts) {
              const updatedAvailable = (chapter.availableScripts || []).map(s => {
                  if (s.name === targetScriptName) {
                      const newContent = [...(s.content || [])];
                      if (newContent[editingScriptIndex]) {
                          newContent[editingScriptIndex] = { ...newContent[editingScriptIndex], text: editingTextValue };
                      }
                      return { ...s, content: newContent };
                  }
                  return s;
              });
              onUpdateChapter(chapter.id, { availableScripts: updatedAvailable });
          }

          if (targetScriptName === currentScriptChapterId || !editingScriptTargetName) {
              const oldDialogueText = scriptLines[editingScriptIndex]?.text;
              const newScript = [...scriptLines]; 
              newScript[editingScriptIndex] = { ...newScript[editingScriptIndex], text: editingTextValue }; 
              updateScriptWithHistory(newScript); 

              if (oldDialogueText && oldDialogueText !== editingTextValue) {
                  updatePlacedTextsWithDialogueChange(oldDialogueText, editingTextValue);
              }
          }

          setEditingScriptIndex(null); 
          setEditingScriptTargetName(null);
          setIsEditingText(false); 
          setShowImportToast("Dialogue updated successfully");
          setTimeout(() => setShowImportToast(null), 2000);
          return; 
      } 
      
      if (selectedTextId && selectedPageName) { 
          const newState = { 
              ...placedTexts, 
              [selectedPageName]: placedTexts[selectedPageName].map(t => {
                  if (t.id !== selectedTextId) return t;
                  const formattedUpdatedText = formatTextCase(editingTextValue, defaultTextCase);
                  const smartWrap = calculateSmartDialogueWrap(formattedUpdatedText, {
                      fontSize: t.fontSize,
                      fontFamily: t.fontFamily,
                      fontWeight: t.fontWeight,
                      fontStyle: t.fontStyle,
                      lineHeight: t.lineHeight
                  });
                  return {
                      ...t,
                      text: formattedUpdatedText,
                      width: smartWrap.width,
                      lineWrap: smartWrap.lineWrap
                  };
              })
          }; 
          setPlacedTexts(newState); 
          addToHistory(newState, drawings); 
      } else if (pendingTextPosition) { 
          const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);

          const baseSettings = {
              fontSize: activePreset ? activePreset.fontSize : defaultFontSize,
              strokeWidth: activePreset ? activePreset.strokeWidth : defaultStrokeWidth,
              backgroundColor: defaultBgColor,
              textColor: defaultTextColor,
              paddingX: defaultPaddingX,
              paddingY: defaultPaddingY,
              fontStyle: activePreset ? activePreset.fontStyle : defaultFontStyle,
              fontWeight: activePreset ? activePreset.fontWeight : defaultFontWeight,
              fontFamily: activePreset ? activePreset.fontFamily : defaultFontFamily,
              lineHeight: activePreset ? activePreset.lineHeight : defaultLineHeight,
              shape: activePreset ? activePreset.shape : defaultShape,
              textAlign: activePreset ? activePreset.textAlign : defaultTextAlign,
              lineWrap: activePreset ? activePreset.lineWrap : defaultLineWrap
          };

          let finalBgColor: BackgroundColor = isClearModeOn ? 'transparent' : baseSettings.backgroundColor;
          let finalTextColor: string = baseSettings.textColor;
          let finalStrokeWidth: number = baseSettings.strokeWidth;

          if (!isClearModeOn) {
              const sampled = samplePageColorFast(pendingTextPosition.pageName, pendingTextPosition.x, pendingTextPosition.y);
              const overlayHitFallback = !sampled && getDrawingOverlayHit(pendingTextPosition.pageName, pendingTextPosition.x, pendingTextPosition.y).hit;
              if (sampled) {
                  if (baseSettings.textColor === 'auto' || !baseSettings.textColor || baseSettings.textColor === 'black' || baseSettings.textColor === 'white') {
                      finalTextColor = sampled.textColor;
                  }
                  if (sampled.isFromOverlay || (hideCleanOverlays && getDrawingOverlayHit(pendingTextPosition.pageName, pendingTextPosition.x, pendingTextPosition.y).hit)) {
                      finalBgColor = 'transparent';
                      finalStrokeWidth = isLightTextColor(finalTextColor) ? 0 : Math.max(2, baseSettings.strokeWidth || 0);
                  } else {
                      finalBgColor = sampled.bgColor;
                  }
              } else if (overlayHitFallback) {
                  finalBgColor = 'transparent';
                  finalStrokeWidth = isLightTextColor(finalTextColor) ? 0 : Math.max(2, baseSettings.strokeWidth || 0);
              }
          }
          if (isLightTextColor(finalTextColor)) {
              finalStrokeWidth = 0;
          }

          const formattedNewText = formatTextCase(editingTextValue, defaultTextCase);
          const smartWrap = calculateSmartDialogueWrap(formattedNewText, {
              fontSize: baseSettings.fontSize,
              fontFamily: baseSettings.fontFamily,
              fontWeight: baseSettings.fontWeight,
              fontStyle: baseSettings.fontStyle,
              lineHeight: baseSettings.lineHeight,
              targetLines: 'auto'
          });

          const newText: PlacedDialogue = { 
              id: Math.random().toString(36).substr(2, 9), 
              text: formattedNewText, 
              x: pendingTextPosition.x, 
              y: pendingTextPosition.y, 
              fontSize: baseSettings.fontSize, 
              scale: 1.0, 
              width: smartWrap.width, 
              height: undefined,
              rotation: 0, 
              shape: baseSettings.shape, 
              textAlign: baseSettings.textAlign, 
              strokeWidth: finalStrokeWidth, 
              backgroundColor: finalBgColor, 
              textColor: finalTextColor,
              paddingX: baseSettings.paddingX, 
              paddingY: baseSettings.paddingY, 
              fontStyle: baseSettings.fontStyle, 
              fontWeight: baseSettings.fontWeight, 
              fontFamily: baseSettings.fontFamily, 
              lineHeight: baseSettings.lineHeight,
              lineWrap: smartWrap.lineWrap
          }; 
          const newState = { ...placedTexts, [pendingTextPosition.pageName]: [...(placedTexts[pendingTextPosition.pageName] || []), newText] }; 
          setPlacedTexts(newState); 
          addToHistory(newState, drawings); 
          setSelectedTextId(newText.id); 
          setSelectedPageName(pendingTextPosition.pageName); 
          if (activePreset) setActivePresetId(activePreset.id);
          setPendingTextPosition(null); 
      } 
      setIsEditingText(false); 
  };

  const handleSaveEditFromDeleteDialog = () => {
      if (scriptDeleteConfirmIndex === null) return;
      const oldDialogueText = scriptLines[scriptDeleteConfirmIndex]?.text;
      const newScript = [...scriptLines];
      newScript[scriptDeleteConfirmIndex] = {
          ...newScript[scriptDeleteConfirmIndex],
          text: deleteDialogEditText
      };
      updateScriptWithHistory(newScript);
      if (oldDialogueText && oldDialogueText !== deleteDialogEditText) {
          updatePlacedTextsWithDialogueChange(oldDialogueText, deleteDialogEditText);
      }
      setScriptDeleteConfirmIndex(null);
      setDeleteDialogIsEditing(false);
      setShowImportToast("Dialogue updated successfully");
      setTimeout(() => setShowImportToast(null), 2000);
  };

  const handleSaveBatchInlineEdit = (idxToSave: number) => {
      if (!batchDeleteScriptName) return;

      const updatedAvailable = (chapter.availableScripts || []).map(s => {
          if (s.name === batchDeleteScriptName) {
              const newContent = [...(s.content || [])];
              if (newContent[idxToSave]) {
                  newContent[idxToSave] = { ...newContent[idxToSave], text: batchEditingText };
              }
              return { ...s, content: newContent };
          }
          return s;
      });

      if (batchDeleteScriptName === currentScriptChapterId) {
          const oldDialogueText = scriptLines[idxToSave]?.text;
          const newScript = [...scriptLines];
          if (newScript[idxToSave]) {
              newScript[idxToSave] = { ...newScript[idxToSave], text: batchEditingText };
              updateScriptWithHistory(newScript);
              if (oldDialogueText && oldDialogueText !== batchEditingText) {
                  updatePlacedTextsWithDialogueChange(oldDialogueText, batchEditingText);
              }
          }
      }

      onUpdateChapter(chapter.id, { availableScripts: updatedAvailable });
      setBatchEditingIndex(null);
      setShowImportToast("Dialogue updated successfully");
      setTimeout(() => setShowImportToast(null), 2000);
  };
  useEffect(() => {
      if (/[\u0900-\u097F]/.test(editingTextValue)) {
          setEditingTextValue(convertToHinglish(editingTextValue));
      }
  }, [editingTextValue]);

  const handleSelectText = () => {
      if (editTextareaRef.current) {
          const start = editTextareaRef.current.selectionStart;
          const end = editTextareaRef.current.selectionEnd;
          if (start !== end) {
              handleCutSelection();
              setHasSelection(false);
              return;
          }
      }
      setIsPointerSelectionMode(!isPointerSelectionMode);
      setPointerSelectionStart(null);
      if (!isPointerSelectionMode && editTextareaRef.current) {
          editTextareaRef.current.focus({ preventScroll: true });
      }
  };

  const handleTextareaClick = (e: React.MouseEvent<HTMLTextAreaElement>) => {
      if (isPointerSelectionMode) {
          const ta = e.currentTarget;
          const cursorPos = ta.selectionStart;
          const text = ta.value;

          let wordStart = cursorPos;
          let wordEnd = cursorPos;

          while (wordStart > 0 && !/\s/.test(text[wordStart - 1])) {
              wordStart--;
          }
          while (wordEnd < text.length && !/\s/.test(text[wordEnd])) {
              wordEnd++;
          }

          if (pointerSelectionStart === null) {
              setPointerSelectionStart(cursorPos);
              // Provide visual feedback by selecting the whole word
              ta.setSelectionRange(wordStart, wordEnd);
              setHasSelection(wordStart !== wordEnd);
          } else {
              let start1 = pointerSelectionStart;
              let end1 = pointerSelectionStart;
              while (start1 > 0 && !/\s/.test(text[start1 - 1])) start1--;
              while (end1 < text.length && !/\s/.test(text[end1])) end1++;

              const start = Math.min(start1, wordStart);
              const end = Math.max(end1, wordEnd);
              ta.setSelectionRange(start, end);
              setPointerSelectionStart(null);
              setIsPointerSelectionMode(false);
              setHasSelection(start !== end);
          }
      }
  };

  const handleCutSelection = () => {
      if (editTextareaRef.current) {
          const start = editTextareaRef.current.selectionStart;
          const end = editTextareaRef.current.selectionEnd;
          if (start !== end) {
              const selectedText = editingTextValue.slice(start, end);
              const newTextVal = editingTextValue.slice(0, start) + editingTextValue.slice(end);
              const cleanedNewTextVal = normalizeText(newTextVal);
              
              let placedOnPage = false;
              if (selectedTextId && selectedPageName) {
                  const originalText = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
                  if (originalText) {
                      const heightOffset = originalText.height ? originalText.height : 10;
                      const newY = Math.min(95, originalText.y + heightOffset + 2);
                      const formattedCutText = formatTextCase(selectedText, defaultTextCase);
                      const cutSmartWrap = calculateSmartDialogueWrap(formattedCutText, {
                          fontSize: originalText.fontSize,
                          fontFamily: originalText.fontFamily,
                          fontWeight: originalText.fontWeight,
                          fontStyle: originalText.fontStyle,
                          lineHeight: originalText.lineHeight
                      });

                      const newDialogue: PlacedDialogue = {
                          ...originalText,
                          id: Math.random().toString(36).substr(2, 9),
                          text: formattedCutText,
                          y: newY,
                          x: originalText.x,
                          width: cutSmartWrap.width,
                          lineWrap: cutSmartWrap.lineWrap,
                      };

                      const updatedPageTexts = (placedTexts[selectedPageName] || []).map(t => {
                          if (t.id === selectedTextId) {
                              const formattedRemText = formatTextCase(cleanedNewTextVal, defaultTextCase);
                              const remSmartWrap = calculateSmartDialogueWrap(formattedRemText, {
                                  fontSize: t.fontSize,
                                  fontFamily: t.fontFamily,
                                  fontWeight: t.fontWeight,
                                  fontStyle: t.fontStyle,
                                  lineHeight: t.lineHeight
                              });
                              return {
                                  ...t,
                                  text: formattedRemText,
                                  width: remSmartWrap.width,
                                  lineWrap: remSmartWrap.lineWrap
                              };
                          }
                          return t;
                      });

                      const newState = {
                          ...placedTexts,
                          [selectedPageName]: [...updatedPageTexts, newDialogue]
                      };

                      setPlacedTexts(newState);
                      addToHistory(newState, drawings);
                      placedOnPage = true;
                  }
              } else if (pendingTextPosition) {
                  const baseSettings = {
                      fontSize: defaultFontSize,
                      strokeWidth: defaultStrokeWidth,
                      backgroundColor: defaultBgColor,
                      paddingX: defaultPaddingX,
                      paddingY: defaultPaddingY,
                      fontStyle: defaultFontStyle,
                      fontWeight: defaultFontWeight,
                      fontFamily: defaultFontFamily,
                      lineHeight: defaultLineHeight,
                      shape: defaultShape,
                      textAlign: defaultTextAlign,
                      lineWrap: defaultLineWrap
                  };

                  const formattedCutText = formatTextCase(selectedText, defaultTextCase);
                  const cutSmartWrap = calculateSmartDialogueWrap(formattedCutText, {
                      fontSize: baseSettings.fontSize,
                      fontFamily: baseSettings.fontFamily,
                      fontWeight: baseSettings.fontWeight,
                      fontStyle: baseSettings.fontStyle,
                      lineHeight: baseSettings.lineHeight,
                      targetLines: 'auto'
                  });

                  const newDialogue: PlacedDialogue = {
                      id: Math.random().toString(36).substr(2, 9),
                      text: formattedCutText,
                      x: pendingTextPosition.x,
                      y: Math.min(95, pendingTextPosition.y + 12),
                      scale: 1.0,
                      ...baseSettings,
                      width: cutSmartWrap.width,
                      lineWrap: cutSmartWrap.lineWrap
                  };

                  const newState = {
                      ...placedTexts,
                      [pendingTextPosition.pageName]: [...(placedTexts[pendingTextPosition.pageName] || []), newDialogue]
                  };

                  setPlacedTexts(newState);
                  addToHistory(newState, drawings);
                  placedOnPage = true;
              } else if (editingScriptIndex !== null) {
                  const oldDialogueText = scriptLines[editingScriptIndex]?.text;
                  const newScript = [...scriptLines];
                  newScript[editingScriptIndex] = { ...newScript[editingScriptIndex], text: cleanedNewTextVal };
                  updateScriptWithHistory(newScript);

                  if (oldDialogueText && oldDialogueText !== cleanedNewTextVal) {
                      updatePlacedTextsWithDialogueChange(oldDialogueText, cleanedNewTextVal);
                  }

                  placedOnPage = true;
              }

              if (!placedOnPage) {
                  try {
                      navigator.clipboard.writeText(selectedText);
                  } catch (err) {
                      // Ignore
                  }
              }
              
              setEditingTextValue(cleanedNewTextVal);
              setIsEditingText(false);
              setPendingTextPosition(null);
              setEditingScriptIndex(null);
              setIsPointerSelectionMode(false);
              setPointerSelectionStart(null);
          } else {
              alert('Please use the pointers to select text first.');
          }
      }
  };

  const handleEditControl = (action: 'up' | 'down' | 'left' | 'right' | 'clear') => {
      if (!editTextareaRef.current) return;
      const ta = editTextareaRef.current;
      ta.focus({ preventScroll: true });
      
      // Always normalize the current value before processing
      const originalVal = ta.value;
      const val = normalizeText(originalVal);
      if (val !== originalVal) {
          setEditingTextValue(val);
      }
      
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      
      if (action === 'clear') {
          setEditingTextValue('');
          return;
      }
      
      const getPrevWordPos = (text: string, current: number) => {
          if (current === 0) return 0;
          const sub = text.substring(0, current).trimEnd();
          const lastSpace = sub.lastIndexOf(' ');
          if (lastSpace === -1) return 0;
          return lastSpace + 1;
      };
      
      const getNextWordPos = (text: string, current: number) => {
          if (current >= text.length) return text.length;
          const nextSpace = text.indexOf(' ', current);
          if (nextSpace === -1) return text.length;
          return nextSpace + 1;
      };
      
      let newPos = start;
      let newVal = val;
      
      if (action === 'up') {
          const prevLine = val.substring(0, start).lastIndexOf('\n');
          newPos = prevLine !== -1 ? prevLine : 0;
      } else if (action === 'down') {
          const nextLine = val.indexOf('\n', start);
          newPos = nextLine !== -1 ? nextLine + 1 : val.length;
      } else if (action === 'left') {
          if (editWordMode) {
              newPos = getPrevWordPos(val, start);
          } else {
              newPos = Math.max(0, start - 1);
          }
          
          if (editDeleteMode) {
              const removeLen = start - newPos;
              if (removeLen > 0) {
                  newVal = val.slice(0, newPos) + val.slice(start);
                  setEditingTextValue(newVal);
                  setTimeout(() => {
                      if (editTextareaRef.current) editTextareaRef.current.setSelectionRange(newPos, newPos);
                  }, 0);
                  return;
              }
          }
      } else if (action === 'right') {
          if (editWordMode) {
              newPos = getNextWordPos(val, start);
          } else {
              newPos = Math.min(val.length, start + 1);
          }
          
          if (editDeleteMode) {
              const removeLen = newPos - start;
              if (removeLen > 0) {
                  newVal = val.slice(0, start) + val.slice(newPos);
                  setEditingTextValue(newVal);
                  setTimeout(() => {
                      if (editTextareaRef.current) editTextareaRef.current.setSelectionRange(start, start);
                  }, 0);
                  return;
              }
          }
      }
      
      setTimeout(() => {
          if (editTextareaRef.current) editTextareaRef.current.setSelectionRange(newPos, newPos);
      }, 0);
  };
  const handleDeleteSelected = () => { const newTexts = { ...placedTexts }; Object.keys(newTexts).forEach(key => { newTexts[key] = newTexts[key].filter(t => t.id !== selectedTextId); }); setPlacedTexts(newTexts); addToHistory(newTexts, drawings); setSelectedTextId(null); setSelectedPageName(null); };
  const handleDuplicateText = () => { if (!selectedTextId || !selectedPageName) return; const currentText = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId); if (!currentText) return; const newText: PlacedDialogue = { ...currentText, id: Math.random().toString(36).substr(2, 9), x: currentText.x + 2, y: currentText.y + 2 }; const updatedTexts = { ...placedTexts, [selectedPageName]: [...(placedTexts[selectedPageName] || []), newText] }; setPlacedTexts(updatedTexts); addToHistory(updatedTexts, drawings); setSelectedTextId(newText.id); };
  
  const currentTextData = selectedTextId && selectedPageName ? placedTexts[selectedPageName]?.find(t => t.id === selectedTextId) : null;
  const overlappingTextData = useMemo(() => {
      if (!currentTextData || !selectedPageName) return null;
      const threshold = 5; // 5% distance threshold to register as drag-over
      const overlapping = placedTexts[selectedPageName]?.find(t => {
          if (t.id === currentTextData.id) return false;
          const dx = t.x - currentTextData.x;
          const dy = t.y - currentTextData.y;
          // Also approximate width/height if needed, but center distance < 5% is a good heuristic
          return Math.hypot(dx, dy) < threshold;
      });
      return overlapping || null;
  }, [currentTextData, placedTexts, selectedPageName]);

  const handleMergeTexts = (sourceText: PlacedDialogue, targetText: PlacedDialogue) => {
      if (!selectedPageName) return;
      const newMergedText = `${targetText.text} ${sourceText.text}`;
      const newTexts = { ...placedTexts };
      newTexts[selectedPageName] = newTexts[selectedPageName].map(t => {
          if (t.id === targetText.id) return { ...t, text: newMergedText };
          return t;
      });
      newTexts[selectedPageName] = newTexts[selectedPageName].filter(t => t.id !== sourceText.id);
      setPlacedTexts(newTexts);
      addToHistory(newTexts, drawings);
      setSelectedTextId(targetText.id);
  };

  const currentSizePreset = currentTextData ? Math.round(currentTextData.fontSize) : Math.round(defaultFontSize); const currentStrokePreset = currentTextData ? (currentTextData.strokeWidth || 0) : defaultStrokeWidth; const currentLineHeightPreset = currentTextData ? (currentTextData.lineHeight || 0) : defaultLineHeight; const currentAlign = currentTextData ? (currentTextData.textAlign || 'center') : 'center'; const currentShape = currentTextData ? (currentTextData.shape || defaultShape) : defaultShape; const currentPadX = currentTextData ? (currentTextData.paddingX || 0) : defaultPaddingX; const currentPadY = currentTextData ? (currentTextData.paddingY || 0) : defaultPaddingY;
  const currentWidth = currentTextData ? currentTextData.width : 20; const currentScaleVal = currentTextData ? (currentTextData.scale || 1.0) : 1.0; const currentFontSizeVal = currentTextData ? currentTextData.fontSize : defaultFontSize;
  const handleSizePreset = (e: React.ChangeEvent<HTMLSelectElement>) => {
      const val = parseInt(e.target.value);
      setDefaultFontSize(val);
      if (selectedTextId && selectedPageName) {
          if (currentTextData && currentTextData.text) {
              const smartWrap = calculateSmartDialogueWrap(currentTextData.text, {
                  fontSize: val,
                  fontFamily: currentTextData.fontFamily || defaultFontFamily,
                  fontWeight: currentTextData.fontWeight || defaultFontWeight,
                  fontStyle: currentTextData.fontStyle || defaultFontStyle,
                  lineHeight: currentTextData.lineHeight ?? defaultLineHeight,
                  targetLines: 'auto'
              });
              handleUpdateText(selectedPageName, selectedTextId, { fontSize: val, width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true);
          } else {
              handleUpdateText(selectedPageName, selectedTextId, { fontSize: val }, true);
          }
      }
  };
  const handleStrokePreset = (e: React.ChangeEvent<HTMLSelectElement>) => { const val = parseInt(e.target.value); setDefaultStrokeWidth(val); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { strokeWidth: val }, true); };
  const handleLineHeightPreset = (e: React.ChangeEvent<HTMLSelectElement>) => { const val = parseInt(e.target.value); setDefaultLineHeight(val); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { lineHeight: val }, true); };
  const cycleAlignment = () => { const modes: import('../types').TextAlign[] = ['left', 'center', 'right']; const next = modes[(modes.indexOf(currentAlign) + 1) % modes.length]; setDefaultTextAlign(next); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { textAlign: next }, true); };
  const handleFontWeightToggle = () => {
      const next = (currentTextData?.fontWeight === 'bold' || (!currentTextData && defaultFontWeight === 'bold')) ? 'normal' : 'bold';
      setDefaultFontWeight(next);
      if (selectedTextId && selectedPageName) {
          if (currentTextData && currentTextData.text) {
              const smartWrap = calculateSmartDialogueWrap(currentTextData.text, {
                  fontSize: currentTextData.fontSize,
                  fontFamily: currentTextData.fontFamily || defaultFontFamily,
                  fontWeight: next,
                  fontStyle: currentTextData.fontStyle || defaultFontStyle,
                  lineHeight: currentTextData.lineHeight ?? defaultLineHeight,
                  targetLines: 'auto'
              });
              handleUpdateText(selectedPageName, selectedTextId, { fontWeight: next, width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true);
          } else {
              handleUpdateText(selectedPageName, selectedTextId, { fontWeight: next }, true);
          }
      }
  };
  const handleFontStyleToggle = () => {
      const next = (currentTextData?.fontStyle === 'italic' || (!currentTextData && defaultFontStyle === 'italic')) ? 'normal' : 'italic';
      setDefaultFontStyle(next);
      if (selectedTextId && selectedPageName) {
          if (currentTextData && currentTextData.text) {
              const smartWrap = calculateSmartDialogueWrap(currentTextData.text, {
                  fontSize: currentTextData.fontSize,
                  fontFamily: currentTextData.fontFamily || defaultFontFamily,
                  fontWeight: currentTextData.fontWeight || defaultFontWeight,
                  fontStyle: next,
                  lineHeight: currentTextData.lineHeight ?? defaultLineHeight,
                  targetLines: 'auto'
              });
              handleUpdateText(selectedPageName, selectedTextId, { fontStyle: next, width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true);
          } else {
              handleUpdateText(selectedPageName, selectedTextId, { fontStyle: next }, true);
          }
      }
  };
  const handleCaseToggle = () => {
      let next: 'uppercase' | 'lowercase' | 'sentence' = 'uppercase';
      if (defaultTextCase === 'uppercase') next = 'lowercase';
      else if (defaultTextCase === 'lowercase') next = 'sentence';
      else next = 'uppercase';
      setDefaultTextCase(next);
      if (selectedTextId && selectedPageName && currentTextData) {
          const nextTxt = formatTextCase(currentTextData.text, next);
          const smartWrap = calculateSmartDialogueWrap(nextTxt, {
              fontSize: currentTextData.fontSize,
              fontFamily: currentTextData.fontFamily || defaultFontFamily,
              fontWeight: currentTextData.fontWeight || defaultFontWeight,
              fontStyle: currentTextData.fontStyle || defaultFontStyle,
              lineHeight: currentTextData.lineHeight ?? defaultLineHeight,
              targetLines: 'auto'
          });
          handleUpdateText(selectedPageName, selectedTextId, { text: nextTxt, width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true);
      }
  }; 
  const handleBgColorToggle = () => { const current = currentTextData?.backgroundColor || (!currentTextData && defaultBgColor) || 'white'; let next: BackgroundColor = 'white'; if (current === 'white') next = 'black'; else if (current === 'black') next = 'transparent'; else if (current === 'transparent') next = 'auto'; else next = 'white'; setDefaultBgColor(next); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { backgroundColor: next }, true); if (next === 'auto') { setIsEyedropperMode(true); setShowToolsMenu(false); setShowSizeMenu(false); } else { setIsEyedropperMode(false); } }; 
  const handleSetBgColor = (color: BackgroundColor) => { setDefaultBgColor(color); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { backgroundColor: color }, true); if (color === 'auto') { setIsEyedropperMode(true); setShowToolsMenu(false); setShowSizeMenu(false); } else { setIsEyedropperMode(false); } setActiveStyleDropdown(null); };
  const handleTextColorToggle = () => { const current = currentTextData?.textColor || (!currentTextData && defaultTextColor) || 'auto'; let next = 'auto'; if (current === 'auto') next = 'black'; else if (current === 'black') next = 'white'; else if (current === 'white') next = 'red'; else next = 'auto'; setDefaultTextColor(next); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { textColor: next }, true); }; 
  const handleSetTextColor = (color: string) => { setDefaultTextColor(color); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { textColor: color }, true); setActiveStyleDropdown(null); };
  const handleLineWrapPreset = (e: React.ChangeEvent<HTMLSelectElement>) => { 
      const val = e.target.value; 
      const numVal = val === 'auto' ? 'auto' : parseInt(val); 
      setDefaultLineWrap(numVal); 
      if (selectedTextId && selectedPageName && currentTextData) { 
          const smartWrap = calculateSmartDialogueWrap(currentTextData.text, {
              fontSize: currentTextData.fontSize,
              fontFamily: currentTextData.fontFamily || defaultFontFamily,
              fontWeight: currentTextData.fontWeight || defaultFontWeight,
              fontStyle: currentTextData.fontStyle || defaultFontStyle,
              lineHeight: currentTextData.lineHeight ?? defaultLineHeight,
              targetLines: numVal
          });
          handleUpdateText(selectedPageName, selectedTextId, { width: smartWrap.width, lineWrap: smartWrap.lineWrap }, true); 
      } 
  };
  const toggleShape = () => { 
      const SHAPES_LIST: TextShape[] = ['rectangle', 'ellipse', 'rounded'];
      const currentIdx = Math.max(0, SHAPES_LIST.indexOf(currentShape || 'ellipse'));
      const next: TextShape = SHAPES_LIST[(currentIdx + 1) % SHAPES_LIST.length];
      setDefaultShape(next);
      if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { shape: next }, true); 
  }; 
  const handleSetShape = (shape: TextShape) => { setDefaultShape(shape); if (selectedTextId && selectedPageName) handleUpdateText(selectedPageName, selectedTextId, { shape }, true); setActiveStyleDropdown(null); };
  const handleStyleInteractionStart = (e: React.PointerEvent | React.TouchEvent | React.MouseEvent) => { e.stopPropagation(); setIsAdjustingStyle(true); }; 
  const handleStyleInteractionEnd = (e: React.PointerEvent | React.TouchEvent | React.MouseEvent) => { e.stopPropagation(); setIsAdjustingStyle(false); addToHistory(placedTexts, drawings); }; const handlePaddingXChange = (e: React.ChangeEvent<HTMLInputElement>) => { const val = parseInt(e.target.value); setDefaultPaddingX(val); if (selectedTextId && selectedPageName) { const updates: Partial<PlacedDialogue> = { paddingX: val }; if (paddingLocked) { setDefaultPaddingY(val); updates.paddingY = val; } handleUpdateText(selectedPageName, selectedTextId, updates, false); } }; const handlePaddingYChange = (e: React.ChangeEvent<HTMLInputElement>) => { const val = parseInt(e.target.value); setDefaultPaddingY(val); if (selectedTextId && selectedPageName) { const updates: Partial<PlacedDialogue> = { paddingY: val }; if (paddingLocked) { setDefaultPaddingX(val); updates.paddingX = val; } handleUpdateText(selectedPageName, selectedTextId, updates, false); } };
  const handleWidthChange = (e: React.ChangeEvent<HTMLInputElement>) => { const val = parseInt(e.target.value); setDefaultWidth(val); saveGlobalSettings({ width: val } as any); if (selectedTextId && selectedPageName) { handleUpdateText(selectedPageName, selectedTextId, { width: val }, false); } }; const handleScaleChange = (e: React.ChangeEvent<HTMLInputElement>) => { const val = parseFloat(e.target.value); setDefaultScale(val); saveGlobalSettings({ scale: val } as any); if (selectedTextId && selectedPageName) { handleUpdateText(selectedPageName, selectedTextId, { scale: val }, false); } }; const handleFontSizeChange = (e: React.ChangeEvent<HTMLInputElement>) => { const val = parseFloat(e.target.value); if (selectedTextId && selectedPageName) { handleUpdateText(selectedPageName, selectedTextId, { fontSize: val }, false); } };

  // Helper to sample pixel color at exact pointer location
  const samplePixelColorAtPointer = (clientX: number, clientY: number, pageEl: HTMLElement, target: HTMLElement): string | null => {
    try {
      const img = target.tagName === 'IMG' ? (target as HTMLImageElement) : pageEl.querySelector('img');
      if (img && img.naturalWidth) {
        const rect = img.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        
        const scaleX = img.naturalWidth / rect.width;
        const scaleY = img.naturalHeight / rect.height;
        const imgX = Math.max(0, Math.min(img.naturalWidth - 1, Math.floor(x * scaleX)));
        const imgY = Math.max(0, Math.min(img.naturalHeight - 1, Math.floor(y * scaleY)));
        
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, imgX, imgY, 1, 1, 0, 0, 1, 1);
          const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
          return `#${(1 << 24 | r << 16 | g << 8 | b).toString(16).slice(1)}`;
        }
      }
    } catch (err) {
      console.error('Failed to sample color at pointer', err);
    }
    return null;
  };

  // Gesture Logic...
  const gestureState = useRef({ isDragging: false, isPinching: false, wasMultiTouch: false, startX: 0, startY: 0, initialTranslateX: 0, initialTranslateY: 0, initialScale: 1, initialDistance: 0, pinchPointX: 0, pinchPointY: 0, potentialTextDrag: false, isDraggingText: false, draggingTextId: null as string | null, draggingPageName: null as string | null, initialTextX: 0, initialTextY: 0, justFinishedDragging: false, isRotating: false, isDrawing: false, drawingPageName: null as string | null, cachedDragElements: null as HTMLElement[] | null, longPressTimer: null as any, longPressTriggered: false, initialContentLeft: 0, initialContentTop: 0, containerLeft: 0, containerTop: 0, activeDrawColor: null as string | null });
  const getDistance = (p1: { clientX: number; clientY: number }, p2: { clientX: number; clientY: number }) => Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);
  const getCenter = (p1: { clientX: number; clientY: number }, p2: { clientX: number; clientY: number }) => ({ x: (p1.clientX + p2.clientX) / 2, y: (p1.clientY + p2.clientY) / 2 });
  const getAngle = (p1: { clientX: number; clientY: number }, p2: { clientX: number; clientY: number }) => Math.atan2(p2.clientY - p1.clientY, p2.clientX - p1.clientX) * (180 / Math.PI);
  const activePointers = useRef<Map<number, { clientX: number; clientY: number }>>(new Map());

  const handleTextDragEnd = React.useCallback(() => setIsGlobalDragging(false), []);
  const handleTextResizeStart = React.useCallback(() => { setIsResizingHandle(true); gestureState.current.isResizingHandle = true; }, []);
  const handleTextResizeEnd = React.useCallback(() => { setIsResizingHandle(false); gestureState.current.isResizingHandle = false; }, []);
  const handleTextRotateStart = React.useCallback(() => { setIsResizingHandle(true); gestureState.current.isRotating = true; }, []);
  const handleTextRotateEnd = React.useCallback(() => { setIsResizingHandle(false); gestureState.current.isRotating = false; }, []);
  const handleTextDoubleClick = React.useCallback((txt: string) => { 
      const newText = normalizeText(txt);
      setEditingTextValue(newText); 
      setIsEditingText(true); 
  }, []);

  const handleTextSelect = React.useCallback((id: string, pageName?: string) => {
      setSelectedTextId(id);
      if (pageName) {
          setSelectedPageName(pageName);
      } else {
          const currentPlacedTexts = placedTextsRef.current;
          for (const [pName, texts] of Object.entries(currentPlacedTexts)) {
              if ((texts as PlacedDialogue[]).some(t => t.id === id)) {
                  setSelectedPageName(pName);
                  break;
              }
          }
      }
  }, []);

  const handleTextDragStart = React.useCallback((e: React.PointerEvent, textId: string, pageName: string) => {
      const currentPlacedTexts = placedTextsRef.current;
      const text = currentPlacedTexts[pageName]?.find(t => t.id === textId);
      if (!text) return;
      if (textId !== selectedTextId) { setSelectedTextId(textId); setSelectedPageName(pageName); setIsTextToolsMinimized(true); }
      gestureState.current.potentialTextDrag = true;
      gestureState.current.draggingTextId = textId;
      gestureState.current.draggingPageName = pageName;
      gestureState.current.startX = e.clientX;
      gestureState.current.startY = e.clientY;
      gestureState.current.initialTextX = text.x;
      gestureState.current.initialTextY = text.y;
      
      // Cache elements for smooth sync
      gestureState.current.cachedDragElements = Array.from(document.querySelectorAll(`[data-text-id="${textId}"]`)) as HTMLElement[];
  }, [selectedTextId]);

  const handleLongPress = (clientX: number, clientY: number, pageName: string, target: HTMLElement) => {
      gestureState.current.longPressTriggered = true;
      if (clickTimeoutRef.current) {
          clearTimeout(clickTimeoutRef.current);
          clickTimeoutRef.current = null;
      }

      // Stop any ongoing drag/pan or text dragging immediately so it doesn't move the page
      gestureState.current.isDragging = false;
      gestureState.current.isDraggingText = false;
      gestureState.current.potentialTextDrag = false;
      gestureState.current.draggingTextId = null;
      gestureState.current.draggingPageName = null;
      setIsGlobalDragging(false);

      if (containerRef.current) {
          containerRef.current.style.touchAction = 'none';
      }

      // Haptic feedback for Android / Mobile
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try {
              navigator.vibrate(50);
          } catch {}
      }

      // Activate Lasso Tool
      setIsShapeMode(false);
      setShowAdjustments(false);
      setDrawingMode(true);
      setActiveTool('lasso');
      setShowDrawSettings(false);
      setSelectedTextId(null);
      setSelectedPageName(null);

      // Immediately initiate Drawing / Lasso without lifting finger
      const resolvedPageName = pageName || allPages[currentPageIndex] || allPages[0];
      const targetPageEl = (target.closest('[data-page-name]') as HTMLElement) || (resolvedPageName ? pageRefs.current[resolvedPageName] : null);
      
      if (targetPageEl && resolvedPageName) {
          gestureState.current.isDrawing = true;
          gestureState.current.drawingPageName = resolvedPageName;

          if (!isClearModeOn) {
              const sampledColor = samplePixelColorAtPointer(clientX, clientY, targetPageEl, target);
              if (sampledColor) {
                  gestureState.current.activeDrawColor = sampledColor;
                  setDefaultBgColor(sampledColor);
              } else {
                  gestureState.current.activeDrawColor = defaultBgColor;
              }
          } else {
              gestureState.current.activeDrawColor = defaultBgColor;
          }

          const rect = targetPageEl.getBoundingClientRect();
          const rawX = ((clientX - rect.left) / (rect.width || 1)) * 100;
          const rawY = ((clientY - rect.top) / (rect.height || 1)) * 100;
          const xPercent = Math.max(0, Math.min(100, rawX));
          const yPercent = Math.max(0, Math.min(100, rawY));
          currentStrokeRef.current = [{ x: xPercent, y: yPercent }];
          renderActiveOverlay(resolvedPageName);
      }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    activePointers.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
    const pointers = Array.from(activePointers.current.values()) as { clientX: number; clientY: number }[];
    target.setPointerCapture(e.pointerId);

    // Always store touch start for swipes
    if (pointers.length === 1) {
        gestureState.current.startX = pointers[0].clientX;
        gestureState.current.startY = pointers[0].clientY;
    }

    // Long Press Detection (Anywhere on screen to activate Lasso Tool, including Clean Mode ON)
    if (pointers.length === 1 && !isMarkerModeOn && !isEyedropperMode && (!isDrawingMode || activeTool !== 'lasso') && !target.closest('button, input, select, textarea, .control-handle, [data-pill="true"]')) {
        const pageEl = target.closest('[data-page-name]') as HTMLElement;
        const pageName = pageEl?.getAttribute('data-page-name') || allPages[currentPageIndex] || allPages[0] || '';
        if (gestureState.current.longPressTimer) clearTimeout(gestureState.current.longPressTimer);
        gestureState.current.longPressTriggered = false;
        gestureState.current.longPressTimer = setTimeout(() => {
            handleLongPress(e.clientX, e.clientY, pageName, target);
        }, 450);
    }

    // EYEDROPPER LOGIC
    if (isEyedropperMode && pointers.length === 1) {
        let pageEl = target.closest('[data-page-name]') as HTMLElement;
        if (pageEl && target.tagName === 'IMG') {
            const pageName = pageEl.getAttribute('data-page-name');
            if (pageName) {
                e.preventDefault();
                e.stopPropagation();
                
                const img = target as HTMLImageElement;
                const rect = img.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const y = e.clientY - rect.top;
                
                const scaleX = img.naturalWidth / rect.width;
                const scaleY = img.naturalHeight / rect.height;
                const imgX = Math.floor(x * scaleX);
                const imgY = Math.floor(y * scaleY);
                
                const canvas = document.createElement('canvas');
                canvas.width = 1;
                canvas.height = 1;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                    try {
                        ctx.drawImage(img, imgX, imgY, 1, 1, 0, 0, 1, 1);
                        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
                        const hex = `#${(1 << 24 | r << 16 | g << 8 | b).toString(16).slice(1)}`;
                        
                        setDefaultBgColor(hex);
                        if (selectedTextId && selectedPageName) {
                            handleUpdateText(selectedPageName, selectedTextId, { backgroundColor: hex }, true);
                        }
                        setIsEyedropperMode(false);
                    } catch (err) {
                        console.error('Failed to extract color', err);
                    }
                }
                return;
            }
        }
    }

    // FIX: 2-Finger Zoom in Drawing Mode & Multi-Touch (Cancel text drag if 2+ fingers)
    if (pointers.length >= 2) {
        gestureState.current.wasMultiTouch = true;
        gestureState.current.potentialTextDrag = false;
        gestureState.current.isDraggingText = false;
        gestureState.current.draggingTextId = null;
        setIsGlobalDragging(false);
        // If we were drawing, CANCEL it immediately and restore canvas
        if (gestureState.current.isDrawing) {
            const pageToRedraw = gestureState.current.drawingPageName;
            gestureState.current.isDrawing = false;
            gestureState.current.drawingPageName = null;
            currentStrokeRef.current = []; // Clear current stroke
            if (pageToRedraw) {
                clearActiveOverlay(pageToRedraw);
            }
        }
        e.preventDefault();
    }

    // DRAWING LOGIC (Start only if 1 finger AND not in a multi-touch session)
    if (isDrawingMode && pointers.length === 1 && !gestureState.current.wasMultiTouch) {
        let pageEl = target.closest('[data-page-name]') as HTMLElement;
        if (pageEl) {
            const pageName = pageEl.getAttribute('data-page-name');
            if (pageName) {
                e.preventDefault(); // Prevent default browser actions (like scrolling)
                try {
                    pageEl.setPointerCapture(e.pointerId);
                } catch {}
                gestureState.current.isDrawing = true;
                gestureState.current.drawingPageName = pageName;

                // Sample pixel color at first touch point for drawing / lasso
                if (activeTool !== 'eraser' && !isClearModeOn) {
                    const sampledColor = samplePixelColorAtPointer(e.clientX, e.clientY, pageEl, target);
                    if (sampledColor) {
                        gestureState.current.activeDrawColor = sampledColor;
                        setDefaultBgColor(sampledColor);
                    } else {
                        gestureState.current.activeDrawColor = defaultBgColor;
                    }
                } else {
                    gestureState.current.activeDrawColor = defaultBgColor;
                }

                const rect = pageEl.getBoundingClientRect();
                const rawX = ((e.clientX - rect.left) / (rect.width || 1)) * 100;
                const rawY = ((e.clientY - rect.top) / (rect.height || 1)) * 100;
                const xPercent = Math.max(0, Math.min(100, rawX));
                const yPercent = Math.max(0, Math.min(100, rawY));
                currentStrokeRef.current = [{x: xPercent, y: yPercent}];
                renderActiveOverlay(pageName);
                return; 
            }
        }
    }

    // REMOTE TEXT DRAG (Background Drag) - Only for single pointer
    if (selectedTextId && selectedPageName && !isDrawingMode && pointers.length === 1 && !gestureState.current.wasMultiTouch && !gestureState.current.isResizingHandle && !gestureState.current.isRotating && !target.closest('.control-handle')) {
        const text = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
        if (text) {
            gestureState.current.potentialTextDrag = true;
            gestureState.current.draggingTextId = selectedTextId;
            gestureState.current.draggingPageName = selectedPageName;
            gestureState.current.startX = e.clientX;
            gestureState.current.startY = e.clientY;
            gestureState.current.initialTextX = text.x;
            gestureState.current.initialTextY = text.y;
            // Cache elements here too for remote drag
            gestureState.current.cachedDragElements = Array.from(document.querySelectorAll(`[data-text-id="${selectedTextId}"]`)) as HTMLElement[];
            return;
        }
    }

    // --- PINCH ZOOM START ---
    if (pointers.length === 2) {
      if (containerRef.current) {
          containerRef.current.style.touchAction = 'none';
      }
      if (contentRef.current) {
          contentRef.current.style.willChange = 'transform';
      }
      try {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
      } catch {}

      gestureState.current.isPinching = true; 
      gestureState.current.isDragging = false; 
      gestureState.current.isDraggingText = false;
      gestureState.current.initialDistance = getDistance(pointers[0], pointers[1]); 
      gestureState.current.initialScale = viewStateRef.current.scale;
      
      const center = getCenter(pointers[0], pointers[1]);
      
      if (containerRef.current && contentRef.current) {
         const containerRect = containerRef.current.getBoundingClientRect();
         const contentRect = contentRef.current.getBoundingClientRect();
         const centerX = center.x - containerRect.left;
         const centerY = center.y - containerRect.top;
         const contentLeft = contentRect.left - containerRect.left;
         const contentTop = contentRect.top - containerRect.top;

         gestureState.current.containerLeft = containerRect.left;
         gestureState.current.containerTop = containerRect.top;
         gestureState.current.pinchPointX = (centerX - contentLeft) / (viewStateRef.current.scale || 1);
         gestureState.current.pinchPointY = (centerY - contentTop) / (viewStateRef.current.scale || 1);
         gestureState.current.initialTranslateX = viewStateRef.current.translate.x;
         gestureState.current.initialTranslateY = viewStateRef.current.translate.y;
         gestureState.current.initialContentLeft = contentLeft;
         gestureState.current.initialContentTop = contentTop;
      } else {
         gestureState.current.initialTranslateX = viewStateRef.current.translate.x;
         gestureState.current.initialTranslateY = viewStateRef.current.translate.y;
      }

    } else if (pointers.length === 1 && !gestureState.current.isDraggingText) {
        if (!isDrawingMode) {
          if (mode === 'manga' || Math.abs(viewStateRef.current.scale - 1.0) > 0.001 || Math.abs(viewStateRef.current.translate.x) > 1 || Math.abs(viewStateRef.current.translate.y) > 1) {
            if (contentRef.current) {
                contentRef.current.style.willChange = 'transform';
            }
            gestureState.current.startX = pointers[0].clientX; 
            gestureState.current.startY = pointers[0].clientY;
            gestureState.current.isDragging = true; 
            gestureState.current.initialTranslateX = viewStateRef.current.translate.x; 
            gestureState.current.initialTranslateY = viewStateRef.current.translate.y;
          }
        }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const existingPointer = activePointers.current.get(e.pointerId);
    if (!existingPointer) return;
    existingPointer.clientX = e.clientX;
    existingPointer.clientY = e.clientY;
    const pointers = Array.from(activePointers.current.values()) as { clientX: number; clientY: number }[];

    if (gestureState.current.isPinching || gestureState.current.isDragging || pointers.length >= 2) {
        e.preventDefault();
    }

    // Cancel Long Press if moved
    if (gestureState.current.longPressTimer) {
        const dx = e.clientX - gestureState.current.startX;
        const dy = e.clientY - gestureState.current.startY;
        if (Math.hypot(dx, dy) > 10) {
            clearTimeout(gestureState.current.longPressTimer);
            gestureState.current.longPressTimer = null;
        }
    }

    // High Performance Cross-Page Drawing & Lasso Move
    if (gestureState.current.isDrawing && gestureState.current.drawingPageName && !gestureState.current.isPinching) {
        e.preventDefault(); // Stop any scrolling while drawing
        let pageName = gestureState.current.drawingPageName;

        // Brush & Eraser seamlessly hand off to neighboring pages when dragging across a webtoon page seam
        if (activeTool !== 'lasso') {
            const hoveredPage = findPageAtClientY(e.clientY, pageName);
            if (hoveredPage !== pageName && pageRefs.current[hoveredPage]) {
                if (drawingRafIdRef.current) {
                    cancelAnimationFrame(drawingRafIdRef.current);
                    drawingRafIdRef.current = null;
                }
                commitActiveStrokeSegment(pageName);
                clearActiveOverlay(pageName);
                overlayDirtyRectRef.current = null;
                pageName = hoveredPage;
                gestureState.current.drawingPageName = hoveredPage;
                currentStrokeRef.current = [];
            }
        }

        const pageEl = pageRefs.current[pageName];
        const canvas = canvasRefs.current[pageName];
        if (pageEl && canvas) {
             const rect = pageEl.getBoundingClientRect();
             const rawX = ((e.clientX - rect.left) / (rect.width || 1)) * 100;
             const rawY = ((e.clientY - rect.top) / (rect.height || 1)) * 100;
             const xPercent = Math.max(0, Math.min(100, rawX));
             // Allow Lasso Y to cross outside 0-100% so a single loop can span across a webtoon page seam
             const yPercent = activeTool === 'lasso' ? rawY : Math.max(0, Math.min(100, rawY));
             const points = currentStrokeRef.current;

             // Min distance filter to prevent event saturation & jitter
             const lastPt = points[points.length - 1];
             if (!lastPt || Math.hypot(xPercent - lastPt.x, yPercent - lastPt.y) > 0.12) {
                 points.push({x: xPercent, y: yPercent});

                 // Schedule smooth 60fps render via requestAnimationFrame to avoid frame drops
                 if (!drawingRafIdRef.current) {
                     drawingRafIdRef.current = requestAnimationFrame(() => {
                         drawingRafIdRef.current = null;
                         if (gestureState.current.isDrawing && gestureState.current.drawingPageName) {
                             renderActiveOverlay(gestureState.current.drawingPageName);
                         }
                     });
                 }
             }
        }
        return;
    }

    // Text Drag (Locked to prevent page scroll)
    if (gestureState.current.potentialTextDrag) {
         const dx = pointers[0].clientX - gestureState.current.startX;
         const dy = pointers[0].clientY - gestureState.current.startY;
         const dist = Math.hypot(dx, dy);
         if (dist > 5) {
             gestureState.current.potentialTextDrag = false;
             gestureState.current.isDraggingText = true;
             setIsGlobalDragging(true);
             // CRITICAL: Stop browser scrolling if we started dragging text
             e.preventDefault();
         }
    }

    if (gestureState.current.isDraggingText && gestureState.current.draggingTextId && gestureState.current.draggingPageName) {
        e.preventDefault(); // Stop page scrolling
        const dx = pointers[0].clientX - gestureState.current.startX;
        const dy = pointers[0].clientY - gestureState.current.startY;
        
        const pageEl = pageRefs.current[gestureState.current.draggingPageName];
        if (pageEl) {
             const effectiveScale = scale; 
             const dxPercent = (dx / (pageEl.clientWidth * effectiveScale)) * 100;
             const dyPercent = (dy / (pageEl.clientHeight * effectiveScale)) * 100;
             
             // Calculate NEW position based on INITIAL position + DELTA
             let newX = gestureState.current.initialTextX + dxPercent;
             let newY = gestureState.current.initialTextY + dyPercent;

             // OPTIMIZED: Use cached elements for sync
             const elements = gestureState.current.cachedDragElements;
             if (elements) {
                 for (let i = 0; i < elements.length; i++) {
                     const htmlEl = elements[i];
                     const offsetY = Number(htmlEl.getAttribute('data-offset-y') || 0);
                     const rot = htmlEl.getAttribute('data-rotation') || '0';
                     const s = htmlEl.getAttribute('data-scale') || '1';
                     htmlEl.style.left = `${newX}%`;
                     htmlEl.style.top = `${newY + offsetY}%`;
                     htmlEl.style.transform = `translate(-50%, -50%) scale(${s}) rotate(${rot}deg)`;
                 }
             }
        }
        return;
    }

    // --- PINCH ZOOM UPDATE (Direct DOM with RAF Hardware Acceleration, zero layout reads) ---
    if (gestureState.current.isPinching && pointers.length === 2) {
      e.preventDefault();
      
      const currentDistance = getDistance(pointers[0], pointers[1]);
      const currentCenter = getCenter(pointers[0], pointers[1]); 
      
      let newScale = gestureState.current.initialScale * (currentDistance / (gestureState.current.initialDistance || 1));
      
      // Unlimited zoom out in both Manga and Manhwa mode
      newScale = Math.max(0.01, newScale);
      
      if (contentRef.current) {
          const centerX = currentCenter.x - gestureState.current.containerLeft;
          const centerY = currentCenter.y - gestureState.current.containerTop;
          
          const targetLeft = centerX - (gestureState.current.pinchPointX * newScale);
          const targetTop = centerY - (gestureState.current.pinchPointY * newScale);
          
          const deltaX = targetLeft - (gestureState.current.initialContentLeft || 0);
          const deltaY = targetTop - (gestureState.current.initialContentTop || 0);
          
          const newTx = gestureState.current.initialTranslateX + deltaX;
          const newTy = gestureState.current.initialTranslateY + deltaY;

          viewStateRef.current = { scale: newScale, translate: { x: newTx, y: newTy }, rotation: 0 };

          if (!transformRafIdRef.current) {
              transformRafIdRef.current = requestAnimationFrame(() => {
                  transformRafIdRef.current = null;
                  if (contentRef.current) {
                      contentRef.current.style.transform = `translate3d(${viewStateRef.current.translate.x}px, ${viewStateRef.current.translate.y}px, 0px) scale(${viewStateRef.current.scale})`;
                  }
              });
          }
      }
      
    } else if (gestureState.current.isDragging && pointers.length === 1) {
      if (isDrawingCustomRectRef.current) {
          gestureState.current.isDragging = false;
          return;
      }
      e.preventDefault();
      const dx = pointers[0].clientX - gestureState.current.startX;
      const dy = pointers[0].clientY - gestureState.current.startY;
      
      const currentScale = viewStateRef.current.scale;
      const newTx = gestureState.current.initialTranslateX + dx;
      const newTy = gestureState.current.initialTranslateY + dy;
      
      viewStateRef.current = { scale: currentScale, translate: { x: newTx, y: newTy }, rotation: 0 };

      if (!transformRafIdRef.current) {
          transformRafIdRef.current = requestAnimationFrame(() => {
              transformRafIdRef.current = null;
              if (contentRef.current) {
                  contentRef.current.style.transform = `translate3d(${viewStateRef.current.translate.x}px, ${viewStateRef.current.translate.y}px, 0px) scale(${viewStateRef.current.scale})`;
              }
          });
      }
    }
  };

  const onPointerUp = async (e: React.PointerEvent) => {
    activePointers.current.delete(e.pointerId);
    try {
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    } catch {}

    if (transformRafIdRef.current) {
        cancelAnimationFrame(transformRafIdRef.current);
        transformRafIdRef.current = null;
        if (contentRef.current && (gestureState.current.isPinching || gestureState.current.isDragging)) {
            contentRef.current.style.transform = `translate3d(${viewStateRef.current.translate.x}px, ${viewStateRef.current.translate.y}px, 0px) scale(${viewStateRef.current.scale})`;
        }
    }

    if (gestureState.current.longPressTimer) {
        clearTimeout(gestureState.current.longPressTimer);
        gestureState.current.longPressTimer = null;
    }

    if (gestureState.current.isDrawing && gestureState.current.drawingPageName) {
        if (drawingRafIdRef.current) {
            cancelAnimationFrame(drawingRafIdRef.current);
            drawingRafIdRef.current = null;
        }
        const pageName = gestureState.current.drawingPageName;
        if (activeTool === 'lasso') {
            handleLassoComplete(pageName);
            if (gestureState.current.longPressTriggered) {
                setTimeout(() => {
                    gestureState.current.longPressTriggered = false;
                }, 120);
            }
            return;
        }
        if (activeTool === 'eraser') {
            clearActiveOverlay(pageName);
            const pagePoints = [...currentStrokeRef.current];
            gestureState.current.isDrawing = false;
            gestureState.current.drawingPageName = null;
            currentStrokeRef.current = [];
            const updatedDrawings = { ...drawingsRef.current };
            if (pagePoints.length > 0) {
                const newStroke: PenStroke = { points: pagePoints, color: defaultBgColor === 'transparent' ? 'white' : (defaultBgColor as 'white'|'black'), size: brushSize, isEraser: true };
                updatedDrawings[pageName] = [...(updatedDrawings[pageName] || []), newStroke];
            }
            drawingsRef.current = updatedDrawings;
            setDrawings(updatedDrawings);
            addToHistory(placedTexts, updatedDrawings);
            redrawCanvas(pageName);
            return;
        }

        clearActiveOverlay(pageName);
        const pagePoints = [...currentStrokeRef.current];
        gestureState.current.isDrawing = false;
        gestureState.current.drawingPageName = null;
        currentStrokeRef.current = [];
        
        if (pagePoints.length > 0) {
            const drawColor = gestureState.current.activeDrawColor || defaultBgColor;

            const newStroke: PenStroke = { points: pagePoints, color: drawColor, size: brushSize, isEraser: false };
            const updatedDrawings = { ...drawingsRef.current, [pageName]: [...(drawingsRef.current[pageName] || []), newStroke] };
            drawingsRef.current = updatedDrawings;
            setDrawings(updatedDrawings);
            pasteDialogueAtPointsCenter(pageName, pagePoints, updatedDrawings, drawColor);
            redrawCanvas(pageName);
        } else {
            setIsDrawingMode(false);
            redrawCanvas(pageName);
        }
        return;
    }

    if (gestureState.current.potentialTextDrag) {
        gestureState.current.potentialTextDrag = false;
        gestureState.current.draggingTextId = null;
        gestureState.current.draggingPageName = null;
        gestureState.current.cachedDragElements = null;
    }

    if (gestureState.current.isDraggingText && gestureState.current.draggingTextId && gestureState.current.draggingPageName) {
        const dx = e.clientX - gestureState.current.startX;
        const dy = e.clientY - gestureState.current.startY;
        const origPageName = gestureState.current.draggingPageName;
        const origTextId = gestureState.current.draggingTextId;
        const pageEl = pageRefs.current[origPageName];
        if (pageEl) {
             const effectiveScale = scale;
             const dxPercent = (dx / (pageEl.clientWidth * effectiveScale)) * 100;
             const dyPercent = (dy / (pageEl.clientHeight * effectiveScale)) * 100;
             const finalX = gestureState.current.initialTextX + dxPercent;
             const finalY = gestureState.current.initialTextY + dyPercent;

             if (mode === 'webtoon') {
                 const pageIndex = allPages.indexOf(origPageName);
                 if (pageIndex !== -1 && finalY > 100 && pageIndex < allPages.length - 1) {
                     const pagesShift = Math.floor(finalY / 100);
                     const targetPageIndex = Math.min(allPages.length - 1, pageIndex + pagesShift);
                     const targetPageName = allPages[targetPageIndex];
                     const newY = finalY - ((targetPageIndex - pageIndex) * 100);
                     if (targetPageName !== origPageName) {
                         setPlacedTexts(prev => {
                             const origTexts = prev[origPageName] || [];
                             const textObj = origTexts.find(t => t.id === origTextId);
                             if (!textObj) return prev;
                             const remainingOrig = origTexts.filter(t => t.id !== origTextId);
                             const updatedText = { ...textObj, x: finalX, y: newY };
                             const targetTexts = [...(prev[targetPageName] || []), updatedText];
                             const newState = {
                                 ...prev,
                                 [origPageName]: remainingOrig,
                                 [targetPageName]: targetTexts
                             };
                             setDrawings(curr => {
                                 addToHistory(newState, curr);
                                 return curr;
                             });
                             return newState;
                         });
                         setSelectedPageName(targetPageName);
                     } else {
                         handleUpdateText(origPageName, origTextId, { x: finalX, y: newY }, true);
                     }
                 } else if (pageIndex !== -1 && finalY < 0 && pageIndex > 0) {
                     const pagesShift = Math.ceil(-finalY / 100);
                     const targetPageIndex = Math.max(0, pageIndex - pagesShift);
                     const targetPageName = allPages[targetPageIndex];
                     const newY = finalY + ((pageIndex - targetPageIndex) * 100);
                     if (targetPageName !== origPageName) {
                         setPlacedTexts(prev => {
                             const origTexts = prev[origPageName] || [];
                             const textObj = origTexts.find(t => t.id === origTextId);
                             if (!textObj) return prev;
                             const remainingOrig = origTexts.filter(t => t.id !== origTextId);
                             const updatedText = { ...textObj, x: finalX, y: newY };
                             const targetTexts = [...(prev[targetPageName] || []), updatedText];
                             const newState = {
                                 ...prev,
                                 [origPageName]: remainingOrig,
                                 [targetPageName]: targetTexts
                             };
                             setDrawings(curr => {
                                 addToHistory(newState, curr);
                                 return curr;
                             });
                             return newState;
                         });
                         setSelectedPageName(targetPageName);
                     } else {
                         handleUpdateText(origPageName, origTextId, { x: finalX, y: newY }, true);
                     }
                 } else {
                     handleUpdateText(origPageName, origTextId, { x: finalX, y: finalY }, true);
                 }
             } else {
                 handleUpdateText(origPageName, origTextId, { x: finalX, y: finalY }, true);
             }
        }
        gestureState.current.justFinishedDragging = true;
        setTimeout(() => { gestureState.current.justFinishedDragging = false; }, 100);
        gestureState.current.isDraggingText = false;
        gestureState.current.draggingTextId = null;
        gestureState.current.draggingPageName = null;
        gestureState.current.cachedDragElements = null;
        setIsGlobalDragging(false);
    }

    // Sync State on Release
    if (activePointers.current.size < 2) {
        if (gestureState.current.isPinching) {
            gestureState.current.isPinching = false;
            // Sync React state with the ref values we calculated during move
            setScale(viewStateRef.current.scale);
            setTranslate(viewStateRef.current.translate);
            setRotation(0);

            // Smooth transition for remaining finger if any
            if (activePointers.current.size === 1) {
                const remainingPointer = Array.from(activePointers.current.values())[0] as { clientX: number; clientY: number } | undefined;
                if (remainingPointer) {
                    gestureState.current.startX = remainingPointer.clientX;
                    gestureState.current.startY = remainingPointer.clientY;
                    gestureState.current.initialTranslateX = viewStateRef.current.translate.x;
                    gestureState.current.initialTranslateY = viewStateRef.current.translate.y;
                    if (Math.abs(viewStateRef.current.scale - 1) > 0.01 || mode === 'manga') {
                        gestureState.current.isDragging = true;
                    }
                }
            }
        }
    }
    
    if (activePointers.current.size === 0) {
        gestureState.current.wasMultiTouch = false;
        if (gestureState.current.isDragging) {
            gestureState.current.isDragging = false;
            setTranslate(viewStateRef.current.translate);
            setRotation(0);
        }
        const isStillZoomed = Math.abs(viewStateRef.current.scale - 1) > 0.01 || Math.abs(viewStateRef.current.translate.x) > 1 || Math.abs(viewStateRef.current.translate.y) > 1;
        if (contentRef.current && !isStillZoomed) {
            contentRef.current.style.willChange = 'auto';
        }
        if (containerRef.current && mode !== 'manga') {
            containerRef.current.style.touchAction = (isStillZoomed || shouldLockScroll) ? 'none' : 'pan-y';
        }
    }
  };

  const isSelectedShape = useMemo(() => {
      if (!selectedTextId || !selectedPageName) return false;
      const text = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
      return text && text.text === "";
  }, [selectedTextId, selectedPageName, placedTexts]);

  if (isLoadingPages || loadError) {
      return (
          <div className="fixed inset-0 bg-gray-900 flex flex-col items-center justify-center text-white z-[9000]">
              <div className="max-w-xs w-full bg-gray-800 p-6 rounded-2xl shadow-2xl border border-gray-700 flex flex-col items-center">
                  {loadError ? (
                      <>
                          <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mb-4">
                              <AlertTriangle className="w-8 h-8 text-red-500" />
                          </div>
                          <h2 className="text-xl font-bold mb-2 text-center">Load Error</h2>
                          <p className="text-gray-400 text-sm mb-6 text-center">{loadError}</p>
                          <button 
                            onClick={onBack}
                            className="w-full py-3 bg-blue-600 hover:bg-blue-500 rounded-xl font-bold transition-all"
                          >
                              Back to Library
                          </button>
                      </>
                  ) : (
                      <>
                          <div className="w-16 h-16 bg-blue-500/20 rounded-full flex items-center justify-center mb-4">
                              <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
                          </div>
                          <h2 className="text-xl font-bold mb-2">Loading Chapter</h2>
                          <p className="text-gray-400 text-sm mb-4">Reading page data...</p>
                          
                          <div className="w-full bg-gray-700 h-2 rounded-full overflow-hidden mb-2">
                              <div 
                                className="bg-blue-500 h-full transition-all duration-100 ease-out" 
                                style={{ width: `${loadProgress}%` }}
                              ></div>
                          </div>
                          <div className="text-xs font-mono text-gray-500 w-full text-right">
                              {loadProgress}%
                          </div>
                      </>
                  )}
              </div>
          </div>
      );
  }

  const isZoomed = Math.abs(scale - 1) > 0.001 || Math.abs(translate.x) > 1 || Math.abs(translate.y) > 1; 

  const getPageFilterString = (pageName: string, index: number) => {
      if (!isFiltersActive) return '';

      const shouldApply = applyFiltersToAll || (index === currentPageIndex);
      if (!shouldApply) return '';

      if (isCleanupMode) {
          return 'grayscale(100%) contrast(300%) brightness(125%)';
      }

      const filterParts: string[] = [];
      if (grayscale > 0) filterParts.push(`grayscale(${grayscale}%)`);
      if (contrast !== 100) filterParts.push(`contrast(${contrast}%)`);
      if (brightness !== 100) filterParts.push(`brightness(${brightness}%)`);
      
      return filterParts.join(' ');
  };

  const setPageRef = (name: string, el: HTMLDivElement | null) => { 
      if (el) {
          pageRefs.current[name] = el; 
      } else {
          delete pageRefs.current[name];
      }
  };
  const setCanvasRef = (name: string, el: HTMLCanvasElement | null) => { 
      if (el) {
          if (canvasRefs.current[name] !== el) {
              canvasRefs.current[name] = el; 
              setupCanvas(el, name); 
          }
      } else {
          delete canvasRefs.current[name];
      }
  };

  const setActiveCanvasRef = (name: string, el: HTMLCanvasElement | null) => { 
      if (el) {
          if (activeCanvasRefs.current[name] !== el) {
              activeCanvasRefs.current[name] = el; 
              setupActiveCanvas(el, name); 
          }
      } else {
          delete activeCanvasRefs.current[name];
      }
  };

  const bgColorDisplay = (!currentTextData && defaultBgColor) || currentTextData?.backgroundColor || 'white';
  const textColorDisplay = currentTextData?.textColor || (!currentTextData && defaultTextColor) || 'auto';

  // Ensure scroll is locked when text is selected so we can "Remote Drag" without scrolling the page
  const shouldLockScroll = isDrawingMode || selectedTextId !== null;

  const getScriptDisplayName = (name: string) => {
      // 1. Check if it's an ID of one of our chapters first
      const ch = chapters.find(c => c.id === name);
      if (ch) {
          return ch.chapterNumber === 999999 ? ch.displayName : `${ch.chapterNumber}`;
      }

      // 2. If not an ID, it might be a script filename
      const { number } = parseChapterName(name);
      if (number !== 999999) return `${number}`;
      
      return name.length > 15 ? name.substring(0, 12) + '...' : name;
  };

  return (
    <div 
        className={`fixed inset-0 bg-[#1e2430] overflow-hidden touch-none select-none z-50 font-sans ${isDrawingMode || isBubbleCleanModeOn ? 'cursor-crosshair' : ''}`}
        // FORCE TOUCH ACTION NONE FOR DRAWING OR TEXT DRAGGING
        style={{ touchAction: shouldLockScroll ? 'none' : 'auto' }}
    >
      {/* Top Toolbar */}
      <div className={`fixed top-4 left-2 right-2 sm:left-4 sm:right-4 z-[2000] flex justify-between items-start pointer-events-auto transition-opacity duration-200 ${isGlobalDragging ? 'opacity-0 pointer-events-none' : (isUiReduced ? 'opacity-25 hover:opacity-100 transition-opacity' : 'opacity-100')}`}>
          {/* Left: Undo/Redo */}
          <div className="flex items-center gap-1.5 sm:gap-2 max-w-[calc(100vw-16px)]">
              <div className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1 bg-[#0F172A]/90 rounded-full border border-white/15 shadow-lg shrink-0">
                  <button onClick={handleUndo} disabled={historyIndex === 0} className={`p-2 rounded-full transition-colors ${historyIndex === 0 ? 'text-gray-500' : 'text-white hover:bg-white/20'}`}>
                      <Undo2 className="w-5 h-5" />
                  </button>
                  <button onClick={handleRedo} disabled={historyIndex === history.length - 1} className={`p-2 rounded-full transition-colors ${historyIndex === history.length - 1 ? 'text-gray-500' : 'text-white hover:bg-white/20'}`}>
                      <Redo2 className="w-5 h-5" />
                  </button>
              </div>
          </div>

          {/* Right: Horizontal Tools & Home (All exposed directly in one line) */}
          <div className="flex items-center gap-1.5 sm:gap-2">
              {overlappingTextData && currentTextData && (
                  <button 
                      onClick={() => handleMergeTexts(currentTextData, overlappingTextData)}
                      title="Merge with overlapping dialogue"
                      className="p-3 text-white rounded-full hover:bg-blue-600 transition-all bg-blue-600/95 border border-white/20 shadow-lg flex items-center justify-center w-[46px] h-[46px] animate-in zoom-in-50 duration-200"
                  >
                      <Plus className="w-5 h-5 animate-pulse" />
                  </button>
              )}

              {!selectedTextId && (
                  <div className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1 bg-[#0F172A]/90 rounded-full border border-white/15 shadow-lg">
                      <button 
                          onPointerDown={() => {
                              drawLongPressHandled.current = false;
                              drawLongPressTimer.current = setTimeout(() => {
                                  drawLongPressHandled.current = true;
                                  setIsShapeMode(false);
                                  setShowAdjustments(false);
                                  setBubbleCleanMode(false);
                                  setDrawingMode(true);
                                  setActiveTool('lasso');
                                  setShowDrawSettings(prev => !prev);
                              }, 500);
                          }}
                          onPointerUp={() => {
                              if (drawLongPressTimer.current) {
                                  clearTimeout(drawLongPressTimer.current);
                                  drawLongPressTimer.current = null;
                              }
                          }}
                          onPointerLeave={() => {
                              if (drawLongPressTimer.current) {
                                  clearTimeout(drawLongPressTimer.current);
                                  drawLongPressTimer.current = null;
                              }
                          }}
                          onClick={(e) => {
                              e.preventDefault();
                              if (drawLongPressHandled.current) return;
                              setIsShapeMode(false); 
                              setShowAdjustments(false); 
                              if (isDrawingMode) {
                                  setDrawingMode(false);
                                  setShowDrawSettings(false);
                              } else {
                                  setMarkerMode(false);
                                  setBubbleCleanMode(false);
                                  setDrawingMode(true);
                                  setActiveTool('lasso');
                                  setShowDrawSettings(false);
                              }
                          }} 
                          className={`p-2 rounded-full transition-all active:scale-95 ${isDrawingMode ? 'bg-white/30 text-white' : 'text-white/80 hover:bg-white/20 hover:text-white'}`}
                          title="Drawing Brush (Hold for settings)"
                      >
                          <PenTool className="w-5 h-5" />
                      </button>
                      <button 
                          onPointerDown={(e) => {
                              e.stopPropagation();
                              cleanLongPressHandledRef.current = false;
                              if (cleanLongPressTimerRef.current) clearTimeout(cleanLongPressTimerRef.current);
                              cleanLongPressTimerRef.current = setTimeout(() => {
                                  cleanLongPressHandledRef.current = true;
                                  if (typeof navigator !== 'undefined' && navigator.vibrate) {
                                      try { navigator.vibrate(40); } catch {}
                                  }
                                  setShowCleanModeOptions(true);
                              }, 450);
                          }}
                          onPointerUp={() => {
                              if (cleanLongPressTimerRef.current) {
                                  clearTimeout(cleanLongPressTimerRef.current);
                                  cleanLongPressTimerRef.current = null;
                              }
                          }}
                          onPointerLeave={() => {
                              if (cleanLongPressTimerRef.current) {
                                  clearTimeout(cleanLongPressTimerRef.current);
                                  cleanLongPressTimerRef.current = null;
                              }
                          }}
                          onPointerCancel={() => {
                              if (cleanLongPressTimerRef.current) {
                                  clearTimeout(cleanLongPressTimerRef.current);
                                  cleanLongPressTimerRef.current = null;
                              }
                          }}
                          onContextMenu={(e) => e.preventDefault()}
                          onClick={(e) => {
                              e.preventDefault();
                              if (cleanLongPressHandledRef.current) {
                                  cleanLongPressHandledRef.current = false;
                                  return;
                              }
                              const next = !isBubbleCleanModeOn;
                              setBubbleCleanMode(next);
                              if (next) {
                                  setDrawingMode(false);
                                  setShowDrawSettings(false);
                                  setMarkerMode(false);
                                  setIsShapeMode(false);
                                  setShowAdjustments(false);
                                  setSelectedTextId(null);
                                  setSelectedPageName(null);
                              }
                          }} 
                          className={`p-2 rounded-full transition-all active:scale-95 flex items-center justify-center relative ${isBubbleCleanModeOn ? 'bg-[#6366F1] text-white ring-1 ring-indigo-400' : 'text-white/80 hover:bg-white/20 hover:text-white'}`}
                          title={isBubbleCleanModeOn ? "Clean Mode ON (Click to turn OFF • Hold for options)" : "Clean Mode OFF (Click to turn ON • Hold for options)"}
                      >
                          <span className="text-base leading-none select-none">🧼</span>
                      </button>
                      <button 
                          onPointerDown={(e) => {
                              e.stopPropagation();
                              markerLongPressHandledRef.current = false;
                              if (markerLongPressTimerRef.current) clearTimeout(markerLongPressTimerRef.current);
                              markerLongPressTimerRef.current = setTimeout(() => {
                                  markerLongPressHandledRef.current = true;
                                  if (typeof navigator !== 'undefined' && navigator.vibrate) {
                                      try { navigator.vibrate(45); } catch {}
                                  }
                                  setShowClearMarkersConfirm(true);
                              }, 500);
                          }}
                          onPointerUp={() => {
                              if (markerLongPressTimerRef.current) {
                                  clearTimeout(markerLongPressTimerRef.current);
                                  markerLongPressTimerRef.current = null;
                              }
                          }}
                          onPointerLeave={() => {
                              if (markerLongPressTimerRef.current) {
                                  clearTimeout(markerLongPressTimerRef.current);
                                  markerLongPressTimerRef.current = null;
                              }
                          }}
                          onClick={(e) => {
                              e.preventDefault();
                              if (markerLongPressHandledRef.current) {
                                  markerLongPressHandledRef.current = false;
                                  return;
                              }
                              const next = !isMarkerModeOn;
                              setMarkerMode(next);
                              if (next) {
                                  setDrawingMode(false);
                                  setBubbleCleanMode(false);
                                  setShowDrawSettings(false);
                                  setIsShapeMode(false);
                                  setShowAdjustments(false);
                                  setSelectedTextId(null);
                                  setSelectedPageName(null);
                              } else {
                                  // Turning OFF Marker Mode: Automatically jump to Circle #1 (lowest serial number)
                                  const allMarkers: BubbleSelection[] = [];
                                  Object.values(bubbleSelectionsRef.current || {}).forEach(arr => {
                                      if (Array.isArray(arr)) allMarkers.push(...arr);
                                  });
                                  if (allMarkers.length > 0) {
                                      allMarkers.sort((a, b) => a.number - b.number);
                                      const firstMarker = allMarkers[0];
                                      if (firstMarker) {
                                          setTimeout(() => {
                                              jumpToMarker(firstMarker);
                                          }, 40);
                                      }
                                  }
                              }
                          }} 
                          className={`p-2 rounded-full transition-all active:scale-95 flex items-center justify-center relative ${isMarkerModeOn ? 'bg-[#6366F1] text-white shadow-md shadow-indigo-600/40 ring-1 ring-indigo-400' : 'text-white/80 hover:bg-white/20 hover:text-white'}`}
                          title={isMarkerModeOn ? "Circle Marker Mode ON (Click to turn OFF & jump to #1 • Hold to Clear All)" : "Circle Marker Mode OFF (Click to turn ON • Hold to Clear All)"}
                      >
                          <span className="text-base leading-none select-none">🎯</span>
                          {(() => {
                              const totalMarkers = (Object.values(bubbleSelections) as BubbleSelection[][]).reduce((sum: number, arr: BubbleSelection[]) => sum + (arr?.length || 0), 0);
                              if (totalMarkers > 0) {
                                  return (
                                      <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-indigo-500 border border-white text-[9px] font-extrabold font-mono text-white flex items-center justify-center shadow">
                                          {totalMarkers}
                                      </span>
                                  );
                              }
                              return null;
                          })()}
                      </button>
                      <button 
                          onClick={(e) => {
                              e.preventDefault();
                              toggleScrambleMode();
                          }} 
                          className={`p-2 rounded-full transition-all active:scale-95 flex items-center justify-center ${isScrambleModeOn ? 'bg-purple-600 text-white shadow-md shadow-purple-600/40 ring-1 ring-purple-400' : 'text-white/80 hover:bg-white/20 hover:text-white'}`}
                          title={isScrambleModeOn ? "Mask Mode ON (Click to turn OFF)" : "Mask Mode OFF (Click to turn ON)"}
                      >
                          <span className="text-base leading-none select-none">🎭</span>
                      </button>
                      <button
                          onClick={(e) => {
                              e.preventDefault();
                              setShowAdjustments(false);
                              setHideCleanOverlays((prev) => !prev);
                          }}
                          className={`p-2 rounded-full transition-all active:scale-95 ${
                              hideCleanOverlays
                                  ? 'bg-[#6366F1] text-white shadow-md shadow-[#6366F1]/40 ring-1 ring-[#8B5CF6]'
                                  : 'text-white/80 hover:bg-white/20 hover:text-white'
                          }`}
                          title={hideCleanOverlays ? "Restore Overlay Opacity (100%)" : "Peek Original Text (Lower Draw/Clean Opacity)"}
                      >
                          {hideCleanOverlays ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                      </button>

                      <div className="w-px h-5 bg-white/20 mx-1" />

                      <button 
                          onClick={onBack} 
                          title="Home" 
                          className="p-2 rounded-full text-white/80 hover:bg-white/20 hover:text-white transition-all active:scale-95"
                      >
                          <Home className="w-5 h-5" />
                      </button>
                  </div>
              )}

              {/* Text Box Tools (Aligned to the right, matching Magic Wand pill style, with inline/popover choices) */}
              {selectedTextId && !isEditingText && !isGlobalDragging && !isResizingHandle && !isDrawingMode && (
                  <div className="flex items-center gap-1.5 px-2 py-1 bg-[#0F172A]/90 rounded-full border border-white/15 shadow-lg animate-in fade-in slide-in-from-right-2 duration-200 max-w-full shrink-0">
                      <button 
                          onClick={handleDuplicateText} 
                          className="p-2 text-white/80 rounded-full hover:bg-white/20 hover:text-white transition-all active:scale-95" 
                          title="Duplicate Text"
                      >
                          <Copy className="w-5 h-5"/>
                      </button>
                      
                      <button 
                          onClick={(e) => {
                              e.preventDefault();
                              toggleClearMode();
                          }} 
                          className={`w-9 h-9 flex justify-center items-center rounded-full transition-all active:scale-95 shrink-0 ${
                              isClearModeOn 
                                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/40 ring-1 ring-emerald-400 font-extrabold border border-emerald-300' 
                                  : 'text-white/80 hover:bg-white/20 hover:text-white'
                          }`} 
                          title={isClearModeOn ? "Clear Mode ON (Click to turn OFF)" : "Clear Mode OFF (Click to turn ON - Paste transparent)"}
                      >
                          <span className="font-extrabold text-base relative z-10 font-mono">C</span>
                      </button>

                      <div className="relative">
                          <button 
                              onClick={() => setActiveStyleDropdown(activeStyleDropdown === 'textColor' ? null : 'textColor')} 
                              className="w-9 h-9 flex justify-center items-center text-white/80 rounded-full hover:bg-white/20 hover:text-white transition-all active:scale-95 relative overflow-hidden group shrink-0" 
                              title="Change Text Color"
                          >
                              <span className="font-bold text-xs relative z-10 font-mono">
                                  {textColorDisplay === 'auto' ? 'T-A' : textColorDisplay === 'black' ? 'T-B' : textColorDisplay === 'white' ? 'T-W' : 'T-R'}
                              </span>
                              <div className="absolute inset-0 z-0 flex items-center justify-center opacity-40 group-hover:opacity-60 transition-opacity">
                                  {textColorDisplay === 'auto' && <div className="w-full h-full bg-gradient-to-br from-blue-500 to-purple-500 opacity-30" />}
                                  {textColorDisplay === 'black' && <div className="w-full h-full bg-black opacity-40" />}
                                  {textColorDisplay === 'white' && <div className="w-full h-full bg-white opacity-20" />}
                                  {textColorDisplay === 'red' && <div className="w-full h-full bg-red-600 opacity-40" />}
                              </div>
                          </button>

                          {activeStyleDropdown === 'textColor' && (
                              <div className="absolute top-full mt-2 left-1/2 -translate-x-1/2 bg-slate-900/95 backdrop-blur-md border border-white/10 p-1.5 rounded-xl shadow-2xl flex items-center gap-1 z-[2600] animate-in fade-in slide-in-from-top-1 duration-150">
                                  <button onClick={() => handleSetTextColor('auto')} className="px-2 py-1 text-[10px] font-bold text-white bg-gradient-to-br from-blue-500 to-purple-500 rounded-lg hover:opacity-90 active:scale-95 transition-all">T-A</button>
                                  <button onClick={() => handleSetTextColor('black')} className="px-2 py-1 text-[10px] font-bold text-black bg-white rounded-lg hover:bg-neutral-200 active:scale-95 transition-all">T-B</button>
                                  <button onClick={() => handleSetTextColor('white')} className="px-2 py-1 text-[10px] font-bold text-white bg-black border border-white/20 rounded-lg hover:bg-neutral-900 active:scale-95 transition-all">T-W</button>
                                  <button onClick={() => handleSetTextColor('red')} className="px-2 py-1 text-[10px] font-bold text-red-500 bg-red-950/40 border border-red-500/30 rounded-lg hover:bg-red-950/60 active:scale-95 transition-all">T-R</button>
                              </div>
                          )}
                      </div>

                      <div className="relative">
                          <button 
                              onClick={() => setActiveStyleDropdown(activeStyleDropdown === 'shape' ? null : 'shape')} 
                              className="p-2 text-white/80 rounded-full hover:bg-white/20 hover:text-white transition-all active:scale-95 flex items-center justify-center relative group shrink-0" 
                              title="Toggle Shape"
                          >
                              {currentShape === 'rectangle' ? <Square className="w-5 h-5 shrink-0" /> : 
                               currentShape === 'rounded' ? <div className="w-5 h-3.5 border-[2px] border-current rounded-full" /> : 
                               <Circle className="w-5 h-5 shrink-0" />}
                          </button>

                          {activeStyleDropdown === 'shape' && (
                              <div className="absolute top-full mt-2 left-1/2 -translate-x-1/2 bg-slate-900/95 backdrop-blur-md border border-white/10 p-1.5 rounded-xl shadow-2xl flex items-center gap-1.5 z-[2600] animate-in fade-in slide-in-from-top-1 duration-150">
                                  <button onClick={() => handleSetShape('rectangle')} className="p-1.5 text-white bg-slate-800 rounded-lg hover:bg-slate-700 active:scale-95 transition-all" title="Rectangle">
                                      <Square className="w-4 h-4" />
                                  </button>
                                  <button onClick={() => handleSetShape('ellipse')} className="p-1.5 text-white bg-slate-800 rounded-lg hover:bg-slate-700 active:scale-95 transition-all" title="Ellipse">
                                      <Circle className="w-4 h-4" />
                                  </button>
                                  <button onClick={() => handleSetShape('rounded')} className="p-1.5 text-white bg-slate-800 rounded-lg hover:bg-slate-700 active:scale-95 transition-all" title="Rounded">
                                      <div className="w-4 h-2.5 border-[1.5px] border-current rounded-full" />
                                  </button>
                              </div>
                          )}
                      </div>

                      <div className="w-px h-5 bg-white/20 mx-0.5 shrink-0" />

                      <button 
                          onClick={(e) => { handleDeleteSelected(); }}
                          className="p-2 text-red-400 hover:text-red-300 hover:bg-red-950/40 rounded-full transition-all active:scale-95 flex items-center justify-center shrink-0" 
                          title="Delete Selected Dialogue"
                      >
                          <Trash2 className="w-5 h-5" />
                      </button>
                  </div>
              )}
          </div>
      </div>
      <input type="file" ref={fileInputRef} onChange={handleScriptUpload} accept=".txt,.vtt,.srt,.ass,.json" className="hidden" />

      {/* Page Adjustments & Clean-up Panel */}
      {showAdjustments && (
          <div className={`fixed top-24 right-4 z-[2000] animate-in slide-in-from-right-10 max-w-sm w-80 transition-opacity ${isUiReduced ? 'opacity-25 hover:opacity-100' : 'opacity-100'}`}>
              <div className="bg-slate-900/95 backdrop-blur-md border border-white/10 shadow-2xl rounded-2xl p-4 flex flex-col gap-4 text-white">
                  <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                          <SlidersHorizontal className="w-5 h-5 text-indigo-500" />
                          <span className="text-xs font-bold uppercase tracking-wider font-mono">Page Adjustments</span>
                      </div>
                      <button onClick={() => setShowAdjustments(false)} className="text-gray-400 hover:text-white transition-colors">
                          <X className="w-4 h-4" />
                      </button>
                  </div>

                  <div className="h-px bg-gray-850" />

                  {/* Rectangle Focus Spotlight Section */}
                  <div className="flex flex-col gap-1.5 p-2 bg-gray-900/40 rounded-xl border border-gray-800/60">
                      <div className="flex items-center justify-between">
                          <div className="flex flex-col">
                              <span className="text-xs font-bold text-gray-200 uppercase tracking-wide">Rectangle Focus Mask</span>
                              <span className="text-[10px] text-gray-400 max-w-[180px]">Blackout screen except moveable focus rectangle</span>
                          </div>
                          <button 
                            onClick={() => {
                              setIsSpotlightEnabled(!isSpotlightEnabled);
                            }}
                            className={`w-10 h-5 rounded-full relative transition-colors ${isSpotlightEnabled ? 'bg-amber-500' : 'bg-gray-700'}`}
                          >
                            <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${isSpotlightEnabled ? 'left-6' : 'left-1'}`} />
                          </button>
                      </div>
                      {isSpotlightEnabled && (
                        <div className="mt-1 pt-1.5 border-t border-gray-800 flex items-center justify-between gap-2">
                          {isSpotlightLocked ? (
                            <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                              <span>🔒</span> Position Fixed
                            </span>
                          ) : (
                            <span className="text-[10px] text-amber-300 font-medium">
                              ✨ Drag / Resize Mask
                            </span>
                          )}
                          <div className="flex items-center gap-1.5">
                            {isSpotlightLocked && (
                              <button 
                                onClick={() => setIsSpotlightLocked(false)}
                                className="text-[10px] bg-amber-500/20 text-amber-300 font-bold px-2 py-0.5 rounded-md border border-amber-500/30 hover:bg-amber-500/30 transition-all active:scale-95 flex items-center gap-1"
                              >
                                <span>✏️ Unlock</span>
                              </button>
                            )}
                            <button
                              onClick={() => {
                                const vw = window.innerWidth || 800;
                                const vh = window.innerHeight || 600;
                                const w = Math.min(320, vw * 0.8);
                                const h = Math.min(220, vh * 0.4);
                                const defaultPos = { x: (vw - w) / 2, y: (vh - h) / 2, width: w, height: h };
                                setSpotlightPos(defaultPos);
                                try { localStorage.setItem('mangaFlow_spotlightPos', JSON.stringify(defaultPos)); } catch {}
                              }}
                              className="text-[10px] bg-slate-800 text-slate-300 hover:text-white px-2 py-0.5 rounded-md border border-white/10 transition-all active:scale-95"
                              title="Reset Focus Mask Position to Center"
                            >
                              ↺ Reset
                            </button>
                          </div>
                        </div>
                      )}
                  </div>

                  {/* Clean-up Mode Section */}
                  <div className="flex flex-col gap-1.5 p-2 bg-gray-900/40 rounded-xl border border-gray-800/60">
                      <div className="flex items-center justify-between">
                          <div className="flex flex-col">
                              <span className="text-xs font-bold text-gray-200 uppercase tracking-wide">High-Contrast Cleanup</span>
                              <span className="text-[10px] text-gray-400 max-w-[180px]">Turn yellow/muddy scans into razor B&W lineart</span>
                          </div>
                          <button 
                            onClick={() => setIsCleanupMode(!isCleanupMode)}
                            className={`w-10 h-5 rounded-full relative transition-colors ${isCleanupMode ? 'bg-[#4f46e5]' : 'bg-gray-700'}`}
                          >
                            <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${isCleanupMode ? 'left-6' : 'left-1'}`} />
                          </button>
                      </div>
                  </div>

                  {/* Manual Settings Section */}
                  <div className={`flex flex-col gap-3 transition-opacity ${isCleanupMode ? 'opacity-40 pointer-events-none' : 'opacity-100'}`}>
                      <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider font-mono font-bold">Manual Adjustments</span>
                      
                      {/* Grayscale Slider */}
                      <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-xs font-mono text-gray-300">
                              <span>Grayscale</span>
                              <span>{grayscale}%</span>
                          </div>
                          <input 
                            type="range" 
                            min="0" 
                            max="1000" 
                            value={grayscale} 
                            onChange={(e) => setGrayscale(Number(e.target.value))}
                            className="w-full accent-blue-500 bg-gray-850 rounded-lg appearance-none h-1.5 cursor-pointer border-none outline-none"
                          />
                      </div>

                      {/* Contrast Slider */}
                      <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-xs font-mono text-gray-300">
                              <span>Contrast</span>
                              <span>{contrast}%</span>
                          </div>
                          <input 
                            type="range" 
                            min="0" 
                            max="1000" 
                            value={contrast} 
                            onChange={(e) => setContrast(Number(e.target.value))}
                            className="w-full accent-blue-500 bg-gray-850 rounded-lg appearance-none h-1.5 cursor-pointer border-none outline-none"
                          />
                      </div>

                      {/* Brightness Slider */}
                      <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-xs font-mono text-gray-300">
                              <span>Brightness</span>
                              <span>{brightness}%</span>
                          </div>
                          <input 
                            type="range" 
                            min="0" 
                            max="1000" 
                            value={brightness} 
                            onChange={(e) => setBrightness(Number(e.target.value))}
                            className="w-full accent-blue-500 bg-gray-850 rounded-lg appearance-none h-1.5 cursor-pointer border-none outline-none"
                          />
                      </div>
                  </div>

                  <div className="h-px bg-gray-850" />

                  {/* Global Toggle Section */}
                  <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                          <div className="flex flex-col">
                              <span className="text-xs font-bold text-gray-200 uppercase tracking-wide">Apply To All Pages</span>
                              <span className="text-[10px] text-gray-400">Apply filters to all pages of this chapter</span>
                          </div>
                          <button 
                            onClick={() => setApplyFiltersToAll(!applyFiltersToAll)}
                            className={`w-10 h-5 rounded-full relative transition-colors ${applyFiltersToAll ? 'bg-blue-600' : 'bg-gray-700'}`}
                          >
                            <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${applyFiltersToAll ? 'left-6' : 'left-1'}`} />
                          </button>
                      </div>

                      <div className="flex items-center justify-between">
                          <div className="flex flex-col">
                              <span className="text-xs font-bold text-gray-200 uppercase tracking-wide border-none outline-none">Enable Filters</span>
                              <span className="text-[10px] text-gray-400">Toggle active editing filters on / off</span>
                          </div>
                          <button 
                            onClick={() => setIsFiltersActive(!isFiltersActive)}
                            className={`w-10 h-5 rounded-full relative transition-colors ${isFiltersActive ? 'bg-emerald-600' : 'bg-gray-700'}`}
                          >
                            <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${isFiltersActive ? 'left-6' : 'left-1'}`} />
                          </button>
                      </div>
                  </div>

                  {/* Reset Filters */}
                  <button
                    onClick={() => {
                        setGrayscale(1000);
                        setContrast(45);
                        setBrightness(300);
                        setIsCleanupMode(false);
                    }}
                    className="w-full py-1.5 mt-1 bg-gray-800 hover:bg-gray-750 text-[10px] text-gray-200 font-bold rounded-lg border border-gray-700 font-mono transition-all uppercase tracking-wider"
                  >
                    Reset Adjustments
                  </button>

                  <div className="text-[9px] text-gray-500 font-medium leading-relaxed font-sans text-center">
                    Note: Filters are applied to the display during editing only and will not be baked into the downloaded export.
                  </div>
              </div>
          </div>
      )}

      {/* Spotlight Focus Overlay & Handles */}
      {isSpotlightEnabled && (
        <>
          {/* SVG Mask cutting out spotlight rectangle */}
          <svg className="fixed inset-0 w-full h-full pointer-events-none z-[1800]">
            <defs>
              <mask id="spotlight-mask-cutout">
                {/* White fills entire screen */}
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                {/* Black rectangle cutout leaves transparent window to reveal underlying page */}
                <rect 
                  x={spotlightPos.x} 
                  y={spotlightPos.y} 
                  width={spotlightPos.width} 
                  height={spotlightPos.height} 
                  rx="6" 
                  ry="6" 
                  fill="black" 
                />
              </mask>
            </defs>
            {/* Black backdrop with mask */}
            <rect 
              x="0" 
              y="0" 
              width="100%" 
              height="100%" 
              fill="black" 
              mask="url(#spotlight-mask-cutout)" 
            />
          </svg>

          {/* Draggable & Resizable Spotlight Control Box (Only rendered when unlocked for editing) */}
          {!isSpotlightLocked && (
            <div 
              className="fixed z-[1801] pointer-events-auto border-2 border-amber-400/80 rounded-lg shadow-[0_0_20px_rgba(245,158,11,0.25)] transition-colors group cursor-grab active:cursor-grabbing"
              style={{
                left: `${spotlightPos.x}px`,
                top: `${spotlightPos.y}px`,
                width: `${spotlightPos.width}px`,
                height: `${spotlightPos.height}px`,
                touchAction: 'none'
              }}
              onPointerDown={(e) => handleSpotlightPointerDown(e, 'move')}
            >
              {/* Top Control Badge: Label + Confirm Checkmark (✓ Lock) + Close (✕) */}
              <div className="absolute -top-8 left-1/2 -translate-x-1/2 bg-slate-900/95 text-amber-300 border border-amber-400/40 px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-2 shadow-xl whitespace-nowrap select-none pointer-events-auto backdrop-blur-md">
                <span className="text-white/90">🔍 Move/Resize</span>
                
                {/* Confirm Checkmark Button (✓) */}
                <button 
                  type="button" 
                  onClick={(e) => { e.stopPropagation(); setIsSpotlightLocked(true); }}
                  className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-2 py-0.5 rounded-full font-extrabold flex items-center gap-1 transition-all active:scale-95 shadow-md"
                  title="Fix / Lock Focus Shape Here"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                  <span>Fix</span>
                </button>

                {/* Close Button (✕) */}
                <button 
                  type="button" 
                  onClick={(e) => { e.stopPropagation(); setIsSpotlightEnabled(false); }}
                  className="hover:bg-red-500/20 text-red-400 p-0.5 rounded-full transition-colors ml-0.5"
                  title="Turn Off Focus Mask"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Corner Resize Handles */}
              <div 
                className="absolute -top-2 -left-2 w-4 h-4 bg-amber-400 border border-black rounded-full cursor-nwse-resize shadow touch-none active:scale-125 transition-transform"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 'nw')}
              />
              <div 
                className="absolute -top-2 -right-2 w-4 h-4 bg-amber-400 border border-black rounded-full cursor-nesw-resize shadow touch-none active:scale-125 transition-transform"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 'ne')}
              />
              <div 
                className="absolute -bottom-2 -left-2 w-4 h-4 bg-amber-400 border border-black rounded-full cursor-nesw-resize shadow touch-none active:scale-125 transition-transform"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 'sw')}
              />
              <div 
                className="absolute -bottom-2 -right-2 w-4 h-4 bg-amber-400 border border-black rounded-full cursor-nwse-resize shadow touch-none active:scale-125 transition-transform"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 'se')}
              />

              {/* Side Edge Handles */}
              <div 
                className="absolute -top-1.5 left-4 right-4 h-3 cursor-ns-resize touch-none"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 'n')}
              />
              <div 
                className="absolute -bottom-1.5 left-4 right-4 h-3 cursor-ns-resize touch-none"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 's')}
              />
              <div 
                className="absolute top-4 bottom-4 -left-1.5 w-3 cursor-ew-resize touch-none"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 'w')}
              />
              <div 
                className="absolute top-4 bottom-4 -right-1.5 w-3 cursor-ew-resize touch-none"
                onPointerDown={(e) => handleSpotlightPointerDown(e, 'e')}
              />
            </div>
          )}
        </>
      )}

      {/* Shape Tool Default Settings Panel */}
      {isShapeMode && !selectedTextId && !isGlobalDragging && !isDrawingMode && (
          <div className="fixed top-24 left-1/2 -translate-x-1/2 z-[2000] animate-in slide-in-from-top-10">
              <div className="bg-slate-900/95 backdrop-blur-md border border-white/10 shadow-2xl rounded-2xl p-3 flex flex-col gap-3 min-w-[200px]">
                  <div className="flex items-center justify-between">
                      <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Default Shape</span>
                      <button onClick={() => setIsShapeMode(false)} className="text-gray-500 hover:text-white"><X className="w-4 h-4" /></button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'rectangle', label: 'Square', icon: <Square className="w-4 h-4" /> },
                        { id: 'rounded', label: 'Pill', icon: <div className="w-4 h-4 border-2 border-current rounded-md" /> },
                        { id: 'ellipse', label: 'Circle', icon: <Circle className="w-4 h-4" /> },
                        { id: 'cloud', label: 'Cloud', icon: (
                          <svg viewBox="0 0 100 100" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="12">
                            <path d="M 25 15 A 12 12 0 0 1 45 12 A 15 15 0 0 1 70 12 A 12 12 0 0 1 85 20 A 12 12 0 0 1 92 40 A 12 12 0 0 1 90 65 A 12 12 0 0 1 75 85 A 18 18 0 0 1 45 88 A 15 15 0 0 1 20 82 A 12 12 0 0 1 8 60 A 12 12 0 0 1 10 35 A 12 12 0 0 1 25 15 Z" />
                          </svg>
                        )},
                        { id: 'spiky', label: 'Spiky', icon: (
                          <svg viewBox="0 0 100 100" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="12" strokeLinejoin="miter">
                            <path d="M 50 2 L 53 20 L 68 10 L 65 28 L 85 20 L 76 38 L 98 35 L 83 48 L 98 62 L 80 62 L 90 80 L 72 72 L 77 92 L 60 80 L 58 98 L 48 80 L 38 95 L 38 78 L 20 88 L 26 70 L 2 72 L 18 58 L 2 45 L 20 42 L 8 25 L 28 30 L 22 10 L 38 22 L 42 2 L 50 15 Z" />
                          </svg>
                        ) },
                        { id: 'burst', label: 'Burst', icon: (
                          <svg viewBox="0 0 100 100" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="12" strokeLinejoin="miter">
                            <path d="M 50 10 L 53 30 L 75 12 L 68 36 L 92 25 L 78 45 L 98 48 L 80 54 L 95 68 L 74 65 L 85 85 L 67 74 L 72 95 L 56 80 L 50 98 L 44 80 L 28 95 L 33 74 L 15 85 L 26 65 L 5 68 L 20 54 L 2 48 L 22 45 L 8 25 L 32 36 L 25 12 L 47 30 Z" />
                          </svg>
                        ) },
                        { id: 'speech-left', label: 'Tail-L', icon: (
                          <svg viewBox="0 0 100 100" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="10">
                            <path d="M 50 10 C 75 10, 92 25, 92 45 C 92 65, 75 80, 50 80 C 42 80, 35 78, 28 75 L 12 88 L 18 70 C 10 65, 8 55, 8 45 C 8 25, 25 10, 50 10 Z" />
                          </svg>
                        ) },
                        { id: 'speech-right', label: 'Tail-R', icon: (
                          <svg viewBox="0 0 100 100" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="10">
                            <path d="M 50 10 C 75 10, 92 25, 92 45 C 92 55, 90 65, 82 70 L 88 88 L 72 75 C 65 78, 58 80, 50 80 C 25 80, 8 65, 8 45 C 8 25, 25 10, 50 10 Z" />
                          </svg>
                        ) },
                        { id: 'electric', label: 'Radio', icon: (
                          <svg viewBox="0 0 100 100" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="10" strokeLinejoin="miter">
                            <path d="M 10 10 L 20 12 L 30 8 L 40 12 L 50 8 L 60 12 L 70 8 L 80 12 L 90 10 L 88 20 L 92 35 L 88 50 L 92 65 L 88 80 L 90 90 L 80 88 L 70 92 L 60 88 L 50 92 L 40 88 L 30 92 L 20 88 L 10 90 L 12 80 L 8 65 L 12 50 L 8 35 L 12 20 Z" />
                          </svg>
                        ) },
                      ].map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setShapeDefaultShape(s.id as TextShape)}
                          className={`p-2 py-2.5 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all text-center ${
                            shapeDefaultShape === s.id 
                              ? 'bg-indigo-600/20 border-indigo-500 text-indigo-400 font-bold' 
                              : 'bg-gray-900/60 border-gray-800 text-gray-400 hover:text-white hover:bg-gray-800'
                          }`}
                          title={s.label}
                        >
                          {s.icon}
                          <span className="text-[8px] font-mono whitespace-nowrap leading-none tracking-tight">{s.label}</span>
                        </button>
                      ))}
                  </div>
                  <div className="h-px bg-gray-700" />
                  <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Default Color</span>
                  <div className="flex gap-2">
                      <button onClick={() => setShapeDefaultBgColor('white')} className={`w-8 h-8 rounded-full border-2 ${shapeDefaultBgColor === 'white' ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-gray-600'} bg-white`} />
                      <button onClick={() => setShapeDefaultBgColor('black')} className={`w-8 h-8 rounded-full border-2 ${shapeDefaultBgColor === 'black' ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-gray-600'} bg-black`} />
                      <button onClick={() => setShapeDefaultBgColor('transparent')} className={`w-8 h-8 rounded-full border-2 ${shapeDefaultBgColor === 'transparent' ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-gray-600'} bg-gray-800 flex items-center justify-center`}><Ghost className="w-4 h-4 text-gray-400" /></button>
                  </div>
                  <div className="h-px bg-gray-700" />
                  <div className="flex items-center justify-between">
                      <span className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Auto Paste</span>
                      <button 
                        onClick={() => setIsAutoPasteEnabled(!isAutoPasteEnabled)}
                        className={`w-10 h-5 rounded-full relative transition-colors ${isAutoPasteEnabled ? 'bg-blue-600' : 'bg-gray-700'}`}
                      >
                        <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${isAutoPasteEnabled ? 'left-6' : 'left-1'}`} />
                      </button>
                  </div>
                  <button 
                    onClick={() => setShowShapesManager(true)}
                    className="w-full py-2 bg-gray-800 hover:bg-gray-700 text-white text-[10px] font-bold rounded-lg border border-gray-700 flex items-center justify-center gap-2"
                  >
                    <CaseSensitive className="w-4 h-4" />
                    SHAPES MANAGER
                  </button>
                  <div className="h-px bg-gray-700" />
                  <div className="flex items-center justify-between">
                      <span className="text-[10px] text-gray-400 italic">Long press on image to paste shape</span>
                  </div>
              </div>
          </div>
      )}

      {/* Shapes Manager Modal */}
      {showShapesManager && (
          <div className="fixed inset-0 z-[10000] bg-black/95 backdrop-blur-xl flex flex-col p-4 animate-in fade-in zoom-in-95 duration-300">
              <div className="flex items-center justify-between mb-4 bg-gray-900/50 p-3 rounded-2xl border border-gray-800">
                  <div className="flex items-center gap-2">
                      <button 
                        onClick={() => setShowShapesManager(false)}
                        className="p-2 bg-gray-800 hover:bg-gray-700 text-white rounded-xl transition-all"
                      >
                        <ArrowLeft className="w-6 h-6" />
                      </button>
                      <div className="h-8 w-px bg-gray-700 mx-2" />
                      <div className="flex flex-col">
                          <span className="text-[10px] text-gray-500 font-bold uppercase tracking-widest">Manager</span>
                          <span className="text-xs text-white font-medium">Select shape to fill</span>
                      </div>
                  </div>

                  <div className="flex-1" />

                  <button 
                    onClick={() => setShowShapesManager(false)}
                    className="p-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 rounded-xl transition-all"
                  >
                    <X className="w-6 h-6" />
                  </button>
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar pb-24 px-2">
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                      {allPages.flatMap(pageName => 
                          (placedTexts[pageName] || [])
                              .filter(t => t.isShape)
                              .map(shape => {
                                  const isFilled = shape.isUsedInManager || shape.text !== "";
                                  const associatedText = (placedTexts[pageName] || []).find(t => !t.isShape && t.x === shape.x && t.y === shape.y);
                                  
                                  return (
                                      <div 
                                          key={shape.id}
                                          onClick={() => {
                                              // Paste logic
                                              let textToPaste = "TEXT"; let autoAdvance = false; let lTextToPaste: string | undefined = undefined;
                                              let usedScriptIndex = scriptIndexRef.current;
                                              const nextItem = getNextCleanDialogueToPaste();
                                              if (nextItem.found) { 
                                                  textToPaste = nextItem.text; 
                                                  lTextToPaste = nextItem.lText;
                                                  autoAdvance = true; 
                                                  usedScriptIndex = nextItem.index;
                                                  scriptIndexRef.current = nextItem.index;
                                              }
                                              
                                              const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : (presets.length > 0 ? presets[0] : null);
                                              const wordCount = textToPaste.trim().split(/\s+/).length;
                                              const isShortText = wordCount <= 3;

                                              const baseSettings = {
                                                  fontSize: defaultFontSize,
                                                  strokeWidth: defaultStrokeWidth,
                                                  backgroundColor: defaultBgColor,
                                                  paddingX: defaultPaddingX,
                                                  paddingY: defaultPaddingY,
                                                  fontStyle: defaultFontStyle,
                                                  fontWeight: defaultFontWeight,
                                                  fontFamily: defaultFontFamily,
                                                  lineHeight: defaultLineHeight,
                                                  shape: defaultShape,
                                                  textAlign: defaultTextAlign,
                                                  lineWrap: defaultLineWrap
                                              };

                                              const formattedShapeText = formatTextCase(textToPaste, defaultTextCase);
                                              const effectiveWidth = shape.width * (shape.scale || 1.0);
                                              const calculatedFontSize = Math.max(1.2, Math.min(baseSettings.fontSize, effectiveWidth * 0.12));
                                              const shapeSmartWrap = calculateSmartDialogueWrap(formattedShapeText, {
                                                  fontSize: calculatedFontSize,
                                                  fontFamily: baseSettings.fontFamily,
                                                  fontWeight: baseSettings.fontWeight,
                                                  fontStyle: baseSettings.fontStyle,
                                                  lineHeight: baseSettings.lineHeight,
                                                  targetLines: 'auto'
                                              });

                                              // Create a NEW dialogue object on top of the shape
                                              const newId = Math.random().toString(36).substr(2, 9);
                                              const newText: PlacedDialogue = {
                                                  id: newId,
                                                  text: formattedShapeText,
                                                  lText: lTextToPaste,
                                                  x: shape.x,
                                                  y: shape.y,
                                                  fontSize: calculatedFontSize,
                                                  scale: 1.0,
                                                  width: shapeSmartWrap.width,
                                                  rotation: shape.rotation || 0,
                                                  shape: shape.shape || baseSettings.shape,
                                                  textAlign: baseSettings.textAlign,
                                                  strokeWidth: baseSettings.strokeWidth,
                                                  backgroundColor: baseSettings.backgroundColor,
                                                  paddingX: baseSettings.paddingX,
                                                  paddingY: baseSettings.paddingY,
                                                  fontStyle: baseSettings.fontStyle,
                                                  fontWeight: baseSettings.fontWeight,
                                                  fontFamily: baseSettings.fontFamily,
                                                  lineHeight: baseSettings.lineHeight,
                                                  lineWrap: shapeSmartWrap.lineWrap
                                              };

                                              // Mark the shape as "filled" in the manager without changing its text
                                              const updatedTexts = { 
                                                  ...placedTextsRef.current, 
                                                  [pageName]: [
                                                      ...(placedTextsRef.current[pageName] || []).map(t => 
                                                          t.id === shape.id ? { ...t, isUsedInManager: true } : t
                                                      ),
                                                      newText
                                                  ]
                                              };
                                              
                                              setPlacedTexts(updatedTexts); 
                                              addToHistory(updatedTexts, drawings);
                                              
                                              if (autoAdvance) {
                                                  setCurrentScriptIndex(prev => {
                                                      let nextIdx = Math.max(prev, usedScriptIndex) + 1;
                                                      while (nextIdx < scriptLines.length && isSfxText(scriptLines[nextIdx]?.text || '')) {
                                                          nextIdx++;
                                                      }
                                                      return Math.min(nextIdx, scriptLines.length);
                                                  });
                                              }
                                          }}
                                          className={`group relative aspect-square rounded-2xl border-2 overflow-hidden cursor-pointer transition-all shadow-xl ${isFilled ? 'border-green-500/50 bg-green-500/5' : 'border-gray-800 bg-gray-900 hover:border-blue-500'}`}
                                      >
                                          {/* Centered Image Preview - True centering even at edges */}
                                          <div className="absolute inset-0 w-full h-full flex items-center justify-center overflow-hidden bg-gray-950">
                                              <img 
                                                  src={images[pageName]} 
                                                  className={`absolute max-w-none transition-all duration-500 ${isFilled ? 'opacity-40 grayscale-[0.5]' : 'opacity-60 group-hover:opacity-100'}`}
                                                  style={{
                                                      left: '50%',
                                                      top: '50%',
                                                      transform: `translate(-${shape.x}%, -${shape.y}%)`,
                                                      width: `${10000 / Math.max(10, shape.width)}%`,
                                                      height: 'auto'
                                                  }}
                                                  referrerPolicy="no-referrer"
                                              />
                                          </div>
                                          
                                          {/* Associated Text Preview in Grid */}
                                          {associatedText && (
                                              <div 
                                                  className="absolute inset-0 flex items-center justify-center pointer-events-none p-2"
                                                  style={{ zIndex: 5 }}
                                              >
                                                  <div 
                                                      className="text-black font-bold text-center break-words line-clamp-3 bg-white/80 px-1 rounded shadow-sm"
                                                      style={{ 
                                                          fontSize: 'min(10px, 2vw)',
                                                          maxWidth: '90%'
                                                      }}
                                                  >
                                                      {associatedText.text}
                                                  </div>
                                              </div>
                                          )}
                                          
                                          {/* Overlay */}
                                          <div className={`absolute inset-0 flex items-center justify-center transition-colors ${isFilled ? 'bg-green-500/10' : 'bg-blue-500/5 group-hover:bg-transparent'}`}>
                                              {isFilled ? (
                                                  <div className="bg-green-500 text-white p-2 rounded-full shadow-lg animate-in zoom-in duration-300">
                                                      <Check className="w-6 h-6" />
                                                  </div>
                                              ) : (
                                                  <div className="w-full h-full border-2 border-dashed border-blue-500/20 group-hover:border-blue-500 rounded-xl transition-colors flex items-center justify-center">
                                                      <Plus className="w-8 h-8 text-white drop-shadow-lg opacity-0 group-hover:opacity-100 transition-opacity" />
                                                  </div>
                                              )}
                                          </div>

                                          {/* Page Indicator */}
                                          <div className="absolute top-2 left-2 px-2 py-0.5 bg-black/60 backdrop-blur-md rounded-lg border border-white/10">
                                              <span className="text-[8px] text-white font-bold uppercase tracking-tighter">{pageName}</span>
                                          </div>

                                          {/* Filled Indicator */}
                                          {isFilled && (
                                              <div className="absolute top-2 right-2 p-1 bg-green-500 rounded-lg shadow-lg">
                                                  <ArrowRight className="w-3 h-3 text-white" />
                                              </div>
                                          )}
                                      </div>
                                  );
                              })
                      )}
                  </div>
                  
                  {allPages.every(p => !(placedTexts[p] || []).some(t => t.isShape)) && (
                      <div className="flex flex-col items-center justify-center py-20 text-gray-500">
                          <Ghost className="w-16 h-16 mb-4 opacity-20" />
                          <p className="text-lg font-medium">No shapes found</p>
                          <p className="text-sm">Create shapes first using the Shape Tool</p>
                      </div>
                  )}
              </div>

              {/* Script List at the bottom of Shapes Manager */}
              {scriptLines.length > 0 && (
                  <div className={`mt-auto z-[10001] transition-all duration-300 ${isScriptMinimized ? 'h-14 bg-slate-900' : 'h-[30vh] bg-slate-900/95'} border-t border-slate-800 shadow-2xl rounded-t-2xl overflow-hidden`}>
                      <div className="flex items-center justify-between p-2 px-4 border-b border-slate-800 bg-slate-950/40">
                          <div className="flex items-center gap-3 overflow-hidden flex-1">
                              <span className="text-[10px] text-indigo-400 font-bold uppercase tracking-widest">
                                  {isScriptMinimized ? 'NEXT DIALOGUE:' : 'SCRIPT LIST'}
                              </span>
                              {isScriptMinimized && (
                                  <span className="text-white font-bold text-sm truncate opacity-90 italic">
                                      "{(() => {
                                          if (currentScriptIndex >= scriptLines.length) return "END";
                                          const currentLine = scriptLines[currentScriptIndex];
                                          if (!currentLine) return "END";
                                          if (isScrambleModeOn) {
                                              return (currentLine.lText && currentLine.lText.trim())
                                                  ? currentLine.lText.trim()
                                                  : (scrambleDialogueText(currentLine.text || "") || "END");
                                          }
                                          return currentLine.text || "END";
                                      })()}"
                                  </span>
                              )}
                          </div>
                          <div className="flex items-center gap-2">
                              {isScriptMinimized ? (
                                  <>
                                  </>
                              ) : (
                                  <>
                                      <button onClick={handleScriptUndo} className="p-1.5 rounded-full hover:bg-slate-800 text-gray-300"><Undo2 className="w-4 h-4" /></button>
                                      <button onClick={handleScriptRedo} className="p-1.5 rounded-full hover:bg-slate-800 text-gray-300"><Redo2 className="w-4 h-4" /></button>
                                  </>
                              )}
                              <button 
                                  onClick={() => {
                                      listOpenCooldownRef.current = Date.now() + 450;
                                      setScriptMinimized(!isScriptMinimized);
                                  }} 
                                  className="p-2 text-gray-400 hover:text-white ml-2 rounded-full hover:bg-slate-800/60 transition-colors"
                              >
                                  {isScriptMinimized ? <Eye className="w-5 h-5"/> : <EyeOff className="w-5 h-5"/>}
                              </button>
                          </div>
                      </div>
                      {!isScriptMinimized && (
                          <div className="flex flex-col flex-1 min-h-0 h-full overflow-hidden">
                              <div className="px-4 pt-3 pb-2 shrink-0 bg-slate-900/95 border-b border-white/5">
                                  <div className="relative flex items-center">
                                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                                      <input
                                          type="text"
                                          value={dialogueSearchQuery}
                                          onChange={(e) => setDialogueSearchQuery(e.target.value)}
                                          onClick={(e) => e.stopPropagation()}
                                          placeholder="Search English or translated dialogue..."
                                          className="w-full pl-8 pr-8 py-1.5 bg-slate-800/90 border border-slate-700/80 focus:border-indigo-500 rounded-xl text-xs text-white placeholder-slate-400 outline-none"
                                      />
                                      {dialogueSearchQuery && (
                                          <button
                                              type="button"
                                              onClick={(e) => {
                                                  e.stopPropagation();
                                                  setDialogueSearchQuery('');
                                              }}
                                              className="absolute right-2 p-1 text-slate-400 hover:text-white"
                                              title="Clear search"
                                          >
                                              <X className="w-3.5 h-3.5" />
                                          </button>
                                      )}
                                  </div>
                              </div>
                              <div className="overflow-y-auto flex-1 min-h-0 pb-16 px-4 pt-2.5 no-scrollbar flex flex-col gap-1.5">
                              {(() => {
                                  const allPlacedFlat: PlacedDialogue[] = Object.values(placedTexts).flat() as PlacedDialogue[];
                                  const normPlacedSet = new Set<string>();
                                  for (const t of allPlacedFlat) {
                                      if (!t || !t.text) continue;
                                      normPlacedSet.add(normalizeText(t.text).toLowerCase());
                                      if (t.lText) normPlacedSet.add(normalizeText(t.lText).toLowerCase());
                                  }
                                  const q = dialogueSearchQuery.trim().toLowerCase();
                                  const items = scriptLines.map((line, idx) => {
                                      const textCleaned = cleanSfxText(line.text);
                                      const normLine = normalizeText(line.text).toLowerCase();
                                      const isPlaced = Boolean(textCleaned) && normPlacedSet.has(normLine);
                                      if (isPlaced) {
                                          if (!placedOrderRef.current.has(idx)) {
                                              placedOrderRef.current.set(idx, ++placedSeqRef.current);
                                          }
                                      } else {
                                          placedOrderRef.current.delete(idx);
                                      }
                                      return { line, idx, textCleaned, isPlaced, placedOrder: placedOrderRef.current.get(idx) ?? 0 };
                                  }).filter((it) => {
                                      if (!it.textCleaned) return false;
                                      if (!q) return true;
                                      const tlMatch = it.line.text.toLowerCase().includes(q);
                                      const enMatch = (it.line.lText || '').toLowerCase().includes(q);
                                      const idxMatch = String(it.line.index || it.idx + 1).toLowerCase().includes(q);
                                      return tlMatch || enMatch || idxMatch;
                                  });
                                  // Unplaced first (original order), then pasted dialogues appended at the bottom in paste order
                                  items.sort((a, b) => {
                                      if (a.isPlaced !== b.isPlaced) return a.isPlaced ? 1 : -1;
                                      if (a.isPlaced && b.isPlaced) return a.placedOrder - b.placedOrder;
                                      return a.idx - b.idx;
                                  });
                                  if (q && items.length === 0) {
                                      return <div className="text-center text-xs text-slate-400 py-6">No matching dialogue found</div>;
                                  }
                                  return items.map(({ line, idx, textCleaned, isPlaced }) => {
                                  if (!textCleaned) return null;
                                  const isSelected = idx === currentScriptIndex;
                                  return (
                                      <div 
                                          key={idx} 
                                          id={`manager-script-line-${idx}`} 
                                          onClick={() => {
                                              if (Date.now() < listOpenCooldownRef.current) return;
                                              setCurrentScriptIndex(idx);
                                          }} 
                                          className={`p-3 rounded-xl text-sm flex items-center gap-3.5 transition-all cursor-pointer select-none border ${
                                              isSelected 
                                              ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20 border-indigo-500/30 font-semibold' 
                                              : isPlaced 
                                                ? 'bg-emerald-950/20 border-emerald-500/30 text-slate-300' 
                                                : 'bg-slate-850/50 text-slate-300 border-white/5 hover:bg-slate-800'
                                          }`}
                                      >
                                          <div className={`flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${isSelected ? 'bg-white/20 text-white' : isPlaced ? 'bg-emerald-500 text-white shadow-sm' : 'bg-slate-800 text-slate-400'}`}>
                                              {isPlaced ? '✓' : idx + 1}
                                          </div>
                                          <div className="flex-1 font-medium leading-relaxed">
                                              <div className={`break-words ${isPlaced && !isSelected ? 'line-through opacity-85 text-emerald-300/80' : ''}`}>
                                                  {isScrambleModeOn 
                                                      ? ((line.lText && line.lText.trim()) ? line.lText.trim() : scrambleDialogueText(textCleaned)) 
                                                      : textCleaned}
                                              </div>
                                          </div>
                                          
                                      </div>
                                  );
                              });
                              })()}
                              </div>
                          </div>
                      )}
                  </div>
              )}
          </div>
      )}

      {/* Floating Back to List Button */}
      {isAdjustingFromManager && !showShapesManager && (
          <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[5000] animate-in slide-in-from-bottom-10">
              <button 
                onClick={() => {
                    setIsAdjustingFromManager(false);
                    setShowShapesManager(true);
                    setSelectedTextId(null);
                    setSelectedPageName(null);
                }}
                className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-3 font-bold text-sm tracking-tight transition-all border border-blue-400/30"
              >
                <List className="w-5 h-5" />
                BACK TO SHAPES LIST
              </button>
          </div>
      )}
      <div 
        ref={containerRef} 
        className={`w-full h-full relative bg-[#1e2430] ${mode === 'manga' ? 'flex items-center justify-center overflow-hidden' : 'overflow-y-auto overflow-x-visible'}`} 
        onScroll={handleScroll} 
        onPointerDown={onPointerDown} 
        onPointerMove={onPointerMove} 
        onPointerUp={onPointerUp} 
        onPointerCancel={onPointerUp} 
        style={{ 
            touchAction: mode === 'manga' ? 'none' : (shouldLockScroll || isZoomed || isGlobalDragging) ? 'none' : 'pan-y',
            overscrollBehavior: 'none',
            overflowAnchor: 'none'
        }}
      >
        <div 
            ref={contentRef} 
            className={`flex items-center ${mode === 'manga' ? 'h-full flex-row justify-center' : 'flex-col w-full min-h-full justify-start'}`} 
            style={{ 
                transform: (scale !== 1 || translate.x !== 0 || translate.y !== 0 || rotation !== 0)
                    ? `translate3d(${translate.x}px, ${translate.y}px, 0px) scale(${scale}) rotate(${rotation}deg)`
                    : 'none',
                width: mode === 'manga' ? 'auto' : '100%',
                height: mode === 'manga' ? '100%' : 'auto',
                transformOrigin: '0 0',
                willChange: (scale !== 1 || translate.x !== 0 || translate.y !== 0 || rotation !== 0) ? 'transform' : 'auto',
            }}
        >
            <div className={`flex relative ${removePageGap ? 'gap-0 ring-1 ring-white/15' : 'gap-1'} ${mode === 'manga' ? 'flex-row h-full' : 'flex-col w-full max-w-3xl pb-40'}`}>
                {(mode === 'manga' && allPages[currentPageIndex] ? [allPages[currentPageIndex]] : allPages).map((pageName) => {
                    const index = allPages.indexOf(pageName);
                    return (
                        <PageItem 
                            key={pageName}
                            pageName={pageName}
                            imageSrc={images[pageName]}
                            index={index}
                            removePageGap={removePageGap}
                            isScrambleModeOn={isScrambleModeOn}
                            placedTexts={placedTexts[pageName]}
                            prevPageTexts={index > 0 ? placedTexts[allPages[index - 1]] : undefined}
                            nextPageTexts={index < allPages.length - 1 ? placedTexts[allPages[index + 1]] : undefined}
                            prevPageName={index > 0 ? allPages[index - 1] : undefined}
                            nextPageName={index < allPages.length - 1 ? allPages[index + 1] : undefined}
                            onImageClick={onPageImageClick}
                            onCreateMarkerWithRect={handleCreateMarkerWithRect}
                            onCustomRectDrawStateChange={handleCustomRectDrawStateChange}
                        onImageDoubleClick={onPageImageDoubleClick}
                        setPageRef={setPageRef}
                        setCanvasRef={setCanvasRef}
                        setActiveCanvasRef={setActiveCanvasRef}
                        onImageLoad={handleImageLoad}
                        selectedTextId={selectedTextId}
                        isGlobalDragging={isGlobalDragging}
                        isResizingHandle={isResizingHandle}
                        isDrawingMode={isDrawingMode}
                        onTextSelect={handleTextSelect} 
                        onTextUpdate={handleUpdateText}
                        onTextDoubleClick={handleTextDoubleClick}
                        onTextDragStart={handleTextDragStart}
                        onTextDragEnd={handleTextDragEnd}
                        onTextResizeStart={handleTextResizeStart}
                        onTextResizeEnd={handleTextResizeEnd}
                        onTextRotateStart={handleTextRotateStart}
                        onTextRotateEnd={handleTextRotateEnd}
                        onDelete={handleDeleteText}
                        hideControls={isAdjustingStyle}
                        mode={mode}
                        scale={scale}
                        presets={presets}
                        activePresetId={activePresetId}
                        onApplyPreset={handleApplyPreset}
                        onEditPreset={(id: string) => {
                            setActivePresetId(id);
                            setIsPresetSettingsExpanded(true);
                            setIsPreviewingPresetSettings(false);
                        }}
                        onNewPreset={() => setIsCreatingPreset(true)}
                        filterString={getPageFilterString(pageName, index)}
                        scriptLines={scriptLines}
                        bubbleSelections={bubbleSelections[pageName]}
                        isMarkerModeOn={isMarkerModeOn}
                        onMarkerClick={handleRemoveAndRenumberMarker}
                        isMarkRectMode={markRectMode}
                        onUpdateMarkerRect={handleUpdateMarkerRect}
                        onMoveMarker={handleMoveMarker}
                        hideCleanOverlays={hideCleanOverlays}
                    />
                    );
                })}
            </div>
        </div>
      </div>

      {/* UI Sliders for Wrap and Size when text is selected */}
      
      {(scale > 1.01 || scale < 0.99 || translate.x !== 0 || translate.y !== 0 || Math.abs(rotation) > 0.5) && (
        <div className={`fixed bottom-36 right-4 z-[2000] transition-opacity duration-200 ${isEditingText || isDrawingMode || isGlobalDragging ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
            <button 
                onClick={handleZoomReset} 
                title="Reset position and zoom"
                className="p-3 bg-[#0F172A]/90 rounded-full text-white shadow-xl border border-white/15 hover:bg-gray-800 transition-all flex items-center justify-center"
            >
                <Minimize className="w-6 h-6" />
            </button>
        </div>
      )}



      {/* Eyedropper active floating banner */}
      {isEyedropperMode && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[3000] bg-amber-500/90 text-slate-950 font-bold px-4 py-2 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-2 animate-bounce border border-amber-300 pointer-events-none">
              <span>🎯</span>
              <span className="text-xs">Page par kisi bhi point par click karke color pick karein</span>
          </div>
      )}

      {/* UPDATED Drawing Toolbar (Better UI) */}
      {isDrawingMode && showDrawSettings && (
          <>
            {isResizingBrush && activeTool !== 'lasso' && (
                <div className="fixed inset-0 flex items-center justify-center pointer-events-none z-[3000]">
                    <div 
                        className={`rounded-full border-2 ${activeTool === 'eraser' ? 'border-red-500 bg-red-500/20' : (defaultBgColor === 'black' ? 'border-black bg-black/20' : 'border-white bg-white/20')}`}
                        style={{
                            width: `${(brushSize/1000) * Math.min(window.innerWidth, 768)}px`,
                            height: `${(brushSize/1000) * Math.min(window.innerWidth, 768)}px`,
                            transition: 'width 0.05s, height 0.05s'
                        }}
                    />
                </div>
            )}
            <div className="fixed bottom-20 left-1/2 -translate-x-1/2 bg-slate-900/90 backdrop-blur-md border border-white/10 p-3 rounded-2xl shadow-2xl z-[2500] w-[92%] max-w-md animate-in slide-in-from-bottom-5 duration-300">
                <div className="flex items-center justify-between gap-3">
                    {/* Tool Selection (Brush / Eraser / Lasso) */}
                    <div className="flex items-center gap-1 bg-slate-850 p-1 rounded-xl border border-white/5">
                        <button 
                            onClick={() => setActiveTool('brush')} 
                            className={`p-2.5 rounded-lg transition-all ${activeTool === 'brush' ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-slate-700'}`}
                            title="Brush"
                        >
                            <PenTool className="w-4 h-4" />
                        </button>
                        <button 
                            onClick={() => setActiveTool('eraser')} 
                            className={`p-2.5 rounded-lg transition-all ${activeTool === 'eraser' ? 'bg-violet-600 text-white shadow-lg' : 'text-slate-400 hover:text-white hover:bg-slate-700'}`}
                            title="Eraser"
                        >
                            <Eraser className="w-4 h-4" />
                        </button>
                        <button 
                            onClick={() => setActiveTool('lasso')} 
                            className={`p-2.5 rounded-lg transition-all text-xs font-bold flex items-center justify-center ${activeTool === 'lasso' ? 'bg-blue-600 text-white shadow-lg font-bold' : 'text-slate-400 hover:text-white hover:bg-slate-700'}`}
                            title="Lasso"
                        >
                            <span>➰</span>
                        </button>
                    </div>

                    {/* Size / Lasso Mode indicator */}
                    <div className="flex-1 flex items-center justify-between gap-2 bg-slate-850 px-3 py-1.5 rounded-xl border border-white/5 min-w-0">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap truncate">
                            {activeTool === 'brush' ? 'Brush' : (activeTool === 'eraser' ? 'Eraser' : 'Lasso')}
                        </span>
                        {activeTool === 'lasso' ? (
                            <span className="text-[10px] bg-indigo-500/20 text-indigo-400 font-bold px-2 py-0.5 rounded-md uppercase tracking-wide">
                                Live Mask
                            </span>
                        ) : (
                            <select 
                                value={brushSize} 
                                onChange={(e) => setBrushSize(parseInt(e.target.value))} 
                                className="bg-slate-700 text-white border border-slate-600 rounded-lg px-2 py-0.5 text-xs font-bold outline-none focus:border-indigo-500 cursor-pointer"
                            >
                                {[5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150].map(size => (
                                    <option key={size} value={size} className="bg-slate-800">{size}px</option>
                                ))}
                            </select>
                        )}
                    </div>

                    {/* Confirm button */}
                    <div className="flex items-center gap-2 shrink-0">
                        <button 
                            onClick={() => { setIsDrawingMode(false); setIsEyedropperMode(false); }} 
                            className="p-2.5 bg-indigo-600 text-white rounded-xl hover:bg-indigo-500 shadow-lg transition-all active:scale-95 flex items-center justify-center border border-indigo-400/20"
                            title="Done"
                        >
                            <Check className="w-4 h-4" />
                        </button>
                    </div>
                </div>
            </div>
          </>
      )}

      {/* Preset Settings Modal */}
      {isPresetSettingsExpanded && activePresetId && !isPreviewingPresetSettings && (
          <div className="fixed inset-0 z-[3000] flex items-center justify-center p-4">
              <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setIsPresetSettingsExpanded(false)}></div>
              
              <div className="bg-black/80 backdrop-blur-md p-6 rounded-3xl border border-gray-600 shadow-2xl relative flex flex-col gap-5 animate-in fade-in zoom-in max-h-[85vh] overflow-y-auto w-[90%] max-w-sm pointer-events-auto">
                  <h3 className="text-white font-bold text-center border-b border-gray-700 pb-2">Preset Settings</h3>

                  {/* Font Selection */}
                  <div className="flex justify-between items-center gap-3">
                      <button onClick={() => setShowFontList(!showFontList)} className="flex-1 min-w-0 bg-gray-800 text-white border border-gray-600 rounded-full p-2 text-sm font-bold outline-none flex justify-between items-center px-4 shadow-lg shadow-black/20">
                          <span
                              style={{ fontFamily: formatFontFamilyCSS(currentTextData?.fontFamily || defaultFontFamily) }}
                              className="truncate text-left block w-[calc(100%-20px)]"
                          >
                              {currentTextData?.fontFamily || defaultFontFamily || 'Selected font name'}
                          </span>
                          <ChevronDown className="w-4 h-4 ml-1 flex-shrink-0" />
                      </button>
                      <div className="flex items-center gap-1 flex-shrink-0">
                          <button onClick={() => handleCycleFont(-1)} className="p-2 bg-gray-800 rounded-full hover:bg-gray-700 transition-colors border border-gray-600 shadow-lg">
                              <ChevronLeft className="w-4 h-4 text-white" />
                          </button>
                          <button onClick={() => handleCycleFont(1)} className="p-2 bg-gray-800 rounded-full hover:bg-gray-700 transition-colors border border-gray-600 shadow-lg">
                              <ChevronRight className="w-4 h-4 text-white" />
                          </button>
                      </div>
                  </div>

                  {/* Size, Spacing, Stroke */}
                  <div className="flex gap-4 justify-center items-end bg-gray-900/50 p-3 rounded-2xl">
                      <div className="flex flex-col w-20 flex-shrink-0">
                          <label className="text-[10px] text-gray-400 font-bold mb-1 text-center uppercase tracking-wider">Size</label>
                          <div className="relative">
                              <select value={currentSizePreset} onChange={handleSizePreset} className="w-full bg-transparent text-white border border-gray-600 rounded-full py-2 px-1 text-sm font-bold outline-none appearance-none text-center">
                                  {[1,2,3,4,5,6,7,8,9,10].map(n => <option key={n} value={n} className="bg-gray-800">{n}</option>)}
                              </select>
                          </div>
                      </div>
                      <div className="flex flex-col w-20 flex-shrink-0">
                          <label className="text-[10px] text-gray-400 font-bold mb-1 text-center uppercase tracking-wider">Spcng</label>
                          <div className="relative">
                              <select value={currentLineHeightPreset} onChange={handleLineHeightPreset} className="w-full bg-transparent text-white border border-gray-600 rounded-full py-2 px-1 text-sm font-bold outline-none appearance-none text-center">
                                  {[-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map(n => <option key={n} value={n} className="bg-gray-800">{n > 0 ? `+${n}` : n}</option>)}
                              </select>
                          </div>
                      </div>
                      <div className="flex flex-col w-20 flex-shrink-0">
                          <label className="text-[10px] text-gray-400 font-bold mb-1 text-center uppercase tracking-wider">Strk</label>
                          <div className="relative">
                              <select value={currentStrokePreset} onChange={handleStrokePreset} className="w-full bg-transparent text-white border border-gray-600 rounded-full py-2 px-1 text-sm font-bold outline-none appearance-none text-center">
                                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => <option key={n} value={n} className="bg-gray-800">{n}</option>)}
                              </select>
                          </div>
                      </div>
                  </div>

                  {/* Color, Shape, Alignment, Style */}
                  <div className="flex flex-col gap-3">
                      <div className="flex justify-between items-center gap-2 bg-gray-900/50 p-2 rounded-2xl">
                          <div className="flex items-center border border-gray-600 rounded-full overflow-hidden bg-gray-800">
                              <button onClick={cycleAlignment} className="p-2 px-4 bg-transparent hover:bg-gray-700 text-white flex justify-center w-full">
                                  {currentAlign === 'left' && <AlignLeft className="w-4 h-4"/>}
                                  {currentAlign === 'center' && <AlignCenter className="w-4 h-4"/>}
                                  {currentAlign === 'right' && <AlignRight className="w-4 h-4"/>}
                              </button>
                          </div>

                          <div className="flex items-center border border-gray-600 rounded-full overflow-hidden bg-gray-800">
                              <button onClick={handleFontWeightToggle} className={`p-2 px-3 transition-all ${(currentTextData ? currentTextData.fontWeight : defaultFontWeight) === 'bold' ? 'bg-gray-600 text-white' : 'bg-transparent text-white hover:bg-gray-700'}`}>
                                  <Bold className="w-4 h-4" />
                              </button>
                              <div className="w-px h-4 bg-gray-600"></div>
                              <button onClick={handleFontStyleToggle} className={`p-2 px-3 transition-all ${(currentTextData ? currentTextData.fontStyle : defaultFontStyle) === 'italic' ? 'bg-gray-600 text-white' : 'bg-transparent text-white hover:bg-gray-700'}`}>
                                  <Italic className="w-4 h-4" />
                              </button>
                              <div className="w-px h-4 bg-gray-600"></div>
                              <button onClick={handleCaseToggle} className="p-2 px-3 bg-transparent text-white hover:bg-gray-700 font-serif font-bold text-sm leading-none w-10 text-center">
                                  {defaultTextCase === 'uppercase' ? 'AA' : defaultTextCase === 'lowercase' ? 'aa' : 'Aa'}
                              </button>
                          </div>
                      </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between mt-2 pt-4 border-t border-gray-700">
                      <button 
                          onClick={() => {
                              handleDeletePreset(activePresetId);
                              setIsPresetSettingsExpanded(false);
                          }}
                          className="px-4 py-2 bg-red-600/20 hover:bg-red-600/40 text-red-500 text-sm font-bold rounded-full transition-all border border-red-500/30"
                      >
                          <Trash2 className="w-4 h-4" />
                      </button>

                      <div className="flex items-center gap-2">
                          <button 
                              onClick={() => setIsPreviewingPresetSettings(true)}
                              className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white text-sm font-bold rounded-full transition-all border border-purple-500/50"
                          >
                              Preview
                          </button>
                          <button 
                              onClick={handleSaveToPreset}
                              className="px-6 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold rounded-full transition-all shadow-lg border border-blue-500/50"
                          >
                              Save
                          </button>
                      </div>
                  </div>
              </div>
          </div>
      )}

      {/* Preset Preview Back Button */}
      {isPresetSettingsExpanded && isPreviewingPresetSettings && (
          <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[3000] pointer-events-auto flex flex-col items-center gap-3 w-[280px]">
              {/* Floating Font Cycler */}
              <div className="bg-slate-900/90 backdrop-blur-md border border-slate-700/50 px-4 py-2 rounded-2xl shadow-2xl flex items-center justify-between gap-3 text-white w-full">
                  <button 
                      onClick={() => handleCycleFont(-1)} 
                      className="p-2 bg-slate-800 hover:bg-slate-700 active:scale-95 rounded-xl border border-white/5 transition-all text-gray-300 hover:text-white"
                      title="Previous Font"
                  >
                      <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span 
                      style={{ fontFamily: formatFontFamilyCSS((selectedTextId && selectedPageName) ? (placedTexts[selectedPageName]?.find(t => t.id === selectedTextId)?.fontFamily || defaultFontFamily) : defaultFontFamily) }} 
                      className="text-sm font-semibold truncate text-indigo-400 text-center flex-1 leading-tight"
                  >
                      {(selectedTextId && selectedPageName) ? (placedTexts[selectedPageName]?.find(t => t.id === selectedTextId)?.fontFamily || defaultFontFamily) : defaultFontFamily}
                  </span>
                  <button 
                      onClick={() => handleCycleFont(1)} 
                      className="p-2 bg-slate-800 hover:bg-slate-700 active:scale-95 rounded-xl border border-white/5 transition-all text-gray-300 hover:text-white"
                      title="Next Font"
                  >
                      <ChevronRight className="w-4 h-4" />
                  </button>
              </div>
              
              <button 
                 onClick={() => setIsPreviewingPresetSettings(false)}
                 className="bg-black/90 text-white px-6 py-3 rounded-full shadow-2xl font-bold flex items-center justify-center gap-2 border border-gray-600 hover:bg-gray-800 transition-colors w-full text-sm"
              >
                  <ChevronLeft className="w-4 h-4"/> Back to Settings
              </button>
          </div>
      )}

      {/* Create New Preset Modal */}
      {isCreatingPreset && (
          <div className="fixed inset-0 z-[3000] flex items-center justify-center p-4">
              <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" onClick={closePresetCreation}></div>
              <div className="bg-black/90 backdrop-blur-md border border-gray-600 rounded-3xl p-6 shadow-2xl relative w-[90%] max-w-sm animate-in zoom-in">
                  <h3 className="text-white font-bold mb-4 text-center">New Preset</h3>
                  <div className="flex flex-col gap-4 w-full text-center">
                      <input
                          type="text"
                          value={newPresetName}
                          onChange={(e) => setNewPresetName(e.target.value)}
                          placeholder="My Awesome Preset..."
                          className="w-full bg-gray-800 text-white border border-gray-600 rounded-full px-4 py-3 text-sm focus:outline-none focus:border-blue-500 transition-colors text-center font-bold"
                          autoFocus
                          onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCreatePreset();
                              else if (e.key === 'Escape') {
                                  closePresetCreation();
                              }
                          }}
                      />
                      <div className="flex gap-2 justify-center">
                          <button onClick={closePresetCreation} className="w-24 bg-gray-700 hover:bg-gray-600 text-white rounded-full py-2 font-bold transition-colors">
                              Cancel
                          </button>
                          <button onClick={handleCreatePreset} className="w-24 bg-blue-600 hover:bg-blue-500 text-white rounded-full py-2 font-bold transition-colors">
                              Save
                          </button>
                      </div>
                  </div>
              </div>
          </div>
      )}

      {showFontList && (
          <div className="fixed inset-0 z-[3000] flex items-center justify-center p-4 bg-black/85" onClick={() => setShowFontList(false)}>
              <div 
                  className="bg-slate-950 w-full max-w-md rounded-[32px] shadow-2xl border border-slate-800/80 overflow-hidden flex flex-col max-h-[75vh]"
                  onClick={e => e.stopPropagation()}
              >
                  {/* Header */}
                  <div className="px-6 py-5 border-b border-slate-900 flex justify-between items-center bg-slate-950">
                      <div>
                          <h3 className="text-white font-bold text-lg leading-tight">Select Font</h3>
                          <p className="text-xs text-slate-500 mt-0.5">Choose typography for dialogue</p>
                      </div>
                      <div className="flex items-center gap-2.5">
                          {/* Upload Dropdown Menu */}
                          <div className="relative">
                              <button 
                                  type="button"
                                  onClick={(e) => {
                                      e.stopPropagation();
                                      setShowUploadOptions(prev => !prev);
                                  }}
                                  className="cursor-pointer px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 active:scale-95 rounded-full text-white transition-all flex items-center gap-1.5 text-xs font-bold shadow-lg shadow-indigo-600/20 select-none min-h-[44px]"
                              >
                                  <span>⬆️</span>
                                  <span>Upload</span>
                                  <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${showUploadOptions ? 'rotate-180' : ''}`} />
                              </button>

                              {/* Hidden native input for Device file upload */}
                              <input 
                                  ref={fontFileInputRef} 
                                  type="file" 
                                  accept=".ttf,.otf,.woff,.woff2" 
                                  className="hidden" 
                                  onChange={(e) => {
                                      setShowUploadOptions(false);
                                      handleCustomFontUpload(e);
                                  }} 
                              />

                              {/* 2 Options Menu: Device & Web */}
                              {showUploadOptions && (
                                  <div 
                                      className="absolute right-0 top-full mt-2 w-48 bg-[#1E293B] border border-slate-700 rounded-2xl shadow-2xl py-1.5 z-[3200] flex flex-col animate-in fade-in zoom-in-95 duration-150 overflow-hidden"
                                      onClick={e => e.stopPropagation()}
                                  >
                                      <button
                                          type="button"
                                          onClick={() => {
                                              setShowUploadOptions(false);
                                              fontFileInputRef.current?.click();
                                          }}
                                          className="w-full px-4 py-2.5 text-left text-xs font-bold text-slate-200 hover:text-white hover:bg-indigo-600/30 flex items-center gap-2.5 transition-colors min-h-[44px]"
                                      >
                                          <span className="text-base select-none">📱</span>
                                          <div className="flex flex-col min-w-0">
                                              <span>Device</span>
                                              <span className="text-[10px] text-slate-400 font-normal">TTF / OTF Font File</span>
                                          </div>
                                      </button>
                                      <div className="h-px bg-slate-700/60 my-0.5" />
                                      <button
                                          type="button"
                                          onClick={() => {
                                              setShowUploadOptions(false);
                                              setWebFontError(null);
                                              setShowWebFontModal(true);
                                          }}
                                          className="w-full px-4 py-2.5 text-left text-xs font-bold text-slate-200 hover:text-white hover:bg-indigo-600/30 flex items-center gap-2.5 transition-colors min-h-[44px]"
                                      >
                                          <span className="text-base select-none">🌐</span>
                                          <div className="flex flex-col min-w-0">
                                              <span>Web</span>
                                              <span className="text-[10px] text-slate-400 font-normal">Font Web Link</span>
                                          </div>
                                      </button>
                                  </div>
                              )}
                          </div>

                          <button 
                              type="button"
                              onClick={() => {
                                  setShowUploadOptions(false);
                                  setShowFontList(false);
                              }} 
                              className="p-2 text-slate-400 hover:text-white hover:bg-slate-900 rounded-full transition-all min-w-[44px] min-h-[44px] flex items-center justify-center"
                          >
                              <X className="w-5 h-5" />
                          </button>
                      </div>
                  </div>
 
                  {/* Search Bar */}
                  <div className="px-6 py-3.5 border-b border-slate-900 bg-slate-950">
                      <div className="relative flex items-center">
                          <span className="absolute left-4 text-slate-500 text-sm select-none">🔍</span>
                          <input
                              id="font-search-input"
                              type="text"
                              value={fontSearchQuery}
                              onChange={(e) => setFontSearchQuery(e.target.value)}
                              placeholder="Search fonts..."
                              className="w-full bg-slate-900/60 text-white text-sm pl-10 pr-10 py-3 rounded-2xl border border-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-all placeholder-slate-500"
                          />
                          {fontSearchQuery && (
                              <button 
                                  onClick={() => setFontSearchQuery("")} 
                                  className="absolute right-3.5 p-1 text-slate-400 hover:text-white bg-slate-800/40 hover:bg-slate-800 rounded-full transition-colors text-[10px]"
                              >
                                  ✕
                              </button>
                          )}
                      </div>
                  </div>
                  
                  {/* Font List Scrollable Body */}
                  <div ref={fontListRef} className="overflow-y-auto p-4 flex flex-col gap-5 bg-slate-950/40 scrollbar-thin scrollbar-thumb-slate-800 scrollbar-track-transparent">
                      {/* Search Results feedback */}
                      {filteredSortedFontsList.length === 0 && (
                          <div className="text-center py-12 text-slate-500 text-sm flex flex-col items-center gap-2">
                              <span className="text-2xl">⚠️</span>
                              <span>No fonts found matching "{fontSearchQuery}"</span>
                          </div>
                      )}
 
                      {/* Imported Fonts Section */}
                      {filteredImportedFonts.length > 0 && (
                          <div className="flex flex-col gap-2">
                              <h4 className="text-[10px] text-indigo-400 font-bold uppercase tracking-widest px-2 mb-1 flex items-center gap-1.5">
                                  <span>📥</span> Imported Fonts
                              </h4>
                              {filteredImportedFonts.map((font, idx) => {
                                  const isSelected = currentTextData?.fontFamily === font || (!currentTextData && defaultFontFamily === font);
                                  return (
                                      <div
                                          key={font}
                                          data-selected={isSelected ? "true" : "false"}
                                          style={{ contentVisibility: 'auto', containIntrinsicSize: '56px' }}
                                          className={`w-full flex items-center justify-between p-3.5 min-h-[48px] rounded-2xl transition-colors border ${
                                              isSelected
                                              ? 'bg-indigo-600 text-white border-indigo-500' 
                                              : 'text-slate-300 hover:bg-slate-900/80 bg-slate-900/20 border-slate-900/60 hover:border-slate-800'
                                          }`}
                                      >
                                          {/* Selection Area */}
                                          <div 
                                              onClick={() => handleFontSelect(font)}
                                              className="flex items-center min-w-0 flex-1 cursor-pointer select-none py-1 mr-2"
                                          >
                                              <span className={`text-[10px] font-mono mr-3 w-5 text-left flex-shrink-0 ${isSelected ? 'text-white/60' : 'text-slate-600'}`}>{idx + 1}.</span>
                                              <span style={{ fontFamily: formatFontFamilyCSS(font) }} className="text-base truncate leading-snug">{font}</span>
                                          </div>
                                          
                                          {/* Action Buttons */}
                                          <div className="flex items-center gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
                                              <button 
                                                  onClick={() => setFontToDelete(font)}
                                                  className={`p-2 rounded-xl transition-colors ${isSelected ? 'text-red-200 hover:bg-white/10' : 'text-red-400/80 hover:text-red-400 hover:bg-red-500/10'}`}
                                                  title="Delete Font"
                                              >
                                                  🗑️
                                              </button>
                                              <button 
                                                  onClick={(e) => handleToggleFavorite(e, font)}
                                                  className={`p-2 rounded-xl transition-colors ${favoriteFonts.includes(font) ? 'text-yellow-400 hover:bg-yellow-400/10' : (isSelected ? 'text-white/40 hover:text-white hover:bg-white/10' : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800')}`}
                                              >
                                                  <Star className={`w-4 h-4 ${favoriteFonts.includes(font) ? 'fill-current' : ''}`} />
                                              </button>
                                              {isSelected && <Check className="w-4.5 h-4.5 ml-1.5 flex-shrink-0 text-white animate-in zoom-in" />}
                                          </div>
                                      </div>
                                  );
                              })}
                          </div>
                      )}
  
                      {/* System Fonts Section */}
                      {filteredSystemFonts.length > 0 && (
                          <div className="flex flex-col gap-2">
                              <h4 className="text-[10px] text-emerald-400 font-bold uppercase tracking-widest px-2 mb-1 flex items-center gap-1.5">
                                  <span>⚙️</span> System Fonts ({filteredSystemFonts.length})
                              </h4>
                              {filteredSystemFonts.map((font, idx) => {
                                  const isSelected = currentTextData?.fontFamily === font || (!currentTextData && defaultFontFamily === font);
                                  const isOfflineSaved = cachedOfflineFonts.has(font);
                                  return (
                                      <div
                                          key={font}
                                          data-selected={isSelected ? "true" : "false"}
                                          data-catalog-font={isOnlineCatalogFont(font) ? font : undefined}
                                          style={{ contentVisibility: 'auto', containIntrinsicSize: '56px' }}
                                          className={`w-full flex items-center justify-between p-3.5 min-h-[48px] rounded-2xl transition-colors border ${
                                              isSelected
                                              ? 'bg-indigo-600 text-white border-indigo-500' 
                                              : 'text-slate-300 hover:bg-slate-900/80 bg-slate-900/20 border-slate-900/60 hover:border-slate-800'
                                          }`}
                                      >
                                          {/* Selection Area */}
                                          <div 
                                              onClick={() => handleFontSelect(font)}
                                              className="flex items-center min-w-0 flex-1 cursor-pointer select-none py-1 mr-2"
                                          >
                                              <span className={`text-[10px] font-mono mr-3 w-7 text-left flex-shrink-0 ${isSelected ? 'text-white/60' : 'text-slate-600'}`}>{idx + 1}.</span>
                                              <span style={{ fontFamily: formatFontFamilyCSS(font) }} className="text-base truncate leading-snug">{font}</span>
                                              {isOfflineSaved && (
                                                  <span
                                                      title="Saved for offline use"
                                                      className="text-xs opacity-85 ml-2 flex-shrink-0 select-none"
                                                  >
                                                      💾
                                                  </span>
                                              )}
                                          </div>
                                          
                                          {/* Action Buttons */}
                                          <div className="flex items-center gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
                                              <button 
                                                  onClick={(e) => handleToggleFavorite(e, font)}
                                                  className={`p-2 rounded-xl transition-colors ${favoriteFonts.includes(font) ? 'text-yellow-400 hover:bg-yellow-400/10' : (isSelected ? 'text-white/40 hover:text-white hover:bg-white/10' : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800')}`}
                                              >
                                                  <Star className={`w-4 h-4 ${favoriteFonts.includes(font) ? 'fill-current' : ''}`} />
                                              </button>
                                              {isSelected && <Check className="w-4.5 h-4.5 ml-1.5 flex-shrink-0 text-white animate-in zoom-in" />}
                                          </div>
                                      </div>
                                  );
                              })}
                          </div>
                      )}
                  </div>
              </div>
          </div>
      )}

      {/* Circle Marker Options & Tesseract Auto-Mark Modal */}
      {showClearMarkersConfirm && (
          <div className="fixed inset-0 z-[3200] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in" onClick={() => setShowClearMarkersConfirm(false)}>
              <div 
                  className="bg-[#111827] w-full max-w-sm rounded-3xl shadow-2xl border border-slate-700 overflow-hidden flex flex-col p-6 text-center animate-in scale-in"
                  onClick={e => e.stopPropagation()}
              >
                  <div className="text-4xl mb-2 select-none">🎯</div>
                  <h3 className="text-white text-lg font-bold mb-1">Circle Marker & Auto-Mark</h3>
                  <p className="text-[#94A3B8] text-xs mb-5 leading-relaxed">
                      Comic Bubble ONNX + Batched PP-OCRv4 se connected bubbles, art text aur sabhi dialogues par fast & accurate circles lagayein:
                  </p>
                  <div className="flex flex-col gap-2.5 mb-3">
                      <button 
                          type="button"
                          onClick={() => handleAutoCircleMark('current')} 
                          className="w-full min-h-[48px] bg-[#6366F1] hover:bg-indigo-500 text-white rounded-2xl py-3 px-4 font-bold transition-all text-sm flex items-center justify-center gap-2 active:scale-95"
                      >
                          <span>⚡</span>
                          <span>Auto-Mark Current Page</span>
                      </button>
                      <button 
                          type="button"
                          onClick={() => handleAutoCircleMark('all')} 
                          className="w-full min-h-[48px] bg-[#8B5CF6] hover:bg-purple-500 text-white rounded-2xl py-3 px-4 font-bold transition-all text-sm flex items-center justify-center gap-2 active:scale-95"
                      >
                          <span>🚀</span>
                          <span>Auto-Mark All Pages ({allPages.length})</span>
                      </button>
                      {((Object.values(bubbleSelections) as BubbleSelection[][]).reduce((sum: number, arr: BubbleSelection[]) => sum + (arr?.length || 0), 0)) > 0 && (
                          <button
                              type="button"
                              onClick={handleMatchManualMarkersWithScript}
                              className="w-full min-h-[52px] bg-[#1E293B] hover:bg-slate-700 text-white rounded-2xl py-3 px-4 border border-[#6366F1] transition-all text-sm flex items-center justify-center gap-2 active:scale-95"
                          >
                              <span>🔍</span>
                              <span className="font-bold">
                                  OCR Marked Parts → Match Script ({((Object.values(bubbleSelections) as BubbleSelection[][]).reduce((sum: number, arr: BubbleSelection[]) => sum + (arr?.length || 0), 0))})
                              </span>
                          </button>
                      )}
                      <button
                          type="button"
                          role="switch"
                          aria-checked={autoCleanOnAutoMark}
                          onClick={() => setAutoCleanOnAutoMark(prev => !prev)}
                          className={`w-full min-h-[52px] bg-[#1E293B] hover:bg-slate-800 rounded-2xl px-4 py-3 border transition-all flex items-center justify-between gap-3 text-left ${autoCleanOnAutoMark ? 'border-[#6366F1]' : 'border-white/10'}`}
                      >
                          <div className="flex items-center gap-3 min-w-0">
                              <span className="text-lg leading-none shrink-0 select-none">🧼</span>
                              <div className="min-w-0">
                                  <div className="text-white text-sm font-bold leading-tight">Auto Clean Bubbles</div>
                                  <div className="text-[#94A3B8] text-[11px] leading-snug mt-0.5">
                                      AI match ke baad sirf bubbles clean kare (markers rahenge)
                                  </div>
                              </div>
                          </div>
                          <span
                              aria-hidden="true"
                              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${autoCleanOnAutoMark ? 'bg-[#6366F1]' : 'bg-slate-600'}`}
                          >
                              <span
                                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${autoCleanOnAutoMark ? 'translate-x-6' : 'translate-x-1'}`}
                              />
                          </span>
                      </button>
                      <button
                          type="button"
                          role="switch"
                          aria-checked={autoPasteOnAutoMark}
                          onClick={() => setAutoPasteOnAutoMark(prev => !prev)}
                          className={`w-full min-h-[52px] bg-[#1E293B] hover:bg-slate-800 rounded-2xl px-4 py-3 border transition-all flex items-center justify-between gap-3 text-left ${autoPasteOnAutoMark ? 'border-[#6366F1]' : 'border-white/10'}`}
                      >
                          <div className="flex items-center gap-3 min-w-0">
                              <span className="text-lg leading-none shrink-0 select-none">📋</span>
                              <div className="min-w-0">
                                  <div className="text-white text-sm font-bold leading-tight">Auto Paste Dialogues</div>
                                  <div className="text-[#94A3B8] text-[11px] leading-snug mt-0.5">
                                      AI match ke baad script se dialogues automatically paste kare
                                  </div>
                              </div>
                          </div>
                          <span
                              aria-hidden="true"
                              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${autoPasteOnAutoMark ? 'bg-[#6366F1]' : 'bg-slate-600'}`}
                          >
                              <span
                                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${autoPasteOnAutoMark ? 'translate-x-6' : 'translate-x-1'}`}
                              />
                          </span>
                      </button>
                      <button
                          type="button"
                          role="switch"
                          aria-checked={markRectMode}
                          onClick={() => setMarkRectMode(prev => !prev)}
                          className={`w-full min-h-[52px] bg-[#1E293B] hover:bg-slate-800 rounded-2xl px-4 py-3 border transition-all flex items-center justify-between gap-3 text-left ${markRectMode ? 'border-[#6366F1]' : 'border-white/10'}`}
                      >
                          <div className="flex items-center gap-3 min-w-0">
                              <span className="text-lg leading-none shrink-0 select-none">📐</span>
                              <div className="min-w-0">
                                  <div className="text-white text-sm font-bold leading-tight">Mark Rectangle Mode</div>
                                  <div className="text-[#94A3B8] text-[11px] leading-snug mt-0.5">
                                      Mark ke charo taraf drag rectangle — OCR aur Auto Clean sirf usi ke andar
                                  </div>
                              </div>
                          </div>
                          <span
                              aria-hidden="true"
                              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${markRectMode ? 'bg-[#6366F1]' : 'bg-slate-600'}`}
                          >
                              <span
                                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${markRectMode ? 'translate-x-6' : 'translate-x-1'}`}
                              />
                          </span>
                      </button>
                      {((Object.values(bubbleSelections) as BubbleSelection[][]).reduce((sum: number, arr: BubbleSelection[]) => sum + (arr?.length || 0), 0)) > 0 && (
                          <button 
                              type="button"
                              onClick={handleClearAllMarkers} 
                              className="w-full min-h-[48px] bg-red-600/90 hover:bg-red-500 text-white rounded-2xl py-3 px-4 font-bold transition-all text-sm flex items-center justify-center gap-2 active:scale-95"
                          >
                              <span>🗑️</span>
                              <span>Clear All Circles</span>
                          </button>
                      )}
                  </div>
                  <button 
                      type="button"
                      onClick={() => setShowClearMarkersConfirm(false)} 
                      className="w-full min-h-[48px] bg-[#1E293B] hover:bg-slate-700 text-white rounded-2xl py-3 font-bold transition-all border border-white/10 text-sm active:scale-95"
                  >
                      Close
                  </button>
              </div>
          </div>
      )}

      {/* Clean Mode Options Modal (Long-press on Clean Mode button) */}
      {showCleanModeOptions && (
          <div className="fixed inset-0 z-[3200] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md" onClick={() => setShowCleanModeOptions(false)}>
              <div
                  className="bg-[#111827] w-full max-w-sm rounded-3xl shadow-2xl border border-slate-700 overflow-hidden flex flex-col p-6 text-center"
                  onClick={e => e.stopPropagation()}
              >
                  <div className="text-4xl mb-2 select-none">🧼</div>
                  <h3 className="text-white text-lg font-bold mb-1">Clean Mode Settings</h3>
                  <p className="text-[#94A3B8] text-xs mb-5 leading-relaxed">
                      Clean Mode me bubble/text saaf hone ke baad dialogue auto paste control karein:
                  </p>
                  <div className="flex flex-col gap-2.5 mb-4">
                      <button
                          type="button"
                          role="switch"
                          aria-checked={autoPasteOnCleanMode}
                          onClick={() => setAutoPasteOnCleanMode(prev => !prev)}
                          className={`w-full min-h-[52px] bg-[#1E293B] hover:bg-slate-800 rounded-2xl px-4 py-3 border transition-all flex items-center justify-between gap-3 text-left ${autoPasteOnCleanMode ? 'border-[#6366F1]' : 'border-white/10'}`}
                      >
                          <div className="flex items-center gap-3 min-w-0">
                              <span className="text-lg leading-none shrink-0 select-none">📋</span>
                              <div className="min-w-0">
                                  <div className="text-white text-sm font-bold leading-tight">Auto Paste Dialogue</div>
                                  <div className="text-[#94A3B8] text-[11px] leading-snug mt-0.5">
                                      {autoPasteOnCleanMode
                                          ? 'ON: Clean hote hi next dialogue paste hoga'
                                          : 'OFF: Sirf clean hoga, dialogue paste nahi hoga'}
                                  </div>
                              </div>
                          </div>
                          <span
                              aria-hidden="true"
                              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${autoPasteOnCleanMode ? 'bg-[#6366F1]' : 'bg-slate-600'}`}
                          >
                              <span
                                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${autoPasteOnCleanMode ? 'translate-x-6' : 'translate-x-1'}`}
                              />
                          </span>
                      </button>
                  </div>
                  <button
                      type="button"
                      onClick={() => setShowCleanModeOptions(false)}
                      className="w-full min-h-[48px] bg-[#1E293B] hover:bg-slate-700 text-white rounded-2xl py-3 font-bold transition-all border border-white/10 text-sm active:scale-95"
                  >
                      Close
                  </button>
              </div>
          </div>
      )}

      {/* Tesseract Auto-Mark Progress Overlay */}
      {(() => {
          const currentBatchChapState = autoMarkBatchState.chapterStates[chapter.id];
          const isBatchPendingOrProcessingForCurrent =
              autoMarkBatchState.isRunning &&
              !!currentBatchChapState &&
              (currentBatchChapState.status === 'pending' || currentBatchChapState.status === 'processing');

          const localProgress = isAutoMarking && autoMarkProgress ? autoMarkProgress : null;
          const showOverlay = Boolean(localProgress) || isBatchPendingOrProcessingForCurrent;
          if (!showOverlay) return null;

          const activeBgState = autoMarkBatchState.activeChapterId
              ? autoMarkBatchState.chapterStates[autoMarkBatchState.activeChapterId]
              : undefined;

          const isPendingInQueue =
              !localProgress &&
              isBatchPendingOrProcessingForCurrent &&
              currentBatchChapState?.status === 'pending';

          const titleText = isPendingInQueue
              ? 'Queued for Auto-Mark...'
              : 'Auto-Marking Dialogues...';

          const statusText = localProgress
              ? localProgress.statusText
              : isPendingInQueue
                  ? `Waiting in queue • Scanning "${autoMarkBatchState.activeChapterName}"${activeBgState?.totalPages ? ` (Page ${activeBgState.currentPage}/${activeBgState.totalPages})` : ''}`
                  : currentBatchChapState.statusText;

          let progressPercent = 0;
          if (localProgress) {
              progressPercent = Math.min(100, Math.round((((localProgress.currentPage - 1) + (localProgress.pageProgress / 100)) / Math.max(1, localProgress.totalPages)) * 100));
          } else if (isPendingInQueue) {
              progressPercent = Math.min(100, Math.round((autoMarkBatchState.completedChapters / Math.max(1, autoMarkBatchState.totalChapters)) * 100));
          } else if (currentBatchChapState && currentBatchChapState.totalPages > 0) {
              progressPercent = Math.min(100, Math.round((((currentBatchChapState.currentPage - 1) + (currentBatchChapState.pageProgress / 100)) / Math.max(1, currentBatchChapState.totalPages)) * 100));
          }

          return (
              <div className="fixed inset-0 z-[3300] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in">
                  <div className="bg-[#111827] w-full max-w-sm rounded-3xl shadow-2xl border border-slate-700 p-6 flex flex-col items-center text-center">
                      <div className="text-4xl mb-3 select-none">{isPendingInQueue ? '⏳' : '🔍'}</div>
                      <h3 className="text-white text-base font-bold mb-1">{titleText}</h3>
                      {!localProgress && autoMarkBatchState.totalChapters > 1 && (
                          <p className="text-indigo-300 text-[11px] font-semibold mb-1.5">
                              📚 Chapter {Math.min(autoMarkBatchState.totalChapters, autoMarkBatchState.completedChapters + 1)} of {autoMarkBatchState.totalChapters}
                          </p>
                      )}
                      <p className="text-[#94A3B8] text-xs font-mono mb-4 leading-relaxed">
                          {statusText}
                      </p>
                      <div className="w-full h-2.5 bg-[#1E293B] rounded-full overflow-hidden mb-5 border border-white/5">
                          <div 
                              className="h-full bg-[#6366F1] transition-all duration-200"
                              style={{ width: `${progressPercent}%` }}
                          />
                      </div>
                      <button
                          type="button"
                          onClick={() => {
                              cancelAutoMarkRef.current = true;
                              autoMarkRunIdRef.current++;
                              setIsAutoMarking(false);
                              setAutoMarkProgress(null);
                              if (isBatchPendingOrProcessingForCurrent) {
                                  cancelAutoMarkBatch();
                              }
                              setShowImportToast('Auto-mark cancelled');
                              setTimeout(() => setShowImportToast(null), 1800);
                          }}
                          className="w-full min-h-[48px] bg-[#1E293B] hover:bg-slate-700 text-white rounded-2xl py-3 font-bold transition-all border border-white/10 text-sm active:scale-95"
                      >
                          ⏹️ Stop Scan
                      </button>
                  </div>
              </div>
          );
      })()}

      {/* Custom Font Deletion Confirmation Dialog */}
      {fontToDelete && (
          <div className="fixed inset-0 z-[3200] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-in fade-in" onClick={() => setFontToDelete(null)}>
              <div 
                  className="bg-slate-900 w-full max-w-sm rounded-3xl shadow-2xl border border-red-500/20 overflow-hidden flex flex-col p-6 text-center animate-in scale-in"
                  onClick={e => e.stopPropagation()}
              >
                  <div className="text-4xl mb-3">⚠️</div>
                  <h3 className="text-white text-lg font-bold mb-2">Delete Font?</h3>
                  <p className="text-gray-300 text-sm mb-6 leading-relaxed">
                      Are you sure you want to delete the font <span className="text-red-450 font-semibold font-mono">"{fontToDelete}"</span>? This action cannot be undone.
                  </p>
                  <div className="flex gap-3 justify-center">
                      <button 
                          onClick={() => setFontToDelete(null)} 
                          className="flex-1 bg-slate-800 hover:bg-slate-700 text-white rounded-2xl py-3 font-bold transition-all border border-white/5 text-sm active:scale-95"
                      >
                          Cancel
                      </button>
                      <button 
                          onClick={async () => {
                              const font = fontToDelete;
                              setFontToDelete(null);
                              try {
                                  await deleteFontFromDB(font);
                                  setAvailableFonts(prev => prev.filter(f => f !== font));
                                  if (defaultFontFamily === font) {
                                      setDefaultFontFamily(PREDEFINED_FONTS[0]);
                                  }
                                  if (selectedTextId && selectedPageName) {
                                      const currentText = placedTexts[selectedPageName]?.find(t => t.id === selectedTextId);
                                      if (currentText && currentText.fontFamily === font) {
                                          handleUpdateText(selectedPageName, selectedTextId, { fontFamily: PREDEFINED_FONTS[0] }, true);
                                      }
                                  }
                              } catch (err) {
                                  console.error(err);
                              }
                          }} 
                          className="flex-1 bg-red-600 hover:bg-red-500 text-white rounded-2xl py-3 font-bold transition-all shadow-lg shadow-red-600/20 text-sm active:scale-95"
                      >
                          Yes, Delete
                      </button>
                  </div>
              </div>
          </div>
      )}

      {/* Add Web Font Modal */}
      {showWebFontModal && (
          <div 
              className="fixed inset-0 z-[3200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in"
              onClick={() => {
                  if (!isWebFontSubmitting) {
                      setShowWebFontModal(false);
                      setWebFontError(null);
                  }
              }}
          >
              <div 
                  className="bg-[#111827] w-full max-w-md rounded-3xl shadow-2xl border border-slate-700 p-5 sm:p-6 flex flex-col gap-4 text-white animate-in zoom-in-95 duration-200"
                  onClick={e => e.stopPropagation()}
              >
                  {/* Modal Header */}
                  <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                      <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 bg-indigo-600/20 text-indigo-400 rounded-xl flex items-center justify-center text-xl border border-indigo-500/30 shrink-0 select-none">
                              🌐
                          </div>
                          <div className="min-w-0">
                              <h3 className="text-base font-bold text-white truncate">Add Web Font</h3>
                              <p className="text-xs text-[#94A3B8]">Import font from web link or Google Fonts</p>
                          </div>
                      </div>
                      <button
                          type="button"
                          onClick={() => {
                              if (!isWebFontSubmitting) {
                                  setShowWebFontModal(false);
                                  setWebFontError(null);
                              }
                          }}
                          className="min-w-[44px] min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm font-bold transition-colors active:scale-95"
                          aria-label="Close"
                      >
                          ✕
                      </button>
                  </div>

                  {/* Error banner */}
                  {webFontError && (
                      <div className="p-3 bg-red-950/60 border border-red-500/40 rounded-xl text-red-200 text-xs flex items-center gap-2 animate-in fade-in">
                          <span className="text-base shrink-0">⚠️</span>
                          <span className="flex-1 break-words leading-tight">{webFontError}</span>
                      </div>
                  )}

                  {/* Inputs */}
                  <div className="flex flex-col gap-3.5">
                      {/* Web Link Input */}
                      <div className="flex flex-col gap-1.5">
                          <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                              <span>🔗</span>
                              <span>Font Web Link</span>
                              <span className="text-red-400">*</span>
                          </label>
                          <textarea
                              rows={3}
                              value={webFontUrl}
                              onChange={(e) => handleWebFontUrlChange(e.target.value)}
                              placeholder={`Paste link e.g.:\nhttps://fonts.googleapis.com/css2?family=Bangers&display=swap\nor <link href="..." rel="stylesheet">`}
                              className="w-full bg-[#1E293B] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-[#6366F1] focus:ring-1 focus:ring-[#6366F1] transition-all resize-none font-mono"
                          />
                          <p className="text-[11px] text-[#94A3B8] leading-tight">
                              Supports Google Fonts link, OnlineWebFonts URL, @import, or direct font file link.
                          </p>
                      </div>

                      {/* Font Family Name Input */}
                      <div className="flex flex-col gap-1.5">
                          <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                              <span>✏️</span>
                              <span>Font Name</span>
                              <span className="text-slate-500 text-[11px] font-normal">(Auto-detected or custom)</span>
                          </label>
                          <input
                              type="text"
                              value={webFontName}
                              onChange={(e) => setWebFontName(e.target.value)}
                              placeholder="e.g. Bangers, Komika Boo V2"
                              className="w-full bg-[#1E293B] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-[#6366F1] focus:ring-1 focus:ring-[#6366F1] transition-all min-h-[44px]"
                          />
                      </div>

                      {/* Info Notice */}
                      <div className="bg-slate-800/40 border border-slate-700/50 rounded-xl p-3 flex items-start gap-2 text-[11px] text-[#94A3B8] leading-relaxed">
                          <span className="text-sm shrink-0">💾</span>
                          <span>
                              Yeh font permanently save ho jayega aur app restart karne par bhi remove nahi hoga jab tak aap khud delete na karein.
                          </span>
                      </div>
                  </div>

                  {/* Actions */}
                  <div className="flex gap-2.5 pt-2 border-t border-slate-800">
                      <button
                          type="button"
                          onClick={() => {
                              setShowWebFontModal(false);
                              setWebFontError(null);
                          }}
                          disabled={isWebFontSubmitting}
                          className="flex-1 min-h-[48px] bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-2xl font-bold text-xs transition-all active:scale-95 disabled:opacity-50"
                      >
                          Cancel
                      </button>
                      <button
                          type="button"
                          onClick={handleAddWebFont}
                          disabled={isWebFontSubmitting || !webFontUrl.trim()}
                          className="flex-1 min-h-[48px] bg-[#6366F1] hover:bg-indigo-500 text-white rounded-2xl font-bold text-xs transition-all shadow-lg shadow-indigo-600/25 active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
                      >
                          {isWebFontSubmitting ? (
                              <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Loading...</span>
                              </>
                          ) : (
                              <>
                                  <span>✅</span>
                                  <span>Add Font</span>
                              </>
                          )}
                      </button>
                  </div>
              </div>
          </div>
      )}

      {/* Bottom Shape Change/Size Sliders (Always visible when a text box is selected) */}
      {selectedTextId && !isEditingText && !isGlobalDragging && !isResizingHandle && !isDrawingMode && (
          <SliderControlsPanel
              selectedTextId={selectedTextId}
              selectedPageName={selectedPageName!}
              currentTextData={currentTextData}
              defaultFontSize={defaultFontSize}
              defaultPaddingX={defaultPaddingX}
              defaultPaddingY={defaultPaddingY}
              paddingLocked={paddingLocked}
              setPaddingLocked={setPaddingLocked}
              isWsMode={isWsMode}
              setIsWsMode={setIsWsMode}
              handleStyleInteractionStart={handleStyleInteractionStart}
              handleStyleInteractionEnd={handleStyleInteractionEnd}
              handleUpdateText={handleUpdateText}
              presets={presets}
              activePresetId={activePresetId}
              isBottomPresetDropdownOpen={isBottomPresetDropdownOpen}
              setIsBottomPresetDropdownOpen={setIsBottomPresetDropdownOpen}
              handlePresetDown={handlePresetDown}
              handlePresetUp={handlePresetUp}
              longPressTriggered={longPressTriggered}
              setLongPressTriggered={setLongPressTriggered}
              setIsCreatingPreset={setIsCreatingPreset}
              handleApplyPreset={handleApplyPreset}
              setIsPresetSettingsExpanded={setIsPresetSettingsExpanded}
              setIsPreviewingPresetSettings={setIsPreviewingPresetSettings}
          />
      )}

      {/* Bottom Script Navigation */}
      {!selectedTextId && (
          isScriptMinimized ? (
              <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[1900] pointer-events-auto transition-opacity ${isUiReduced ? 'opacity-25 hover:opacity-100' : 'opacity-100'}`}>
                  <div 
                      data-pill="true"
                      onPointerDown={handlePillPointerDown}
                      onPointerMove={handlePillPointerMove}
                      onPointerUp={handlePillPointerUp}
                      onPointerCancel={handlePillPointerUp}
                      style={{
                          transform: `translateX(${pillSwipeOffset}px)`,
                          touchAction: 'none'
                      }}
                      className="flex items-center justify-center px-5 py-2.5 bg-[#0F172A]/90 rounded-full border border-white/15 shadow-2xl text-white min-h-[56px] min-w-[280px] w-[92vw] max-w-md sm:max-w-lg md:max-w-xl transition-transform active:cursor-grabbing cursor-grab select-none"
                  >
                      {scriptLines.length > 0 ? (
                          (() => {
                              const activeLine = currentScriptIndex < scriptLines.length ? scriptLines[currentScriptIndex] : null;
                              const textToShow = (() => {
                                  if (!activeLine) return "END OF SCRIPT";
                                  const raw = isScrambleModeOn
                                      ? ((activeLine.lText && activeLine.lText.trim()) ? activeLine.lText.trim() : (scrambleDialogueText(activeLine.text || "") || "END OF SCRIPT"))
                                      : (activeLine.text || "END OF SCRIPT");
                                  return raw.replace(/[\[\]]/g, '').trim() || "END OF SCRIPT";
                              })();

                              const len = textToShow.length;
                              const fontStyle = (() => {
                                  if (len <= 35) return { fontSize: '14px', lineHeight: '1.3' };
                                  if (len <= 70) return { fontSize: '12.5px', lineHeight: '1.25' };
                                  if (len <= 120) return { fontSize: '11px', lineHeight: '1.2' };
                                  if (len <= 180) return { fontSize: '9.5px', lineHeight: '1.18' };
                                  if (len <= 260) return { fontSize: '8.5px', lineHeight: '1.15' };
                                  return { fontSize: '7.5px', lineHeight: '1.1' };
                              })();

                              return (
                                  <div 
                                      className="w-full text-center font-bold text-white line-clamp-2 break-words overflow-hidden select-none flex items-center justify-center px-1 pointer-events-none"
                                      style={fontStyle}
                                      title="Swipe left/right to change dialogue • Tap to open list"
                                  >
                                      {textToShow}
                                  </div>
                              );
                          })()
                      ) : (
                          <div 
                              className="w-full text-center font-bold text-sm text-indigo-400 cursor-pointer px-4 select-none"
                              onClick={() => fileInputRef.current?.click()}
                          >
                              📄 IMPORT SCRIPT
                          </div>
                      )}
                  </div>
              </div>
          ) : (
              <>
                  {/* Backdrop Overlay to close script panel on clicking outside, preventing text paste */}
                  <div 
                      className="fixed inset-0 z-[1899] bg-black/45 backdrop-blur-[2px] transition-all duration-200" 
                      onClick={(e) => {
                          e.stopPropagation();
                          setScriptMinimized(true);
                      }}
                  />
                  <div className={`fixed bottom-0 left-0 right-0 z-[1900] h-[40vh] bg-slate-900/95 backdrop-blur-md border-t border-slate-800 shadow-[0_-12px_40px_rgba(0,0,0,0.5)] rounded-t-[32px] animate-in slide-in-from-bottom-10 overflow-hidden flex flex-col transition-opacity ${isUiReduced ? 'opacity-25 hover:opacity-100' : 'opacity-100'}`}>
                      <div className="flex justify-between items-center py-3 px-6 bg-slate-950/40 relative shrink-0 border-b border-slate-800/60">
                          <button 
                              onClick={() => setShowScriptSelector(!showScriptSelector)} 
                              className="text-indigo-400 hover:text-indigo-300 font-bold text-xs uppercase tracking-widest cursor-pointer transition-all active:scale-95 select-none hover:underline flex items-center gap-1"
                              title="Click to Choose or Import Script"
                          >
                              {(() => {
                                  if (currentScriptChapterId === chapter.id) {
                                      return "IMPORT SCRIPT";
                                  }
                                  const name = currentScriptChapterId;
                                  const lastDotIdx = name.lastIndexOf('.');
                                  if (lastDotIdx > 0) {
                                      return name.substring(0, lastDotIdx);
                                  }
                                  return name;
                              })()}
                              <span className="text-[10px] opacity-70">▼</span>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                              <button 
                                  onClick={() => setShowFindReplaceModal(true)}
                                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs rounded-full shadow-lg shadow-indigo-600/30 flex items-center gap-1.5 transition-all active:scale-95 shrink-0"
                                  title="Find and Replace words across all imported scripts"
                              >
                                  <Search className="w-3.5 h-3.5" />
                                  <span>Find & Replace</span>
                              </button>
                          </div>

                          {showScriptSelector && (
                              <div className="absolute top-full left-0 right-0 bg-slate-950 border-b border-slate-800 shadow-2xl max-h-[25vh] overflow-y-auto z-[2100] flex flex-col p-2 gap-1 divide-y divide-slate-800/40 animate-in fade-in duration-150">
                                  {chapter.availableScripts && chapter.availableScripts.length > 0 ? (
                                      <div className="py-1 px-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                                          <span>Available Scripts ({chapter.availableScripts.length})</span>
                                          <span className="text-[9px] text-slate-400 font-normal">Long press to manage</span>
                                      </div>
                                  ) : null}
                                  {chapter.availableScripts && chapter.availableScripts.map((s, idx) => {
                                      const isCurrent = s.name === currentScriptChapterId;
                                      return (
                                          <button 
                                              key={idx}
                                              onPointerDown={() => {
                                                  scriptItemLongPressHandledRef.current = false;
                                                  scriptItemLongPressTimerRef.current = setTimeout(() => {
                                                      scriptItemLongPressHandledRef.current = true;
                                                      openBatchDeleteModal(s.name);
                                                  }, 450);
                                              }}
                                              onPointerUp={() => {
                                                  if (scriptItemLongPressTimerRef.current) {
                                                      clearTimeout(scriptItemLongPressTimerRef.current);
                                                      scriptItemLongPressTimerRef.current = null;
                                                  }
                                              }}
                                              onPointerLeave={() => {
                                                  if (scriptItemLongPressTimerRef.current) {
                                                      clearTimeout(scriptItemLongPressTimerRef.current);
                                                      scriptItemLongPressTimerRef.current = null;
                                                  }
                                              }}
                                              onContextMenu={(e) => {
                                                  e.preventDefault();
                                                  e.stopPropagation();
                                                  openBatchDeleteModal(s.name);
                                              }}
                                              onClick={() => {
                                                  if (scriptItemLongPressHandledRef.current) return;
                                                  handleSelectScript(s.content, s.name);
                                              }}
                                              className={`w-full text-left px-4 py-2.5 rounded-xl text-xs flex justify-between items-center transition-all select-none ${isCurrent ? 'bg-indigo-600/20 text-indigo-400 font-semibold' : 'text-slate-300 hover:bg-slate-900'}`}
                                              title="Tap to select • Long press to manage dialogues"
                                          >
                                              <span className="truncate max-w-[70%]">📄 {s.name.endsWith('.txt') ? s.name.substring(0, s.name.lastIndexOf('.')) : s.name}</span>
                                              <div className="flex items-center gap-2">
                                                  <span className="text-[10px] opacity-60 font-mono">{s.content.length} lines</span>
                                                  <span 
                                                      onClick={(e) => {
                                                          e.stopPropagation();
                                                          openBatchDeleteModal(s.name);
                                                      }}
                                                      className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors text-xs"
                                                      title="Manage dialogues"
                                                  >
                                                      ⚙️
                                                  </span>
                                              </div>
                                          </button>
                                      );
                                  })}
                                  <button 
                                      onClick={() => { fileInputRef.current?.click(); setShowScriptSelector(false); }}
                                      className="w-full text-center py-3 text-indigo-400 hover:text-indigo-300 text-xs font-bold uppercase tracking-widest hover:bg-slate-900 rounded-xl transition-all active:scale-95 flex items-center justify-center gap-1"
                                  >
                                      ➕ Upload New Script
                                  </button>
                              </div>
                          )}
                      </div>

                  {scriptLines.length > 0 && (
                      <div className="px-4 pt-3 pb-2 shrink-0 bg-slate-900/95 border-b border-white/5">
                          <div className="relative flex items-center">
                              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                              <input
                                  type="text"
                                  value={dialogueSearchQuery}
                                  onChange={(e) => setDialogueSearchQuery(e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  placeholder="Search English or translated dialogue..."
                                  className="w-full pl-8 pr-8 py-1.5 bg-slate-800/90 border border-slate-700/80 focus:border-indigo-500 rounded-xl text-xs text-white placeholder-slate-400 outline-none"
                              />
                              {dialogueSearchQuery && (
                                  <button
                                      type="button"
                                      onClick={(e) => {
                                          e.stopPropagation();
                                          setDialogueSearchQuery('');
                                      }}
                                      className="absolute right-2 p-1 text-slate-400 hover:text-white"
                                      title="Clear search"
                                  >
                                      <X className="w-3.5 h-3.5" />
                                  </button>
                              )}
                          </div>
                      </div>
                  )}
                  <div className="overflow-y-auto flex-1 min-h-0 px-4 pt-2.5 pb-4 no-scrollbar flex flex-col gap-1.5">
                      {scriptLines.length > 0 ? (() => {
                          const allPlacedFlat: PlacedDialogue[] = Object.values(placedTexts).flat() as PlacedDialogue[];
                          const normPlacedSet = new Set<string>();
                          for (const t of allPlacedFlat) {
                              if (!t || !t.text) continue;
                              normPlacedSet.add(normalizeText(t.text).toLowerCase());
                              if (t.lText) normPlacedSet.add(normalizeText(t.lText).toLowerCase());
                          }
                          const q = dialogueSearchQuery.trim().toLowerCase();
                          const items = scriptLines.map((line, idx) => {
                              const textCleaned = cleanSfxText(line.text);
                              const normLine = normalizeText(line.text).toLowerCase();
                              const isPlaced = Boolean(textCleaned) && normPlacedSet.has(normLine);
                              if (isPlaced) {
                                  if (!placedOrderRef.current.has(idx)) {
                                      placedOrderRef.current.set(idx, ++placedSeqRef.current);
                                  }
                              } else {
                                  placedOrderRef.current.delete(idx);
                              }
                              return { line, idx, textCleaned, isPlaced, placedOrder: placedOrderRef.current.get(idx) ?? 0 };
                          }).filter((it) => {
                              if (!it.textCleaned) return false;
                              if (!q) return true;
                              const tlMatch = it.line.text.toLowerCase().includes(q);
                              const enMatch = (it.line.lText || '').toLowerCase().includes(q);
                              const idxMatch = String(it.line.index || it.idx + 1).toLowerCase().includes(q);
                              return tlMatch || enMatch || idxMatch;
                          });
                          items.sort((a, b) => {
                              if (a.isPlaced !== b.isPlaced) return a.isPlaced ? 1 : -1;
                              if (a.isPlaced && b.isPlaced) return a.placedOrder - b.placedOrder;
                              return a.idx - b.idx;
                          });
                          if (q && items.length === 0) {
                              return <div className="text-center text-xs text-slate-400 py-6">No matching dialogue found</div>;
                          }
                          return items.map(({ line, idx, textCleaned, isPlaced }) => {
                          if (!textCleaned) return null;
                          const isSelected = idx === currentScriptIndex;
                          return (
                              <div 
                                key={idx} 
                                id={`script-line-${idx}`} 
                                onClick={() => {
                                  if (Date.now() < listOpenCooldownRef.current) return;
                                  setCurrentScriptIndex(idx);
                                }} 
                                onDoubleClick={(e) => { e.stopPropagation(); setEditingTextValue(normalizeText(line.text)); setEditingScriptIndex(idx); setIsEditingText(true); }} 
                                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setScriptDeleteConfirmIndex(idx); }}
                                onTouchStart={() => {
                                  if (scriptLongPressTimerRef.current) clearTimeout(scriptLongPressTimerRef.current);
                                  scriptLongPressTimerRef.current = setTimeout(() => {
                                    setScriptDeleteConfirmIndex(idx);
                                  }, 500);
                                }}
                                onTouchEnd={() => {
                                  if (scriptLongPressTimerRef.current) {
                                    clearTimeout(scriptLongPressTimerRef.current);
                                    scriptLongPressTimerRef.current = null;
                                  }
                                }}
                                onTouchMove={() => {
                                  if (scriptLongPressTimerRef.current) {
                                    clearTimeout(scriptLongPressTimerRef.current);
                                    scriptLongPressTimerRef.current = null;
                                  }
                                }}
                                className={`group relative p-3.5 rounded-2xl text-sm flex items-center gap-3.5 transition-all cursor-pointer select-none border ${
                                    isSelected 
                                    ? 'bg-indigo-600 text-white shadow-xl shadow-indigo-600/20 border-indigo-500/30 font-semibold' 
                                    : isPlaced 
                                      ? 'bg-emerald-950/20 border-emerald-500/30 text-slate-300' 
                                      : 'bg-slate-850/50 text-slate-200 border border-white/5 hover:bg-slate-800'
                                }`}
                              >
                                  <div className={`flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${isSelected ? 'bg-white/20 text-white' : isPlaced ? 'bg-emerald-500 text-white shadow-sm' : 'bg-slate-800 text-slate-400 font-mono'}`}>
                                      {isPlaced ? '✓' : idx + 1}
                                  </div>
                                  <div className="flex-1 leading-relaxed">
                                      <div className={`break-words ${isPlaced && !isSelected ? 'line-through opacity-85 text-emerald-300/80' : ''}`}>
                                          {isScrambleModeOn ? ((line.lText && line.lText.trim()) ? line.lText.trim() : scrambleDialogueText(line.text || "")) : line.text}
                                      </div>
                                  </div>
                                  
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setScriptDeleteConfirmIndex(idx);
                                    }}
                                    className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-all shrink-0"
                                    title="Delete Dialogue"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                              </div>
                          );
                      });
                      })() : (
                          <div className="flex flex-col items-center justify-center h-full text-slate-500 gap-4">
                              <p className="italic text-sm">No script selected.</p>
                              <button onClick={() => fileInputRef.current?.click()} className="px-6 py-3 bg-indigo-600 text-white rounded-full font-bold hover:bg-indigo-500 active:scale-95 transition-all duration-200 text-sm shadow-lg shadow-indigo-600/25">
                                  Import Script
                              </button>
                          </div>
                      )}
                  </div>
              </div>
          </>
          )
      )}

      {showSaveToast && (
        <div className="fixed top-10 left-1/2 -translate-x-1/2 z-[9000] animate-in fade-in zoom-in slide-in-from-top-4 duration-300">
          <div className="bg-green-600 text-white text-xs font-bold px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-2 border border-green-500/50 backdrop-blur-md">
            <div className="bg-white/20 p-1 rounded-full">
              <Check className="w-4 h-4" />
            </div>
            <span>PRESET SAVED SUCCESSFULLY!</span>
          </div>
        </div>
      )}

      {showImportToast && (
        <div className="fixed top-10 left-1/2 -translate-x-1/2 z-[9000] animate-in fade-in zoom-in slide-in-from-top-4 duration-300">
          <div className="bg-blue-600 text-white text-xs font-bold px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-2 border border-blue-500/50 backdrop-blur-md">
            <div className="bg-white/20 p-1 rounded-full">
              <Check className="w-4 h-4" />
            </div>
            <span>{showImportToast.toUpperCase()}</span>
          </div>
        </div>
      )}

      {/* Find and Replace Modal */}
      {showFindReplaceModal && (
        <div 
          className="fixed inset-0 z-[9500] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setShowFindReplaceModal(false)}
        >
          <div 
            className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col p-5 gap-4 animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-600/20 text-indigo-400 flex items-center justify-center font-bold">
                  <Replace className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-white text-sm font-bold tracking-wide">Find & Replace</h3>
                  <p className="text-[11px] text-slate-400">All imported scripts</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button 
                    type="button"
                    onClick={toggleScrambleMode}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1.5 transition-all select-none border ${
                      isScrambleModeOn 
                        ? 'bg-purple-600 border-purple-400 text-white' 
                        : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                    title="Toggle Scramble / Mask Mode"
                >
                    <span>Mask</span>
                    <div className={`w-6 h-3.5 rounded-full p-0.5 transition-colors ${isScrambleModeOn ? 'bg-white/30' : 'bg-slate-700'}`}>
                        <div className={`w-2.5 h-2.5 rounded-full bg-white transition-transform ${isScrambleModeOn ? 'translate-x-2.5' : 'translate-x-0'}`} />
                    </div>
                </button>
                <button 
                  onClick={() => setShowFindReplaceModal(false)}
                  className="w-8 h-8 rounded-full bg-slate-800/60 hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Inputs */}
            <div className="flex flex-col gap-3">
              {/* Find Input */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">Find</label>
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full transition-all ${
                    findWord.trim() 
                      ? (findOccurrencesCount > 0 ? 'bg-indigo-600/30 text-indigo-300 border border-indigo-500/40' : 'bg-rose-950/40 text-rose-400 border border-rose-800/40') 
                      : 'text-slate-500'
                  }`}>
                    {findWord.trim() ? `${findOccurrencesCount} found` : '0 found'}
                  </span>
                </div>
                <div className="relative flex items-center">
                  <Search className="absolute left-3 w-4 h-4 text-slate-500 pointer-events-none" />
                  <input 
                    type="text"
                    autoFocus
                    value={findWord}
                    onChange={(e) => setFindWord(e.target.value)}
                    placeholder="Word to find..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-2xl pl-9 pr-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all font-medium"
                  />
                  {findWord && (
                    <button 
                      onClick={() => setFindWord('')}
                      className="absolute right-3 text-slate-500 hover:text-slate-300"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Replace Input */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">Replace With</label>
                <div className="relative flex items-center">
                  <Replace className="absolute left-3 w-4 h-4 text-slate-500 pointer-events-none" />
                  <input 
                    type="text"
                    value={replaceWord}
                    onChange={(e) => setReplaceWord(e.target.value)}
                    placeholder="New word..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-2xl pl-9 pr-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all font-medium"
                  />
                  {replaceWord && (
                    <button 
                      onClick={() => setReplaceWord('')}
                      className="absolute right-3 text-slate-500 hover:text-slate-300"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Options */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setIsCaseSensitive(!isCaseSensitive)}
                  className={`flex-1 py-1.5 px-2.5 rounded-xl border text-[11px] font-medium flex items-center justify-center gap-1.5 transition-all ${
                    isCaseSensitive 
                      ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300' 
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <CaseSensitive className="w-3.5 h-3.5" />
                  <span>Case sensitive</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMatchWholeWord(!isMatchWholeWord)}
                  className={`flex-1 py-1.5 px-2.5 rounded-xl border text-[11px] font-medium flex items-center justify-center gap-1.5 transition-all ${
                    isMatchWholeWord 
                      ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300' 
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="font-mono font-bold text-[10px]">[w]</span>
                  <span>Whole word</span>
                </button>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
              <button 
                onClick={() => setShowFindReplaceModal(false)}
                className="flex-1 py-2.5 rounded-2xl bg-slate-800/80 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition-all active:scale-95"
              >
                Cancel
              </button>
              <button 
                onClick={handleGlobalFindAndReplace}
                disabled={!findWord.trim() || findOccurrencesCount === 0}
                className={`flex-1 py-2.5 rounded-2xl text-xs font-bold shadow-lg transition-all flex items-center justify-center gap-1.5 ${
                  !findWord.trim() || findOccurrencesCount === 0
                    ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                    : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/30 active:scale-95'
                }`}
              >
                <Replace className="w-3.5 h-3.5" />
                <span>Replace All ({findOccurrencesCount})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Script Dialogues Multi-Select & Batch Delete Window */}
      {batchDeleteScriptName && (() => {
          const targetScript = chapter.availableScripts?.find(s => s.name === batchDeleteScriptName);
          const rawLines: ScriptLine[] = (batchDeleteScriptName === currentScriptChapterId && scriptLines.length > 0)
              ? scriptLines
              : (targetScript?.content || []);
          const allLines: ScriptLine[] = filterAndRenumberScriptLines(rawLines);
          
          const filteredIndices = allLines.map((line, idx) => ({ line, idx })).filter(({ line }) => {
              if (!batchDialoguesSearch.trim()) return true;
              const q = batchDialoguesSearch.toLowerCase();
              return line.text.toLowerCase().includes(q) || (line.lText && line.lText.toLowerCase().includes(q));
          });

          const isAllSelected = allLines.length > 0 && selectedBatchIndices.size === allLines.length;

          return (
            <div 
              className="fixed inset-0 z-[9600] flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
              onClick={() => setBatchDeleteScriptName(null)}
            >
              <div 
                className="w-full max-w-lg bg-[#0F172A] border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh] animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header */}
                <div className="p-4 sm:p-5 border-b border-slate-800 bg-[#111827] flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xl">📄</span>
                      <h3 className="text-white text-base font-bold truncate">
                        {batchDeleteScriptName.endsWith('.txt') ? batchDeleteScriptName.substring(0, batchDeleteScriptName.lastIndexOf('.')) : batchDeleteScriptName}
                      </h3>
                      {batchDeleteScriptName === currentScriptChapterId && (
                        <span className="text-[10px] bg-indigo-600/30 text-indigo-300 border border-indigo-500/40 px-2 py-0.5 rounded-full font-semibold shrink-0">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      {allLines.length} Total Dialogues • <span className="text-indigo-400 font-semibold">{selectedBatchIndices.size} selected</span>
                    </p>
                  </div>
                  <button 
                    onClick={() => setBatchDeleteScriptName(null)}
                    className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors text-base"
                    title="Close"
                  >
                    ✖️
                  </button>
                </div>

                {/* Search & Bulk Select Controls Bar */}
                <div className="p-3 border-b border-slate-800/80 bg-slate-900/60 flex items-center gap-2">
                  <div className="relative flex-1 flex items-center">
                    <span className="absolute left-3 text-sm text-slate-500">🔍</span>
                    <input 
                      type="text"
                      value={batchDialoguesSearch}
                      onChange={(e) => setBatchDialoguesSearch(e.target.value)}
                      placeholder="Search dialogues in this script..."
                      className="w-full bg-slate-800/90 border border-slate-700 text-white text-xs rounded-xl pl-8 pr-3 py-2 focus:outline-none focus:border-indigo-500 placeholder-slate-500"
                    />
                    {batchDialoguesSearch && (
                      <button 
                        onClick={() => setBatchDialoguesSearch('')}
                        className="absolute right-2.5 text-xs text-slate-400 hover:text-white"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <button 
                    onClick={() => handleSelectAllBatch(allLines.map((_, i) => i))}
                    className={`px-3 py-2 rounded-xl text-xs font-bold transition-all shrink-0 border ${
                      isAllSelected 
                        ? 'bg-indigo-600 border-indigo-400 text-white' 
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {isAllSelected ? 'Deselect All' : 'Select All'}
                  </button>
                </div>

                {/* Dialogues List */}
                <div className="overflow-y-auto flex-1 p-3 sm:p-4 divide-y divide-slate-800/50 no-scrollbar">
                  {filteredIndices.length > 0 ? (
                    filteredIndices.map(({ line, idx }) => {
                      const isSelected = selectedBatchIndices.has(idx);
                      const isPlaced = Object.values(placedTexts).some((texts) => (texts as PlacedDialogue[]).some(t => t.text === line.text));
                      return (
                        <div 
                          key={idx}
                          id={`batch-dialogue-item-${idx}`}
                          onClick={() => handleToggleSelectDialogue(idx)}
                          className={`py-3 px-3 rounded-2xl flex items-start gap-3.5 cursor-pointer transition-all border my-1 select-none scroll-mt-3 ${
                            isSelected 
                              ? 'bg-indigo-600/15 border-indigo-500/50 shadow-sm' 
                              : 'bg-slate-850/40 border-transparent hover:bg-slate-800/60'
                          }`}
                        >
                          {/* Checkbox */}
                          <div className="pt-0.5 shrink-0">
                            <div className={`w-5 h-5 rounded-lg flex items-center justify-center border transition-all ${
                              isSelected 
                                ? 'bg-indigo-600 border-indigo-400 text-white font-bold text-xs shadow-md' 
                                : 'border-slate-600 bg-slate-800 hover:border-slate-500'
                            }`}>
                              {isSelected && <span>✓</span>}
                            </div>
                          </div>

                          {/* Index Badge */}
                          <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-mono shrink-0 font-bold ${
                            isSelected 
                              ? 'bg-indigo-600 text-white' 
                              : 'bg-slate-800 text-slate-400'
                          }`}>
                            {idx + 1}
                          </div>

                          {/* Dialogue Content */}
                          <div className="flex-1 min-w-0">
                            <div className={`text-xs leading-relaxed break-words font-medium ${isSelected ? 'text-white' : 'text-slate-200'}`}>
                              {cleanSfxText(line.text)}
                            </div>
                            {line.lText && (
                              <div className="text-[11px] text-slate-400 mt-1 italic break-words">
                                Original: {line.lText}
                              </div>
                            )}
                            {isPlaced && (
                              <span className="inline-block mt-1 text-[9px] bg-emerald-950 text-emerald-300 border border-emerald-800/50 px-1.5 py-0.5 rounded font-mono">
                                Placed on canvas
                              </span>
                            )}
                          </div>

                          {/* Quick Edit in Text Tool */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingScriptIndex(idx);
                              setEditingScriptTargetName(batchDeleteScriptName);
                              setEditingTextValue(normalizeText(line.text));
                              setIsEditingText(true);
                            }}
                            className="p-2 rounded-xl text-slate-400 hover:text-indigo-400 hover:bg-indigo-500/10 active:scale-95 transition-all shrink-0 self-center"
                            title="Edit Dialogue in Text Tools"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })
                  ) : (
                    <div className="py-12 flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
                      <span className="text-3xl">📭</span>
                      <span>{batchDialoguesSearch ? 'No matching dialogues found' : 'No dialogues available in this script'}</span>
                    </div>
                  )}
                </div>

                {/* Footer Action Bar */}
                <div className="p-4 border-t border-slate-800 bg-[#111827] flex items-center justify-between gap-3">
                  <div className="text-xs text-slate-400">
                    <span className="text-white font-bold">{selectedBatchIndices.size}</span> selected of {allLines.length}
                  </div>
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={() => setBatchDeleteScriptName(null)}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 transition-all active:scale-95"
                    >
                      Cancel
                    </button>
                    <button 
                      disabled={selectedBatchIndices.size === 0}
                      onClick={handleExecuteBatchDelete}
                      className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-lg active:scale-95 ${
                        selectedBatchIndices.size > 0 
                          ? 'bg-red-600 hover:bg-red-500 text-white shadow-red-600/30' 
                          : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700/50'
                      }`}
                    >
                      <span>🗑️</span>
                      <span>Delete ({selectedBatchIndices.size})</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
      })()}

      {scriptDeleteConfirmIndex !== null && (
        <div className="fixed inset-0 z-[8000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in transition-all duration-200">
          <div className="bg-[#111827] border border-slate-700/80 rounded-3xl p-5 sm:p-6 w-full max-w-sm sm:max-w-md shadow-2xl flex flex-col items-center animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 rounded-full bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mb-4">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-white font-bold text-base mb-1 text-center">
              Delete Dialogue #{scriptDeleteConfirmIndex + 1}?
            </h3>
            <div className="w-full bg-[#0F172A] border border-slate-800 rounded-2xl p-3.5 mb-5 text-left relative">
              <p className="text-slate-300 text-xs leading-relaxed italic break-words line-clamp-4 pr-7">
                "{cleanSfxText(scriptLines[scriptDeleteConfirmIndex]?.text || '')}"
              </p>
              {scriptLines[scriptDeleteConfirmIndex]?.lText && (
                <p className="text-[11px] text-slate-500 mt-2 border-t border-slate-800/80 pt-1.5 break-words">
                  Original: {scriptLines[scriptDeleteConfirmIndex]?.lText}
                </p>
              )}
              <button
                type="button"
                onClick={() => {
                  const idx = scriptDeleteConfirmIndex;
                  setScriptDeleteConfirmIndex(null);
                  setDeleteDialogIsEditing(false);
                  setEditingScriptIndex(idx);
                  setEditingScriptTargetName(currentScriptChapterId);
                  setEditingTextValue(normalizeText(scriptLines[idx]?.text || ''));
                  setIsEditingText(true);
                }}
                className="absolute top-2.5 right-2.5 p-1.5 rounded-lg text-slate-400 hover:text-indigo-400 hover:bg-slate-800 transition-all"
                title="Edit Dialogue in Text Tools"
              >
                <Edit2 className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2.5 w-full">
              <button
                type="button"
                onClick={() => {
                  setScriptDeleteConfirmIndex(null);
                  setDeleteDialogIsEditing(false);
                }}
                className="flex-1 min-h-[44px] py-2.5 rounded-2xl bg-slate-800 hover:bg-slate-750 text-slate-300 font-bold text-xs transition-all active:scale-95 flex items-center justify-center"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const idx = scriptDeleteConfirmIndex;
                  setScriptDeleteConfirmIndex(null);
                  setDeleteDialogIsEditing(false);
                  setEditingScriptIndex(idx);
                  setEditingScriptTargetName(currentScriptChapterId);
                  setEditingTextValue(normalizeText(scriptLines[idx]?.text || ''));
                  setIsEditingText(true);
                }}
                className="flex-1 min-h-[44px] py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/30 transition-all active:scale-95 flex items-center justify-center gap-1.5"
                title="Edit Dialogue in Text Tools"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => handleDeleteScriptLine(scriptDeleteConfirmIndex)}
                className="flex-1 min-h-[44px] py-2.5 rounded-2xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs shadow-lg shadow-red-600/30 transition-all active:scale-95 flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {isEditingText && (
        <div className="fixed inset-0 z-[9999] bg-black/75 flex items-center justify-center p-3 sm:p-4 backdrop-blur-md animate-in fade-in overflow-y-auto">
          <div className="bg-slate-900 rounded-[28px] w-full max-w-md p-5 sm:p-6 shadow-2xl border border-slate-800 flex flex-col animate-in zoom-in-95 duration-200 my-auto">
            <div className="flex items-center justify-between gap-4 mb-4 bg-slate-950/40 p-3 rounded-2xl border border-slate-800/60">
                <span className="text-slate-300 font-extrabold text-xs ml-0.5 select-none uppercase tracking-wider shrink-0">Text Tools</span>
                <div className="flex items-center gap-2 flex-nowrap justify-end shrink-0">
                    <button 
                        onClick={handleSelectText} 
                        onMouseDown={(e) => e.preventDefault()}
                        className={`p-2 rounded-xl transition-all border shrink-0 ${
                            hasSelection 
                                ? 'bg-indigo-600 text-white border-indigo-500 shadow-lg shadow-indigo-600/20 active:scale-95 animate-pulse' 
                                : isPointerSelectionMode 
                                    ? 'bg-indigo-600 text-white border-indigo-500 shadow-lg shadow-indigo-600/20 active:scale-95' 
                                    : 'bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-750 border-white/5 active:scale-95'
                        }`} 
                        title={hasSelection ? "Cut Selection" : "Select Text (Show Pointers)"}
                    >
                        {hasSelection ? <Scissors className="w-4 h-4 animate-in zoom-in-75 duration-150" /> : <MousePointerClick className="w-4 h-4" />}
                    </button>
                    <button 
                        onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(editingTextValue);
                            } catch (err) {
                                // Ignore
                            }
                        }} 
                        onMouseDown={(e) => e.preventDefault()}
                        className="p-2 bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-750 rounded-xl border border-white/5 active:scale-95 transition-all shrink-0" 
                        title="Copy to Clipboard"
                    >
                        <Copy className="w-4 h-4" />
                    </button>
                    <button 
                        onClick={() => handleEditControl('clear')} 
                        onMouseDown={(e) => e.preventDefault()}
                        className="p-2 bg-slate-800 text-red-400 hover:text-red-300 hover:bg-red-950/20 rounded-xl border border-red-950/30 active:scale-95 transition-all shrink-0" 
                        title="Clear All"
                    >
                        <Trash2 className="w-4 h-4" />
                    </button>
                    <button 
                        onClick={handleTranslate} 
                        disabled={isTranslating}
                        onMouseDown={(e) => e.preventDefault()}
                        className={`p-2 rounded-xl transition-all border shrink-0 ${
                            isTranslating 
                                ? 'bg-slate-800 text-slate-400 border-white/5' 
                                : 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-500 shadow-lg shadow-indigo-600/20 active:scale-95'
                        }`}
                        title="Translate to Hinglish"
                    >
                        {isTranslating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                    </button>
                </div>
            </div>
            <div className={`relative mb-5 ${isPointerSelectionMode ? 'ring-2 ring-indigo-500 ring-offset-2 ring-offset-slate-900 rounded-2xl' : ''}`}>
              {isPointerSelectionMode && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-indigo-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-lg z-10 pointer-events-none">
                      {pointerSelectionStart === null ? "Click to set start point" : "Click to set end point"}
                  </div>
              )}
              <textarea 
                  ref={editTextareaRef} 
                  onClick={handleTextareaClick} 
                  onSelect={(e) => {
                      const ta = e.currentTarget;
                      setHasSelection(ta.selectionStart !== ta.selectionEnd);
                  }}
                  onKeyUp={(e) => {
                      const ta = e.currentTarget;
                      setHasSelection(ta.selectionStart !== ta.selectionEnd);
                  }}
                  value={editingTextValue} 
                  onChange={(e) => setEditingTextValue(convertHomoglyphs(e.target.value))} 
                  className={`w-full bg-slate-950/50 text-white p-4 rounded-2xl border border-slate-800/80 focus:border-indigo-500 outline-none min-h-[140px] text-base resize-none transition-all placeholder:text-slate-500 ${isPointerSelectionMode ? 'cursor-crosshair' : ''}`} 
                  placeholder={editingScriptIndex !== null ? "Edit dialogue line..." : (pendingTextPosition ? "Type new dialogue here..." : "")} 
              />
            </div>
            <div className="flex gap-3 justify-end">
                <button onClick={() => { setIsEditingText(false); setPendingTextPosition(null); setEditingScriptIndex(null); setEditingScriptTargetName(null); }} className="px-5 py-2.5 text-sm font-semibold text-slate-400 hover:text-white hover:bg-slate-800/50 rounded-xl transition-all active:scale-95">Cancel</button>
                <button onClick={saveEditedText} className="px-7 py-2.5 bg-indigo-600 text-white text-sm font-bold rounded-xl hover:bg-indigo-500 transition-all shadow-lg shadow-indigo-600/20 active:scale-95">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Page Info Bottom Left */}
      {!isGlobalDragging && (
          <div className={`fixed bottom-1 left-2 z-[2000] text-[10px] text-white/50 font-mono tracking-wide pointer-events-none drop-shadow-md transition-opacity duration-300 ${isUiReduced ? 'opacity-25' : 'opacity-100'}`}>
              Ch : {chapter.displayName.length > 15 ? chapter.displayName.substring(0,12) + '...' : chapter.displayName} &nbsp; Pg : {currentPageIndex + 1}/{allPages.length}
          </div>
      )}
    </div>
  );
};