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


export type RiskActionKind =
    | "none"
    | "view_anomaly"
    | "view_season_bounds"
    | "compare_patches"
    | "view_greenup"
    | "view_ponding"
    | "compare_wind"
    | "toggle_stable_low"
    | "view_moisture";

export interface RiskCropContext {
    status?: string;
    source: string;
    crop_label: string | null;
    crop_family?: string | null;
    crop_confirmed: boolean;
    display_label: string;
    note: string | null;
    pending: boolean;
}

export interface RiskPhenology {
    stage_name: string | null;
    stage_group: string | null;
    mapping_version: string | null;
    review_status: string | null;
    available: boolean;
    note?: string | null;
}

export interface RiskSupplement {
    risk_id?: string;
    summary: string;
    card_status?: RiskCardStatus;
    action_kind?: RiskActionKind;
    action_label?: string | null;
    greenup?: Record<string, any> | null;
}

export interface RiskStableLowLayer {
    layer_id: "stable_low_zone";
    title: string;
    risk_id?: string;
    core_area_ha?: number | null;
    core_fraction?: number | null;
    comparable_seasons?: number | null;
    geojson?: GeoJSON.Geometry | null;
    expanding: boolean;
    cause_stated: boolean;
    summary?: string | null;
}

export interface RiskHeadline {
    card_status: RiskCardStatus;
    card_status_label: string;
    summary: string;
    observed_label: string | null;
    action_kind: RiskActionKind;
    action_label: string | null;
    greenup_supplement?: RiskSupplement | null;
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
    alert_eligible?: boolean;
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
    crop_context?: RiskCropContext | null;
    phenology?: RiskPhenology | null;
    layers?: { stable_low_zone?: RiskStableLowLayer | null };
    supplements?: { greenup?: RiskSupplement | null };
}

export interface RiskAlertList {
    land_id: string;
    season_id?: string | null;
    season?: RiskSeason | null;
    crop_context?: RiskCropContext | null;
    phenology?: RiskPhenology | null;
    items: RiskEventView[];
    total: number;
}

export interface RiskMapFocus {
    kind?: "anomaly" | "stable_low" | "ponding" | "wind" | "greenup" | "moisture";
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
    const observed = event?.observed_at;
    if (observed) return observed.slice(0, 10);
    const ev = event?.evidence;
    return (
        ev?.patch_replay?.later_date
        || ev?.patch_replay?.earlier_date
        || ev?.growth_lag?.latest_flag?.date
        || ev?.emergence?.date
        || ev?.ponding?.optical_date
        || ev?.lodging?.post_date
        || ev?.greenup?.midpoint_date
        || ev?.moisture?.date
        || null
    );
}

export function riskMapFocusFromEvent(event: RiskEventView | null | undefined): RiskMapFocus | null {
    if (!event) return null;
    const ev = event.evidence || {};
    if (event.risk_type === "stable_low_zone" || ev.fingerprint?.layer_available) {
        const fp = ev.fingerprint || {};
        if (!fp.geojson) return null;
        return {
            kind: "stable_low",
            geometry: fp.geojson,
            label: "稳定低位区",
        };
    }
    if (event.risk_type === "post_rain_ponding" || ev.ponding) {
        const ponding = ev.ponding || {};
        return {
            kind: "ponding",
            date: ponding.optical_date || ponding.s1_post_date || null,
            compareDate: ponding.s1_pre_date || ponding.rain_end || null,
            geometry: ponding.inundation_geojson || null,
            label: "雨后核查",
        };
    }
    if (event.risk_type === "post_wind_lodging" || ev.lodging) {
        const lodging = ev.lodging || {};
        return {
            kind: "wind",
            date: lodging.post_date || lodging.s1_post_date || null,
            compareDate: lodging.pre_date || lodging.s1_pre_date || lodging.wind_date || null,
            label: "风前风后",
        };
    }
    if (event.risk_type === "greenup_offset" || ev.greenup) {
        return {
            kind: "greenup",
            date: ev.greenup?.midpoint_date || null,
            label: "遥感增绿中点",
        };
    }
    if (event.risk_type === "canopy_moisture" || ev.moisture) {
        return {
            kind: "moisture",
            date: ev.moisture?.date || null,
            label: "冠层水分",
        };
    }
    const lag = ev.growth_lag;
    const replay = ev.patch_replay;
    const emergence = ev.emergence;
    const latest = lag?.latest_flag;
    const geometry = emergence?.patch_geojson || replay?.later_geojson || latest?.patch_geojson || replay?.earlier_geojson || null;
    const compareGeometry = replay?.earlier_geojson || null;
    const date = emergence?.date || replay?.later_date || latest?.date || null;
    const compareDate = replay?.earlier_date || null;
    if (!date && !geometry) return null;
    return {
        kind: "anomaly",
        date,
        compareDate,
        geometry,
        compareGeometry,
        label: emergence?.patch_label || latest?.patch_label || replay?.later_label || replay?.earlier_label || null,
    };
}

export function eventIsAlertEligible(event: RiskEventView | null | undefined): boolean {
    if (!event) return false;
    if (event.alert_eligible != null) return Boolean(event.alert_eligible);
    return Boolean(event.evidence?.alert_eligible);
}

export function cropContextLabel(crop: RiskCropContext | null | undefined): string {
    if (!crop) return "作物待确认";
    return crop.display_label || crop.crop_label || "作物待确认";
}

export function missingDataIsNotClear(status: RiskCardStatus | undefined): boolean {
    return status === "waiting_input" || status === "insufficient_data";
}
