import type { Map as MapLibreMap } from "maplibre-gl";
import { wgs84GeometryToGcj02 } from "@/lib/coordinate-transform";

const SOURCE_A = "season-risk-patch";
const SOURCE_B = "season-risk-patch-compare";
const LAYERS = [
    "season-risk-patch-fill",
    "season-risk-patch-line",
    "season-risk-patch-points",
    "season-risk-patch-compare-line",
    "season-risk-patch-compare-points",
] as const;

function collection(geometry: GeoJSON.Geometry | null | undefined): GeoJSON.FeatureCollection {
    if (!geometry) return { type: "FeatureCollection", features: [] };
    return {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry }],
    };
}

function boundsOf(geometry: GeoJSON.Geometry): [number, number, number, number] | null {
    const coords: number[][] = [];
    const walk = (value: any) => {
        if (!Array.isArray(value)) return;
        if (typeof value[0] === "number" && typeof value[1] === "number") {
            coords.push(value as number[]);
            return;
        }
        value.forEach(walk);
    };
    walk((geometry as any).coordinates);
    if (!coords.length) return null;
    const lons = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

export function clearRiskPatchOverlay(map: MapLibreMap): void {
    for (const id of LAYERS) {
        if (map.getLayer(id)) map.removeLayer(id);
    }
    if (map.getSource(SOURCE_A)) map.removeSource(SOURCE_A);
    if (map.getSource(SOURCE_B)) map.removeSource(SOURCE_B);
}

export type RiskOverlayKind = "anomaly" | "stable_low" | "ponding" | "wind";

const OVERLAY_PAINT: Record<RiskOverlayKind, { fill: string; line: string }> = {
    anomaly: { fill: "#dc2626", line: "#b91c1c" },
    stable_low: { fill: "#57534e", line: "#44403c" },
    ponding: { fill: "#2563eb", line: "#1d4ed8" },
    wind: { fill: "#a16207", line: "#854d0e" },
};

export function applyRiskPatchOverlay(
    map: MapLibreMap,
    current?: GeoJSON.Geometry | null,
    compare?: GeoJSON.Geometry | null,
    useGcj02 = false,
    kind: RiskOverlayKind = "anomaly",
): void {
    if (!map.isStyleLoaded()) return;
    clearRiskPatchOverlay(map);
    if (!current && !compare) return;
    const paint = OVERLAY_PAINT[kind] || OVERLAY_PAINT.anomaly;
    const primary = useGcj02 && current ? wgs84GeometryToGcj02(current) ?? current : current;
    const reference = useGcj02 && compare ? wgs84GeometryToGcj02(compare) ?? compare : compare;
    map.addSource(SOURCE_A, { type: "geojson", data: collection(primary) });
    map.addLayer({
        id: "season-risk-patch-fill",
        type: "fill",
        source: SOURCE_A,
        paint: { "fill-color": paint.fill, "fill-opacity": 0.28 },
    });
    map.addLayer({
        id: "season-risk-patch-line",
        type: "line",
        source: SOURCE_A,
        paint: { "line-color": paint.line, "line-width": 2 },
    });
    // 入库异常像元以 MultiPoint 返回，地图需要用点图层展示。
    map.addLayer({
        id: "season-risk-patch-points",
        type: "circle",
        source: SOURCE_A,
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-color": paint.fill, "circle-radius": 4, "circle-opacity": 0.85 },
    });
    if (reference) {
        map.addSource(SOURCE_B, { type: "geojson", data: collection(reference) });
        map.addLayer({
            id: "season-risk-patch-compare-points",
            type: "circle",
            source: SOURCE_B,
            filter: ["==", ["geometry-type"], "Point"],
            paint: { "circle-color": "#1d4ed8", "circle-radius": 3, "circle-opacity": 0.7 },
        });
        map.addLayer({
            id: "season-risk-patch-compare-line",
            type: "line",
            source: SOURCE_B,
            paint: { "line-color": "#1d4ed8", "line-width": 2, "line-dasharray": [2, 2] },
        });
    }
    const box = primary ? boundsOf(primary) : reference ? boundsOf(reference) : null;
    if (box) {
        map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 48, maxZoom: 16, duration: 600 });
    }
}
