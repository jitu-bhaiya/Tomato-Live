import { useMemo, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import type { LatLng } from '../../shared/types';

export interface MapMarker {
  id: string;
  type: 'restaurant' | 'customer' | 'rider_online' | 'rider_busy' | 'rider_offline';
  label: string;
  sublabel?: string;
  location: LatLng;
  heading?: number;
}

interface LiveCityMapProps {
  markers: MapMarker[];
  route?: LatLng[];
  secondaryRoute?: LatLng[];
  heightClass?: string;
  selectedId?: string | null;
  onSelectMarker?: (id: string) => void;
  title?: string;
}

// Bounding box around Jodhpur center (26.2389, 73.0243)
const DEFAULT_CENTER = { lat: 26.2389, lng: 73.0243 };
const VIEW_W = 800;
const VIEW_H = 460;

export function LiveCityMap({
  markers,
  route,
  secondaryRoute,
  heightClass = 'h-[360px]',
  selectedId,
  onSelectMarker,
  title = 'Live City Map',
}: LiveCityMapProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const bounds = useMemo(() => {
    const pts = markers.map((m) => m.location);
    if (pts.length === 0) {
      return {
        minLat: DEFAULT_CENTER.lat - 0.015,
        maxLat: DEFAULT_CENTER.lat + 0.015,
        minLng: DEFAULT_CENTER.lng - 0.022,
        maxLng: DEFAULT_CENTER.lng + 0.022,
      };
    }
    const lats = pts.map((p) => p.lat);
    const lngs = pts.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latPad = Math.max(0.008, (maxLat - minLat) * 0.28);
    const lngPad = Math.max(0.012, (maxLng - minLng) * 0.28);
    return {
      minLat: minLat - latPad,
      maxLat: maxLat + latPad,
      minLng: minLng - lngPad,
      maxLng: maxLng + lngPad,
    };
  }, [markers]);

  const project = (loc: LatLng) => {
    const nx = (loc.lng - bounds.minLng) / Math.max(0.0001, bounds.maxLng - bounds.minLng);
    const ny = 1 - (loc.lat - bounds.minLat) / Math.max(0.0001, bounds.maxLat - bounds.minLat);
    return {
      x: 56 + nx * (VIEW_W - 112),
      y: 44 + ny * (VIEW_H - 88),
    };
  };

  const buildPolyline = (pts?: LatLng[]) => {
    if (!pts || pts.length < 2) return '';
    return pts
      .map((pt) => {
        const p = project(pt);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ');
  };

  const activeMarker = markers.find((m) => m.id === (hoveredId || selectedId)) ?? null;

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-[#F3F2EE] dark:bg-[#14161A] ${heightClass}`}
      aria-label={title}
    >
      {/* Subtle architectural map grid and roads */}
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-full select-none"
        preserveAspectRatio="xMidYMid slice"
      >
        <g transform={`translate(${VIEW_W / 2 + pan.x}, ${VIEW_H / 2 + pan.y}) scale(${zoom}) translate(${-VIEW_W / 2}, ${-VIEW_H / 2})`}>
          {/* Base city land tone */}
          <rect x="-200" y="-200" width={VIEW_W + 400} height={VIEW_H + 400} className="fill-[#F3F2EE] dark:fill-[#14161A]" />

          {/* Urban parks */}
          <path d="M 110 70 Q 170 40 230 95 Q 200 155 125 140 Z" className="fill-[#E3EDE0] dark:fill-[#1B261C]" />
          <path d="M 570 280 Q 655 260 695 320 Q 645 385 555 350 Z" className="fill-[#E3EDE0] dark:fill-[#1B261C]" />
          <circle cx="420" cy="215" r="34" className="fill-[#E7EFE4] dark:fill-[#1A241B]" />

          {/* Minor neighborhood street grid */}
          {Array.from({ length: 11 }, (_, i) => (
            <line
              key={`v-${i}`}
              x1={i * 80}
              y1={-40}
              x2={i * 80 + 18}
              y2={VIEW_H + 40}
              className="stroke-white dark:stroke-[#1E2228]"
              strokeWidth="4"
            />
          ))}
          {Array.from({ length: 7 }, (_, i) => (
            <line
              key={`h-${i}`}
              x1={-40}
              y1={i * 74}
              x2={VIEW_W + 40}
              y2={i * 74 - 12}
              className="stroke-white dark:stroke-[#1E2228]"
              strokeWidth="4"
            />
          ))}

          {/* Arterial roads */}
          <path
            d="M -20 310 Q 250 260 440 225 T 840 135"
            fill="none"
            className="stroke-[#E3E0D8] dark:stroke-[#262A33]"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <path
            d="M -20 310 Q 250 260 440 225 T 840 135"
            fill="none"
            className="stroke-white dark:stroke-[#2C313C]"
            strokeWidth="8"
            strokeLinecap="round"
          />
          <path
            d="M 210 -20 Q 280 180 390 250 T 520 500"
            fill="none"
            className="stroke-[#E3E0D8] dark:stroke-[#262A33]"
            strokeWidth="10"
            strokeLinecap="round"
          />
          <path
            d="M 210 -20 Q 280 180 390 250 T 520 500"
            fill="none"
            className="stroke-white dark:stroke-[#2C313C]"
            strokeWidth="6"
            strokeLinecap="round"
          />

          {/* Quiet district labels */}
          <text x="148" y="112" className="fill-neutral-400 dark:fill-neutral-600 text-[10px] font-medium tracking-wide">
            Sardarpura Park
          </text>
          <text x="392" y="218" className="fill-neutral-400 dark:fill-neutral-600 text-[10px] font-medium tracking-wide">
            Central Circle
          </text>
          <text x="598" y="330" className="fill-neutral-400 dark:fill-neutral-600 text-[10px] font-medium tracking-wide">
            Ratanada
          </text>

          {/* Secondary route (e.g., rider -> restaurant) */}
          {secondaryRoute && secondaryRoute.length >= 2 && (
            <polyline
              points={buildPolyline(secondaryRoute)}
              fill="none"
              className="stroke-[#FF9F43]"
              strokeWidth="3.5"
              strokeDasharray="6 6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Primary delivery route */}
          {route && route.length >= 2 && (
            <>
              <polyline
                points={buildPolyline(route)}
                fill="none"
                className="stroke-[#E94B3C]/20"
                strokeWidth="10"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <polyline
                points={buildPolyline(route)}
                fill="none"
                className="stroke-[#E94B3C]"
                strokeWidth="3.5"
                strokeDasharray="8 6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Markers */}
          {markers.map((marker) => {
            const p = project(marker.location);
            const isSelected = marker.id === selectedId || marker.id === hoveredId;

            if (marker.type === 'restaurant') {
              return (
                <g
                  key={marker.id}
                  transform={`translate(${p.x}, ${p.y})`}
                  className="cursor-pointer transition-transform"
                  onMouseEnter={() => setHoveredId(marker.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSelectMarker?.(marker.id)}
                >
                  <circle r={isSelected ? 18 : 14} className="fill-[#202124] dark:fill-[#F4F4F2]" />
                  <circle r={isSelected ? 14 : 11} className="fill-[#202124] dark:fill-[#F4F4F2] stroke-white dark:stroke-[#14161A]" strokeWidth="2" />
                  <text textAnchor="middle" dominantBaseline="central" className="fill-white dark:fill-[#202124] text-[10px] font-bold">
                    R
                  </text>
                  <text
                    y={28}
                    textAnchor="middle"
                    className="fill-[#202124] dark:fill-neutral-200 stroke-[#F3F2EE] dark:stroke-[#14161A] text-[10px] font-semibold"
                    style={{ paintOrder: 'stroke', strokeWidth: 3.5 }}
                  >
                    {marker.label.length > 22 ? `${marker.label.slice(0, 21)}…` : marker.label}
                  </text>
                </g>
              );
            }

            if (marker.type === 'customer') {
              return (
                <g
                  key={marker.id}
                  transform={`translate(${p.x}, ${p.y})`}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredId(marker.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSelectMarker?.(marker.id)}
                >
                  <circle r={isSelected ? 20 : 15} className="fill-[#E94B3C]/20" />
                  <circle r={isSelected ? 12 : 10} className="fill-[#E94B3C] stroke-white dark:stroke-[#14161A]" strokeWidth="2.5" />
                  <circle r="3.2" className="fill-white" />
                </g>
              );
            }

            // Rider marker
            const fillColor =
              marker.type === 'rider_online'
                ? '#16A34A'
                : marker.type === 'rider_busy'
                  ? '#FF9F43'
                  : '#9CA3AF';
            return (
              <g
                key={marker.id}
                transform={`translate(${p.x}, ${p.y})`}
                className="cursor-pointer transition-all duration-700 ease-out"
                onMouseEnter={() => setHoveredId(marker.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSelectMarker?.(marker.id)}
              >
                <circle r={isSelected ? 22 : 17} fill={fillColor} fillOpacity="0.18" />
                <g transform={`rotate(${marker.heading ?? 0})`}>
                  <polygon
                    points="0,-13 9,9 0,5 -9,9"
                    fill={fillColor}
                    className="stroke-white dark:stroke-[#14161A]"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                </g>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Map zoom & pan controls */}
      <div className="absolute top-3 right-3 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.25).toFixed(2))))}
          aria-label="Zoom in map"
          className="w-8 h-8 rounded-lg bg-white/95 dark:bg-[#1E2025]/95 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 shadow-sm"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.8, Number((z - 0.25).toFixed(2))))}
          aria-label="Zoom out map"
          className="w-8 h-8 rounded-lg bg-white/95 dark:bg-[#1E2025]/95 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 shadow-sm"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          aria-label="Reset map view"
          className="w-8 h-8 rounded-lg bg-white/95 dark:bg-[#1E2025]/95 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 shadow-sm"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Legend */}
      <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-white/92 dark:bg-[#181A1F]/92 border border-neutral-200/80 dark:border-neutral-700/80 text-[11px] font-medium text-neutral-600 dark:text-neutral-300 backdrop-blur-sm">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#202124] dark:bg-[#F4F4F2]" />
          Restaurant
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#E94B3C]" />
          Customer
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
          Available rider
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FF9F43]" />
          On delivery
        </span>
      </div>

      {/* Hover / Selected Marker tooltip */}
      {activeMarker && (
        <div className="absolute top-3 left-3 max-w-[230px] px-3 py-2 rounded-xl bg-white/95 dark:bg-[#1A1C21]/95 border border-neutral-200 dark:border-neutral-700 shadow-sm backdrop-blur-sm">
          <div className="text-xs font-semibold text-[#202124] dark:text-[#F4F4F2] truncate">
            {activeMarker.label}
          </div>
          {activeMarker.sublabel && (
            <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
              {activeMarker.sublabel}
            </div>
          )}
          <div className="text-[10px] font-mono tabular-nums text-neutral-400 mt-1">
            {activeMarker.location.lat.toFixed(4)}, {activeMarker.location.lng.toFixed(4)}
          </div>
        </div>
      )}
    </div>
  );
}
