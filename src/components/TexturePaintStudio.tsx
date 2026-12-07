import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brush,
  Circle,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Grid,
  Hand,
  Minus,
  Move,
  PaintBucket,
  Pipette,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Stamp,
  Trash2,
  Type,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BrushSettings,
  DecalBlendMode,
  MaterialSlot,
  ParsedSourceModel,
  TextureDecalLayer,
  ViewportToolMode,
} from '../types/gmod';
import { compositeMaterialToCanvas } from '../source/vtfCodec';

interface TexturePaintStudioProps {
  model: ParsedSourceModel | null;
  materials: MaterialSlot[];
  activeMaterialId: string;
  onSelectMaterial: (id: string) => void;
  brushSettings: BrushSettings;
  onChangeBrush: (patch: Partial<BrushSettings>) => void;
  toolMode: ViewportToolMode;
  onChangeToolMode: (mode: ViewportToolMode) => void;
  activeStampDataUrl: string;
  activeStampName: string;
  onSelectStampAsset: (name: string, dataUrl: string) => void;
  onCommitPaintCanvas: (materialId: string, paintDataUrl: string, pushUndo: boolean) => void;
  onUndoPaint: (materialId: string) => void;
  onAddDecal: (materialId: string, decal: TextureDecalLayer) => void;
  onUpdateDecal: (materialId: string, decalId: string, patch: Partial<TextureDecalLayer>) => void;
  onRemoveDecal: (materialId: string, decalId: string) => void;
  canUndoPaint: boolean;
}

type Studio2DTool =
  | 'brush'
  | 'eraser'
  | 'line'
  | 'rect'
  | 'circle'
  | 'fill'
  | 'eyedropper'
  | 'move_decal'
  | 'pan';

type MotifKind =
  | 'bolt'
  | 'compass'
  | 'tribal'
  | 'scar'
  | 'crest'
  | 'ring'
  | 'star'
  | 'wings'
  | 'text';

interface TextMotifOptions {
  text: string;
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  outlineColor: string;
  outlineWidth: number;
  curved: boolean;
  shadow: boolean;
}

interface ShapeMotifOptions {
  filled: boolean;
  outlineColor: string;
  outlineWidth: number;
}

function generateProceduralMotif(
  kind: MotifKind,
  color: string,
  textOpts: TextMotifOptions,
  shapeOpts: ShapeMotifOptions
): string {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  ctx.strokeStyle = shapeOpts.outlineWidth > 0 && shapeOpts.filled ? shapeOpts.outlineColor : color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const renderShape = (drawPath: () => void, defaultStrokeWidth = 9) => {
    drawPath();
    if (shapeOpts.filled) {
      ctx.fill();
      if (shapeOpts.outlineWidth > 0) {
        ctx.strokeStyle = shapeOpts.outlineColor;
        ctx.lineWidth = shapeOpts.outlineWidth;
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(3, shapeOpts.outlineWidth || defaultStrokeWidth);
      ctx.stroke();
    }
  };

  if (kind === 'bolt') {
    renderShape(() => {
      ctx.beginPath();
      ctx.moveTo(148, 22);
      ctx.lineTo(76, 134);
      ctx.lineTo(124, 134);
      ctx.lineTo(104, 234);
      ctx.lineTo(182, 114);
      ctx.lineTo(134, 114);
      ctx.closePath();
    });
  } else if (kind === 'compass') {
    ctx.lineWidth = 7;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(128, 128, 86, 0, Math.PI * 2);
    ctx.stroke();
    renderShape(() => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        const r = i % 2 === 0 ? 108 : 54;
        const x = 128 + Math.cos(ang) * r;
        const y = 128 + Math.sin(ang) * r;
        const xL = 128 + Math.cos(ang + 0.22) * 20;
        const yL = 128 + Math.sin(ang + 0.22) * 20;
        const xR = 128 + Math.cos(ang - 0.22) * 20;
        const yR = 128 + Math.sin(ang - 0.22) * 20;
        ctx.moveTo(128, 128);
        ctx.lineTo(xL, yL);
        ctx.lineTo(x, y);
        ctx.lineTo(xR, yR);
        ctx.closePath();
      }
    });
  } else if (kind === 'tribal') {
    ctx.lineWidth = 10;
    ctx.strokeStyle = color;
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(128, 34);
      ctx.bezierCurveTo(128 + dir * 70, 52, 128 + dir * 96, 118, 128 + dir * 24, 140);
      ctx.bezierCurveTo(128 + dir * 88, 162, 128 + dir * 68, 214, 128, 224);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(128 + dir * 22, 82);
      ctx.quadraticCurveTo(128 + dir * 102, 70, 128 + dir * 106, 36);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(128, 20);
    ctx.lineTo(142, 128);
    ctx.lineTo(128, 236);
    ctx.lineTo(114, 128);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'scar') {
    ctx.lineWidth = 9;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(64, 40);
    ctx.quadraticCurveTo(132, 128, 186, 218);
    ctx.stroke();
    ctx.lineWidth = 5;
    for (let i = 0; i < 6; i++) {
      const t = 0.2 + i * 0.12;
      const x = 64 + (186 - 64) * t;
      const y = 40 + (218 - 40) * t;
      ctx.beginPath();
      ctx.moveTo(x - 18, y + 10);
      ctx.lineTo(x + 18, y - 10);
      ctx.stroke();
    }
  } else if (kind === 'crest') {
    renderShape(() => {
      ctx.beginPath();
      ctx.moveTo(46, 42);
      ctx.lineTo(210, 42);
      ctx.lineTo(202, 136);
      ctx.quadraticCurveTo(192, 198, 128, 226);
      ctx.quadraticCurveTo(64, 198, 54, 136);
      ctx.closePath();
    }, 10);
    ctx.strokeStyle = shapeOpts.filled ? shapeOpts.outlineColor : color;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(128, 62);
    ctx.lineTo(128, 196);
    ctx.moveTo(76, 114);
    ctx.lineTo(180, 114);
    ctx.stroke();
  } else if (kind === 'ring') {
    ctx.strokeStyle = color;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(128, 128, 86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(128, 128, 64, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'star') {
    renderShape(() => {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? 104 : 44;
        const x = 128 + Math.cos(ang) * r;
        const y = 128 + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    });
  } else if (kind === 'wings') {
    renderShape(() => {
      ctx.beginPath();
      for (const dir of [-1, 1]) {
        ctx.moveTo(128, 134);
        ctx.bezierCurveTo(128 + dir * 48, 80, 128 + dir * 112, 54, 128 + dir * 112, 86);
        ctx.bezierCurveTo(128 + dir * 92, 118, 128 + dir * 60, 134, 128 + dir * 84, 146);
        ctx.bezierCurveTo(128 + dir * 54, 164, 128 + dir * 24, 174, 128, 184);
      }
      ctx.closePath();
    }, 8);
  } else {
    const label = (textOpts.text || 'FORGE').slice(0, 22);
    const style = `${textOpts.italic ? 'italic ' : ''}${textOpts.bold ? 'bold ' : ''}`;
    ctx.font = `${style}44px ${textOpts.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (textOpts.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
    }

    if (textOpts.curved && label.length > 1) {
      const radius = 84;
      const arcSpan = Math.min(Math.PI * 1.15, label.length * 0.22);
      const startAng = -Math.PI / 2 - arcSpan / 2;
      const step = arcSpan / Math.max(1, label.length - 1);
      for (let i = 0; i < label.length; i++) {
        const ang = startAng + i * step;
        ctx.save();
        ctx.translate(128 + Math.cos(ang) * radius, 148 + Math.sin(ang) * radius);
        ctx.rotate(ang + Math.PI / 2);
        if (textOpts.outlineWidth > 0) {
          ctx.strokeStyle = textOpts.outlineColor;
          ctx.lineWidth = textOpts.outlineWidth;
          ctx.strokeText(label[i], 0, 0);
        }
        ctx.fillStyle = color;
        ctx.fillText(label[i], 0, 0);
        ctx.restore();
      }
    } else {
      if (textOpts.outlineWidth > 0) {
        ctx.strokeStyle = textOpts.outlineColor;
        ctx.lineWidth = textOpts.outlineWidth;
        ctx.strokeText(label, 128, 128, 228);
      }
      ctx.fillStyle = color;
      ctx.fillText(label, 128, 128, 228);
    }
  }

  return c.toDataURL('image/png');
}

export const TexturePaintStudio: React.FC<TexturePaintStudioProps> = ({
  model,
  materials,
  activeMaterialId,
  onSelectMaterial,
  brushSettings,
  onChangeBrush,
  toolMode,
  onChangeToolMode,
  activeStampDataUrl,
  activeStampName,
  onSelectStampAsset,
  onCommitPaintCanvas,
  onUndoPaint,
  onAddDecal,
  onUpdateDecal,
  onRemoveDecal,
  canUndoPaint,
}) => {
  const mat = materials.find((m) => m.id === activeMaterialId) ?? materials[0] ?? null;
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const paintBufferRef = useRef<HTMLCanvasElement | null>(null);
  const baseCompositeRef = useRef<HTMLCanvasElement | null>(null);
  const decalInputRef = useRef<HTMLInputElement>(null);

  const [tool2D, setTool2D] = useState<Studio2DTool>('brush');
  const [showUvWire, setShowUvWire] = useState(true);
  const [selectedDecalId, setSelectedDecalId] = useState<string>('');
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [shapeFilled, setShapeFilled] = useState<boolean>(true);
  const [shapeOutlineColor, setShapeOutlineColor] = useState<string>('#ffffff');
  const [shapeOutlineWidth, setShapeOutlineWidth] = useState<number>(0);

  // Detailed Text Generator State
  const [customStampText, setCustomStampText] = useState('GMOD');
  const [textFont, setTextFont] = useState('"Space Grotesk", sans-serif');
  const [textBold, setTextBold] = useState(true);
  const [textItalic, setTextItalic] = useState(false);
  const [textCurved, setTextCurved] = useState(false);
  const [textShadow, setTextShadow] = useState(true);
  const [textOutlineColor, setTextOutlineColor] = useState('#000000');
  const [textOutlineWidth, setTextOutlineWidth] = useState(4);

  const isDrawingRef = useRef(false);
  const startPtRef = useRef<{ x: number; y: number } | null>(null);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ clientX: number; clientY: number; origX: number; origY: number } | null>(
    null
  );

  const CANVAS_SIZE = 512;

  const matIndex = useMemo(
    () => (mat ? materials.findIndex((m) => m.id === mat.id) : -1),
    [materials, mat]
  );

  // Build paint buffer synced with mat.paintLayerDataUrl
  useEffect(() => {
    const buf = document.createElement('canvas');
    buf.width = CANVAS_SIZE;
    buf.height = CANVAS_SIZE;
    paintBufferRef.current = buf;
    if (!mat?.paintLayerDataUrl) return;
    const img = new Image();
    img.onload = () => {
      const ctx = buf.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        ctx.drawImage(img, 0, 0, CANVAS_SIZE, CANVAS_SIZE);
      }
    };
    img.src = mat.paintLayerDataUrl;
  }, [mat?.id, mat?.paintLayerDataUrl]);

  const drawUvOverlay = (ctx: CanvasRenderingContext2D) => {
    if (!showUvWire || !model || matIndex < 0) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(243, 239, 230, 0.32)';
    ctx.lineWidth = Math.max(0.4, 0.85 / zoom);
    ctx.beginPath();
    for (const m of model.meshes) {
      if (m.visible === false || m.materialIndex !== matIndex) continue;
      const idx = m.indices;
      const uvs = m.uvs;
      const step = idx.length > 24000 ? 6 : 3;
      for (let i = 0; i + 2 < idx.length; i += step) {
        const a = idx[i] * 2;
        const b = idx[i + 1] * 2;
        const c = idx[i + 2] * 2;
        const ax = (uvs[a] ?? 0) * CANVAS_SIZE;
        const ay = (1 - (uvs[a + 1] ?? 0)) * CANVAS_SIZE;
        const bx = (uvs[b] ?? 0) * CANVAS_SIZE;
        const by = (1 - (uvs[b + 1] ?? 0)) * CANVAS_SIZE;
        const cx = (uvs[c] ?? 0) * CANVAS_SIZE;
        const cy = (1 - (uvs[c + 1] ?? 0)) * CANVAS_SIZE;
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.lineTo(cx, cy);
        ctx.closePath();
      }
    }
    ctx.stroke();
    ctx.restore();
  };

  useEffect(() => {
    let cancelled = false;
    const canvas = displayCanvasRef.current;
    if (!canvas || !mat) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    compositeMaterialToCanvas(mat, CANVAS_SIZE).then(({ canvas: comp }) => {
      if (cancelled) return;
      baseCompositeRef.current = comp;
      ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
      ctx.drawImage(comp, 0, 0, CANVAS_SIZE, CANVAS_SIZE);

      if (brushSettings.mirrorX) {
        ctx.save();
        ctx.strokeStyle = 'rgba(243, 239, 230, 0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(CANVAS_SIZE * 0.5, 0);
        ctx.lineTo(CANVAS_SIZE * 0.5, CANVAS_SIZE);
        ctx.stroke();
        ctx.restore();
      }

      const activeDecal = mat.decals?.find((d) => d.id === selectedDecalId && d.visible);
      if (activeDecal) {
        ctx.save();
        ctx.strokeStyle = '#F3EFE6';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        const cx = activeDecal.u * CANVAS_SIZE;
        const cy = activeDecal.v * CANVAS_SIZE;
        const half = activeDecal.scale * CANVAS_SIZE * 0.5;
        ctx.translate(cx, cy);
        ctx.rotate((activeDecal.rotationDeg * Math.PI) / 180);
        ctx.strokeRect(-half, -half, half * 2, half * 2);
        ctx.restore();
      }

      drawUvOverlay(ctx);
    });

    return () => {
      cancelled = true;
    };
  }, [mat, model, matIndex, showUvWire, selectedDecalId, brushSettings.mirrorX, zoom]);

  if (!mat) {
    return (
      <div className="rounded-lg border border-dashed border-[#26262E] p-4 text-center text-xs text-[#787772]">
        Doku boyamak ve dövme eklemek için önce bir model veya doku yükle.
      </div>
    );
  }

  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = displayCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE;
    const y = ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE;
    return {
      x: Math.max(0, Math.min(CANVAS_SIZE, x)),
      y: Math.max(0, Math.min(CANVAS_SIZE, y)),
    };
  };

  const applyDotLineToCtx = (
    ctx: CanvasRenderingContext2D,
    from: { x: number; y: number },
    to: { x: number; y: number },
    isEraser: boolean
  ) => {
    const radius = Math.max(0.8, brushSettings.sizePx * 0.5);
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(dist / Math.max(0.8, radius * 0.35)));

    ctx.save();
    ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const px = from.x + (to.x - from.x) * t;
      const py = from.y + (to.y - from.y) * t;

      if (brushSettings.hardness >= 0.92) {
        ctx.globalAlpha = brushSettings.opacity;
        ctx.fillStyle = isEraser ? '#000000' : brushSettings.color;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const grad = ctx.createRadialGradient(
          px,
          py,
          radius * brushSettings.hardness * 0.6,
          px,
          py,
          radius
        );
        if (isEraser) {
          grad.addColorStop(0, `rgba(0,0,0,${brushSettings.opacity})`);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
        } else {
          grad.addColorStop(0, brushSettings.color);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
        }
        ctx.globalAlpha = isEraser ? 1 : brushSettings.opacity;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  };

  const paintDotOrLine = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const buf = paintBufferRef.current;
    const disp = displayCanvasRef.current;
    if (!buf || !disp) return;
    const bctx = buf.getContext('2d')!;
    const dctx = disp.getContext('2d')!;
    const erasing = tool2D === 'eraser' || brushSettings.eraser;

    applyDotLineToCtx(bctx, from, to, erasing);
    if (!erasing) applyDotLineToCtx(dctx, from, to, false);

    if (brushSettings.mirrorX) {
      const mFrom = { x: CANVAS_SIZE - from.x, y: from.y };
      const mTo = { x: CANVAS_SIZE - to.x, y: to.y };
      applyDotLineToCtx(bctx, mFrom, mTo, erasing);
      if (!erasing) applyDotLineToCtx(dctx, mFrom, mTo, false);
    }
  };

  const drawShapeOnCtx = (
    ctx: CanvasRenderingContext2D,
    kind: 'line' | 'rect' | 'circle',
    start: { x: number; y: number },
    end: { x: number; y: number }
  ) => {
    const drawSingle = (s: { x: number; y: number }, e: { x: number; y: number }) => {
      ctx.save();
      ctx.globalAlpha = brushSettings.opacity;
      ctx.strokeStyle = brushSettings.color;
      ctx.fillStyle = brushSettings.color;
      ctx.lineWidth = Math.max(1, brushSettings.sizePx * 0.45);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (kind === 'line') {
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(e.x, e.y);
        ctx.stroke();
      } else if (kind === 'rect') {
        const rx = Math.min(s.x, e.x);
        const ry = Math.min(s.y, e.y);
        const rw = Math.abs(e.x - s.x);
        const rh = Math.abs(e.y - s.y);
        if (shapeFilled) ctx.fillRect(rx, ry, rw, rh);
        else ctx.strokeRect(rx, ry, rw, rh);
      } else {
        const cx = (s.x + e.x) * 0.5;
        const cy = (s.y + e.y) * 0.5;
        const radX = Math.max(1, Math.abs(e.x - s.x) * 0.5);
        const radY = Math.max(1, Math.abs(e.y - s.y) * 0.5);
        ctx.beginPath();
        ctx.ellipse(cx, cy, radX, radY, 0, 0, Math.PI * 2);
        if (shapeFilled) ctx.fill();
        else ctx.stroke();
      }
      ctx.restore();
    };

    drawSingle(start, end);
    if (brushSettings.mirrorX) {
      drawSingle(
        { x: CANVAS_SIZE - start.x, y: start.y },
        { x: CANVAS_SIZE - end.x, y: end.y }
      );
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool2D === 'pan' || e.button === 1 || (e.shiftKey && zoom > 1)) {
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
      return;
    }

    const pt = getCanvasCoords(e);

    if (tool2D === 'eyedropper') {
      const dctx = displayCanvasRef.current?.getContext('2d');
      if (dctx) {
        const px = dctx.getImageData(Math.floor(pt.x), Math.floor(pt.y), 1, 1).data;
        const hex = `#${[px[0], px[1], px[2]]
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('')}`;
        onChangeBrush({ color: hex, eraser: false });
        setTool2D('brush');
      }
      return;
    }

    if (tool2D === 'fill') {
      const buf = paintBufferRef.current;
      if (buf) {
        const bctx = buf.getContext('2d')!;
        bctx.save();
        bctx.globalAlpha = brushSettings.opacity;
        bctx.fillStyle = brushSettings.color;
        bctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        bctx.restore();
        onCommitPaintCanvas(mat.id, buf.toDataURL('image/png'), true);
      }
      return;
    }

    if (tool2D === 'move_decal') {
      isDrawingRef.current = true;
      const targetDecal =
        mat.decals?.find((d) => d.id === selectedDecalId) ?? mat.decals?.[mat.decals.length - 1];
      if (targetDecal) {
        setSelectedDecalId(targetDecal.id);
        onUpdateDecal(mat.id, targetDecal.id, {
          u: pt.x / CANVAS_SIZE,
          v: pt.y / CANVAS_SIZE,
        });
      }
      return;
    }

    isDrawingRef.current = true;
    startPtRef.current = pt;
    lastPtRef.current = pt;

    if (tool2D === 'brush' || tool2D === 'eraser') {
      paintDotOrLine(pt, pt);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (panStartRef.current) {
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      setPan({ x: panStartRef.current.origX + dx, y: panStartRef.current.origY + dy });
      return;
    }

    if (!isDrawingRef.current) return;
    const pt = getCanvasCoords(e);

    if (tool2D === 'move_decal') {
      const targetDecal = mat.decals?.find((d) => d.id === selectedDecalId);
      if (targetDecal) {
        onUpdateDecal(mat.id, targetDecal.id, {
          u: pt.x / CANVAS_SIZE,
          v: pt.y / CANVAS_SIZE,
        });
      }
      return;
    }

    if (tool2D === 'line' || tool2D === 'rect' || tool2D === 'circle') {
      const disp = displayCanvasRef.current;
      const base = baseCompositeRef.current;
      const start = startPtRef.current ?? pt;
      if (disp && base) {
        const dctx = disp.getContext('2d')!;
        dctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        dctx.drawImage(base, 0, 0, CANVAS_SIZE, CANVAS_SIZE);
        drawShapeOnCtx(dctx, tool2D, start, pt);
        drawUvOverlay(dctx);
      }
      lastPtRef.current = pt;
      return;
    }

    const from = lastPtRef.current ?? pt;
    paintDotOrLine(from, pt);
    lastPtRef.current = pt;
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (panStartRef.current) {
      panStartRef.current = null;
      return;
    }
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const pt = getCanvasCoords(e);
    if (tool2D === 'line' || tool2D === 'rect' || tool2D === 'circle') {
      const buf = paintBufferRef.current;
      const start = startPtRef.current ?? pt;
      if (buf) {
        const bctx = buf.getContext('2d')!;
        drawShapeOnCtx(bctx, tool2D, start, pt);
        onCommitPaintCanvas(mat.id, buf.toDataURL('image/png'), true);
      }
    } else if (tool2D === 'brush' || tool2D === 'eraser') {
      const buf = paintBufferRef.current;
      if (buf) {
        onCommitPaintCanvas(mat.id, buf.toDataURL('image/png'), true);
      }
    }

    startPtRef.current = null;
    lastPtRef.current = null;
  };

  const addProceduralDecal = (name: string, kind: MotifKind, stampOn3D = false) => {
    const dataUrl = generateProceduralMotif(
      kind,
      brushSettings.color,
      {
        text: customStampText,
        fontFamily: textFont,
        bold: textBold,
        italic: textItalic,
        outlineColor: textOutlineColor,
        outlineWidth: textOutlineWidth,
        curved: textCurved,
        shadow: textShadow,
      },
      {
        filled: shapeFilled,
        outlineColor: shapeOutlineColor,
        outlineWidth: shapeOutlineWidth,
      }
    );
    onSelectStampAsset(name, dataUrl);
    if (stampOn3D) {
      onChangeToolMode('decal');
      return;
    }
    const decal: TextureDecalLayer = {
      id: `decal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      dataUrl,
      u: 0.5,
      v: 0.5,
      scale: 0.18,
      rotationDeg: 0,
      opacity: 0.92,
      blendMode: kind === 'text' ? 'source-over' : 'multiply',
      visible: true,
    };
    onAddDecal(mat.id, decal);
    setSelectedDecalId(decal.id);
    setTool2D('move_decal');
  };

  const handleUploadDecal = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      onSelectStampAsset(cleanName, dataUrl);
      const decal: TextureDecalLayer = {
        id: `decal_${Date.now()}`,
        name: cleanName,
        dataUrl,
        u: 0.5,
        v: 0.5,
        scale: 0.22,
        rotationDeg: 0,
        opacity: 0.92,
        blendMode: 'multiply',
        visible: true,
      };
      onAddDecal(mat.id, decal);
      setSelectedDecalId(decal.id);
      setTool2D('move_decal');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleDownloadPaintedPng = async () => {
    const { canvas } = await compositeMaterialToCanvas(mat);
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${mat.name.replace(/\.vmt$/i, '')}_boyali.png`;
    a.click();
  };

  const selectedDecal = mat.decals?.find((d) => d.id === selectedDecalId) ?? null;

  return (
    <div className="space-y-3">
      {/* Material Selector + Quick 3D Mode Toggle */}
      <div className="space-y-1.5 rounded-lg border border-[#26262E] bg-[#08080A] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9A9890]">
            Hedef Materyal
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeToolMode(toolMode === 'paint' ? 'gizmo' : 'paint')}
              className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                toolMode === 'paint'
                  ? 'bg-[#F3EFE6] text-[#08080A]'
                  : 'bg-[#141418] text-[#C8C3B8] hover:text-[#F3EFE6]'
              }`}
              title="3D modelin üzerinde fırça ile direkt boya"
            >
              3D Boya {toolMode === 'paint' ? 'Açık' : 'Aç'}
            </button>
            <button
              type="button"
              onClick={() => onChangeToolMode(toolMode === 'decal' ? 'gizmo' : 'decal')}
              className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                toolMode === 'decal'
                  ? 'bg-[#DFD9CC] text-[#08080A]'
                  : 'bg-[#141418] text-[#C8C3B8] hover:text-[#F3EFE6]'
              }`}
              title="3D modele tıklayarak seçili damgayı yapıştır"
            >
              3D Damga
            </button>
          </div>
        </div>
        <select
          value={mat.id}
          onChange={(e) => onSelectMaterial(e.target.value)}
          className="w-full rounded border border-[#26262E] bg-[#141418] px-2 py-1.5 text-xs text-[#F3EFE6] outline-none focus:border-[#F3EFE6]/60"
        >
          {materials.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} {m.decals?.length ? `(${m.decals.length} katman)` : ''}
            </option>
          ))}
        </select>
      </div>

      {/* 2D UV Pro Toolbar */}
      <div className="space-y-1.5 rounded-lg border border-[#26262E] bg-[#08080A] p-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="flex flex-wrap items-center gap-0.5">
            {(
              [
                ['brush', Brush, 'Fırça'],
                ['eraser', Eraser, 'Silgi'],
                ['line', Minus, 'Çizgi'],
                ['rect', Square, 'Kare/Şerit'],
                ['circle', Circle, 'Daire'],
                ['fill', PaintBucket, 'Doldur'],
                ['eyedropper', Pipette, 'Renk Al'],
                ['move_decal', Move, 'Damga Taşı'],
                ['pan', Hand, 'Kaydır (Zoom)'],
              ] as const
            ).map(([tId, Icon, title]) => (
              <button
                key={tId}
                type="button"
                onClick={() => {
                  setTool2D(tId);
                  if (tId === 'eraser') onChangeBrush({ eraser: true });
                  else if (tId === 'brush') onChangeBrush({ eraser: false });
                }}
                className={`rounded p-1.5 transition-colors ${
                  tool2D === tId
                    ? tId === 'eraser'
                      ? 'bg-rose-500 text-white'
                      : 'bg-[#F3EFE6] text-[#08080A]'
                    : 'text-[#C8C3B8] hover:bg-[#1C1C22]'
                }`}
                title={title}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onChangeBrush({ mirrorX: !brushSettings.mirrorX })}
              className={`rounded p-1.5 ${
                brushSettings.mirrorX
                  ? 'bg-[#1C1C22] text-[#F3EFE6] border border-[#F3EFE6]/40'
                  : 'text-[#787772] hover:text-[#C8C3B8]'
              }`}
              title="X Ekseni Simetri Boyama (Sağ-Sol Ayna)"
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowUvWire((v) => !v)}
              className={`rounded p-1.5 ${
                showUvWire
                  ? 'bg-[#1C1C22] text-[#F3EFE6] border border-[#F3EFE6]/40'
                  : 'text-[#787772] hover:text-[#C8C3B8]'
              }`}
              title="UV Tel Kafesi Göster/Gizle"
            >
              <Grid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canUndoPaint}
              onClick={() => onUndoPaint(mat.id)}
              className="rounded p-1.5 text-[#C8C3B8] hover:bg-[#1C1C22] disabled:opacity-35"
              title="Geri Al (Ctrl+Z)"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleDownloadPaintedPng}
              className="rounded p-1.5 text-emerald-400 hover:bg-emerald-500/15"
              title="Boyalı Dokuyu PNG Olarak İndir"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onCommitPaintCanvas(mat.id, '', true)}
              className="rounded p-1.5 text-rose-400 hover:bg-rose-500/15"
              title="Boya Katmanını Sıfırla"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Zoom Bar for Fine Detail Work */}
        <div className="flex items-center justify-between border-t border-[#1C1C22] pt-1 text-[10px] text-[#9A9890]">
          <span>İnce Çalışma Yakınlaştırma ({Math.round(zoom * 100)}%)</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const next = Math.max(1, Number((zoom - 0.5).toFixed(1)));
                setZoom(next);
                if (next === 1) setPan({ x: 0, y: 0 });
              }}
              className="rounded bg-[#141418] p-1 hover:text-[#F3EFE6]"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="rounded bg-[#141418] px-1.5 py-0.5 hover:text-[#F3EFE6]"
            >
              1x
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
              className="rounded bg-[#141418] p-1 hover:text-[#F3EFE6]"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* 2D Interactive UV Canvas with Zoom/Pan */}
      <div
        className="relative aspect-square w-full overflow-hidden rounded-lg border border-[#26262E] bg-[#08080A]"
        onWheel={(e) => {
          if (e.ctrlKey || e.altKey) {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.5 : -0.5;
            setZoom((z) => {
              const next = Math.max(1, Math.min(4, Number((z + delta).toFixed(1))));
              if (next === 1) setPan({ x: 0, y: 0 });
              return next;
            });
          }
        }}
      >
        <canvas
          ref={displayCanvasRef}
          width={CANVAS_SIZE}
          height={CANVAS_SIZE}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className={`h-full w-full touch-none block ${
            tool2D === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
          }`}
        />
      </div>

      {/* Brush & Shape Style Settings */}
      <div className="space-y-2 rounded-lg border border-[#26262E] bg-[#08080A] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#C8C3B8]">Renk</span>
          <div className="flex items-center gap-1.5">
            {['#08080A', '#7f1d1d', '#14532d', '#1e3a8a', '#f3efe6', '#dfd9cc', '#ffffff'].map(
              (hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onChangeBrush({ color: hex })}
                  className={`h-4 w-4 rounded border ${
                    brushSettings.color.toLowerCase() === hex
                      ? 'border-[#F3EFE6] scale-110'
                      : 'border-[#26262E]'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              )
            )}
            <input
              type="color"
              value={brushSettings.color}
              onChange={(e) => onChangeBrush({ color: e.target.value })}
              className="h-5 w-7 cursor-pointer rounded border border-[#26262E] bg-transparent p-0"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <label className="space-y-0.5">
            <div className="flex justify-between text-[#9A9890]">
              <span>Boyut</span>
              <span className="font-mono text-[#F3EFE6]">{brushSettings.sizePx}px</span>
            </div>
            <input
              type="range"
              min={1}
              max={96}
              value={brushSettings.sizePx}
              onChange={(e) => onChangeBrush({ sizePx: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          <label className="space-y-0.5">
            <div className="flex justify-between text-[#9A9890]">
              <span>Opaklık</span>
              <span className="font-mono text-[#F3EFE6]">
                {Math.round(brushSettings.opacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={brushSettings.opacity}
              onChange={(e) => onChangeBrush({ opacity: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          <label className="space-y-0.5">
            <div className="flex justify-between text-[#9A9890]">
              <span>Sertlik</span>
              <span className="font-mono text-[#F3EFE6]">
                {Math.round(brushSettings.hardness * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={brushSettings.hardness}
              onChange={(e) => onChangeBrush({ hardness: Number(e.target.value) })}
              className="w-full"
            />
          </label>
        </div>

        <div className="flex items-center justify-between border-t border-[#1C1C22] pt-1.5 text-[10px] text-[#9A9890]">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={shapeFilled}
              onChange={(e) => setShapeFilled(e.target.checked)}
              className="accent-[#F3EFE6]"
            />
            <span>Şekilleri İçi Dolu Çiz</span>
          </label>
          <div className="flex items-center gap-1.5">
            <span>Dış Hat:</span>
            <input
              type="color"
              value={shapeOutlineColor}
              onChange={(e) => setShapeOutlineColor(e.target.value)}
              className="h-4 w-5 cursor-pointer rounded border border-[#26262E] bg-transparent p-0"
            />
            <input
              type="number"
              min={0}
              max={12}
              value={shapeOutlineWidth}
              onChange={(e) => setShapeOutlineWidth(Number(e.target.value))}
              className="w-10 rounded border border-[#26262E] bg-[#141418] px-1 py-0.5 text-center font-mono text-[10px] text-[#F3EFE6]"
            />
          </div>
        </div>
      </div>

      {/* Tattoo / Shape / Decal Library & Uploader */}
      <div className="space-y-2 rounded-lg border border-[#26262E] bg-[#08080A] p-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#DFD9CC]">
            <Stamp className="h-3.5 w-3.5 text-[#F3EFE6]" />
            Şekil, Dövme & Desenler
          </span>
          <input
            ref={decalInputRef}
            type="file"
            accept=".png,.webp,.jpg,.jpeg,.svg"
            className="hidden"
            onChange={handleUploadDecal}
          />
          <button
            type="button"
            onClick={() => decalInputRef.current?.click()}
            className="flex items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2 py-1 text-[10px] font-semibold text-[#F3EFE6] hover:border-[#F3EFE6]/50"
          >
            <Upload className="h-3 w-3" />
            <span>PNG/SVG Yükle</span>
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1">
          {[
            { id: 'tribal', label: 'Tribal' },
            { id: 'compass', label: 'Pusula' },
            { id: 'bolt', label: 'Şimşek' },
            { id: 'scar', label: 'Yara İzi' },
            { id: 'crest', label: 'Arma' },
            { id: 'star', label: 'Yıldız' },
            { id: 'ring', label: 'Halka' },
            { id: 'wings', label: 'Kanat' },
          ].map((motif) => (
            <button
              key={motif.id}
              type="button"
              onClick={() => addProceduralDecal(motif.label, motif.id as MotifKind)}
              className="flex items-center justify-center gap-0.5 rounded border border-[#26262E] bg-[#141418] px-1 py-1.5 text-[10px] text-[#DFD9CC] hover:border-[#F3EFE6]/50"
            >
              <Plus className="h-2.5 w-2.5 text-[#F3EFE6]" />
              <span>{motif.label}</span>
            </button>
          ))}
        </div>

        {/* Advanced Typography & Text Stamp Studio */}
        <div className="space-y-1.5 rounded border border-[#26262E] bg-[#141418] p-2">
          <div className="flex items-center gap-1 text-[10px] font-semibold text-[#9A9890]">
            <Type className="h-3 w-3 text-[#F3EFE6]" />
            <span>Özel Yazı & Tipografi Damgası</span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={customStampText}
              onChange={(e) => setCustomStampText(e.target.value)}
              placeholder="Yazı / Numara / İsim..."
              className="flex-1 rounded border border-[#26262E] bg-[#08080A] px-2 py-1 text-xs text-[#F3EFE6] outline-none focus:border-[#F3EFE6]/60"
            />
            <button
              type="button"
              onClick={() => addProceduralDecal(`Yazı (${customStampText})`, 'text')}
              className="flex items-center gap-1 rounded border border-[#26262E] bg-[#1C1C22] px-2.5 py-1 text-[11px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60"
            >
              <Sparkles className="h-3 w-3" />
              <span>Ekle</span>
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[10px]">
            <select
              value={textFont}
              onChange={(e) => setTextFont(e.target.value)}
              className="rounded border border-[#26262E] bg-[#08080A] px-1.5 py-1 text-[#DFD9CC] outline-none"
            >
              <option value='"Space Grotesk", sans-serif'>Modern Sans</option>
              <option value='Impact, sans-serif'>Kalın Poster (Impact)</option>
              <option value='Georgia, serif'>Klasik Serif</option>
              <option value='"Courier New", monospace'>Askeri / Kod</option>
              <option value='cursive'>El Yazısı / Kaligrafi</option>
            </select>
            <div className="flex items-center justify-between gap-1 rounded border border-[#26262E] bg-[#08080A] px-1.5 py-0.5">
              <button
                type="button"
                onClick={() => setTextBold((v) => !v)}
                className={`rounded px-1.5 py-0.5 font-bold ${
                  textBold ? 'bg-[#F3EFE6] text-[#08080A]' : 'text-[#9A9890]'
                }`}
                title="Kalın"
              >
                B
              </button>
              <button
                type="button"
                onClick={() => setTextItalic((v) => !v)}
                className={`rounded px-1.5 py-0.5 italic ${
                  textItalic ? 'bg-[#F3EFE6] text-[#08080A]' : 'text-[#9A9890]'
                }`}
                title="İtalik"
              >
                I
              </button>
              <button
                type="button"
                onClick={() => setTextCurved((v) => !v)}
                className={`rounded px-1.5 py-0.5 ${
                  textCurved ? 'bg-[#F3EFE6] text-[#08080A]' : 'text-[#9A9890]'
                }`}
                title="Kavisli / Yaylı Yazı"
              >
                Yay
              </button>
              <button
                type="button"
                onClick={() => setTextShadow((v) => !v)}
                className={`rounded px-1.5 py-0.5 ${
                  textShadow ? 'bg-[#26262E] text-[#F3EFE6]' : 'text-[#787772]'
                }`}
                title="Gölge"
              >
                Göl
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#9A9890]">
            <span>Yazı Çerçeve (Kontur):</span>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                value={textOutlineColor}
                onChange={(e) => setTextOutlineColor(e.target.value)}
                className="h-4 w-5 cursor-pointer rounded border border-[#26262E] bg-transparent p-0"
              />
              <input
                type="range"
                min={0}
                max={10}
                value={textOutlineWidth}
                onChange={(e) => setTextOutlineWidth(Number(e.target.value))}
                className="w-20"
              />
              <span className="font-mono text-[#F3EFE6] w-5 text-right">{textOutlineWidth}</span>
            </div>
          </div>
        </div>

        {activeStampDataUrl && (
          <div className="flex items-center justify-between rounded border border-[#F3EFE6]/30 bg-[#141418] px-2 py-1 text-[10px] text-[#DFD9CC]">
            <span className="truncate pr-2">
              3D Damga Hazır: <strong className="text-[#F3EFE6]">{activeStampName}</strong>
            </span>
            <button
              type="button"
              onClick={() => onChangeToolMode('decal')}
              className="shrink-0 rounded bg-[#F3EFE6] px-2 py-0.5 font-semibold text-[#08080A]"
            >
              3D Üstüne Bas
            </button>
          </div>
        )}
      </div>

      {/* Decal Layers */}
      {mat.decals && mat.decals.length > 0 && (
        <div className="space-y-2 rounded-lg border border-[#26262E] bg-[#08080A] p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9A9890]">
            Dövme / Yazı Katmanları ({mat.decals.length})
          </div>
          <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
            {mat.decals.map((d) => {
              const isSel = d.id === selectedDecalId;
              return (
                <div
                  key={d.id}
                  onClick={() => {
                    setSelectedDecalId(d.id);
                    setTool2D('move_decal');
                  }}
                  className={`flex items-center justify-between rounded border px-2 py-1 text-xs cursor-pointer ${
                    isSel
                      ? 'border-[#F3EFE6]/60 bg-[#1C1C22] text-[#F3EFE6]'
                      : 'border-[#26262E] bg-[#141418] text-[#C8C3B8]'
                  }`}
                >
                  <span className="truncate font-medium">{d.name}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onUpdateDecal(mat.id, d.id, { visible: !d.visible });
                      }}
                      className="p-0.5 text-[#9A9890] hover:text-[#F3EFE6]"
                    >
                      {d.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onRemoveDecal(mat.id, d.id);
                      }}
                      className="p-0.5 text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedDecal && (
            <div className="space-y-2 border-t border-[#1C1C22] pt-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9A9890]">Karışım</span>
                <select
                  value={selectedDecal.blendMode}
                  onChange={(e) =>
                    onUpdateDecal(mat.id, selectedDecal.id, {
                      blendMode: e.target.value as DecalBlendMode,
                    })
                  }
                  className="rounded border border-[#26262E] bg-[#141418] px-2 py-1 text-[11px] text-[#F3EFE6] outline-none"
                >
                  <option value="multiply">Multiply (Ten Dövmesi)</option>
                  <option value="source-over">Normal (Yazı / Yama / Arma)</option>
                  <option value="overlay">Overlay (Kumaş İşlemesi)</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-0.5">
                  <span className="text-[#9A9890]">Ölçek</span>
                  <input
                    type="range"
                    min={0.04}
                    max={0.95}
                    step={0.01}
                    value={selectedDecal.scale}
                    onChange={(e) =>
                      onUpdateDecal(mat.id, selectedDecal.id, { scale: Number(e.target.value) })
                    }
                    className="w-full"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[#9A9890]">Açı ({selectedDecal.rotationDeg}°)</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={selectedDecal.rotationDeg}
                    onChange={(e) =>
                      onUpdateDecal(mat.id, selectedDecal.id, {
                        rotationDeg: Number(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[#9A9890]">Opaklık</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={selectedDecal.opacity}
                    onChange={(e) =>
                      onUpdateDecal(mat.id, selectedDecal.id, { opacity: Number(e.target.value) })
                    }
                    className="w-full"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
