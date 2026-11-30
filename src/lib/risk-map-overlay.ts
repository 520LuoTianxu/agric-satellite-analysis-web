import type { Map as MapLibreMap } from "maplibre-gl";
import { wgs84GeometryToGcj02 } from "@/lib/coordinate-transform";

const SOURCE_A = "season-risk-patch";
const SOURCE_B = "season-risk-patch-compare";
const LAYERS = [
    "season-risk-patch-fill",
    "season-risk-patch-line",
    "season-risk-patch-compare-line",
] as const;

function collection(geometry: GeoJSON.Geometry | null | undefined): GeoJSON.FeatureCollection {
    if (!geometry) return { type: "FeatureCollection", features: [] };
    const converted = wgs84GeometryToGcj02(geometry) ?? geometry;
    return {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: converted }],
    };
}

function boundsOf(geometry: GeoJSON.Geometry): [number, number, number, number] | null {
    const converted = wgs84GeometryToGcj02(geometry) ?? geometry;
    const coords: number[][] = [];
    const walk = (value: any) => {
        if (!Array.isArray(value)) return;
        if (typeof value[0] === "number" && typeof value[1] === "number") {
            coords.push(value as number[]);
            return;
        }
        value.forEach(walk);
    };
    walk((converted as any).coordinates);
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

export function applyRiskPatchOverlay(
    map: MapLibreMap,
    current?: GeoJSON.Geometry | null,
    compare?: GeoJSON.Geometry | null,
): void {
    if (!map.isStyleLoaded()) return;
    clearRiskPatchOverlay(map);
    if (!current && !compare) return;
    map.addSource(SOURCE_A, { type: "geojson", data: collection(current) });
    map.addLayer({
        id: "season-risk-patch-fill",
        type: "fill",
        source: SOURCE_A,
        paint: { "fill-color": "#dc2626", "fill-opacity": 0.28 },
    });
    map.addLayer({
        id: "season-risk-patch-line",
        type: "line",
        source: SOURCE_A,
        paint: { "line-color": "#b91c1c", "line-width": 2 },
    });
    if (compare) {
        map.addSource(SOURCE_B, { type: "geojson", data: collection(compare) });
        map.addLayer({
            id: "season-risk-patch-compare-line",
            type: "line",
            source: SOURCE_B,
            paint: { "line-color": "#1d4ed8", "line-width": 2, "line-dasharray": [2, 2] },
        });
    }
    const box = current ? boundsOf(current) : compare ? boundsOf(compare) : null;
    if (box) {
        map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 48, maxZoom: 16, duration: 600 });
    }
}
