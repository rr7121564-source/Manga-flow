import React, { useRef, useEffect } from 'react';
import { PlacedDialogue } from '../types';
import { ChevronsLeftRight, Maximize2, RefreshCw, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';

interface DraggableTextProps {
  textData: PlacedDialogue;
  pageName: string;
  pageWidth: number;
  pageHeight: number;
  isSelected: boolean;
  isGlobalDragging: boolean;
  isResizing: boolean;
  hideControls?: boolean;
  isGhost?: boolean;
  offsetY?: number;
  isDrawingMode?: boolean;
  onSelect: (id: string, pageName: string) => void;
  onUpdate: (pageName: string, id: string, updates: Partial<PlacedDialogue>) => void;
  onDoubleClick: (text: string) => void;
  onDragStart?: (e: React.PointerEvent, id: string, pageName: string) => void;
  onDragEnd?: () => void;
  onResizeStart?: () => void;
  onResizeEnd?: () => void;
  onRotateStart?: () => void;
  onRotateEnd?: () => void;
  onDelete?: (id: string, pageName: string) => void;
  presets?: import('../types').TextPreset[];
  onApplyPreset?: (presetId: string) => void;
}

export const DraggableText = React.memo<DraggableTextProps>(({
  textData,
  pageName,
  pageWidth,
  pageHeight,
  isSelected,
  isGlobalDragging,
  isResizing,
  hideControls = false,
  isGhost = false,
  offsetY = 0,
  isDrawingMode = false,
  onSelect,
  onUpdate,
  onDoubleClick,
  onDragStart,
  onDragEnd,
  onResizeStart,
  onResizeEnd,
  onRotateStart,
  onRotateEnd,
  onDelete,
  presets = [],
  onApplyPreset
}) => {
  const elementRef = useRef<HTMLDivElement>(null);
  const angleLabelRef = useRef<HTMLDivElement>(null);
  
  const stateRef = useRef({
    x: textData.x,
    y: textData.y,
    width: textData.width,
    scale: textData.scale || 1.0,
    fontSize: textData.fontSize,
    rotation: textData.rotation || 0,
    paddingX: textData.paddingX || 0,
    paddingY: textData.paddingY || 0
  });

  const interactionRef = useRef({
    type: 'idle' as 'idle' | 'resizing_width' | 'resizing_scale' | 'rotating',
    startX: 0,
    startY: 0,
    initialX: 0,
    initialY: 0,
    initialWidth: 0,
    initialScale: 0,
    initialRotation: 0,
    initialPaddingX: 0,
    initialPaddingY: 0,
    centerX: 0,
    centerY: 0
  });

  useEffect(() => {
    if (interactionRef.current.type === 'idle') {
        stateRef.current = {
            x: textData.x,
            y: textData.y,
            width: textData.width,
            scale: textData.scale || 1.0,
            fontSize: textData.fontSize,
            rotation: textData.rotation || 0,
            paddingX: textData.paddingX || 0,
            paddingY: textData.paddingY || 0
        };
        updateDOM();
    }
  }, [textData, offsetY]);

  const updateDOM = () => {
    const { x, y, width, scale, rotation, paddingX, paddingY } = stateRef.current;

    if (elementRef.current) {
        elementRef.current.style.left = `${x}%`;
        elementRef.current.style.top = `${y + offsetY}%`;
        elementRef.current.style.width = `${width}%`;
        elementRef.current.style.height = 'auto';
        elementRef.current.style.transform = `translate(-50%, -50%) scale(${scale}) rotate(${rotation}deg)`;
        
        elementRef.current.setAttribute('data-scale', scale.toString());
        elementRef.current.setAttribute('data-rotation', rotation.toString());
        
        const handles = elementRef.current.querySelectorAll('.control-handle');
        handles.forEach((h) => {
            (h as HTMLElement).style.transform = `scale(${1/scale})`;
        });

        if (angleLabelRef.current) {
             angleLabelRef.current.style.transform = `translate(-50%, -50px) scale(${1/scale}) rotate(${-rotation}deg)`;
        }

        const bgShape = elementRef.current.querySelector('.background-shape') as HTMLElement;
        if (bgShape) {
            const basePadding = pageWidth * 0.005;
            const paddingUnit = pageWidth * 0.001;
            const totalPadX = basePadding + (paddingX * paddingUnit);
            const totalPadY = basePadding + (paddingY * paddingUnit);
            
            bgShape.style.left = `-${totalPadX}px`;
            bgShape.style.right = `-${totalPadX}px`;
            bgShape.style.top = `-${totalPadY}px`;
            bgShape.style.bottom = `-${totalPadY}px`;
            
            if (bgShape.classList.contains('has-outline')) {
                bgShape.style.boxShadow = `0 0 0 ${2/scale}px #2563eb`; 
            } else {
                bgShape.style.boxShadow = 'none';
            }
        }
    }

    if (!isGhost && interactionRef.current.type !== 'idle') {
        const peers = document.querySelectorAll(`[data-text-id="${textData.id}"]`);
        peers.forEach((peer) => {
            if (peer === elementRef.current) return;
            const peerOffsetY = Number(peer.getAttribute('data-offset-y') || 0);
            const el = peer as HTMLElement;
            el.style.left = `${x}%`;
            el.style.top = `${y + peerOffsetY}%`;
            el.style.width = `${width}%`;
            el.style.transform = `translate(-50%, -50%) scale(${scale}) rotate(${rotation}deg)`;
        });
    }
  };

  const pixelFontSize = (textData.fontSize / 100) * pageWidth;
  const isRightEdge = stateRef.current.x > 80;

  const handlePointerDown = (e: React.PointerEvent) => {
    if (isGhost || isDrawingMode || e.button !== 0) return;
    
    e.preventDefault(); 
    onSelect(textData.id, pageName); 
    onDragStart?.(e, textData.id, pageName);
  };

  const handleResizeStart = (e: React.PointerEvent, type: 'resizing_width' | 'resizing_scale') => {
      e.stopPropagation();
      e.preventDefault();
      const target = e.target as HTMLElement;
      target.setPointerCapture(e.pointerId);
      
      interactionRef.current = {
          type,
          startX: e.clientX,
          startY: e.clientY,
          initialX: stateRef.current.x,
          initialY: stateRef.current.y,
          initialWidth: stateRef.current.width,
          initialScale: stateRef.current.scale,
          initialRotation: stateRef.current.rotation,
          initialPaddingX: stateRef.current.paddingX,
          initialPaddingY: stateRef.current.paddingY,
          centerX: 0, centerY: 0
      };
      onResizeStart?.();
  };

  const handleRotateStart = (e: React.PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const target = e.target as HTMLElement;
      target.setPointerCapture(e.pointerId);

      if (angleLabelRef.current) {
          angleLabelRef.current.style.opacity = '1';
          angleLabelRef.current.innerText = `${stateRef.current.rotation}°`;
      }

      const rect = elementRef.current?.getBoundingClientRect();
      const centerX = rect ? rect.left + rect.width / 2 : e.clientX;
      const centerY = rect ? rect.top + rect.height / 2 : e.clientY;

      interactionRef.current = {
          type: 'rotating',
          startX: e.clientX,
          startY: e.clientY,
          initialX: stateRef.current.x,
          initialY: stateRef.current.y,
          initialWidth: stateRef.current.width,
          initialScale: stateRef.current.scale,
          initialRotation: stateRef.current.rotation,
          initialPaddingX: stateRef.current.paddingX,
          initialPaddingY: stateRef.current.paddingY,
          centerX,
          centerY
      };
      onRotateStart?.();
  };

  const handlePointerMove = (e: React.PointerEvent) => {
      const type = interactionRef.current.type;
      if (type === 'idle') return;
      
      e.stopPropagation();
      e.preventDefault();

      const dx = e.clientX - interactionRef.current.startX;
      const dy = e.clientY - interactionRef.current.startY;

      if (type === 'resizing_width') {
          const dxPercent = (dx / pageWidth) * 100;
          const adjustedDelta = dxPercent / stateRef.current.scale;
          let effectiveDelta = isRightEdge ? -adjustedDelta : adjustedDelta;
          
          stateRef.current.width = Math.max(5, Math.min(90, interactionRef.current.initialWidth + effectiveDelta));
          updateDOM();
      } 
      else if (type === 'resizing_scale') {
          const sensitivity = 0.01;
          const scaleDelta = isRightEdge ? (-dx + dy) * sensitivity : (dx + dy) * sensitivity;
          stateRef.current.scale = Math.max(0.5, Math.min(5.0, interactionRef.current.initialScale + scaleDelta));
          updateDOM();
      }
      else if (type === 'rotating') {
          const { centerX, centerY, initialRotation } = interactionRef.current;
          const startAngle = Math.atan2(interactionRef.current.startY - centerY, interactionRef.current.startX - centerX);
          const currentAngle = Math.atan2(e.clientY - centerY, e.clientX - centerX);
          const angleDelta = (currentAngle - startAngle) * (180 / Math.PI);
          let rawRotation = Math.round(initialRotation + angleDelta);
          const snapThreshold = 5; 
          const nearest90 = Math.round(rawRotation / 90) * 90;
          if (Math.abs(rawRotation - nearest90) < snapThreshold) {
              rawRotation = nearest90;
          }
          stateRef.current.rotation = rawRotation;
          if (angleLabelRef.current) {
              angleLabelRef.current.innerText = `${rawRotation % 360}°`;
          }
          updateDOM();
      }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
      const type = interactionRef.current.type;
      if (type === 'idle') return;
      
      e.stopPropagation();
      const target = e.target as HTMLElement;
      if (target.hasPointerCapture(e.pointerId)) {
          target.releasePointerCapture(e.pointerId);
      }

      if (type === 'rotating' && angleLabelRef.current) {
          angleLabelRef.current.style.opacity = '0';
      }

      if (type === 'resizing_width') {
          onUpdate(pageName, textData.id, { width: stateRef.current.width });
          onResizeEnd?.();
      } else if (type === 'resizing_scale') {
          onUpdate(pageName, textData.id, { scale: stateRef.current.scale });
          onResizeEnd?.();
      } else if (type === 'rotating') {
          onUpdate(pageName, textData.id, { rotation: stateRef.current.rotation });
          onRotateEnd?.();
      }

      interactionRef.current.type = 'idle';
  };

  const showControls = isSelected && !isGlobalDragging && !hideControls && !isDrawingMode;
  
  const basePadding = pageWidth * 0.005;
  const paddingUnit = pageWidth * 0.001;
  const totalPadX = basePadding + ((textData.paddingX || 0) * paddingUnit);
  const totalPadY = basePadding + ((textData.paddingY || 0) * paddingUnit);
  const strokeWidthPx = (textData.strokeWidth || 0) * (pageWidth * 0.0015);
  
  const isTransparent = textData.backgroundColor === 'transparent';
  const bgColor = isTransparent ? 'transparent' : (textData.backgroundColor === 'black' ? '#000000' : '#FFFFFF');
  const strokeColor = textData.backgroundColor === 'black' ? '#FFFFFF' : '#000000';
  
  // If transparent, force black text unless manually set otherwise (usually transparent needs dark text to read)
  // But logic handles user preference if they toggle. 
  // Standard logic: if bg is black, text is white. Else text is black.
  const textColor = textData.backgroundColor === 'black' ? '#FFFFFF' : '#000000';
  
  const lhMap = textData.lineHeight || 0;
  const cssLineHeight = 1.2 + (lhMap * 0.1);

  const invScale = 1 / (stateRef.current.scale || 1);
  const handleStyle = { transform: `scale(${invScale})` };
  const outlineWidth = 2 * invScale;

  return (
    <div
      ref={elementRef}
      data-text-id={textData.id}
      data-offset-y={offsetY}
      data-page-name={pageName}
      data-rotation={stateRef.current.rotation}
      data-scale={stateRef.current.scale}
      className={`draggable-text absolute z-10 select-none flex items-center justify-center ${(isGhost || isDrawingMode) ? 'pointer-events-none' : ''}`}
      style={{
        left: `${stateRef.current.x}%`,
        top: `${stateRef.current.y + offsetY}%`,
        width: `${stateRef.current.width}%`,
        height: `${stateRef.current.height}%`,
        minHeight: '1em', // Ensure there's some height
        transform: `translate(-50%, -50%) scale(${stateRef.current.scale}) rotate(${stateRef.current.rotation}deg)`,
        transformOrigin: 'center center',
        cursor: interactionRef.current.type === 'idle' ? 'move' : 'none',
        touchAction: 'none',
        willChange: interactionRef.current.type !== 'idle' ? 'left, top, transform' : 'auto',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={(e) => { if (!isGhost && !isDrawingMode) { e.stopPropagation(); onDoubleClick(); } }}
    >
        {/* BACKGROUND SHAPE */}
        <div 
            className={`background-shape ${showControls ? 'has-outline' : ''}`}
            style={{
                position: 'absolute',
                top: `-${totalPadY}px`,
                bottom: `-${totalPadY}px`,
                left: `-${totalPadX}px`,
                right: `-${totalPadX}px`,
                backgroundColor: bgColor,
                border: strokeWidthPx > 0 ? `${strokeWidthPx}px solid ${strokeColor}` : 'none',
                borderRadius: textData.shape === 'ellipse' ? '50%' : '4px',
                zIndex: 0,
                boxShadow: showControls ? `0 0 0 ${outlineWidth}px #2563eb` : 'none',
            }}
        >
             {showControls && (
                <>
                    <div 
                        className={`control-handle absolute ${isRightEdge ? 'left-[-36px]' : 'right-[-36px]'} top-1/2 -translate-y-1/2 w-7 h-7 bg-blue-600 rounded-full flex items-center justify-center shadow-lg cursor-ew-resize z-50 text-white border border-white hover:bg-blue-500 hover:scale-110 transition-transform`}
                        style={handleStyle}
                        onPointerDown={(e) => handleResizeStart(e, 'resizing_width')}
                    >
                        <ChevronsLeftRight size={14} />
                    </div>

                    <div 
                        className={`control-handle absolute ${isRightEdge ? 'left-[-32px] cursor-sw-resize' : 'right-[-32px] cursor-nwse-resize'} bottom-[-32px] w-7 h-7 bg-purple-600 rounded-full flex items-center justify-center shadow-lg z-50 text-white border border-white hover:bg-purple-500 hover:scale-110 transition-transform`}
                        style={handleStyle}
                        onPointerDown={(e) => handleResizeStart(e, 'resizing_scale')}
                    >
                        <Maximize2 size={14} />
                    </div>

                    <div 
                        className="control-handle absolute left-1/2 -translate-x-1/2 top-[-36px] w-7 h-7 bg-green-600 rounded-full flex items-center justify-center shadow-lg cursor-grab active:cursor-grabbing z-50 text-white border border-white hover:bg-green-500 hover:scale-110 transition-transform"
                        style={handleStyle}
                        onPointerDown={handleRotateStart}
                    >
                        <RefreshCw size={14} />
                    </div>
                </>
            )}
        </div>

        <div 
            ref={angleLabelRef}
            className="absolute left-1/2 top-1/2 z-[60] bg-black/80 text-white text-xs font-bold px-2 py-1 rounded pointer-events-none opacity-0 transition-opacity"
            style={{ 
                whiteSpace: 'nowrap',
                transform: `translate(-50%, -50px) scale(${invScale})` 
            }}
        >
            0°
        </div>

        {/* TEXT CONTENT */}
        <div 
            style={{
                position: 'relative',
                zIndex: 1,
                width: '100%',
                fontFamily: textData.fontFamily ? `"${textData.fontFamily}"` : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
                fontSize: `${Math.max(1, pixelFontSize)}px`, 
                lineHeight: cssLineHeight,
                whiteSpace: 'pre-wrap', 
                overflowWrap: 'break-word',
                wordBreak: 'break-word',
                textAlign: textData.textAlign || 'center',
                color: textColor,
                fontStyle: textData.fontStyle || 'normal',
                fontWeight: textData.fontWeight || 'normal',
                textShadow: isTransparent ? '0px 0px 4px rgba(255,255,255,0.8)' : 'none' // Add shadow for legibility if transparent
            }}
        >
            <div style={{ pointerEvents: 'none' }}>
                {textData.text}
            </div>
        </div>
    </div>
  );
});

DraggableText.displayName = 'DraggableText';