/** 长势页「本季风险」卡的类型、深链和请求。 */

export type RiskCardStatus =
    | "observed_anomaly"
    | "waiting_input"
    | "insufficient_data"
    | "recovered"
    | "no_new_risk";

export interface RiskSeason {
    season_id: string;
    start_date: string;
    end_date: string | null;
    crop_label: string | null;
    crop_confirmed: boolean;
    attribution_source: string;
    confidence: string | null;
}

export interface RiskHeadline {
    card_status: RiskCardStatus;
    card_status_label: string;
    summary: string;
    observed_label: string | null;
    action_kind: "none" | "view_anomaly" | "view_season_bounds" | "compare_patches";
    action_label: string | null;
}

export interface RiskEventView {
    risk_id: string;
    season_id: string;
    risk_type: string;
    event_key?: string;
    lifecycle: string;
    judgment_status?: string;
    card_status?: RiskCardStatus;
    card_status_label?: string;
    summary?: string | null;
    action_kind?: RiskHeadline["action_kind"];
    action_label?: string | null;
    observed_at?: string | null;
    available_at?: string;
    evaluated_at?: string;
    published_at?: string | null;
    as_of?: string;
    evidence?: Record<string, any> | null;
}

export interface RiskEvidenceScene {
    source_id: string;
    source_type: string;
    observed_at: string | null;
    available_at: string;
    qualified: boolean;
    is_decloud: boolean;
    gap_days: number | null;
    quality: Record<string, any> | null;
}

export interface RiskSummary {
    land_id: string;
    season: RiskSeason | null;
    seasons: RiskSeason[];
    next_season?: RiskSeason | null;
    headline: RiskHeadline;
    primary: RiskEventView | null;
    events: RiskEventView[];
    other_event_count: number;
    history: RiskEventView[];
    evidence_scenes: RiskEvidenceScene[];
    attribution: {
        windows: RiskSeason[];
        unconfirmed_dual?: boolean;
        crop_confirmed?: boolean;
        attribution_source?: string | null;
    };
}

export interface RiskMapFocus {
    date?: string | null;
    compareDate?: string | null;
    geometry?: GeoJSON.Geometry | null;
    compareGeometry?: GeoJSON.Geometry | null;
    label?: string | null;
}

export function readRiskDeepLink(searchParams: URLSearchParams): {
    seasonId: string | null;
    riskId: string | null;
} {
    const seasonId = searchParams.get("seasonId")?.trim() || null;
    const riskId = searchParams.get("riskId")?.trim() || null;
    return { seasonId, riskId };
}

export function applyRiskDeepLinkParams(
    searchParams: URLSearchParams,
    seasonId?: string | null,
    riskId?: string | null,
): void {
    if (seasonId) searchParams.set("seasonId", seasonId);
    else searchParams.delete("seasonId");
    if (riskId) searchParams.set("riskId", riskId);
    else searchParams.delete("riskId");
}

export function fieldRiskHref(opts: {
    farmId?: string | null;
    fieldId: string;
    seasonId?: string | null;
    riskId?: string | null;
}): string {
    const params = new URLSearchParams();
    if (opts.farmId) params.set("farmId", opts.farmId);
    params.set("fieldId", opts.fieldId);
    applyRiskDeepLinkParams(params, opts.seasonId, opts.riskId);
    return `/farms/fields/detail?${params.toString()}`;
}

export function observationDateFromRisk(event: RiskEventView | null | undefined): string | null {
    const replay = event?.evidence?.patch_replay;
    const lag = event?.evidence?.growth_lag;
    if (replay?.later_date && event?.action_kind === "compare_patches") return replay.later_date;
    if (lag?.status_observation_date) return lag.status_observation_date;
    const observed = event?.observed_at;
    if (observed) {
        const time = new Date(observed);
        if (Number.isFinite(time.getTime())) {
            return time.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
        }
    }
    return replay?.later_date || replay?.earlier_date || lag?.latest_flag?.date || null;
}

export function riskMapFocusFromEvent(
    event: RiskEventView | null | undefined,
    period: "later" | "earlier" = "later",
): RiskMapFocus | null {
    if (!event) return null;
    const lag = event.evidence?.growth_lag;
    const replay = event.evidence?.patch_replay;
    const latest = lag?.latest_flag;
    // 主图和轮廓要随日期一起交换，缺少前期几何时不拿后期来填充。
    const earlier = period === "earlier" && Boolean(replay?.earlier_date);
    const geometry = earlier ? replay?.earlier_geojson : replay?.later_geojson ?? latest?.patch_geojson;
    const compareGeometry = earlier ? replay?.later_geojson : replay?.earlier_geojson;
    const date = earlier ? replay?.earlier_date : replay?.later_date ?? latest?.date ?? observationDateFromRisk(event);
    const compareDate = earlier ? replay?.later_date : replay?.earlier_date;
    if (!date && !geometry) return null;
    return {
        date,
        compareDate,
        geometry,
        compareGeometry,
        label: (earlier ? replay?.earlier_label : replay?.later_label || latest?.patch_label) || null,
    };
}

export function missingDataIsNotClear(status: RiskCardStatus | undefined): boolean {
    return status === "waiting_input" || status === "insufficient_data";
}
