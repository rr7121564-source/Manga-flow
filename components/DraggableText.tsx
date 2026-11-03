import React, { useRef, useEffect, useState } from 'react';
import { PlacedDialogue, ScriptLine } from '../types';
import { scrambleDialogueText, getMaskedText } from '../utils';
import { ChevronsLeftRight, Maximize2, RefreshCw, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';

const createOutlineShadow = (width: number, color: string) => {
    if (width <= 0) return 'none';
    const steps = Math.max(8, Math.min(32, Math.ceil(width) * 3));
    let shadows = [];
    shadows.push(`0px 0px ${width * 0.8}px ${color}`);
    for (let i = 0; i < steps; i++) {
        const angle = (i * 2 * Math.PI) / steps;
        const x = (Math.cos(angle) * width).toFixed(2);
        const y = (Math.sin(angle) * width).toFixed(2);
        shadows.push(`${x}px ${y}px 0px ${color}`);
    }
    return shadows.join(', ');
};

interface DraggableTextProps {
  textData: PlacedDialogue;
  pageName: string;
  pageWidth: number;
  pageHeight: number;
  imageUrl?: string | null;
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
  activePresetId?: string | null;
  onApplyPreset?: (presetId: string) => void;
  onEditPreset?: (presetId: string) => void;
  onNewPreset?: () => void;
  scale?: number;
  isScrambleModeOn?: boolean;
  scriptLines?: ScriptLine[];
}

export const getSvgPathForShape = (shape: string): string => {
  switch (shape) {
    case 'cloud':
      return "M 25 15 A 12 12 0 0 1 45 12 A 15 15 0 0 1 70 12 A 12 12 0 0 1 85 20 A 12 12 0 0 1 92 40 A 12 12 0 0 1 90 65 A 12 12 0 0 1 75 85 A 18 18 0 0 1 45 88 A 15 15 0 0 1 20 82 A 12 12 0 0 1 8 60 A 12 12 0 0 1 10 35 A 12 12 0 0 1 25 15 Z";
    case 'spiky':
      return "M 50 2 L 53 20 L 68 10 L 65 28 L 85 20 L 76 38 L 98 35 L 83 48 L 98 62 L 80 62 L 90 80 L 72 72 L 77 92 L 60 80 L 58 98 L 48 80 L 38 95 L 38 78 L 20 88 L 26 70 L 2 72 L 18 58 L 2 45 L 20 42 L 8 25 L 28 30 L 22 10 L 38 22 L 42 2 L 50 15 Z";
    case 'burst':
      return "M 50 10 L 53 30 L 75 12 L 68 36 L 92 25 L 78 45 L 98 48 L 80 54 L 95 68 L 74 65 L 85 85 L 67 74 L 72 95 L 56 80 L 50 98 L 44 80 L 28 95 L 33 74 L 15 85 L 26 65 L 5 68 L 20 54 L 2 48 L 22 45 L 8 25 L 32 36 L 25 12 L 47 30 Z";
    case 'speech-left':
      return "M 50 10 C 75 10, 92 25, 92 45 C 92 65, 75 80, 50 80 C 42 80, 35 78, 28 75 L 12 88 L 18 70 C 10 65, 8 55, 8 45 C 8 25, 25 10, 50 10 Z";
    case 'speech-right':
      return "M 50 10 C 75 10, 92 25, 92 45 C 92 55, 90 65, 82 70 L 88 88 L 72 75 C 65 78, 58 80, 50 80 C 25 80, 8 65, 8 45 C 8 25, 25 10, 50 10 Z";
    case 'electric':
      return "M 10 10 L 20 12 L 30 8 L 40 12 L 50 8 L 60 12 L 70 8 L 80 12 L 90 10 L 88 20 L 92 35 L 88 50 L 92 65 L 88 80 L 90 90 L 80 88 L 70 92 L 60 88 L 50 92 L 40 88 L 30 92 L 20 88 L 10 90 L 12 80 L 8 65 L 12 50 L 8 35 L 12 20 Z";
    default:
      return "";
  }
};

export const DraggableText = React.memo<DraggableTextProps>(({
  textData,
  pageName,
  pageWidth,
  pageHeight,
  imageUrl,
  isSelected,
  isGlobalDragging,
  isResizing,
  hideControls = false,
  isGhost = false,
  offsetY = 0,
  isDrawingMode = false,
  scale = 1,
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
  activePresetId = null,
  onApplyPreset,
  onEditPreset,
  onNewPreset,
  isScrambleModeOn = false,
  scriptLines = []
}) => {
  const elementRef = useRef<HTMLDivElement>(null);
  const angleLabelRef = useRef<HTMLDivElement>(null);
  const [isPresetMenuOpen, setIsPresetMenuOpen] = useState(false);
  const [autoResolvedBg, setAutoResolvedBg] = useState<{bg: string, isDark: boolean}>({bg: 'white', isDark: false});
  
  useEffect(() => {
    if (textData.backgroundColor === 'auto' && imageUrl && !isGlobalDragging) {
       const img = new Image();
       img.crossOrigin = "Anonymous";
       img.src = imageUrl;
       img.onload = () => {
           const canvas = document.createElement('canvas');
           const ctx = canvas.getContext('2d');
           if (!ctx) return;
           
           // Sample the area roughly matching the text box center
           const sampleSize = 20; // 20x20 pixels
           canvas.width = sampleSize;
           canvas.height = sampleSize;
           
           const centerX = (textData.x / 100) * img.naturalWidth;
           const centerY = (textData.y / 100) * img.naturalHeight;
           
           ctx.drawImage(img, centerX - sampleSize/2, centerY - sampleSize/2, sampleSize, sampleSize, 0, 0, sampleSize, sampleSize);
           const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
           
           let r = 0, g = 0, b = 0, count = 0;
           for (let i = 0; i < data.length; i += 4) {
               r += data[i]; g += data[i+1]; b += data[i+2];
               count++;
           }
           
           if (count > 0) {
               r = Math.round(r / count); g = Math.round(g / count); b = Math.round(b / count);
               const brightness = (r * 299 + g * 587 + b * 114) / 1000;
               setAutoResolvedBg({ bg: `rgb(${r},${g},${b})`, isDark: brightness < 128 });
           }
       };
    }
  }, [textData.backgroundColor, imageUrl]);
  
  const presetLongPressTimer = useRef<NodeJS.Timeout | null>(null);
  const presetLongPressHandled = useRef(false);

  const handlePresetDown = (e: React.PointerEvent, presetId: string) => {
    e.stopPropagation();
    presetLongPressHandled.current = false;
    presetLongPressTimer.current = setTimeout(() => {
        presetLongPressHandled.current = true;
        if (onEditPreset) onEditPreset(presetId);
        setIsPresetMenuOpen(false);
    }, 500);
  };

  const handlePresetUp = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (presetLongPressTimer.current) {
        clearTimeout(presetLongPressTimer.current);
        presetLongPressTimer.current = null;
    }
  };

  const handlePresetClick = (e: React.MouseEvent, presetId: string) => {
    e.stopPropagation();
    e.preventDefault();
    if (!presetLongPressHandled.current) {
        if (onApplyPreset) onApplyPreset(presetId);
        setIsPresetMenuOpen(false);
    }
  };
  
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
    const { x, y, width, scale: textScale, rotation, paddingX, paddingY } = stateRef.current;
    const rScale = (scale && scale > 0) ? scale : 1;
    const totalEffectiveScale = Math.max(0.01, (textScale || 1) * rScale);
    const invScale = 1 / totalEffectiveScale;

    if (elementRef.current) {
        elementRef.current.style.left = `${x}%`;
        elementRef.current.style.top = `${y + offsetY}%`;
        elementRef.current.style.width = textData.text ? 'fit-content' : `${width}%`;
        elementRef.current.style.maxWidth = `${width}%`;
        elementRef.current.style.height = 'auto';
        const skewX = textData.skewX || 0;
        const skewY = textData.skewY || 0;
        elementRef.current.style.transform = `translate(-50%, -50%) scale(${textScale}) rotate(${rotation}deg) skew(${skewX}deg, ${skewY}deg)`;
        
        elementRef.current.setAttribute('data-scale', textScale.toString());
        elementRef.current.setAttribute('data-rotation', rotation.toString());
        
        const handles = elementRef.current.querySelectorAll('.control-handle');
        handles.forEach((h) => {
            (h as HTMLElement).style.transform = `scale(${invScale})`;
        });

        if (angleLabelRef.current) {
             angleLabelRef.current.style.transform = `translate(-50%, -50px) scale(${invScale}) rotate(${-rotation}deg)`;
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
                bgShape.style.boxShadow = `0 0 0 ${2 * invScale}px #2563eb`; 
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
            el.style.width = textData.text ? 'fit-content' : `${width}%`;
            el.style.maxWidth = `${width}%`;
            el.style.height = 'auto';
            el.style.transform = `translate(-50%, -50%) scale(${textScale}) rotate(${rotation}deg)`;
            el.setAttribute('data-scale', textScale.toString());
            el.setAttribute('data-rotation', rotation.toString());

            const peerBgShape = el.querySelector('.background-shape') as HTMLElement;
            if (peerBgShape) {
                const peerPageWidth = el.parentElement?.clientWidth || pageWidth;
                const basePadding = peerPageWidth * 0.005;
                const paddingUnit = peerPageWidth * 0.001;
                const totalPadX = basePadding + (paddingX * paddingUnit);
                const totalPadY = basePadding + (paddingY * paddingUnit);
                
                peerBgShape.style.left = `-${totalPadX}px`;
                peerBgShape.style.right = `-${totalPadX}px`;
                peerBgShape.style.top = `-${totalPadY}px`;
                peerBgShape.style.bottom = `-${totalPadY}px`;

                if (peerBgShape.classList.contains('has-outline')) {
                    peerBgShape.style.boxShadow = `0 0 0 ${2 * invScale}px #2563eb`; 
                } else {
                    peerBgShape.style.boxShadow = 'none';
                }
            }

            const peerHandles = el.querySelectorAll('.control-handle');
            peerHandles.forEach((h) => {
                (h as HTMLElement).style.transform = `scale(${invScale})`;
            });
        });
    }
  };

  const pixelFontSize = (textData.fontSize / 100) * pageWidth;
  const isRightEdge = stateRef.current.x > 80;

  const handlePointerDown = (e: React.PointerEvent) => {
    if (isDrawingMode || e.button !== 0 || !e.isPrimary) return;
    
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
          
          const targetWidth = Math.max(5, Math.min(95, interactionRef.current.initialWidth + adjustedDelta));
          let currentX = stateRef.current.x;
          if (currentX + targetWidth / 2 > 100) {
              currentX = Math.max(targetWidth / 2, 100 - targetWidth / 2);
          } else if (currentX - targetWidth / 2 < 0) {
              currentX = targetWidth / 2;
          }
          stateRef.current.width = targetWidth;
          stateRef.current.x = currentX;
          updateDOM();
      } 
      else if (type === 'resizing_scale') {
          const sensitivity = 0.01;
          const scaleDelta = (dx + dy) * sensitivity;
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
          onUpdate(pageName, textData.id, { width: stateRef.current.width, x: stateRef.current.x });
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
  
  const isAuto = textData.backgroundColor === 'auto';
  const resolvedBgMode = isAuto ? autoResolvedBg.bg : textData.backgroundColor;
  const isTransparent = resolvedBgMode === 'transparent';
  const isCustomHex = typeof resolvedBgMode === 'string' && (resolvedBgMode.startsWith('#') || resolvedBgMode.startsWith('rgb'));
  
  const bgColor = isAuto ? autoResolvedBg.bg : (isTransparent ? 'transparent' : (isCustomHex ? resolvedBgMode : (resolvedBgMode === 'black' ? '#000000' : '#FFFFFF')));
  
  const isDarkBg = (() => {
      if (isAuto) return autoResolvedBg.isDark;
      if (resolvedBgMode === 'black') return true;
      if (isCustomHex && resolvedBgMode.startsWith('#')) {
          const hex = resolvedBgMode.replace('#', '');
          const r = parseInt(hex.substring(0, 2), 16) || 0;
          const g = parseInt(hex.substring(2, 4), 16) || 0;
          const b = parseInt(hex.substring(4, 6), 16) || 0;
          const brightness = (r * 299 + g * 587 + b * 114) / 1000;
          return brightness < 128;
      }
      return false;
  })();
  
  let strokeColor = isDarkBg ? '#FFFFFF' : '#000000';
  let textColor = isDarkBg ? '#FFFFFF' : '#000000';

  if (textData.textColor && textData.textColor !== 'auto') {
      if (textData.textColor === 'black') {
          textColor = '#000000';
          strokeColor = '#FFFFFF';
      } else if (textData.textColor === 'white') {
          textColor = '#FFFFFF';
          strokeColor = '#000000';
      } else if (textData.textColor === 'red') {
          textColor = '#FF0000';
          strokeColor = '#FFFFFF';
      } else {
          textColor = textData.textColor;
          strokeColor = textColor === '#FFFFFF' ? '#000000' : '#FFFFFF';
      }
  }
  
  const lhMap = textData.lineHeight || 0;
  const cssLineHeight = 1.2 + (lhMap * 0.1);

  const rScale = (scale && scale > 0) ? scale : 1;
  const totalEffectiveScale = Math.max(0.01, (stateRef.current.scale || 1) * rScale);
  const invScale = 1 / totalEffectiveScale;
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
      className={`draggable-text absolute ${isSelected ? 'z-30' : 'z-10'} select-none flex items-center justify-center ${isDrawingMode ? 'pointer-events-none' : ''}`}
      style={{
        left: `${stateRef.current.x}%`,
        top: `${stateRef.current.y + offsetY}%`,
        width: textData.text ? 'fit-content' : `${stateRef.current.width}%`,
        height: textData.text === "" && textData.height ? `${textData.height}%` : 'auto',
        minWidth: '0px',
        maxWidth: `${stateRef.current.width}%`,
        minHeight: '1em', // Ensure there's some height
        transform: `translate(-50%, -50%) scale(${stateRef.current.scale}) rotate(${stateRef.current.rotation}deg)`,
        transformOrigin: 'center center',
        cursor: interactionRef.current.type === 'idle' ? 'move' : 'none',
        touchAction: 'none',
        overflow: 'visible',
        willChange: interactionRef.current.type !== 'idle' ? 'left, top, transform' : 'auto',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={(e) => { if (!isGhost && !isDrawingMode) { e.stopPropagation(); onDoubleClick(textData.text); } }}
    >
        {/* BACKGROUND SHAPE */}
        {(() => {
            const isCustomSvgShape = ['cloud', 'spiky', 'burst', 'speech-left', 'speech-right', 'electric'].includes(textData.shape || '');
            return (
                <div 
                    className={`background-shape ${showControls ? 'has-outline' : ''}`}
                    style={{
                        position: 'absolute',
                        top: `-${totalPadY}px`,
                        bottom: `-${totalPadY}px`,
                        left: `-${totalPadX}px`,
                        right: `-${totalPadX}px`,
                        backgroundColor: isCustomSvgShape ? 'transparent' : bgColor,
                        border: (textData.isBubbleShape || textData.serialNumber !== undefined)
                          ? '1.5px solid #6366f1'
                          : (!isCustomSvgShape && strokeWidthPx > 0 && !isTransparent ? `${strokeWidthPx}px solid ${strokeColor}` : 'none'),
                        borderRadius: textData.shape === 'ellipse' ? '50%' : (textData.shape === 'rounded' ? '16px' : '4px'),
                        zIndex: 0,
                        boxShadow: showControls ? `0 0 0 ${outlineWidth}px #2563eb` : 'none',
                        overflow: 'visible',
                    }}
                >
                     {isCustomSvgShape && (
                         <svg 
                             viewBox="0 0 100 100" 
                             preserveAspectRatio="none" 
                             className="absolute inset-0 w-full h-full pointer-events-none"
                             style={{ overflow: 'visible' }}
                         >
                             <path 
                                 d={getSvgPathForShape(textData.shape || '')} 
                                 fill={bgColor} 
                                 stroke={strokeWidthPx > 0 && !isTransparent ? strokeColor : 'none'} 
                                 strokeWidth={strokeWidthPx} 
                                 vectorEffect="non-scaling-stroke"
                                 strokeLinejoin="miter"
                             />
                         </svg>
                     )}
                     {showControls && (
                <>
                    <div 
                        className="control-handle absolute right-[-36px] top-1/2 -translate-y-1/2 w-7 h-7 bg-blue-600 rounded-full flex items-center justify-center shadow-lg cursor-ew-resize z-50 text-white border border-white hover:bg-blue-500 hover:scale-110 transition-transform"
                        style={handleStyle}
                        onPointerDown={(e) => handleResizeStart(e, 'resizing_width')}
                    >
                        <ChevronsLeftRight size={14} />
                    </div>

                    <div 
                        className="control-handle absolute right-[-32px] bottom-[-32px] w-7 h-7 bg-purple-600 rounded-full flex items-center justify-center shadow-lg z-50 text-white border border-white hover:bg-purple-500 hover:scale-110 transition-transform cursor-nwse-resize"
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
        </div>); })()}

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
                minWidth: 0,
                maxWidth: '100%',
                fontFamily: textData.fontFamily ? `"${textData.fontFamily}"` : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
                fontSize: `${Math.max(1, pixelFontSize)}px`, 
                lineHeight: cssLineHeight,
                whiteSpace: 'pre-wrap', 
                overflowWrap: 'break-word',
                wordBreak: 'normal',
                textAlign: textData.textAlign || 'center',
                fontStyle: textData.fontStyle || 'normal',
                fontWeight: textData.fontWeight || 'normal',
            }}
        >
            <div style={{ 
                pointerEvents: 'none',
                color: textColor,
                width: '100%',
                minWidth: 0,
                overflowWrap: 'break-word',
                wordBreak: 'normal',
                whiteSpace: 'pre-wrap',
                textShadow: (isTransparent && strokeWidthPx > 0) ? createOutlineShadow(strokeWidthPx, strokeColor) : 'none'
            }}>
                {isScrambleModeOn ? scrambleDialogueText(textData.text) : textData.text}
            </div>

            {/* Serial Number Badge in Center */}
            {textData.serialNumber !== undefined && (
                <div 
                    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center justify-center font-extrabold font-mono text-white bg-indigo-600/90 border border-indigo-300 rounded-full shadow-lg pointer-events-none select-none"
                    style={{
                        padding: '2px 8px',
                        fontSize: '11px',
                        lineHeight: '1.2',
                        boxShadow: '0 2px 8px rgba(99, 102, 241, 0.6)'
                    }}
                >
                    #{textData.serialNumber}
                </div>
            )}
        </div>
    </div>
  );
});

DraggableText.displayName = 'DraggableText';