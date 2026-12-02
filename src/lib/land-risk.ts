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
    first_observed_at?: string | null;
    last_observed_at?: string | null;
    evidence?: Record<string, any> | null;
    alert_eligible?: boolean;
    season?: Pick<RiskSeason, "season_id" | "start_date" | "end_date" | "crop_label" | "crop_confirmed"> | null;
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

export type RiskChartSeries = "ndvi" | "ndmi" | "mndwi" | "vv";

export interface RiskMapFocus {
    series?: RiskChartSeries;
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
    const observed = shanghaiCalendarDate(event?.observed_at);
    if (observed || event?.risk_type === "season_status") return observed;
    const evidence = event?.evidence;
    switch (event?.risk_type) {
        case "post_rain_ponding":
            return evidence?.ponding?.date || evidence?.ponding?.optical_date || evidence?.ponding?.s1_post_date || null;
        case "post_wind_lodging":
            return evidence?.lodging?.date || evidence?.lodging?.post_date || evidence?.lodging?.s1_post_date || null;
        case "greenup_offset":
            return evidence?.greenup?.midpoint_date || null;
        case "emergence_gap":
            return evidence?.emergence?.date || null;
        case "canopy_moisture":
            return evidence?.moisture?.date || null;
        case "patch_expansion":
            return evidence?.patch_replay?.later_date || null;
        case "growth_lag":
            return evidence?.growth_lag?.status_observation_date || evidence?.growth_lag?.latest_flag?.date || null;
        default:
            return null;
    }
}

export function riskMapFocusFromEvent(
    event: RiskEventView | null | undefined,
    period: "later" | "earlier" = "later",
): RiskMapFocus | null {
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
    if (event.risk_type === "post_rain_ponding" || (event.action_kind === "view_ponding" && ev.ponding)) {
        const ponding = ev.ponding || {};
        return {
            kind: "ponding",
            date: ponding.optical_date || ponding.s1_post_date || null,
            series: ponding.optical_date ? "mndwi" : "vv",
            compareDate: ponding.s1_pre_date || ponding.rain_end || null,
            geometry: ponding.inundation_geojson || null,
            label: "雨后核查",
        };
    }
    if (event.risk_type === "post_wind_lodging" || (event.action_kind === "compare_wind" && ev.lodging)) {
        const lodging = ev.lodging || {};
        const useRadar = !(lodging.pre_date && lodging.post_date) && Boolean(lodging.s1_pre_date && lodging.s1_post_date);
        const post: string | null = (useRadar ? lodging.s1_post_date : lodging.post_date) || null;
        const pre: string | null = (useRadar ? lodging.s1_pre_date : lodging.pre_date) || null;
        // 风前风后使用同一传感器图层，缺失的日期不由大风日代替。
        return {
            kind: "wind",
            series: useRadar ? "vv" : "ndvi",
            date: period === "earlier" ? pre : post,
            compareDate: period === "earlier" ? post : pre,
            label: "风前风后",
        };
    }
    if (event.risk_type === "greenup_offset" || (event.action_kind === "view_greenup" && ev.greenup)) {
        return {
            kind: "greenup",
            date: ev.greenup?.midpoint_date || null,
            label: "遥感增绿中点",
        };
    }
    if (event.risk_type === "canopy_moisture" || (event.action_kind === "view_moisture" && ev.moisture)) {
        return {
            kind: "moisture",
            series: "ndmi",
            date: ev.moisture?.date || null,
            label: "冠层水分",
        };
    }
    const lag = ev.growth_lag;
    const replay = ev.patch_replay;
    const emergence = event.risk_type === "emergence_gap" || ev.headline_risk_type === "emergence_gap" ? ev.emergence : null;
    const latest = lag?.latest_flag;
    // 主图和轮廓要随日期一起交换，缺少前期几何时不拿后期来填充。
    const earlier = period === "earlier" && Boolean(replay?.earlier_date);
    const geometry = earlier ? replay?.earlier_geojson : emergence?.patch_geojson ?? replay?.later_geojson ?? latest?.patch_geojson;
    const compareGeometry = earlier ? replay?.later_geojson : replay?.earlier_geojson;
    const date = earlier ? replay?.earlier_date : emergence?.date ?? replay?.later_date ?? latest?.date
        ?? (event.risk_type === "emergence_gap" ? null : observationDateFromRisk(event));
    const compareDate = earlier ? replay?.later_date : replay?.earlier_date;
    if (!date && !geometry) return null;
    return {
        kind: "anomaly",
        date,
        compareDate,
        geometry,
        compareGeometry,
        label: (earlier ? replay?.earlier_label : emergence?.patch_label || replay?.later_label || latest?.patch_label) || null,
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


/** 长势折线图的生育期色带必须使用风险卡「两季边界」，不要用自动识别窗口。 */
export function chartWindowsFromSeasonBounds(
    windows: ReadonlyArray<{ start_date?: string | null; end_date?: string | null }> | null | undefined,
): Array<{ start_date: string; end_date: string }> {
    return (windows ?? []).flatMap((window) => {
        const start = window.start_date || "";
        const end = window.end_date || "";
        return start && end && start <= end ? [{ start_date: start, end_date: end }] : [];
    });
}

/** 有判断或方案作物名时展示作物名；只有未命名窗口才显示作物待确认。 */
export function seasonCropDisplay(
    season: { crop_label?: string | null; crop_confirmed?: boolean } | null | undefined,
    judgedPrefix = "判断为",
): { label: string | null; pending: boolean } {
    const crop = season?.crop_label?.trim() || "";
    if (!crop) return { label: null, pending: true };
    if (season?.crop_confirmed) return { label: crop, pending: false };
    return { label: `${judgedPrefix}${crop}`, pending: false };
}


export function shanghaiCalendarDate(value: string | null | undefined): string | null {
    if (!value) return null;
    const text = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const time = new Date(text);
    if (!Number.isFinite(time.getTime())) return null;
    return time.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

/** 评估截面只用于兜底展示，不能作为风险的实际观测日。 */
export function riskObservedDate(event: RiskEventView | null | undefined): string | null {
    return observationDateFromRisk(event);
}

export function riskTimelineDate(event: RiskEventView | null | undefined) {
    const observed = riskObservedDate(event);
    if (observed) return { date: observed, label: "observedOn" as const };
    const cutoff = shanghaiCalendarDate(event?.as_of);
    return cutoff ? { date: cutoff, label: "evaluatedThrough" as const } : null;
}

export function seasonFromEvent(
    event: RiskEventView | null | undefined,
    seasons: RiskSeason[] = [],
): Pick<RiskSeason, "season_id" | "start_date" | "end_date" | "crop_label" | "crop_confirmed"> | null {
    if (event?.season?.start_date) return event.season;
    const found = seasons.find((item) => item.season_id === event?.season_id);
    return found ?? null;
}

export function groupRiskEventsBySeason(
    items: RiskEventView[],
    seasons: RiskSeason[] = [],
): Array<{
    seasonId: string;
    season: Pick<RiskSeason, "season_id" | "start_date" | "end_date" | "crop_label" | "crop_confirmed"> | null;
    items: RiskEventView[];
}> {
    const groups = new Map<string, {
        season: Pick<RiskSeason, "season_id" | "start_date" | "end_date" | "crop_label" | "crop_confirmed"> | null;
        items: RiskEventView[];
    }>();
    for (const item of items) {
        const season = seasonFromEvent(item, seasons);
        const seasonId = season?.season_id || item.season_id || "unknown";
        const group = groups.get(seasonId) ?? { season, items: [] };
        if (!group.season && season) group.season = season;
        group.items.push(item);
        groups.set(seasonId, group);
    }
    const result = [...groups.entries()].map(([seasonId, group]) => ({
        seasonId,
        season: group.season,
        items: [...group.items].sort((a, b) => (riskTimelineDate(b)?.date || "").localeCompare(riskTimelineDate(a)?.date || "")),
    }));
    result.sort((a, b) => (b.season?.start_date || "").localeCompare(a.season?.start_date || ""));
    return result;
}

export const RISK_TYPE_KEYS = {
    growth_lag: "typeGrowthLag",
    patch_expansion: "typePatchReplay",
    dual_season: "typeDualSeason",
    season_status: "typeSeasonStatus",
    greenup_offset: "typeGreenup",
    emergence_gap: "typeEmergence",
    stable_low_zone: "typeStableLow",
    post_rain_ponding: "typePonding",
    canopy_moisture: "typeMoisture",
    post_wind_lodging: "typeLodging",
} as const;

export function riskTypeMessageKey(riskType: string | null | undefined): string {
    return RISK_TYPE_KEYS[riskType as keyof typeof RISK_TYPE_KEYS] || "typeOther";
}
