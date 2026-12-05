import { useState } from 'react';
import { Eye, Layers, Route, Ruler, ShieldAlert, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import type { EnrichedTask, Point2D, SceneGraph, SceneObject } from '../../types/api';

interface OverlayLayers {
  distances: boolean;
  polygons: boolean;
  routes: boolean;
  masks: boolean;
}

export function EvidenceCanvas({
  scene,
  imageUri,
  task,
  showEvidenceOverlays = true,
  selectedObjectId,
  onSelectObject,
  compact = false,
}: {
  scene: SceneGraph;
  imageUri?: string | null;
  task?: EnrichedTask | null;
  showEvidenceOverlays?: boolean;
  selectedObjectId?: string | null;
  onSelectObject?: (obj: SceneObject) => void;
  compact?: boolean;
}) {
  const [zoom, setZoom] = useState(1);
  const [layers, setLayers] = useState<OverlayLayers>({
    distances: true,
    polygons: true,
    routes: true,
    masks: false,
  });

  const { width, height } = scene.coordinateSystem;
  const ev = (task?.groundTruth?.evidence ?? {}) as Record<string, unknown>;

  const candidates = (ev.candidates as Array<{
    id?: string;
    workerId?: string;
    label?: string;
    from: Point2D;
    to: Point2D;
    distancePx: number;
  }> | undefined) ?? [];

  const winnerId = (ev.winnerId as string | undefined) ??
    ((ev.winningPair as { workerId?: string } | undefined)?.workerId);

  const intersectionPoly = (ev.intersectionPolygon as Point2D[] | undefined) ?? [];
  const objPoly = (ev.objectPolygon as Point2D[] | undefined) ?? [];
  const zonePoly = (ev.zonePolygon as Point2D[] | undefined) ?? [];
  const shortestPathCoords =
    (ev.shortestPathCoords as Point2D[] | undefined) ??
    (ev.winningExitRouteCoords as Point2D[] | undefined) ??
    [];

  const toggle = (key: keyof OverlayLayers) =>
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <div className="flex flex-col rounded-xl border border-slate-800 bg-[#0A0F1A] overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0E1523] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {showEvidenceOverlays && (
            <>
              <button
                type="button"
                onClick={() => toggle('distances')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                  layers.distances
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'bg-slate-800/60 text-slate-400 border border-slate-700/60'
                }`}
              >
                <Ruler className="h-3 w-3" /> Distances
              </button>
              <button
                type="button"
                onClick={() => toggle('polygons')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                  layers.polygons
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    : 'bg-slate-800/60 text-slate-400 border border-slate-700/60'
                }`}
              >
                <ShieldAlert className="h-3 w-3" /> Boundaries
              </button>
              <button
                type="button"
                onClick={() => toggle('routes')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                  layers.routes
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-slate-800/60 text-slate-400 border border-slate-700/60'
                }`}
              >
                <Route className="h-3 w-3" /> Nav Graph
              </button>
              <button
                type="button"
                onClick={() => toggle('masks')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                  layers.masks
                    ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                    : 'bg-slate-800/60 text-slate-400 border border-slate-700/60'
                }`}
              >
                <Eye className="h-3 w-3" /> Visibility %
              </button>
            </>
          )}
          {!showEvidenceOverlays && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
              <Layers className="h-3.5 w-3.5 text-cyan-400" />
              Raw Scene View ({width}x{height}px)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
            className="rounded border border-slate-700 bg-slate-800/70 p-1 text-slate-300 hover:bg-slate-700"
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="px-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
            className="rounded border border-slate-700 bg-slate-800/70 p-1 text-slate-300 hover:bg-slate-700"
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="rounded border border-slate-700 bg-slate-800/70 p-1 text-slate-300 hover:bg-slate-700"
            title="Reset zoom"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas Viewport */}
      <div className={`relative overflow-auto bg-[#070B12] ${compact ? 'max-h-[360px]' : 'max-h-[540px]'}`}>
        <div
          className="relative mx-auto origin-top-left"
          style={{ width: `${zoom * 100}%` }}
        >
          <div className="relative w-full" style={{ aspectRatio: `${width} / ${height}` }}>
            {/* Exact rendered PNG (or SVG fallback from API) */}
            <img
              src={imageUri ?? `/api/scenes/${scene.sceneId}/svg`}
              alt={`Warehouse Scene ${scene.sceneId}`}
              className="block h-full w-full select-none object-contain"
            />

            {/* Deterministic SVG Geometry Evidence Overlay */}
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="pointer-events-auto absolute inset-0 h-full w-full"
            >
              {/* Route & Nav Graph Overlay */}
              {showEvidenceOverlays && layers.routes && (
                <g>
                  {scene.navGraph.edges.map((edge) => {
                    const a = scene.navGraph.nodes.find((n) => n.id === edge.from);
                    const b = scene.navGraph.nodes.find((n) => n.id === edge.to);
                    if (!a || !b) return null;
                    return (
                      <line
                        key={edge.id}
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={edge.blocked ? '#F43F5E' : '#22D3EE'}
                        strokeWidth={edge.blocked ? 3 : 1.8}
                        strokeDasharray={edge.blocked ? '6 4' : '4 4'}
                        opacity={0.75}
                      />
                    );
                  })}
                  {shortestPathCoords.length >= 2 && (
                    <polyline
                      points={shortestPathCoords.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke="#10B981"
                      strokeWidth={4.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {scene.navGraph.nodes.map((n) => (
                    <circle
                      key={n.id}
                      cx={n.x}
                      cy={n.y}
                      r={4}
                      fill="#090D16"
                      stroke="#22D3EE"
                      strokeWidth={1.6}
                    />
                  ))}
                </g>
              )}

              {/* Polygon Intersection / Containment Overlay */}
              {showEvidenceOverlays && layers.polygons && (
                <g>
                  {zonePoly.length >= 3 && (
                    <polygon
                      points={zonePoly.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="none"
                      stroke="#38BDF8"
                      strokeWidth={2.5}
                      strokeDasharray="6 3"
                    />
                  )}
                  {objPoly.length >= 3 && (
                    <polygon
                      points={objPoly.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="rgba(250, 204, 21, 0.16)"
                      stroke="#FACC15"
                      strokeWidth={2.4}
                    />
                  )}
                  {intersectionPoly.length >= 3 && (
                    <polygon
                      points={intersectionPoly.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="rgba(244, 63, 94, 0.48)"
                      stroke="#F43F5E"
                      strokeWidth={2.5}
                    />
                  )}
                </g>
              )}

              {/* Euclidean Distance Measurement Rays */}
              {showEvidenceOverlays &&
                layers.distances &&
                candidates.map((cand, idx) => {
                  const cid = cand.id ?? cand.workerId ?? String(idx);
                  const isWinner = cid === winnerId || idx === 0;
                  const midX = (cand.from.x + cand.to.x) / 2;
                  const midY = (cand.from.y + cand.to.y) / 2;
                  return (
                    <g key={`${cid}_${idx}`}>
                      <line
                        x1={cand.from.x}
                        y1={cand.from.y}
                        x2={cand.to.x}
                        y2={cand.to.y}
                        stroke={isWinner ? '#10B981' : '#94A3B8'}
                        strokeWidth={isWinner ? 2.8 : 1.5}
                        strokeDasharray={isWinner ? undefined : '5 4'}
                      />
                      <circle cx={cand.from.x} cy={cand.from.y} r={5} fill={isWinner ? '#10B981' : '#64748B'} />
                      <circle cx={cand.to.x} cy={cand.to.y} r={5} fill="#22D3EE" />
                      <rect
                        x={midX - 30}
                        y={midY - 10}
                        width={60}
                        height={18}
                        rx={4}
                        fill="#090D16"
                        stroke={isWinner ? '#10B981' : '#475569'}
                        strokeWidth={1}
                      />
                      <text
                        x={midX}
                        y={midY + 3}
                        textAnchor="middle"
                        fill={isWinner ? '#6EE7B7' : '#CBD5E1'}
                        fontSize={10}
                        fontFamily="JetBrains Mono, monospace"
                        fontWeight={700}
                      >
                        {cand.distancePx.toFixed(0)}px
                      </text>
                    </g>
                  );
                })}

              {/* Interactive Object Hitboxes & Visibility Mask Badges */}
              {scene.objects.map((obj) => {
                const isSelected = selectedObjectId === obj.id;
                const visPct = Math.round(obj.visibility.visibleFraction * 100);
                const maskStroke =
                  obj.visibility.visibilityClass === 'occluded'
                    ? '#F43F5E'
                    : obj.visibility.visibilityClass === 'partial'
                      ? '#F59E0B'
                      : '#10B981';

                return (
                  <g
                    key={obj.id}
                    className="cursor-pointer"
                    onClick={() => onSelectObject?.(obj)}
                  >
                    <polygon
                      points={obj.polygon.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill={
                        isSelected
                          ? 'rgba(34, 211, 238, 0.28)'
                          : layers.masks && showEvidenceOverlays
                            ? `${maskStroke}26`
                            : 'transparent'
                      }
                      stroke={
                        isSelected
                          ? '#22D3EE'
                          : layers.masks && showEvidenceOverlays
                            ? maskStroke
                            : 'transparent'
                      }
                      strokeWidth={isSelected ? 2.5 : 1.8}
                    />
                    {showEvidenceOverlays && layers.masks && (
                      <g transform={`translate(${obj.cx}, ${obj.cy + obj.height / 2 + 12})`}>
                        <rect
                          x={-24}
                          y={-8}
                          width={48}
                          height={14}
                          rx={3}
                          fill="#090D16"
                          stroke={maskStroke}
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={2}
                          textAnchor="middle"
                          fill="#F8FAFC"
                          fontSize={9}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {visPct}%
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}
