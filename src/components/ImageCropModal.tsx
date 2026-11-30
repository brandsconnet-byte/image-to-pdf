import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, Crop, Check, RefreshCw, Move } from 'lucide-react';
import { ImageItem } from '../types';

interface ImageCropModalProps {
  item: ImageItem | null;
  isOpen: boolean;
  onClose: () => void;
  onSaveCrop: (itemId: string, croppedSrc: string, newWidth: number, newHeight: number, newSize: number) => void;
}

type AspectRatioOption = 'free' | '1:1' | '4:3' | '16:9' | '3:4' | 'a4';
type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

interface CropBox {
  x: number;      // 0 to 1 (percentage of image width)
  y: number;      // 0 to 1 (percentage of image height)
  width: number;  // 0 to 1
  height: number; // 0 to 1
}

const MAX_OUTPUT_EDGE = 2400;

export const ImageCropModal: React.FC<ImageCropModalProps> = ({
  item,
  isOpen,
  onClose,
  onSaveCrop,
}) => {
  if (!isOpen || !item) return null;

  const imgRef = useRef<HTMLImageElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [crop, setCrop] = useState<CropBox>({ x: 0, y: 0, width: 1, height: 1 });
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>('free');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  const dragRef = useRef<{ mode: DragMode; startX: number; startY: number; initialCrop: CropBox } | null>(null);
  const pendingCropRef = useRef<CropBox | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    setCrop({ x: 0, y: 0, width: 1, height: 1 });
    setAspectRatio('free');
  }, [item?.id, isOpen]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleApplyAspectRatio = useCallback((ratioKey: AspectRatioOption) => {
    setAspectRatio(ratioKey);
    if (ratioKey === 'free') return;

    let targetRatio = 1; // width / height
    if (ratioKey === '1:1') targetRatio = 1;
    else if (ratioKey === '4:3') targetRatio = 4 / 3;
    else if (ratioKey === '16:9') targetRatio = 16 / 9;
    else if (ratioKey === '3:4') targetRatio = 3 / 4;
    else if (ratioKey === 'a4') targetRatio = 1 / 1.4142;

    const imgW = item.width || 800;
    const imgH = item.height || 600;

    let w = 0.9;
    let h = (w * imgW) / (targetRatio * imgH);

    if (h > 0.9) {
      h = 0.9;
      w = (h * targetRatio * imgH) / imgW;
    }

    const x = Math.max(0, (1 - w) / 2);
    const y = Math.max(0, (1 - h) / 2);

    setCrop({ x, y, width: Math.min(1, w), height: Math.min(1, h) });
  }, [item]);

  const resetCropBox = () => {
    setCrop({ x: 0, y: 0, width: 1, height: 1 });
    setAspectRatio('free');
  };

  // Coalesce drag updates into one paint per frame. Without this every pointermove
  // re-renders the whole modal and mobile browsers drop the gesture mid-drag.
  const scheduleCrop = useCallback((next: CropBox) => {
    pendingCropRef.current = next;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      if (pendingCropRef.current) setCrop(pendingCropRef.current);
    });
  }, []);

  const handlePointerMove = useCallback((e: PointerEvent) => {
    const drag = dragRef.current;
    const img = imgRef.current;
    if (!drag || !img) return;

    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const deltaX = (e.clientX - drag.startX) / rect.width;
    const deltaY = (e.clientY - drag.startY) / rect.height;
    const init = drag.initialCrop;
    const minSize = 0.05;

    let newX = init.x;
    let newY = init.y;
    let newW = init.width;
    let newH = init.height;

    if (drag.mode === 'move') {
      newX = Math.max(0, Math.min(1 - init.width, init.x + deltaX));
      newY = Math.max(0, Math.min(1 - init.height, init.y + deltaY));
    } else {
      if (drag.mode.includes('e')) {
        newW = Math.max(minSize, Math.min(1 - init.x, init.width + deltaX));
      }
      if (drag.mode.includes('s')) {
        newH = Math.max(minSize, Math.min(1 - init.y, init.height + deltaY));
      }
      if (drag.mode.includes('w')) {
        const possibleW = Math.max(minSize, init.width - deltaX);
        newX = Math.max(0, init.x + (init.width - possibleW));
        newW = init.x + init.width - newX;
      }
      if (drag.mode.includes('n')) {
        const possibleH = Math.max(minSize, init.height - deltaY);
        newY = Math.max(0, init.y + (init.height - possibleH));
        newH = init.y + init.height - newY;
      }
    }

    scheduleCrop({
      x: Math.max(0, newX),
      y: Math.max(0, newY),
      width: Math.min(1 - newX, newW),
      height: Math.min(1 - newY, newH),
    });
  }, [scheduleCrop]);

  const endDrag = useCallback(() => {
    dragRef.current = null;
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
  }, [handlePointerMove]);

  const startDrag = (mode: DragMode) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { mode, startX: e.clientX, startY: e.clientY, initialCrop: { ...crop } };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  };

  const loadSource = async (src: string): Promise<any> => {
    const displayed = imgRef.current;
    if (displayed && displayed.complete && displayed.naturalWidth > 0) {
      return displayed;
    }
    if (typeof createImageBitmap === 'function') {
      try {
        const blob = await (await fetch(src)).blob();
        return await createImageBitmap(blob);
      } catch {
        // fall through to the <img> path
      }
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = src;
    });
    return img;
  };

  const handleSave = async () => {
    if (!item || isProcessing) return;
    setIsProcessing(true);

    try {
      const source = await loadSource(item.src);
      // <img> reports layout size in .width, intrinsic size in .naturalWidth.
      const sourceW = source.naturalWidth || source.width || item.width || 800;
      const sourceH = source.naturalHeight || source.height || item.height || 600;

      const cropPxX = Math.round(crop.x * sourceW);
      const cropPxY = Math.round(crop.y * sourceH);
      const cropPxW = Math.max(1, Math.round(crop.width * sourceW));
      const cropPxH = Math.max(1, Math.round(crop.height * sourceH));

      // Cap the output so a 12MP phone photo does not allocate a huge canvas.
      const scale = Math.min(1, MAX_OUTPUT_EDGE / Math.max(cropPxW, cropPxH));
      const outW = Math.max(1, Math.round(cropPxW * scale));
      const outH = Math.max(1, Math.round(cropPxH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;

      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context not available');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, cropPxX, cropPxY, cropPxW, cropPxH, 0, 0, outW, outH);

      const mimeType = item.type === 'image/png' ? 'image/png' : 'image/jpeg';

      const blob = await new Promise<Blob | null>((resolve) => {
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob(resolve, mimeType, 0.92);
        } else {
          resolve(null);
        }
      });

      let resultSrc: string;
      let resultSize: number;
      if (blob) {
        resultSrc = URL.createObjectURL(blob);
        resultSize = blob.size;
      } else {
        resultSrc = canvas.toDataURL(mimeType, 0.92);
        const base64Length = resultSrc.split(',')[1]?.length || 0;
        resultSize = Math.round((base64Length * 3) / 4);
      }

      canvas.width = 0;
      canvas.height = 0;
      if (typeof source.close === 'function') source.close();

      onSaveCrop(item.id, resultSrc, outW, outH, resultSize);
      onClose();
    } catch (err) {
      console.error('Cropping failed:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  const previewPixelW = Math.round(crop.width * (item.width || 800));
  const previewPixelH = Math.round(crop.height * (item.height || 600));

  const handles: { mode: DragMode; className: string }[] = [
    { mode: 'nw', className: '-top-3 -left-3 cursor-nwse-resize' },
    { mode: 'ne', className: '-top-3 -right-3 cursor-nesw-resize' },
    { mode: 'sw', className: '-bottom-3 -left-3 cursor-nesw-resize' },
    { mode: 'se', className: '-bottom-3 -right-3 cursor-nwse-resize' },
    { mode: 'n', className: '-top-2 left-1/2 -translate-x-1/2 cursor-ns-resize' },
    { mode: 's', className: '-bottom-2 left-1/2 -translate-x-1/2 cursor-ns-resize' },
    { mode: 'w', className: 'top-1/2 -translate-y-1/2 -left-2 cursor-ew-resize' },
    { mode: 'e', className: 'top-1/2 -translate-y-1/2 -right-2 cursor-ew-resize' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 select-none">
      <div className="relative w-full max-w-4xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/60">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
              <Crop className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Crop Image / Adjust Margins</h3>
              <p className="text-xs text-slate-500">
                Drag handles or frame box to crop page area
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-full transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Preset Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200/70">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600 uppercase tracking-wider mr-1">
                Presets:
              </span>
              {[
                { id: 'free', label: 'Freeform' },
                { id: 'a4', label: 'A4 Page' },
                { id: '3:4', label: '3:4 Doc' },
                { id: '1:1', label: '1:1 Square' },
                { id: '4:3', label: '4:3 Photo' },
                { id: '16:9', label: '16:9 Wide' },
              ].map((r) => (
                <button
                  key={r.id}
                  onClick={() => handleApplyAspectRatio(r.id as AspectRatioOption)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    aspectRatio === r.id
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <button
              onClick={resetCropBox}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-indigo-600 bg-white border border-slate-200 hover:bg-slate-100 transition-colors ml-auto"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reset Full Image</span>
            </button>
          </div>

          {/* Interactive Crop View Area */}
          <div
            ref={containerRef}
            className="relative w-full bg-slate-900 rounded-2xl p-4 flex items-center justify-center min-h-[340px] max-h-[480px] overflow-hidden"
            style={{ touchAction: 'none', overscrollBehavior: 'contain' }}
          >
            <div className="relative inline-block max-w-full max-h-[420px]">
              <img
                ref={imgRef}
                src={item.src}
                alt="Crop Target"
                draggable={false}
                decoding="async"
                className="max-w-full max-h-[420px] object-contain block pointer-events-none rounded-sm"
              />

              {/* Crop box. The huge outer shadow is the darkened mask: one element,
                  cheaper to paint on mobile than recomputing a clip-path polygon. */}
              <div
                onPointerDown={startDrag('move')}
                className="absolute border-2 border-indigo-400 cursor-move group"
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.width * 100}%`,
                  height: `${crop.height * 100}%`,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)',
                  touchAction: 'none',
                }}
              >
                {/* 3x3 Rule-of-Thirds Grid Lines */}
                <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none opacity-40">
                  <div className="border-r border-b border-white/60"></div>
                  <div className="border-r border-b border-white/60"></div>
                  <div className="border-b border-white/60"></div>
                  <div className="border-r border-b border-white/60"></div>
                  <div className="border-r border-b border-white/60"></div>
                  <div className="border-b border-white/60"></div>
                  <div className="border-r border-white/60"></div>
                  <div className="border-r border-white/60"></div>
                  <div></div>
                </div>

                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                  <span className="bg-slate-900/80 text-white text-[11px] font-semibold px-2 py-1 rounded-full flex items-center gap-1">
                    <Move className="w-3 h-3" /> Drag box to position
                  </span>
                </div>

                {/* Resize handles: 24px hit area for fingers, 16px on desktop */}
                {handles.map(({ mode, className }) => (
                  <div
                    key={mode}
                    onPointerDown={startDrag(mode)}
                    className={`absolute w-6 h-6 sm:w-4 sm:h-4 bg-white border-2 border-indigo-600 rounded-full shadow-md ${className}`}
                    style={{ touchAction: 'none' }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Size & Pixel Info */}
          <div className="flex items-center justify-between text-xs text-slate-500 bg-slate-50 px-4 py-2.5 rounded-xl border border-slate-200/60">
            <span>
              Target Crop Dimensions: <strong className="text-slate-800">{previewPixelW} × {previewPixelH} px</strong>
            </span>
            <span>
              Area Retained: <strong className="text-indigo-600">{Math.round(crop.width * crop.height * 100)}%</strong>
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50/60">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isProcessing}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm transition-all disabled:opacity-50"
          >
            {isProcessing ? (
              <span>Cropping Image...</span>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>Apply Crop</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
