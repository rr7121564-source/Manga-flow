import React, { useState, useEffect, useRef } from 'react';
import { Plus, Move, Check, X, Undo2 } from 'lucide-react';

interface LassoJoystickOverlayProps {
  pageEl: HTMLElement | null;
  pageName: string;
  isDrawingMode: boolean;
  activeTool: string;
  isClearModeOn: boolean;
  defaultBgColor: string;
  setDefaultBgColor: (color: string) => void;
  samplePixelColorAtPointer: (clientX: number, clientY: number, pageEl: HTMLElement, target: HTMLElement) => string | null;
  currentStrokeRef: React.MutableRefObject<{ x: number; y: number }[]>;
  gestureState: React.MutableRefObject<any>;
  redrawCanvas: (pageName: string) => void;
  handleLassoComplete: (pageName: string) => void;
  onExitLasso: () => void;
  handleUndo: () => void;
}

export const LassoJoystickOverlay: React.FC<LassoJoystickOverlayProps> = ({
  pageEl,
  pageName,
  isDrawingMode,
  activeTool,
  isClearModeOn,
  defaultBgColor,
  setDefaultBgColor,
  samplePixelColorAtPointer,
  currentStrokeRef,
  gestureState,
  redrawCanvas,
  handleLassoComplete,
  onExitLasso,
  handleUndo,
}) => {
  // Only render when Lasso tool is active
  if (!isDrawingMode || activeTool !== 'lasso') return null;

  // Pointer Dot position on active page (% 0..100)
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  
  // Draw ON/OFF state (default OFF so user can position pointer first)
  const [isDrawingOn, setIsDrawingOn] = useState<boolean>(false);

  // Direct dragging state for the blue '+' handle directly below the dot
  const [isDraggingHandle, setIsDraggingHandle] = useState<boolean>(false);
  const dragStartRef = useRef<{ clientX: number; clientY: number; initialX: number; initialY: number } | null>(null);

  // Joystick Knob UI offset for bottom joystick pad (if used)
  const [joystickOffset, setJoystickOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isHoldingKnob, setIsHoldingKnob] = useState<boolean>(false);

  const joystickBaseRef = useRef<HTMLDivElement>(null);
  const animFrameRef = useRef<number | null>(null);
  const velocityRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });

  const pointerPosRef = useRef(pointerPos);
  pointerPosRef.current = pointerPos;

  const isDrawingOnRef = useRef(isDrawingOn);
  isDrawingOnRef.current = isDrawingOn;

  // Reset pointer dot to center whenever page changes or Lasso is enabled
  useEffect(() => {
    setPointerPos({ x: 50, y: 50 });
    setIsDrawingOn(false);
  }, [pageName]);

  // Handle direct touch drag on the Blue '+' icon directly below the dot
  const handleDirectPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    setIsDraggingHandle(true);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      initialX: pointerPos.x,
      initialY: pointerPos.y,
    };
  };

  const handleDirectPointerMove = (e: React.PointerEvent) => {
    if (!isDraggingHandle || !dragStartRef.current || !pageEl) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = pageEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dxPx = e.clientX - dragStartRef.current.clientX;
    const dyPx = e.clientY - dragStartRef.current.clientY;

    const dxPct = (dxPx / rect.width) * 100;
    const dyPct = (dyPx / rect.height) * 100;

    const nextX = Math.max(0.5, Math.min(99.5, dragStartRef.current.initialX + dxPct));
    const nextY = Math.max(0.5, Math.min(99.5, dragStartRef.current.initialY + dyPct));

    setPointerPos({ x: nextX, y: nextY });

    // If Drawing is ON, append points to lasso stroke
    if (isDrawingOnRef.current) {
      gestureState.current.isDrawing = true;
      gestureState.current.drawingPageName = pageName;

      const pixelX = rect.left + (nextX / 100) * rect.width;
      const pixelY = rect.top + (nextY / 100) * rect.height;

      const img = pageEl.querySelector('img');
      const target = img || pageEl;

      // Sample background color on first point
      if (currentStrokeRef.current.length === 0 && !isClearModeOn) {
        const sampled = samplePixelColorAtPointer(pixelX, pixelY, pageEl, target as HTMLElement);
        if (sampled) {
          gestureState.current.activeDrawColor = sampled;
          setDefaultBgColor(sampled);
        } else {
          gestureState.current.activeDrawColor = defaultBgColor;
        }
      }

      const pts = currentStrokeRef.current;
      const lastPt = pts[pts.length - 1];
      if (!lastPt || Math.hypot(nextX - lastPt.x, nextY - lastPt.y) > 0.05) {
        pts.push({ x: nextX, y: nextY });
        redrawCanvas(pageName);
      }
    }
  };

  const handleDirectPointerUp = (e: React.PointerEvent) => {
    if (!isDraggingHandle) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}

    setIsDraggingHandle(false);
    dragStartRef.current = null;
  };

  // Bottom Joystick Physics Loop
  useEffect(() => {
    if (!isHoldingKnob) {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      return;
    }

    const updatePositionAndStroke = () => {
      const { vx, vy } = velocityRef.current;

      if (Math.abs(vx) > 0.001 || Math.abs(vy) > 0.001) {
        const speedMultiplier = 0.55; 
        const currentPos = pointerPosRef.current;

        const nextX = Math.max(0.5, Math.min(99.5, currentPos.x + vx * speedMultiplier));
        const nextY = Math.max(0.5, Math.min(99.5, currentPos.y + vy * speedMultiplier));

        setPointerPos({ x: nextX, y: nextY });

        if (isDrawingOnRef.current && pageEl) {
          gestureState.current.isDrawing = true;
          gestureState.current.drawingPageName = pageName;

          const rect = pageEl.getBoundingClientRect();
          const pixelX = rect.left + (nextX / 100) * rect.width;
          const pixelY = rect.top + (nextY / 100) * rect.height;

          const img = pageEl.querySelector('img');
          const target = img || pageEl;

          if (currentStrokeRef.current.length === 0 && !isClearModeOn) {
            const sampled = samplePixelColorAtPointer(pixelX, pixelY, pageEl, target as HTMLElement);
            if (sampled) {
              gestureState.current.activeDrawColor = sampled;
              setDefaultBgColor(sampled);
            } else {
              gestureState.current.activeDrawColor = defaultBgColor;
            }
          }

          const pts = currentStrokeRef.current;
          const lastPt = pts[pts.length - 1];
          if (!lastPt || Math.hypot(nextX - lastPt.x, nextY - lastPt.y) > 0.05) {
            pts.push({ x: nextX, y: nextY });
            redrawCanvas(pageName);
          }
        }
      }

      animFrameRef.current = requestAnimationFrame(updatePositionAndStroke);
    };

    animFrameRef.current = requestAnimationFrame(updatePositionAndStroke);

    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [isHoldingKnob, pageEl, pageName, isClearModeOn, defaultBgColor, setDefaultBgColor, samplePixelColorAtPointer, currentStrokeRef, gestureState, redrawCanvas]);

  // Pointer Down on Bottom Joystick Base
  const handleJoystickPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    setIsHoldingKnob(true);
    updateJoystickOffset(e.clientX, e.clientY);
  };

  const handleJoystickPointerMove = (e: React.PointerEvent) => {
    if (!isHoldingKnob) return;
    e.preventDefault();
    e.stopPropagation();
    updateJoystickOffset(e.clientX, e.clientY);
  };

  const handleJoystickPointerUp = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}

    setIsHoldingKnob(false);
    setJoystickOffset({ x: 0, y: 0 });
    velocityRef.current = { vx: 0, vy: 0 };
  };

  const updateJoystickOffset = (clientX: number, clientY: number) => {
    if (!joystickBaseRef.current) return;
    const rect = joystickBaseRef.current.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const dx = clientX - centerX;
    const dy = clientY - centerY;

    const maxRadius = rect.width / 2 - 10;
    const distance = Math.hypot(dx, dy);

    let clampedX = dx;
    let clampedY = dy;

    if (distance > maxRadius) {
      clampedX = (dx / distance) * maxRadius;
      clampedY = (dy / distance) * maxRadius;
    }

    setJoystickOffset({ x: clampedX, y: clampedY });

    velocityRef.current = {
      vx: clampedX / maxRadius,
      vy: clampedY / maxRadius,
    };
  };

  // Toggle Draw Mode ON / OFF
  const handleToggleDraw = () => {
    if (isDrawingOn) {
      if (currentStrokeRef.current.length > 2) {
        handleLassoComplete(pageName);
      } else {
        currentStrokeRef.current = [];
        gestureState.current.isDrawing = false;
        redrawCanvas(pageName);
      }
      setIsDrawingOn(false);
    } else {
      setIsDrawingOn(true);
    }
  };

  // Complete / Finish Lasso Selection
  const handleFinishSelection = () => {
    if (currentStrokeRef.current.length > 0) {
      handleLassoComplete(pageName);
    }
    setIsDrawingOn(false);
  };

  // Calculate absolute position for the Dot and attached Blue '+' Handle
  const getPointerPixelStyle = (): React.CSSProperties => {
    if (!pageEl) {
      return { display: 'none' };
    }
    const rect = pageEl.getBoundingClientRect();
    const leftPx = rect.left + (pointerPos.x / 100) * rect.width;
    const topPx = rect.top + (pointerPos.y / 100) * rect.height;

    return {
      position: 'fixed',
      left: `${leftPx}px`,
      top: `${topPx}px`,
      transform: 'translate(-50%, -50%)',
      pointerEvents: 'none',
      zIndex: 2500,
    };
  };

  return (
    <>
      {/* 1. Small Black Dot and attached Blue '+' Joystick Handle (matching image) */}
      <div style={getPointerPixelStyle()} className="flex flex-col items-center justify-start pointer-events-none">
        {/* Small Black Dot at exact target coordinate */}
        <div className="relative flex items-center justify-center">
          <div className="w-2.5 h-2.5 rounded-full bg-black border border-white shadow-[0_0_8px_rgba(0,0,0,0.8)] z-10" />
          {isDrawingOn && (
            <div className="absolute w-6 h-6 rounded-full border border-emerald-400 bg-emerald-500/20 animate-ping" />
          )}
        </div>

        {/* Connecting Guide Line */}
        <div className="w-[1.5px] h-9 bg-gradient-to-b from-black/80 to-blue-600/80 my-0.5 opacity-70" />

        {/* Draggable Blue '+' Circle Handle directly below the dot */}
        <div
          onPointerDown={handleDirectPointerDown}
          onPointerMove={handleDirectPointerMove}
          onPointerUp={handleDirectPointerUp}
          onPointerCancel={handleDirectPointerUp}
          className={`w-12 h-12 rounded-full bg-blue-600 border-2 border-white shadow-[0_6px_20px_rgba(37,99,235,0.6)] flex items-center justify-center text-white cursor-grab active:cursor-grabbing pointer-events-auto active:scale-110 transition-transform ${
            isDraggingHandle ? 'ring-4 ring-blue-400/50 scale-105' : ''
          }`}
          title="Hold & Drag this '+' icon to move dot and draw lasso"
        >
          <Plus className="w-7 h-7 stroke-[3.5] text-white" />
        </div>
      </div>

      {/* 2. Floating Bottom Controls Toolbar */}
      <div className="fixed bottom-6 right-4 z-[2200] pointer-events-auto flex flex-col items-end gap-3 select-none">
        {/* Control Buttons */}
        <div className="flex items-center gap-2 bg-slate-900/90 backdrop-blur-md border border-white/20 p-2 rounded-full shadow-2xl">
          {/* Draw ON / OFF Toggle Button */}
          <button
            onClick={handleToggleDraw}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 active:scale-95 ${
              isDrawingOn
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/40 ring-1 ring-emerald-300'
                : 'bg-slate-800 text-slate-300 hover:text-white border border-white/10'
            }`}
            title={isDrawingOn ? "Draw ON (Click to turn OFF & Position pointer)" : "Draw OFF (Click to turn ON & start drawing)"}
          >
            {isDrawingOn ? (
              <>
                <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                <span>✏️ Draw ON</span>
              </>
            ) : (
              <>
                <Move className="w-3.5 h-3.5 text-blue-400" />
                <span>📍 Move Mode</span>
              </>
            )}
          </button>

          {/* Complete / Finish Selection */}
          <button
            onClick={handleFinishSelection}
            className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-full shadow-lg shadow-blue-600/30 flex items-center gap-1 transition-all active:scale-95"
            title="Complete current lasso loop and paste dialogue"
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            <span>Finish</span>
          </button>

          {/* Undo */}
          <button
            onClick={handleUndo}
            className="p-2 text-white/80 hover:text-white hover:bg-white/10 rounded-full transition-all active:scale-95"
            title="Undo last stroke"
          >
            <Undo2 className="w-4 h-4" />
          </button>

          {/* Exit Lasso */}
          <button
            onClick={onExitLasso}
            className="p-2 text-red-400 hover:text-red-300 hover:bg-red-950/40 rounded-full transition-all active:scale-95"
            title="Exit Lasso Mode"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Optional Secondary Joystick Base with Blue '+' Knob */}
        <div
          ref={joystickBaseRef}
          onPointerDown={handleJoystickPointerDown}
          onPointerMove={handleJoystickPointerMove}
          onPointerUp={handleJoystickPointerUp}
          onPointerCancel={handleJoystickPointerUp}
          className="w-24 h-24 rounded-full bg-slate-950/80 backdrop-blur-md border-2 border-white/20 shadow-[0_8px_32px_rgba(0,0,0,0.6)] flex items-center justify-center relative touch-none cursor-grab active:cursor-grabbing"
        >
          {/* Draggable Inner Knob matching the Blue '+' icon */}
          <div
            style={{
              transform: `translate(${joystickOffset.x}px, ${joystickOffset.y}px)`,
            }}
            className="w-11 h-11 rounded-full bg-blue-600 border-2 border-white shadow-xl flex items-center justify-center text-white transition-transform duration-75 active:scale-105"
          >
            <Plus className="w-6 h-6 stroke-[3.5] text-white" />
          </div>
        </div>
      </div>
    </>
  );
};
