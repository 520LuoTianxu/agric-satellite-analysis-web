import type { LandStat } from "@/lib/api";
import { isDecloudProduct, isGoodDecloudQuality } from "@/lib/agri-classify";

export type NdviRealisticFilterOpts = {
    seasonWindows?: ReadonlyArray<{ start_date: string; end_date: string }>;
};

/** Rules 1–2: flagged unreliable or parcel/STAC cloud cover above agri skip threshold. */
export function isBasicUnreliableNdviPoint(
    point: Pick<LandStat, "may_be_unreliable" | "cloud_cover" | "decloud_quality" | "product_source" | "scene_id">,
): boolean {
    if (point.may_be_unreliable === true) return true;
    // 去云景可能保留原景云量，重建结果本身以产品质量判定。
    if (isDecloudProduct({ source: point.product_source, scene_id: point.scene_id })) {
        return !isGoodDecloudQuality(point.decloud_quality);
    }
    const cc = point.cloud_cover;
    return cc != null && Number.isFinite(cc) && cc > 30;
}

function median(values: number[]): number | null {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid]!;
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Up to 2 nearest reliable neighbors on each side (skip basic-unreliable points). */
function neighborMeans(stats: LandStat[], index: number, start: string, end: string): number[] {
    const out: number[] = [];
    let taken = 0;
    for (let i = index - 1; i >= 0 && taken < 2; i--) {
        const s = stats[i]!;
        if (s.date < start || s.date > end || isBasicUnreliableNdviPoint(s)) continue;
        const m = s.mean;
        if (typeof m === "number" && Number.isFinite(m)) {
            out.push(m);
            taken++;
        }
    }
    taken = 0;
    for (let i = index + 1; i < stats.length && taken < 2; i++) {
        const s = stats[i]!;
        if (s.date < start || s.date > end || isBasicUnreliableNdviPoint(s)) continue;
        const m = s.mean;
        if (typeof m === "number" && Number.isFinite(m)) {
            out.push(m);
            taken++;
        }
    }
    return out;
}

/** 只在同一茬内比较异常低点，换茬低谷不应用旺长时的邻点判断。 */
export function isUnrealisticNdviPoint(
    point: LandStat,
    allStats: LandStat[],
    index: number,
    opts: NdviRealisticFilterOpts = {},
): boolean {
    if (isBasicUnreliableNdviPoint(point)) return true;

    const mean = point.mean;
    if (!(typeof mean === "number" && Number.isFinite(mean)) || mean >= 0.08) {
        return false;
    }

    const window = opts.seasonWindows?.find(({ start_date, end_date }) =>
        start_date && start_date <= point.date && point.date <= end_date,
    );
    if (!window) return false;

    const med = median(neighborMeans(allStats, index, window.start_date, window.end_date));
    return med != null && med >= 0.35;
}

/** Drop unrealistic points; preserves order of `stats`. */
export function filterRealisticNdviStats(
    stats: LandStat[],
    opts: NdviRealisticFilterOpts = {},
): LandStat[] {
    return stats.filter((point, index) => !isUnrealisticNdviPoint(point, stats, index, opts));
}
