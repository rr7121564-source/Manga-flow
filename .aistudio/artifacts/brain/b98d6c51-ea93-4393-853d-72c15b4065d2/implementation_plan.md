# High-Resolution Canvas Performance & Dual-Layer Lasso Optimization

Eliminates lag, frame drops, and stutter during Lasso and Brush editing on high-resolution manga pages (2K, 3K, 4K+) by decoupling static committed drawings from active transient drawing strokes using a dual-layer GPU canvas architecture with dirty-rectangle clearing and zero quality degradation.

## User Review & Critical Decisions

> [!IMPORTANT]
> The following architectural decisions were confirmed based on your preferences:
> - **Zero Quality Loss**: Both base and preview canvases maintain 100% native image resolution (`naturalWidth` × `naturalHeight`), with zero downsampling or pixelation.
> - **Dual-Layer Canvas Architecture**: Historical completed strokes remain cached on a dedicated static base canvas, while active in-progress lasso gestures render independently on a high-speed transparent overlay canvas.
> - **Ultra-Smooth 60fps Fill Preview**: Real-time filled lasso preview with crisp indigo boundary accent and requestAnimationFrame throttling to eliminate GPU fill-rate bottlenecks.

---

## 1. Overview & Core Concept

When editing high-resolution manga and comic pages (e.g. 2400×3500 up to 4000×6000 pixels), a single canvas frame buffer consumes 30MB to 70MB of GPU memory per page. Previously, every touch move event (up to 120 times/second) cleared the entire multi-megapixel canvas and sequentially re-rasterized all historical drawings plus the active lasso path. This saturated GPU fill rates on mobile devices and laptops, creating noticeable input lag and delayed cursor following.

This solution introduces a **Dual-Layer Hardware-Accelerated Canvas Pipeline**:
1. **Base Drawing Canvas (Committed Layer)**: Stores all finished drawing strokes, lasso cleans, and eraser cuts. It renders only when strokes are added, modified, undone, or redone.
2. **Active Overlay Canvas (Transient Interaction Layer)**: Transparent layer rendered directly above the base canvas. It handles exclusively the in-progress gesture (lasso polygon or brush line), clearing only its active bounding box and redrawing current points at 60fps without touching static background drawings.

---

## 2. User Experience & Visual Design

- **Real-Time Responsiveness**: When drawing a lasso loop on a 4K page, the selection path and smooth fill follow the finger with zero perceivable delay or jitter.
- **Visual Feedback**: The active lasso preview retains its distinct filled region in the sampled clean color with a high-contrast guide stroke (`#6366f1` / `#4f46e5`), giving instant visual confidence of the cleaned dialogue area.
- **Zero Flickering**: Separating the layers prevents visual flickering or blinking of existing placed shapes and cleanouts while dragging.
- **Instant Commit**: Upon lifting the finger (`pointerup`), the finished lasso clean seamlessly transfers to the base canvas, and the overlay canvas instantly clears for the next action.

---

## 3. Key Product Decisions & Trade-Offs

### Decision 1: Dual-Layer Canvas vs. Canvas Downscaling
- **Chosen Approach**: Dual-Layer Canvas at full native resolution.
- **Why**: Manga redrawers and typesetters require pixel-perfect alignment and crisp text placement. Downscaling degrades visual clarity and introduces interpolation blur on high-DPI displays.
- **Trade-Off Handled**: Instead of reducing canvas resolution, we eliminate the re-rendering of historical strokes during active interaction, achieving 60fps performance without losing a single pixel of quality.

### Decision 2: Dirty-Rect Bounding Box Clearing vs. Full Canvas Clear
- **Chosen Approach**: Track the bounding box (`minX, minY, maxX, maxY`) of the active stroke plus padding, and clear only that rectangular region on the overlay canvas each frame.
- **Why**: Clearing a 300×300 bounding box requires clearing ~90,000 pixels, compared to clearing 15,000,000 pixels on a 3000×5000 image. This represents a **160× reduction in GPU pixel fill overhead per frame**.

---

## 4. Technical Architecture & Data Strategy

### System Component Diagram

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Page Container (Viewport)                       │
│                                                                        │
│   ┌────────────────────────────────────────────────────────────────┐   │
│   │ Image Element (Base Manga Artwork, e.g. 3000 x 4500 px)        │   │
│   └────────────────────────────────────────────────────────────────┘   │
│                                   │                                    │
│   ┌────────────────────────────────────────────────────────────────┐   │
│   │ Layer 1: Base Canvas (z-index: 5, pointer-events: none)         │   │
│   │ - Caches all committed PenStrokes, Lasso fills, and erasers    │   │
│   │ - Re-renders ONLY on stroke commit, undo/redo, or page switch  │   │
│   └────────────────────────────────────────────────────────────────┘   │
│                                   │                                    │
│   ┌────────────────────────────────────────────────────────────────┐   │
│   │ Layer 2: Active Overlay Canvas (z-index: 6, pointer-events:    │   │
│   │          none)                                                 │   │
│   │ - Draws ONLY the in-progress gesture (Lasso / Brush)           │   │
│   │ - Bounding-box clearing at 60fps RAF                           │   │
│   │ - Transferred to Base Canvas on pointerUp                      │   │
│   └────────────────────────────────────────────────────────────────┘   │
│                                   │                                    │
│   ┌────────────────────────────────────────────────────────────────┐   │
│   │ Layer 3: Draggable Text Elements & Preset Controls             │   │
│   └────────────────────────────────────────────────────────────────┘   │
└────────────────────────────────────────────────────────────────────────┘
```

### Key Implementation Steps

1. **Overlay Canvas Registration**:
   - Add `activeCanvasRefs` mapping (`pageName -> HTMLCanvasElement`) alongside existing `canvasRefs`.
   - Mount `<canvas ref={el => setActiveCanvasRef(pageName, el)} ... />` directly over the base drawing canvas inside the page image wrapper.
   - Match exact `canvas.width` and `canvas.height` on image load.

2. **Decoupled Render Handlers**:
   - `renderBaseCanvas(pageName)`: Renders all strokes in `drawingsRef.current[pageName]`. Called on mount, stroke completion, undo, redo, and script paste.
   - `renderActiveOverlay(pageName)`: Clears the previous bounding box on the overlay canvas and renders the in-progress `currentStrokeRef.current` points using smooth quadratic Bézier curves and fill.

3. **Dirty-Rectangle Memory Optimization**:
   - Maintain `overlayDirtyRectRef` (`x, y, width, height`) to clear only the modified region on every touch movement rather than clearing the full canvas bitmap.

4. **Pointer Up Transfer**:
   - On `pointerup`, the completed stroke is added to `drawings` state, rendered onto the base canvas, and the overlay canvas is cleared in a single tick.
