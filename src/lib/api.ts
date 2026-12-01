import { resolveGatewayUrl } from "@/lib/api-origin";
import { autumnEmergencePath, normalizeEmergenceMap, normalizeEmergenceSummary } from "@/lib/emergence";
import { buildLandWeatherPath } from "@/lib/land-weather";
import { getAlertSession } from "@/lib/alert-session";
import type { RiskAlertList, RiskSummary, RiskEventView } from "@/lib/land-risk";
import { mutate as mutateCache } from "swr";
import { AUTH_KEYS, getBmsToken, getItem } from "@/lib/auth/storage";
import { readJointLoginData } from "@/lib/auth/session";
import { getXiangheLandSession, xiangheLandHeaders } from "@/lib/auth/xianghe-land";

/**
 * agric-satellite-analysis API client.
 *
 * JWT / X-Org-Id are optional after the agric-satellite-analysis auth removal (API AUTH_DISABLED).
 * All methods return typed responses; throws on HTTP errors.
 */

/**
 * Resolve API base URL.
 * 默认使用同源 `/satellite-api`，本地由 Next rewrite 代理；测试静态构建开启
 * 直连后，会在这里拼接测试卫星网关地址，避免依赖部署端反向代理。
 */
export function getApiBase(): string {
    const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");
    const defaultApi = "/satellite-api";
    const raw = process.env.NEXT_PUBLIC_API_URL || defaultApi;
    if (typeof window !== "undefined") {
        if (raw.startsWith("/")) {
            // 兼容旧构建参数 /v1 和 /{frontend-prefix}/v1，统一切换到新的 API 网关前缀。
            const normalized = raw.replace(/\/$/, "");
            const legacyPaths = new Set(["/v1", basePath ? `${basePath}/v1` : ""]);
            legacyPaths.delete("");
            const apiPath = legacyPaths.has(normalized) ? defaultApi : normalized || defaultApi;
            return resolveGatewayUrl(apiPath, "satellite");
        }
        try {
            const u = new URL(raw);
            if (
                (u.hostname === "localhost" || u.hostname === "127.0.0.1") &&
                (raw.includes(":8000"))
            ) {
                return defaultApi;
            }
        } catch {
            /* keep raw */
        }
    }
    return resolveGatewayUrl(raw.replace(/\/$/, ""), "satellite");
}

/** Auth/org headers removed — API AUTH_DISABLED; no JWT / X-Org-Id. */
export function getOrgId(): string | null {
    return null;
}

export function setOrgId(_orgId: string) {
    /* no-op: org localStorage removed */
}

export class ApiError extends Error {
    status: number;
    detail: string;
    constructor(status: number, detail: string) {
        super(detail);
        this.status = status;
        this.detail = detail;
    }
}


/** Same login-state Bearer used by agric-api / other authenticated pages. */
export function getSatelliteAuthHeaders(): Record<string, string> {
    const xianghe = getXiangheLandSession();
    if (xianghe) return xiangheLandHeaders(xianghe);
    const token =
        getItem(AUTH_KEYS.agricAdminToken) ||
        getItem(AUTH_KEYS.farmAdminToken) ||
        getItem(AUTH_KEYS.adminToken) ||
        getItem(AUTH_KEYS.accessToken) ||
        getItem(AUTH_KEYS.sldToken) ||
        "";
    if (!token) return {};
    const baseId = readJointLoginData()?.xiangheBaseId;
    return {
        Authorization: `Bearer ${token.replace(/^Bearer\s+/i, "")}`,
        ...(baseId ? { "Hr-Base-Id": baseId } : {}),
    };
}

/** Core fetch wrapper - adds Authorization + X-Org-Id headers. */
async function apiFetch<T>(
    path: string,
    opts: RequestInit & { orgId?: string | null; skipOrg?: boolean } = {},
): Promise<T> {
    const { orgId: _orgId, skipOrg: _skipOrg, ...fetchOpts } = opts;
    const headers: Record<string, string> = {
        ...getSatelliteAuthHeaders(),
        ...(fetchOpts.headers as Record<string, string>),
    };

    // Don't set Content-Type for FormData
    if (!(fetchOpts.body instanceof FormData) && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
    }

    const res = await fetch(`${getApiBase()}${path}`, { ...fetchOpts, headers });

    if (!res.ok) {
        let detail = res.statusText;
        try {
            const body = await res.json();
            detail = body.detail || JSON.stringify(body);
        } catch { }
        throw new ApiError(res.status, detail);
    }

    if (res.status === 204) return undefined as T;
    return res.json();
}

/** Authenticated binary/CSV download → triggers browser save. */
async function apiDownload(path: string, fallbackName: string): Promise<void> {
    const res = await fetch(`${getApiBase()}${path}`, { headers: getSatelliteAuthHeaders() });
    if (!res.ok) {
        let detail = res.statusText;
        try {
            const body = await res.json();
            detail = body.detail || JSON.stringify(body);
        } catch { /* ignore */ }
        throw new ApiError(res.status, detail);
    }
    const blob = await res.blob();
    const cd = res.headers.get("Content-Disposition") || "";
    const m = /filename="([^"]+)"/.exec(cd);
    const filename = m?.[1] || fallbackName;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

// ── Types ────────────────────────────────────────────────────────────

export interface Paginated<T> {
    items: T[];
    total: number;
    limit: number;
    offset: number;
}

export interface Org {
    id: string;
    name: string;
    created_by: string;
    created_at: string;
}

export interface OrgDetail extends Org {
    member_count: number;
    farm_count: number;
    land_count: number;
}

/** Blast radius of a workspace deletion, shown before the owner confirms. */
export interface OrgDeletionImpact {
    farm_count: number;
    land_count: number;
    history_months: number;
    scouting_count: number;
}

export interface OrgBrief {
    id: string;
    name: string;
    role: string;
}

export interface UserMe {
    id: string;
    email: string;
    name: string;
    avatar_url: string | null;
    created_at: string;
    orgs: OrgBrief[];
}

export interface Member {
    id: string;
    user_id: string;
    email: string;
    name: string;
    role: string;
    created_at: string;
}

export interface Invite {
    id: string;
    org_id: string;
    email: string;
    role: string;
    status: string;
    invited_by_name: string | null;
    created_at: string;
}

export interface Farm {
    id: string;
    org_id: string;
    name: string;
    country: string | null;
    region: string | null;
    timezone: string | null;
    created_at: string;
    updated_at: string;
}

/** 唯一地块主表返回值；所有下游资源都使用 land_id 关联它。 */
export interface LandParcel {
    land_id: string;
    source_parcel_id: string | null;
    tile_id: string;
    virtual_tile_id: string | null;
    project_key: string | null;
    tile_assignment_type: string | null;
    tile_anchor_land_id: string | null;
    farm_id: string | null;
    land_name: string | null;
    group_id: string | null;
    group_name: string | null;
    org_code: string | null;
    org_name: string | null;
    base_id: string | null;
    province_code: string | null;
    province_name: string | null;
    city_code: string | null;
    city_name: string | null;
    county_code: string | null;
    county_name: string | null;
    town_code: string | null;
    town_name: string | null;
    village_code: string | null;
    village_name: string | null;
    land_area_mu: number | null;
    soil_property: string | null;
    current_batch: string | null;
    land_status: string | null;
    source_update_time: string | null;
    boundary_geojson: GeoJSON.Geometry;
    boundary_srid: number;
    min_lon: number;
    min_lat: number;
    max_lon: number;
    max_lat: number;
    geom: GeoJSON.Geometry | null;
    area_ha: number | null;
    crop_type: string | null;
    season: string | null;
    tags_json: string[] | null;
    source_properties: Record<string, any> | null;
    source_file: string | null;
    source_feature_index: number | null;
    created_at: string;
    updated_at: string;
}

export interface LandParcelImportResult {
    imported: number;
    errors: string[];
}

// ── Index Configuration ──────────────────────────────────────────────

export type IndexType = "NDVI" | "EVI" | "SAVI" | "NDWI" | "NDMI" | "NDRE" | "CIRE" | "MNDWI" | "VV" | "VH";

export interface IndexConfig {
    label: string;
    colormap: string;
    rescaleMin: number;
    rescaleMax: number;
    /** CSS background for legends - references the ramp tokens so the
        legend and the TiTiler colormap can never drift apart. */
    gradient: string;
    threshold: number;
}

export const INDEX_CONFIG: Record<IndexType, IndexConfig> = {
    NDVI: {
        label: "NDVI",
        colormap: "rdylgn",
        rescaleMin: -0.2,
        rescaleMax: 0.9,
        gradient: "var(--ramp-vegetation)",
        threshold: 0.3,
    },
    EVI: {
        label: "EVI",
        colormap: "rdylgn",
        // Wider than historical 0.8 — EVI often exceeds 1.0; avoid chart maxing
        rescaleMin: -0.2,
        rescaleMax: 1.2,
        gradient: "var(--ramp-vegetation)",
        threshold: 0.2,
    },
    SAVI: {
        label: "SAVI",
        colormap: "rdylgn",
        rescaleMin: -0.2,
        rescaleMax: 0.8,
        gradient: "var(--ramp-vegetation)",
        threshold: 0.25,
    },
    NDWI: {
        label: "NDWI",
        colormap: "rdbu",
        rescaleMin: -0.5,
        rescaleMax: 0.5,
        gradient: "var(--ramp-water)",
        threshold: 0.0,
    },
    NDMI: {
        label: "NDMI",
        colormap: "rdylgn",
        rescaleMin: -0.5,
        rescaleMax: 0.5,
        gradient: "var(--ramp-vegetation)",
        threshold: 0.0,
    },
    NDRE: {
        label: "NDRE",
        colormap: "rdylgn",
        rescaleMin: -0.2,
        rescaleMax: 0.8,
        gradient: "var(--ramp-vegetation)",
        threshold: 0.2,
    },
    CIRE: {
        label: "CIRE",
        colormap: "rdylgn",
        rescaleMin: 0,
        rescaleMax: 1.5,
        gradient: "var(--ramp-vegetation)",
        threshold: 0.2,
    },
    MNDWI: {
        label: "MNDWI",
        colormap: "rdbu",
        rescaleMin: -0.5,
        rescaleMax: 0.5,
        gradient: "var(--ramp-water)",
        threshold: 0.0,
    },
    VV: {
        label: "VV",
        colormap: "viridis",
        // Sentinel-1 σ⁰ approx in dB (typical agri range)
        rescaleMin: -25,
        rescaleMax: 0,
        gradient: "var(--ramp-water)",
        threshold: -18,
    },
    VH: {
        label: "VH",
        colormap: "viridis",
        rescaleMin: -30,
        rescaleMax: -5,
        gradient: "var(--ramp-water)",
        threshold: -22,
    },
};

export const ALL_INDEX_TYPES: IndexType[] = [
    "NDVI",
    "EVI",
    "SAVI",
    "NDWI",
    "NDMI",
    "NDRE",
    "CIRE",
    "MNDWI",
    "VV",
    "VH",
];

// ── Monitoring Types ─────────────────────────────────────────────────

export interface RasterLayer {
    id: string;
    land_id: string;
    layer_type: string;
    satellite: string;
    date: string;
    cog_uri: string;
    tile_url: string | null;
    min: number | null;
    max: number | null;
    params_json: Record<string, any> | null;
    provenance_json: Record<string, any> | null;
    created_at: string;
}

export interface LandStat {
    id: string;
    land_id: string;
    date: string;
    mean: number | null;
    median: number | null;
    min: number | null;
    max: number | null;
    p10: number | null;
    p90: number | null;
    stddev: number | null;
    quality_score: number | null;
    quality_score_method?: string | null;
    created_at: string;
    /** Parcel or STAC cloud cover % when this point comes from agri scenes. */
    cloud_cover?: number | null;
    /** good | fair | bad; omitted for raw clear scenes. */
    decloud_quality?: string | null;
    decloud_reasons?: string[] | null;
    /** stac_direct or uncrtaints_decloud */
    product_source?: string | null;
    scene_id?: string | null;
    /** Unused decloud product for the same date (marked overlay, not the official line). */
    decloud_alt?: boolean;
    /** Fair/bad decloud: stored but may be unreliable. */
    may_be_unreliable?: boolean;
}

export interface NdviJob {
    id: string;
    land_id: string | null;
    type: string;
    status: string;
    progress_json: Record<string, any> | null;
    error: string | null;
    created_at: string;
    started_at: string | null;
    finished_at: string | null;
}

/** Open alert counts across the workspace, independent of paging. */
export interface AlertSummary {
    open_total: number;
    unread_total: number;
    high: number;
    medium: number;
    low: number;
}

export interface Alert {
    id: string;
    land_id: string;
    date: string;
    severity: string;
    rule_name: string;
    rule_params_json: Record<string, any> | null;
    message: string;
    status: string;
    index_type: string | null;
    weather_context: Record<string, any> | null;
    soil_context: Record<string, any> | null;
    created_at: string;
    is_read?: boolean | null;
    read_at?: string | null;
    /** Resolved by the API at query time, not stored on the alert. Null
     *  when the field or farm has been deleted. */
    land_name: string | null;
    farm_id: string | null;
    farm_name: string | null;
    season_id?: string | null;
    risk_id?: string | null;
}

// ── Scouting Types ───────────────────────────────────────────────

export interface ScoutingObservation {
    id: string;
    land_id: string;
    alert_id: string | null;
    geom_point: GeoJSON.Point | null;
    title: string;
    note: string | null;
    tags: string[] | null;
    photo_uri: string | null;
    weather_snapshot: Record<string, any> | null;
    created_by: string;
    created_at: string;
}

export interface ScoutingCreate {
    geom_point: { type: "Point"; coordinates: [number, number] };
    title: string;
    note?: string;
    tags?: string[];
    photo_uri?: string;
    alert_id?: string;
}

export interface ScoutingUpdate {
    title?: string;
    note?: string;
    tags?: string[];
}

// ── Weather Types ────────────────────────────────────────────────

export interface WeatherDaily {
    date: string;
    temperature_2m_min: number | null;
    temperature_2m_max: number | null;
    temperature_2m_mean: number | null;
    precipitation_sum: number | null;
    et0_fao_mm: number | null;
    soil_temperature_0cm: number | null;
    soil_temperature_6cm: number | null;
    soil_temperature_18cm: number | null;
    soil_temperature_54cm: number | null;
    soil_moisture_0_1cm: number | null;
    soil_moisture_1_3cm: number | null;
    soil_moisture_3_9cm: number | null;
    soil_moisture_9_27cm: number | null;
    soil_moisture_27_81cm: number | null;
    vapor_pressure_deficit: number | null;
    shortwave_radiation_sum: number | null;
    wind_speed_10m_max: number | null;
    cloud_cover_mean: number | null;
    gdd_daily: number | null;
    gdd_cumulative: number | null;
    water_balance_30d_mm: number | null;
    drought_index: number | null;
    heat_stress_flag: boolean | null;
}

export interface WeatherForecastDay {
    date: string;
    temperature_2m_min: number | null;
    temperature_2m_max: number | null;
    temperature_2m_mean: number | null;
    precipitation_sum: number | null;
    et0_fao_mm: number | null;
    wind_speed_10m_max: number | null;
    cloud_cover_mean: number | null;
}

export interface WeatherSummary {
    land_id: string;
    period_start: string;
    period_end: string;
    avg_temperature: number | null;
    min_temperature: number | null;
    max_temperature: number | null;
    total_precipitation: number | null;
    total_et0: number | null;
    water_deficit_mm: number | null;
    gdd_cumulative: number | null;
    frost_days: number;
    heat_stress_days: number;
    avg_soil_moisture_top: number | null;
    drought_index: number | null;
    data_source: string;
    last_updated: string | null;
}

export interface WeatherResponse {
    land_id: string;
    location: { latitude: number; longitude: number };
    data: WeatherDaily[];
    forecast: WeatherForecastDay[];
    summary: WeatherSummary;
}


// ── Upload Types ─────────────────────────────────────────────────

export interface PresignedUpload {
    upload_url: string;
    object_key: string;
}

// usersApi / orgsApi removed (auth/orgs dropped)

// ── Farms ────────────────────────────────────────────────────────────

export const farmsApi = {
    list: (limit = 50, offset = 0, q?: string) => {
        const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
        if (q && q.trim()) params.set("q", q.trim());
        return apiFetch<Paginated<Farm>>(`/farms?${params.toString()}`);
    },
    get: (farmId: string) => apiFetch<Farm>(`/farms/${farmId}`),
    create: (data: { name: string; country?: string; region?: string; timezone?: string }) =>
        apiFetch<Farm>("/farms", { method: "POST", body: JSON.stringify(data) }),
    update: (farmId: string, data: { name?: string; country?: string; region?: string; timezone?: string }) =>
        apiFetch<Farm>(`/farms/${farmId}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (farmId: string) =>
        apiFetch(`/farms/${farmId}`, { method: "DELETE" }),
    lands: (farmId: string, limit = 200, offset = 0) =>
        apiFetch<Paginated<LandParcel>>(`/farms/${farmId}/lands?limit=${limit}&offset=${offset}`),
};

// ── Canonical land parcels ──────────────────────────────────────────

export type BackfillPhase = "idle" | "stac" | "bridge" | "done";

export interface BackfillStatusResponse {
    land_id: string;
    has_active_backfill: boolean;
    pending_jobs: number;
    running_jobs: number;
    completed_jobs: number;
    failed_jobs: number;
    total_jobs: number;
    percent: number;
    phase: BackfillPhase | string;
    message: string;
}


export type DataBootstrapStatus = "queued" | "skipped" | "failed";

export interface DataBootstrapSideResult {
    status: DataBootstrapStatus;
    reason: string | null;
    job_ids: string[];
    work_item_ids: string[];
    task_ids: string[];
    note: string | null;
}

export interface LandDataBootstrapRequest {
    start: string;
    end?: string;
}

export interface LandDataBootstrapResponse {
    land_id: string;
    start: string;
    end: string;
    timezone: string;
    request_job_id: string;
    satellite: DataBootstrapSideResult;
    weather: DataBootstrapSideResult;
    soil: DataBootstrapSideResult;
    risk: DataBootstrapSideResult;
}

function landBootstrapHeaders(): Record<string, string> {
    const token = getBmsToken();
    if (!token) throw new ApiError(401, "运维登录已失效，请重新登录");
    const baseId = readJointLoginData()?.xiangheBaseId || getItem(AUTH_KEYS.activeBaseId);
    return {
        Authorization: "Bearer " + token.replace(/^Bearer\s+/i, ""),
        ...(baseId ? { "Hr-Base-Id": baseId } : {}),
    };
}

export const landsApi = {
    list: (opts: { farm_id?: string; group_id?: string; q?: string; limit?: number; offset?: number } = {}, signal?: AbortSignal) => {
        const params = new URLSearchParams({
            limit: String(opts.limit ?? 200),
            offset: String(opts.offset ?? 0),
        });
        if (opts.farm_id) params.set("farm_id", opts.farm_id);
        if (opts.group_id) params.set("group_id", opts.group_id);
        if (opts.q?.trim()) params.set("q", opts.q.trim());
        return apiFetch<Paginated<LandParcel>>(`/lands?${params.toString()}`, { signal });
    },
    get: (landId: string, signal?: AbortSignal) => apiFetch<LandParcel>(`/lands/${landId}`, { signal }),
    create: (data: {
        land_id: string;
        farm_id?: string;
        land_name: string;
        boundary_geojson: GeoJSON.Geometry;
        boundary_review?: {
            source: "osm_pmtiles";
            building_count: number;
            residential_overlap: boolean;
        };
        tile_id?: string;
        group_id?: string;
        group_name?: string;
        province_code?: string;
        province_name?: string;
        city_code?: string;
        city_name?: string;
        county_code?: string;
        county_name?: string;
        town_code?: string;
        town_name?: string;
        village_code?: string;
        village_name?: string;
        crop_type?: string;
        season?: string;
        tags_json?: string[];
    }) => {
        const session = getAlertSession();
        return apiFetch<LandParcel>("/lands", {
            method: "POST",
            headers: session ? { "Hr-Base-Id": session.baseId } : undefined,
            body: JSON.stringify(data),
        });
    },
    update: (landId: string, data: {
        land_name?: string;
        boundary_geojson?: GeoJSON.Geometry;
        tile_id?: string;
        group_id?: string;
        group_name?: string;
        province_code?: string;
        province_name?: string;
        city_code?: string;
        city_name?: string;
        county_code?: string;
        county_name?: string;
        town_code?: string;
        town_name?: string;
        village_code?: string;
        village_name?: string;
        crop_type?: string;
        season?: string;
        tags_json?: string[];
        farm_id?: string;
    }) =>
        apiFetch<LandParcel>(`/lands/${landId}`, { method: "PUT", body: JSON.stringify(data) }),
    delete: (landId: string) =>
        apiFetch(`/lands/${landId}`, { method: "DELETE" }),
    import: (farmId: string, file: File) => {
        const formData = new FormData();
        formData.append("file", file);
        return apiFetch<LandParcelImportResult>(`/lands/import?farm_id=${farmId}`, { method: "POST", body: formData });
    },
    backfillIndices: (
        landId: string,
        opts: {
            months?: number;
            force?: boolean;
            date_from?: string;
            date_to?: string;
            growing_seasons?: GrowingSeasonWindow[];
            season_months?: number[];
        } = {},
    ) => {
        const months = opts.months ?? 24;
        const force = opts.force ?? true;
        const body: Record<string, unknown> = { months, force };
        if (opts.date_from) body.date_from = opts.date_from;
        if (opts.date_to) body.date_to = opts.date_to;
        if (opts.growing_seasons?.length) body.growing_seasons = opts.growing_seasons;
        if (opts.season_months?.length) body.season_months = opts.season_months;
        return apiFetch<{ land_id: string; status: string; message: string }>(
            `/lands/${landId}/backfill-indices`,
            { method: "POST", body: JSON.stringify(body) },
        );
    },
    backfillStatus: (landId: string, signal?: AbortSignal) =>
        apiFetch<BackfillStatusResponse>(
            `/lands/${landId}/backfill-status`,
            { signal },
        ),

    searchBootstrapLands: (query: string, signal?: AbortSignal) => {
        const params = new URLSearchParams({ q: query });
        return apiFetch<Paginated<LandParcel>>("/lands/data-bootstrap/search?" + params, {
            headers: landBootstrapHeaders(), signal,
        });
    },
    dataBootstrap: (landId: string, body: LandDataBootstrapRequest) => {
        const payload: LandDataBootstrapRequest = { start: body.start };
        if (body.end?.trim()) payload.end = body.end.trim();
        return apiFetch<LandDataBootstrapResponse>(
            `/lands/${encodeURIComponent(landId)}/data-bootstrap`,
            { method: "POST", body: JSON.stringify(payload), headers: landBootstrapHeaders() },
        );
    },
};

// ── Monitoring ───────────────────────────────────────────────────────

export const monitoringApi = {
    layers: (
        landId: string,
        type: IndexType = "NDVI",
        limit = 50,
        options: { signal?: AbortSignal } = {},
    ) =>
        apiFetch<Paginated<RasterLayer>>(
            `/lands/${landId}/layers?type=${type}&limit=${limit}`,
            options,
        ),
    stats: (
        landId: string,
        type: IndexType = "NDVI",
        limit = 200,
        options: { signal?: AbortSignal } = {},
    ) =>
        apiFetch<Paginated<LandStat>>(
            `/lands/${landId}/stats?type=${type}&limit=${limit}`,
            options,
        ),
    layerTypes: (landId: string) =>
        apiFetch<string[]>(`/lands/${landId}/layers/types`),
};

// ── Jobs ─────────────────────────────────────────────────────────────

export const jobsApi = {
    createNdvi: (landId: string, dateFrom: string, dateTo: string) =>
        apiFetch<NdviJob>(`/lands/${landId}/jobs/ndvi`, {
            method: "POST",
            body: JSON.stringify({ date_from: dateFrom, date_to: dateTo }),
        }),
    createIndex: (landId: string, indexType: IndexType, dateFrom: string, dateTo: string, params?: { savi_l?: number }) =>
        apiFetch<NdviJob>(`/lands/${landId}/jobs/index`, {
            method: "POST",
            body: JSON.stringify({ index_type: indexType.toLowerCase(), date_from: dateFrom, date_to: dateTo, ...params }),
        }),
    get: (jobId: string, signal?: AbortSignal) =>
        apiFetch<NdviJob>(`/jobs/${jobId}`, { signal }),
};

// ── Alerts ───────────────────────────────────────────────────────────


export interface GrowingSeasonWindow {
    label?: string;
    /** 1–2 crop keys for this window (2 = intercrop). */
    crops?: string[];
    /** @deprecated use crops[] */
    crop?: string;
    months?: number[];
    start_month?: number;
    end_month?: number;
    start_date?: string;
    end_date?: string;
}

export interface CropOption {
    key: string;
    name: string;
    name_zh: string;
    season_months: number[];
    peak_months: number[];
    season_label_zh: string;
}

export const cropsApi = {
    list: () => apiFetch<CropOption[]>("/crops"),
};

export type AssessmentDimensionKey =
    | "crop"
    | "soil"
    | "vigor"
    | "weather"
    | "wet_safety"
    | "drought_safety";

export interface AssessmentScorecardDimension {
    key: AssessmentDimensionKey;
    score: number;
    light: string | null;
    weight: string | null;
}

export interface AssessmentAiReference {
    score: number;
    grade: string | null;
    light: string | null;
    rationale: string | null;
    disclaimer: string;
}

export interface AssessmentScorecard {
    job_id: string;
    overall: {
        score: number;
        grade: string | null;
        light: string | null;
        one_liner: string | null;
    };
    dimensions: AssessmentScorecardDimension[];
    confidence: { score: number } | null;
    ai_reference?: AssessmentAiReference | null;
    generated_at: string | null;
}

export interface AssessmentGenerateBody {
    crop_type?: string;
    date_from?: string;
    years?: number;
    pull_data?: boolean;
    /** Temporary cdfinance H5 Bearer for site-admission / NPK prefetch */
    cdfinance_token?: string;
    /** Alias of cdfinance_token */
    token?: string;
    /** cdfinance groupId for groupSiteAdmission */
    group_id?: string | number;
    /** Override CDFINANCE_HR_BASE_ID for site-admission / NPK headers */
    hr_base_id?: string | number;
}

export interface AssessmentBatchBody {
    land_ids: Array<string | number>;
    crop_type?: string;
    date_from?: string;
    years?: number;
    sensors?: Array<"S1" | "S2">;
    force?: boolean;
}

export interface AssessmentBatchReport {
    job_id: string;
    land_id: string;
    status: string;
    progress_json: Record<string, any> | null;
    error: string | null;
}

export interface AssessmentBatchGroup {
    anchor_land_id: string;
    land_ids: string[];
    aggregation_bbox: [number, number, number, number];
    download_bbox: [number, number, number, number];
    oversized: boolean;
    job_ids: string[];
}

export interface AssessmentBatchResponse {
    batch_id: string;
    status: string;
    land_ids: string[];
    date_from: string;
    date_to: string;
    group_count: number;
    satellite_job_count: number;
    report_job_count: number;
    groups: AssessmentBatchGroup[];
    reports: AssessmentBatchReport[];
}

async function readPdfResponse(res: Response, errorMessage: string): Promise<Uint8Array> {
    if (!res.ok) {
        let detail = res.statusText;
        try {
            detail = (await res.text()) || detail;
        } catch {
            /* ignore response parsing failure */
        }
        throw new ApiError(res.status, detail || errorMessage);
    }

    const data = new Uint8Array(await res.arrayBuffer());
    // API 错误页或 OSS 鉴权页也可能返回 200，先校验 PDF 文件头再交给 pdf.js。
    const header = new TextDecoder().decode(data.subarray(0, 5));
    if (header !== "%PDF-") {
        throw new Error(errorMessage + ": response is not a PDF");
    }
    return data;
}

export const assessmentApi = {
    latestReportMeta: () => apiFetch<NdviJob>("/assessment-reports/latest/meta"),
    /** 前端自行渲染 PDF，兼容只保存了 PDF 的历史报告。 */
    latestPdf: async (landId: string, signal?: AbortSignal) => {
        const res = await fetch(`${getApiBase()}/lands/${encodeURIComponent(landId)}/assessment-report/latest`, { signal });
        return readPdfResponse(res, "Report preview failed");
    },
    /** 优先从报告元数据中的 OSS 地址读取；支持普通公开 URL 和已签名 GET URL。 */
    latestPdfFromUrl: async (url: string, signal?: AbortSignal) => {
        const target = typeof window !== "undefined"
            ? new URL(url, window.location.origin)
            : new URL(url);
        if (target.protocol !== "http:" && target.protocol !== "https:") {
            throw new Error("Report preview URL must use HTTP(S)");
        }
        // OSS 直链不需要携带当前站点 Cookie，避免跨域请求触发不必要的凭证限制。
        const res = await fetch(target.toString(), {
            signal,
            credentials: "omit",
        });
        return readPdfResponse(res, "OSS report preview failed");
    },
    generate: (landId: string, body?: AssessmentGenerateBody) =>
        apiFetch<NdviJob>(`/lands/${landId}/assessment-report`, {
            method: "POST",
            body: JSON.stringify(body || {}),
        }),
    generateBatch: (body: AssessmentBatchBody) =>
        apiFetch<AssessmentBatchResponse>("/lands/assessment-reports/batch", {
            method: "POST",
            body: JSON.stringify(body),
        }),
    getBatch: (batchId: string) =>
        apiFetch<AssessmentBatchResponse>(`/lands/assessment-reports/batch/${encodeURIComponent(batchId)}`),
    latestMeta: (landId: string, signal?: AbortSignal) =>
        apiFetch<NdviJob>(`/lands/${landId}/assessment-report/latest/meta`, { signal }),
    latestScorecard: (landId: string, signal?: AbortSignal) =>
        apiFetch<AssessmentScorecard>(
            `/lands/${landId}/assessment-report/latest/scorecard`,
            { signal },
        ),
    downloadLatest: async (landId: string) => {
        const res = await fetch(
            `${getApiBase()}/lands/${landId}/assessment-report/latest`,
        );
        if (!res.ok) {
            const detail = await res.text();
            throw new Error(detail || `Download failed (${res.status})`);
        }
        const blob = await res.blob();
        const cd = res.headers.get("Content-Disposition") || "";
        let filename = "选地分析报告.pdf";
        const m = /filename\*=UTF-8''([^;]+)|filename="([^"]+)"/i.exec(cd);
        if (m) {
            filename = decodeURIComponent(m[1] || m[2]);
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    },
};



export interface SeasonGrowthGenerateBody {
    start_date: string;
    end_date: string;
    crops?: string[];
    label?: string;
    material_keys?: string[];
    pull_data?: boolean;
    cdfinance_token?: string;
    token?: string;
    group_id?: string | number;
    /** Override CDFINANCE_HR_BASE_ID for site-admission / NPK headers */
    hr_base_id?: string | number;
}

export interface SeasonGrowthMaterialUpload {
    key: string;
    url: string | null;
    filename: string | null;
    bytes: number | null;
}

export const seasonGrowthApi = {
    generate: (landId: string, body: SeasonGrowthGenerateBody) =>
        apiFetch<NdviJob>(`/lands/${landId}/season-growth-report`, {
            method: "POST",
            body: JSON.stringify(body),
        }),
    latestMeta: (landId: string) =>
        apiFetch<NdviJob>(`/lands/${landId}/season-growth-report/latest/meta`),
    uploadMaterial: async (landId: string, file: File) => {
        const formData = new FormData();
        formData.append("file", file);
        return apiFetch<SeasonGrowthMaterialUpload>(
            `/lands/${landId}/season-growth-report/materials`,
            { method: "POST", body: formData },
        );
    },
    downloadLatest: async (landId: string) => {
        const res = await fetch(
            `${getApiBase()}/lands/${landId}/season-growth-report/latest`,
        );
        if (!res.ok) {
            const detail = await res.text();
            throw new Error(detail || `Download failed (${res.status})`);
        }
        const blob = await res.blob();
        const cd = res.headers.get("Content-Disposition") || "";
        let filename = "生育期长势分析报告.pdf";
        const m = /filename\*=UTF-8''([^;]+)|filename="([^"]+)"/i.exec(cd);
        if (m) {
            filename = decodeURIComponent(m[1] || m[2]);
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    },
};

export type ProjectRiskLevel = "high" | "medium" | "low" | "normal" | "unknown";
export type ProjectDataStatus = "fresh" | "stale" | "low_quality" | "missing";

export interface ProjectObservation {
    date: string;
    ndvi: number | null;
    evi: number | null;
    ndmi: number | null;
    cloud_cover: number | null;
    source: string | null;
}

export interface ProjectAlert {
    id: string;
    date: string;
    severity: string;
    rule_name: string;
    message: string;
    status: string;
    index_type: string | null;
}

export interface ProjectLandMonitoring {
    land_id: string;
    land_name: string | null;
    area_mu: number | null;
    crop_type: string | null;
    boundary_geojson: GeoJSON.Geometry | null;
    risk_level: ProjectRiskLevel;
    data_status: ProjectDataStatus;
    latest_scene_date: string | null;
    observation: ProjectObservation | null;
    previous_observation: ProjectObservation | null;
    open_alert_count: number;
    open_high_count: number;
    risk_alert_count: number;
    alerts: ProjectAlert[];
}

export interface ProjectMonitoring {
    group_id: string;
    as_of: string;
    generated_at: string;
    freshness_days: number;
    items: ProjectLandMonitoring[];
}

export const projectsApi = {
    monitoring: (groupId: string, freshnessDays = 14) =>
        apiFetch<ProjectMonitoring>(
            `/projects/${encodeURIComponent(groupId)}/monitoring?freshness_days=${freshnessDays}`,
        ),
};

// ── 项目级收获分析（proj_ts_m1_v1，后端 /projects/{groupId}/harvest-analysis） ──

export type HarvestTierKey = "high" | "medium" | "low" | "unharvested" | "cloud" | "noncrop";

export interface HarvestTierLegend { code: number; key: HarvestTierKey; name: string; color: string }

export interface ProjectHarvestRun {
    run_id: string;
    group_id: string;
    status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
    method_version: string;
    is_current: boolean;
    season_from: string | null;
    season_to: string | null;
    parcel_count: number | null;
    merged_count: number | null;
    dedup_area_mu: number | null;
    error: string | null;
    created_at: string | null;
    started_at: string | null;
    finished_at: string | null;
}

export interface ProjectHarvestBlock { key: string; bbox: [number, number, number, number] | null; dates: string[]; parcel_count: number | null; note?: string | null }

export interface ProjectHarvestOverview extends Partial<ProjectHarvestRun> {
    available: boolean;
    reason?: string;
    valid_dates?: string[];
    blocks?: ProjectHarvestBlock[];
    thresholds?: Record<string, Record<string, number>>;
    params?: Record<string, unknown>;
    pick_dates?: Record<string, number>;
    dedup?: { kept: number | null; merged: number | null; area_mu: number | null; rule: string };
    active_run?: ProjectHarvestRun | null;
    legend: HarvestTierLegend[];
    can_trigger?: boolean;
}

export interface ProjectHarvestTotals {
    parcel_count: number | null;
    area_mu: number | null;
    crop_mu: number | null;
    high_mu: number | null;
    medium_mu: number | null;
    low_mu: number | null;
    unharvested_mu: number | null;
    cloud_mu: number | null;
    noncrop_mu: number | null;
    harvested_mu: number | null;
    harvested_pct: number | null;
    cloud_pct: number | null;
}

export interface ProjectHarvestSeriesPoint { date: string; harvested_pct: number | null; cloud_pct: number | null; crop_mu: number | null; blocks?: Record<string, number | null> }

export interface ProjectHarvestSummary {
    date: string;
    totals: ProjectHarvestTotals | null;
    by_block: (ProjectHarvestTotals & { key: string })[];
    by_town_village: (ProjectHarvestTotals & { key: string })[];
    by_status: (ProjectHarvestTotals & { key: string })[];
    pick_dates?: Record<string, number>;
    series: ProjectHarvestSeriesPoint[];
}

export interface ProjectHarvestParcel extends ProjectHarvestTotals {
    land_id: string;
    land_name: string | null;
    land_status: string | null;
    town_name: string | null;
    village_name: string | null;
    block_key: string | null;
    obs_date: string;
    is_pick: boolean;
    fallback: boolean;
    registered_area_mu: number | null;
    covered_by: string[];
    peak_ndvi_median: number | null;
}

export interface ProjectHarvestLayers {
    date: string;
    kind: "tier" | "rgb";
    items: { block: string; available: boolean; url?: string | null; coordinates?: [number, number][]; bbox?: number[] | null }[];
    legend: HarvestTierLegend[];
}

export interface ProjectHarvestExportJob {
    job_id: string;
    group_id: string;
    status: "pending" | "running" | "done" | "failed";
    error: string | null;
    file_name: string;
    size_bytes: number | null;
}

export interface ProjectHarvestParcelQuery { date?: string; q?: string; status?: string; sort?: string; order?: "asc" | "desc"; offset?: number; limit?: number }

function harvestBase(groupId: string) {
    return `/projects/${encodeURIComponent(groupId)}/harvest-analysis`;
}

function qs(params: Record<string, string | number | undefined | null>): string {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
    const out = s.toString();
    return out ? `?${out}` : "";
}

export const projectHarvestApi = {
    overview: (groupId: string, signal?: AbortSignal) => apiFetch<ProjectHarvestOverview>(harvestBase(groupId), { signal }),
    summary: (groupId: string, date?: string, signal?: AbortSignal) =>
        apiFetch<ProjectHarvestSummary>(`${harvestBase(groupId)}/summary${qs({ date })}`, { signal }),
    parcels: (groupId: string, query: ProjectHarvestParcelQuery = {}, signal?: AbortSignal) =>
        apiFetch<Paginated<ProjectHarvestParcel>>(
            `${harvestBase(groupId)}/parcels${qs({ ...query })}`, { signal }),
    geojson: (groupId: string, date?: string, signal?: AbortSignal) =>
        apiFetch<GeoJSON.FeatureCollection>(`${harvestBase(groupId)}/parcels.geojson${qs({ date })}`, { signal }),
    layers: (groupId: string, date: string, kind: "tier" | "rgb" = "tier", signal?: AbortSignal) =>
        apiFetch<ProjectHarvestLayers>(`${harvestBase(groupId)}/layers${qs({ date, kind })}`, { signal }),
    run: (groupId: string, runId: string) => apiFetch<ProjectHarvestRun>(`${harvestBase(groupId)}/runs/${encodeURIComponent(runId)}`),
    trigger: (groupId: string, body: { force?: boolean } = {}) =>
        apiFetch<ProjectHarvestRun & { reused: boolean }>(`${harvestBase(groupId)}/runs`, { method: "POST", body: JSON.stringify(body) }),
    createExportJob: (groupId: string) =>
        apiFetch<ProjectHarvestExportJob>(`${harvestBase(groupId)}/export-jobs`, { method: "POST" }),
    getExportJob: (groupId: string, jobId: string) =>
        apiFetch<ProjectHarvestExportJob>(`${harvestBase(groupId)}/export-jobs/${encodeURIComponent(jobId)}`),
    downloadExportJob: (groupId: string, job: ProjectHarvestExportJob) =>
        apiDownload(`${harvestBase(groupId)}/export-jobs/${encodeURIComponent(job.job_id)}/download`, job.file_name),
};

/** 预警使用联合登录的基地和账号 ID，后端无需解析或校验农业 token。 */
async function alertFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
    const session = getAlertSession();
    if (!session) throw new ApiError(400, "缺少有效的租户基地或账号 ID，请检查联合登录数据");
    const result = await apiFetch<T>(path, {
        ...opts,
        headers: {
            ...opts.headers,
            "Hr-Base-Id": session.baseId,
            "X-Account-Id": session.accountId,
        },
    });
    // 只在服务端写入成功后刷新角标，失败不能让页面误以为已读。
    if (opts.method && opts.method !== "GET") {
        void mutateCache(["alert-summary", session.baseId, session.accountId]).catch(() => undefined);
    }
    return result;
}

export const alertsApi = {
    list: (opts: { status?: string; severity?: string; isRead?: boolean; limit?: number; offset?: number } = {}) => {
        const params = new URLSearchParams();
        if (opts.status) params.set("status", opts.status);
        if (opts.severity) params.set("severity", opts.severity);
        if (opts.isRead !== undefined) params.set("is_read", String(opts.isRead));
        params.set("limit", String(opts.limit ?? 50));
        params.set("offset", String(opts.offset ?? 0));
        return alertFetch<Paginated<Alert>>(`/alerts?${params}`);
    },
    /** Open counts by severity across the workspace, for the summary cards. */
    summary: () => alertFetch<AlertSummary>("/alerts/summary"),
    listForLand: (landId: string, limit = 50, indexType?: string) => {
        const params = new URLSearchParams({ land_id: landId, limit: String(limit) });
        if (indexType) params.set("index_type", indexType);
        return alertFetch<Paginated<Alert>>(`/alerts?${params}`);
    },
    // 地块详情加载时让 API 用主库最新遥感与天气数据补算预警。
    evaluateForLand: (landId: string) =>
        alertFetch<{
            land_id: string;
            status: string;
            created?: number;
            removed_open?: number;
            reason?: string;
        }>(
            `/lands/${encodeURIComponent(landId)}/alerts/evaluate`,
            { method: "POST" },
        ),
    listForFarm: (farmId: string, limit = 50) =>
        alertFetch<Paginated<Alert>>(`/alerts?farm_id=${farmId}&limit=${limit}`),
    update: (alertId: string, data: { status: string }) =>
        alertFetch<Alert>(`/alerts/${alertId}`, { method: "PATCH", body: JSON.stringify(data) }),
    markRead: (alertId: string) =>
        alertFetch<Alert>(`/alerts/${alertId}/read`, { method: "POST" }),
    markAllRead: () =>
        alertFetch<{ marked_count: number }>("/alerts/read-all", { method: "POST" }),
};

// ── Scouting ─────────────────────────────────────────────────────


export const landRiskApi = {
    summary: (landId: string, seasonId?: string, signal?: AbortSignal) => {
        const params = new URLSearchParams();
        if (seasonId) params.set("season_id", seasonId);
        const suffix = params.toString() ? `?${params}` : "";
        return landRiskFetch<RiskSummary>(`/lands/${encodeURIComponent(landId)}/risk-summary${suffix}`, { signal });
    },
    get: (landId: string, riskId: string, signal?: AbortSignal) =>
        landRiskFetch<RiskEventView>(
            `/lands/${encodeURIComponent(landId)}/risks/${encodeURIComponent(riskId)}`,
            { signal },
        ),
    history: (landId: string, opts: { seasonId?: string; limit?: number; offset?: number; signal?: AbortSignal } = {}) => {
        const params = new URLSearchParams();
        if (opts.seasonId) params.set("season_id", opts.seasonId);
        params.set("limit", String(opts.limit ?? 50));
        params.set("offset", String(opts.offset ?? 0));
        return landRiskFetch<{
            land_id: string;
            items: RiskEventView[];
            total: number;
            recurrence: { recorded: number; comparable_sample_n: number; note: string };
        }>(`/lands/${encodeURIComponent(landId)}/risk-history?${params}`, { signal: opts.signal });
    },
    alerts: (landId: string, seasonId?: string, signal?: AbortSignal) => {
        const params = new URLSearchParams();
        if (seasonId) params.set("season_id", seasonId);
        const suffix = params.toString() ? `?${params}` : "";
        return landRiskFetch<RiskAlertList>(`/lands/${encodeURIComponent(landId)}/risk-alerts${suffix}`, { signal });
    },
};

async function landRiskFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
    const session = getAlertSession();
    if (session) return alertFetch<T>(path, opts);
    return apiFetch<T>(path, opts);
}


export const scoutingApi = {
    list: (landId: string, limit = 50, offset = 0) =>
        apiFetch<Paginated<ScoutingObservation>>(
            `/lands/${landId}/scouting?limit=${limit}&offset=${offset}`,
        ),
    create: (landId: string, data: ScoutingCreate) =>
        apiFetch<ScoutingObservation>(`/lands/${landId}/scouting`, {
            method: "POST",
            body: JSON.stringify(data),
        }),
    update: (landId: string, obsId: string, data: ScoutingUpdate) =>
        apiFetch<ScoutingObservation>(`/lands/${landId}/scouting/${obsId}`, {
            method: "PATCH",
            body: JSON.stringify(data),
        }),
    delete: (landId: string, obsId: string) =>
        apiFetch(`/lands/${landId}/scouting/${obsId}`, { method: "DELETE" }),
};


// ── Weather ──────────────────────────────────────────────────────

export interface WeatherBackfillOptions {
    days?: number;
    years?: number;
    date_from?: string;
    date_to?: string;
}

export const weatherApi = {
    get: (
        landId: string,
        startDate: string,
        endDate: string,
        includeForecast = false,
        options: { signal?: AbortSignal } = {},
    ) =>
        apiFetch<WeatherResponse>(
            buildLandWeatherPath(landId, startDate, endDate, includeForecast),
            options,
        ),
    summary: (landId: string, days = 30) =>
        apiFetch<WeatherSummary>(`/lands/${landId}/weather/summary?days=${days}`),
    backfill: (landId: string, options: WeatherBackfillOptions | number = {}) => {
        // 保留旧的 days 数字参数兼容性，新调用方可直接提交日期窗口。
        const body = typeof options === "number" ? { days: options } : options;
        return apiFetch<{ land_id: string; status: string; message: string }>(
            `/lands/${landId}/weather/backfill`,
            { method: "POST", body: JSON.stringify(body) },
        );
    },
};

// ── Share Types ──────────────────────────────────────────────────

export interface ShareLink {
    id: string;
    land_id: string;
    token: string;
    scope: string;
    expires_at: string | null;
    created_at: string;
}

export interface ShareStatPoint {
    date: string;
    mean: number | null;
    median?: number | null;
    min?: number | null;
    max?: number | null;
    p10?: number | null;
    p90?: number | null;
    stddev?: number | null;
    quality_score?: number | null;
    quality_score_method?: string | null;
    id?: string | null;
    land_id?: string | null;
    created_at?: string | null;
    cloud_cover?: number | null;
    decloud_quality?: string | null;
    decloud_reasons?: string[] | null;
    product_source?: string | null;
    scene_id?: string | null;
}

export interface ShareReport {
    field: {
        id: string;
        name: string;
        area_ha: number | null;
        crop_type: string | null;
        geom: GeoJSON.Geometry | null;
    };
    latest_layer: RasterLayer | null;
    layers_by_type: Record<string, RasterLayer>;
    available_index_types: string[];
    stats: ShareStatPoint[];
    stats_by_type: Record<string, ShareStatPoint[]>;
    alerts: Alert[];
    scouting: ScoutingObservation[];
    weather_summary: Record<string, any> | null;
    weather_data: WeatherDaily[];
    soil_summary: Record<string, any> | null;
    /** All report data is sourced from the canonical land parcel. */
    rs_source?: "agri" | null;
    agri_heatmap_available?: boolean;
}

export interface ShareAgriPixels {
    land_id: string;
    date: string;
    sensor: "S1" | "S2" | string;
    index_type: string;
    mean: number | null;
    pixel_count: number;
    pixels_lonlat: Array<{
        lon: number;
        lat: number;
        clear?: number;
        NDVI?: number;
        EVI?: number;
        NDMI?: number;
        NDRE?: number;
        CIre?: number;
        MNDWI?: number;
        VV_db?: number;
        VH_db?: number;
        [key: string]: number | undefined;
    }>;
    pixels_source: "db_lonlat" | null;
}

// ── Uploads ──────────────────────────────────────────────────────

const OSS_URL = process.env.NEXT_PUBLIC_OSS_URL || "";

export const uploadsApi = {
    presign: (filename: string, contentType = "image/jpeg") =>
        apiFetch<PresignedUpload>("/uploads/presign", {
            method: "POST",
            body: JSON.stringify({ filename, content_type: contentType }),
        }),
    /** Upload file to Aliyun OSS via presigned URL, returns the object key. */
    async upload(file: File): Promise<string> {
        const ext = file.name.split(".").pop() || "jpg";
        const ct = file.type || "image/jpeg";
        const { upload_url, object_key } = await this.presign(file.name, ct);
        // PUT directly to OSS through the presigned URL. Do not add a
        // Content-Type header because it is not part of the signed headers.
        const res = await fetch(upload_url, {
            method: "PUT",
            body: file,
        });
        if (!res.ok) throw new Error("Upload failed");
        return object_key;
    },
};

/**
 * Construct a public URL for a photo stored in Aliyun OSS.
 *
 * 中文说明：API 可能返回对象 key，也可能已经返回完整 OSS URL；统一在前端
 * 处理，避免把对象存储服务名或本地 MinIO 地址写死在组件中。
 */
export function getPhotoUrl(objectKey: string): string {
    if (/^https?:\/\//i.test(objectKey)) return objectKey;
    if (!OSS_URL) return objectKey;
    return `${OSS_URL.replace(/\/+$/, "")}/${objectKey.replace(/^\/+/, "")}`;
}

// ── Soil Types ───────────────────────────────────────────────────

export interface SoilLayer {
    depth_top_cm: number;
    depth_bottom_cm: number;
    sand_pct: number | null;
    silt_pct: number | null;
    clay_pct: number | null;
    ph: number | null;
    soc_g_kg: number | null;
    bd_kg_dm3: number | null;
    cec_cmol_kg: number | null;
    nitrogen_g_kg: number | null;
    cfvo_pct: number | null;
    fc_vol_pct: number | null;
    wp_vol_pct: number | null;
    awc_mm: number | null;
    ksat_cm_day: number | null;
    texture_class: string | null;
    sand_q05: number | null;
    sand_q95: number | null;
    clay_q05: number | null;
    clay_q95: number | null;
    ph_q05: number | null;
    ph_q95: number | null;
    soc_q05: number | null;
    soc_q95: number | null;
    ksat_q05: number | null;
    ksat_q95: number | null;
}

export interface SoilProfile {
    id: string;
    land_id: string;
    source: string;
    source_resolution_m: number | null;
    fetched_at: string;
    layers: SoilLayer[];
}

export interface SoilFieldSummary {
    id: string;
    land_id: string;
    dominant_texture: string | null;
    avg_ph: number | null;
    total_soc_stock_t_ha: number | null;
    rootzone_awc_mm: number | null;
    drainage_class: string | null;
    acidification_risk: number | null;
    compaction_risk: number | null;
    leaching_risk: number | null;
    rooting_constraint: number | null;
    waterlogging_risk: number | null;
    topsoil_soc_stock_t_ha: number | null;
    data_quality_score: number | null;
    computed_at: string;
}

export interface SoilRefreshResponse {
    land_id: string;
    job_id: string;
    status: string;
    message: string;
}

// Intelligence response types

export interface SamplingZoneFeature {
    type: "Feature";
    geometry: GeoJSON.Geometry;
    properties: Record<string, any>;
}

export interface SamplingZonesResponse {
    type: "FeatureCollection";
    features: SamplingZoneFeature[];
}

export interface CropSuitabilityItem {
    crop: string;
    name: string;
    score: number;
    rating: string;
    limiting_factors: string[];
}

export interface CropSuitabilityResponse {
    crops: CropSuitabilityItem[];
    field_crop_type: string | null;
    field_crop_suitability: CropSuitabilityItem | null;
    weather_available: boolean;
    message: string | null;
}

export interface NutrientContextResponse {
    zone_class: string;
    confidence: number;
    factors: string[];
    interpretation: string;
    disclaimer: string;
}

export interface CarbonEstimateResponse {
    current_soc_t_ha: number | null;
    topsoil_soc_t_ha: number | null;
    saturation_t_ha: number | null;
    saturation_pct: number | null;
    seq_potential_low_t_ha_yr: number | null;
    seq_potential_high_t_ha_yr: number | null;
    climate_zone: string | null;
    disclaimer: string;
}

export interface SoilWeatherStressResponse {
    status: string;
    severity: number;
    moisture_status: string;
    awc_rootzone_mm: number | null;
    water_balance_30d_mm: number | null;
    factors: string[];
}


export interface SoilNpkIndicator {
    code: string;
    name_cn?: string | null;
    value?: number | null;
    unit?: string | null;
    grade?: string | null;
    grade_level?: number | null;
    sqi_score?: number | null;
}

export interface SoilNpk {
    land_id: string;
    source: string;
    tn_g_kg?: number | null;
    an_mg_kg?: number | null;
    ap_mg_kg?: number | null;
    ak_mg_kg?: number | null;
    tp_g_kg?: number | null;
    tk_g_kg?: number | null;
    som_g_kg?: number | null;
    ph?: number | null;
    sqi_score?: number | null;
    sqi_rating?: string | null;
    texture_usda_cn?: string | null;
    vendor_log_id?: number | null;
    indicators?: SoilNpkIndicator[];
    n?: Record<string, unknown> | null;
    p?: Record<string, unknown> | null;
    k?: Record<string, unknown> | null;
    fetched_at: string;
}

export interface SoilNpkFetchResponse {
    land_id: string;
    status: string;
    npk: SoilNpk;
    message?: string | null;
}


export interface SiteAdmission {
    id?: string | null;
    group_id: string;
    land_id: string;
    source: string;
    status?: string | null;
    score?: number | null;
    score_bank?: string | null;
    survey_id?: number | null;
    answer_id?: number | null;
    total_area_mu?: number | null;
    avg_yield?: number | null;
    mu_profit?: number | null;
    key_labels?: Record<string, string> | null;
    item_answers?: Record<string, string> | null;
    red_line_answers?: Record<string, string> | null;
    planned_crops?: string[] | null;
    dimensions?: Array<Record<string, unknown>> | null;
    summary?: Record<string, unknown> | null;
    fetched_at: string;
}

export interface SiteAdmissionFetchResponse {
    land_id: string;
    group_id: string;
    status: string;
    admission: SiteAdmission;
    message?: string | null;
}

export const soilApi = {
    get: (landId: string) =>
        apiFetch<SoilProfile>(`/lands/${landId}/soil`),
    getSummary: (landId: string) =>
        apiFetch<SoilFieldSummary>(`/lands/${landId}/soil/summary`),
    refresh: (landId: string) =>
        apiFetch<SoilRefreshResponse>(`/lands/${landId}/soil/refresh`, {
            method: "POST",
        }),
    getSamplingZones: (landId: string) =>
        apiFetch<SamplingZonesResponse>(`/lands/${landId}/soil/sampling-zones`),
    getCropSuitability: (landId: string) =>
        apiFetch<CropSuitabilityResponse>(`/lands/${landId}/soil/crop-suitability`),
    getNutrientContext: (landId: string) =>
        apiFetch<NutrientContextResponse>(`/lands/${landId}/soil/nutrient-context`),
    getCarbon: (landId: string) =>
        apiFetch<CarbonEstimateResponse>(`/lands/${landId}/soil/carbon`),
    getWeatherStress: (landId: string) =>
        apiFetch<SoilWeatherStressResponse>(`/lands/${landId}/soil/weather-stress`),
    getNpk: (landId: string) =>
        apiFetch<SoilNpk>(`/lands/${landId}/soil/npk`),
    fetchNpk: (
        landId: string,
        body: { token?: string; auth_query?: string; force?: boolean; hr_base_id?: string },
    ) =>
        apiFetch<SoilNpkFetchResponse>(`/lands/${landId}/soil/npk`, {
            method: "POST",
            body: JSON.stringify(body),
            headers: body.token
                ? { Authorization: body.token.startsWith("Bearer ") ? body.token : `Bearer ${body.token}` }
                : undefined,
        }),
    getSiteAdmission: (landId: string) =>
        apiFetch<SiteAdmission>(`/lands/${landId}/site-admission`),
    fetchSiteAdmission: (
        landId: string,
        body: {
            token?: string;
            group_id?: string | number;
            auth_query?: string;
            force?: boolean;
            hr_base_id?: string;
            link_field_tag?: boolean;
        },
    ) =>
        apiFetch<SiteAdmissionFetchResponse>(`/lands/${landId}/site-admission`, {
            method: "POST",
            body: JSON.stringify(body),
            headers: body.token
                ? { Authorization: body.token.startsWith("Bearer ") ? body.token : `Bearer ${body.token}` }
                : undefined,
        }),
};

// ── Agri (地块 S1/S2 场景产品) ────────────────────────────────────

export type AgriSensor = "S1" | "S2";

export interface AgriSceneProduct {
    land_id: string;
    tile_id: string;
    date: string;
    sensor: AgriSensor;
    scene_id: string;
    land_name: string | null;
    cloud_cover: number | null;
    cloud_cover_over_30: boolean | null;
    parcel_cloud_cover_pct: number | null;
    /** scl | lonlat_clear when the parcel cloud is in-polygon; missing = legacy */
    parcel_cloud_source?: string | null;
    /** stac_direct / stac_s1_direct (raw) or uncrtaints_decloud (additive) */
    source?: string | null;
    /** Original catalog identifier; scene_id may use a stable legacy upsert key. */
    stac_item_id?: string | null;
    /** Version of the index/sampling implementation that created this product. */
    algorithm_version?: string | null;
    /** Actual target grid spacing estimate; this is not native sensor resolution. */
    analysis_grid?: {
        crs?: string;
        width?: number;
        height?: number;
        cell_size_m?: { x?: number; y?: number };
        target_cell_size_m?: number;
        measurement?: string;
    } | null;
    /** Sentinel-1 Sigma0 calibration provenance; absent on legacy products. */
    radiometric_calibration?: {
        method?: string;
        coefficient?: string;
        units?: string;
        polarizations?: Record<string, string>;
        fallback_scale?: number | null;
        thermal_noise_correction?: string;
        platform?: string;
        processing_version?: string;
        calibration_epoch?: string;
        acquisition_datetime?: string;
    } | null;
    /** Per-band valid parcel pixel fraction and the method used to calculate it. */
    quality_metrics?: Record<
        string,
        { valid_fraction?: number | null; method?: string | null }
    > | null;
    /** good | fair | bad; only good enters official drought metrics */
    decloud_quality?: string | null;
    decloud_score?: number | null;
    /** Quality-gate reason codes when the row is a decloud product */
    decloud_reasons?: string[] | null;
    /** Sentinel-1 relative orbit when known (parsed from scene_id if missing) */
    relative_orbit?: number | null;
    ndvi_avg: number | null;
    ndvi_min: number | null;
    ndvi_max: number | null;
    evi_avg: number | null;
    evi_min: number | null;
    evi_max: number | null;
    ndmi_avg: number | null;
    ndre_avg: number | null;
    mndwi_avg: number | null;
    cire_avg: number | null;
    vv_avg: number | null;
    vv_min: number | null;
    vv_max: number | null;
    vh_avg: number | null;
    vh_min: number | null;
    vh_max: number | null;
    /** Present only when include_pixels=1 — legacy grid fallback */
    pixel_data?: {
        grid: {
            epsg: number;
            width: number;
            height: number;
            origin_x: number;
            origin_y: number;
            resolution: number;
        };
        pixels: number[][];
    } | null;
    /** Preferred DB lonlat_v1 (or OSS) lon/lat pixels when include_pixels=1 */
    pixels_lonlat?: Array<{
        lon: number;
        lat: number;
        clear?: number;
        NDVI?: number;
        EVI?: number;
        NDMI?: number;
        NDRE?: number;
        CIre?: number;
        MNDWI?: number;
        VV_db?: number;
        VH_db?: number;
        [key: string]: number | undefined;
    }> | null;
    rgb_url?: string | null;
    large_rgb_url?: string | null;
    heatmap_url?: string | null;
    s2_heatmap_url?: string | null;
    pixels_source?: "db_lonlat" | "oss" | "db_grid" | null;
}

export interface AgriSensorSceneSummary {
    sensor: AgriSensor;
    count: number;
    date_min: string | null;
    date_max: string | null;
    latest_ndvi_avg: number | null;
    latest_evi_avg: number | null;
    latest_vv_avg: number | null;
    latest_vh_avg: number | null;
    latest_date: string | null;
}

export interface AgriLandScenesSummary {
    land_id: string;
    total: number;
    sensors: AgriSensorSceneSummary[];
}

export interface AgriProjectAreaAsset {
    tile_id: string;
    sensor: AgriSensor;
    scene_date: string;
    scene_id: string;
    asset_kind: "pixel_json" | "preview_png" | string;
    oss_key: string;
    format: string;
    compression: string | null;
    grid_json: Record<string, unknown>;
    checksum: string | null;
    byte_size: number | null;
    status: string;
    error: string | null;
    created_at: string | null;
    updated_at: string | null;
    download_url: string | null;
}

export const agriApi = {
    projectAreaAssets: (
        tileId: string,
        opts: { sensor?: AgriSensor; from?: string; to?: string; assetKind?: "pixel_json" | "preview_png" } = {},
    ) => {
        const params = new URLSearchParams();
        if (opts.sensor) params.set("sensor", opts.sensor);
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.assetKind) params.set("asset_kind", opts.assetKind);
        const query = params.toString();
        return apiFetch<AgriProjectAreaAsset[]>(
            `/agri/project-areas/${encodeURIComponent(tileId)}/assets${query ? `?${query}` : ""}`,
        );
    },
    overviewDaily: (opts: { level?: OverviewLevel; code?: string; name?: string; as_of?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(opts)) if (value) params.set(key, value);
        return apiFetch<OverviewDaily>(`/agri/overview/daily?${params}`);
    },
    overviewHistory: (opts: { level?: OverviewLevel; code?: string; name?: string; from?: string; to?: string } = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(opts)) if (value) params.set(key, value);
        return apiFetch<{ items: OverviewHistoryItem[] }>(`/agri/overview/history?${params}`);
    },
    overviewStats: (opts: {
        level?: OverviewLevel;
        code?: string;
        name?: string;
        from?: string;
        to?: string;
        /** Crop key — phenology months for weak-growth only (does not filter parcels). */
        crop?: string;
    } = {}) => {
        const params = new URLSearchParams();
        if (opts.level) params.set("level", opts.level);
        if (opts.code) params.set("code", opts.code);
        if (opts.name) params.set("name", opts.name);
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.crop) params.set("crop", opts.crop);
        return apiFetch<OverviewStats>(`/agri/overview/stats?${params}`);
    },
    overviewWeakParcels: (opts: {
        level?: OverviewLevel;
        code?: string;
        name?: string;
        from?: string;
        to?: string;
        crop?: string;
        limit?: number;
        offset?: number;
    } = {}) => {
        const params = new URLSearchParams();
        if (opts.level) params.set("level", opts.level);
        if (opts.code) params.set("code", opts.code);
        if (opts.name) params.set("name", opts.name);
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.crop) params.set("crop", opts.crop);
        params.set("limit", String(opts.limit ?? 50));
        params.set("offset", String(opts.offset ?? 0));
        return apiFetch<OverviewWeakParcels>(`/agri/overview/weak-parcels?${params}`);
    },
    overviewRegions: (opts: {
        parentLevel?: OverviewLevel;
        parentCode?: string;
        parentName?: string;
    } = {}) => {
        const params = new URLSearchParams();
        if (opts.parentLevel) params.set("parent_level", opts.parentLevel);
        if (opts.parentCode) params.set("parent_code", opts.parentCode);
        if (opts.parentName) params.set("parent_name", opts.parentName);
        return apiFetch<OverviewRegions>(`/agri/overview/regions?${params}`);
    },
    overviewExportStatsCsv: async (opts: {
        level?: OverviewLevel;
        code?: string;
        name?: string;
        from?: string;
        to?: string;
        crop?: string;
        daily?: boolean;
        as_of?: string;
    } = {}) => {
        const params = new URLSearchParams();
        if (opts.level) params.set("level", opts.level);
        if (opts.code) params.set("code", opts.code);
        if (opts.name) params.set("name", opts.name);
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.crop) params.set("crop", opts.crop);
        if (opts.daily) params.set("daily", "true");
        if (opts.as_of) params.set("as_of", opts.as_of);
        return apiDownload(`/agri/overview/export/stats.csv?${params}`, "overview-stats.csv");
    },
    overviewExportWeakParcelsCsv: async (opts: {
        level?: OverviewLevel;
        code?: string;
        name?: string;
        from?: string;
        to?: string;
        crop?: string;
        limit?: number;
    } = {}) => {
        const params = new URLSearchParams();
        if (opts.level) params.set("level", opts.level);
        if (opts.code) params.set("code", opts.code);
        if (opts.name) params.set("name", opts.name);
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.crop) params.set("crop", opts.crop);
        params.set("limit", String(opts.limit ?? 5000));
        return apiDownload(`/agri/overview/export/weak-parcels.csv?${params}`, "overview-weak-parcels.csv");
    },
    scenes: (
        landId: string,
        opts: {
            sensor?: AgriSensor;
            from?: string;
            to?: string;
            limit?: number;
            offset?: number;
            /** Stable descending keyset cursor from the final item on the previous page. */
            beforeDate?: string;
            beforeSceneId?: string;
            /** asc (default) oldest-first; desc newest-first (timeseries should reverse client-side). */
            order?: "asc" | "desc";
            /** If 1, prefer DB lonlat_v1 pixels (pixels_lonlat); grid pixel_data is fallback. */
            includePixels?: 0 | 1;
            signal?: AbortSignal;
        } = {},
    ) => {
        const params = new URLSearchParams();
        if (opts.sensor) params.set("sensor", opts.sensor);
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.beforeDate != null) params.set("before_date", opts.beforeDate);
        if (opts.beforeSceneId != null) params.set("before_scene_id", opts.beforeSceneId);
        if (opts.includePixels != null) params.set("include_pixels", String(opts.includePixels));
        if (opts.order) params.set("order", opts.order);
        params.set("limit", String(opts.limit ?? 200));
        params.set("offset", String(opts.offset ?? 0));
        return apiFetch<Paginated<AgriSceneProduct>>(
            `/agri/lands/${encodeURIComponent(landId)}/scenes?${params}`,
            { signal: opts.signal },
        );
    },
    scenesSummary: (landId: string, options: { signal?: AbortSignal } = {}) =>
        apiFetch<AgriLandScenesSummary>(
            `/agri/lands/${encodeURIComponent(landId)}/scenes/summary`,
            options,
        ),
    harvestDetect: (
        landId: string,
        opts: {
            start_date?: string;
            end_date?: string;
            crops?: string[];
            label?: string;
        } = {},
    ) => {
        const params = new URLSearchParams();
        if (opts.start_date) params.set("start_date", opts.start_date);
        if (opts.end_date) params.set("end_date", opts.end_date);
        if (opts.crops?.length) params.set("crops", opts.crops.join(","));
        if (opts.label) params.set("label", opts.label);
        const q = params.toString();
        return apiFetch<HarvestDetectResult>(
            `/agri/lands/${encodeURIComponent(landId)}/harvest-detect${q ? `?${q}` : ""}`,
        );
    },
    /** Server-side 图一 NDVI day-grade shares (aggregated; no raw pixels). */
    ndviDayGradeShares: (
        landId: string,
        opts: { from?: string; to?: string; limit?: number; signal?: AbortSignal } = {},
    ) => {
        const params = new URLSearchParams();
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.limit != null) params.set("limit", String(opts.limit));
        const q = params.toString();
        return apiFetch<NdviDayGradeSharesResult>(
            `/agri/lands/${encodeURIComponent(landId)}/ndvi-day-grade-shares${q ? `?${q}` : ""}`,
            { signal: opts.signal },
        );
    },
    /** 按影像日期的已收获面积占比（后端分季启发式估算，带逐期置信度；可选按日插值）。 */
    harvestProgress: (
        landId: string,
        opts: {
            from?: string;
            to?: string;
            includeZero?: boolean;
            interpolate?: "none" | "daily";
            signal?: AbortSignal;
        } = {},
    ) => {
        const params = new URLSearchParams();
        if (opts.from) params.set("from", opts.from);
        if (opts.to) params.set("to", opts.to);
        if (opts.includeZero != null) params.set("include_zero", String(opts.includeZero));
        if (opts.interpolate && opts.interpolate !== "none") params.set("interpolate", opts.interpolate);
        const q = params.toString();
        return apiFetch<HarvestProgressResult>(
            `/agri/lands/${encodeURIComponent(landId)}/harvest-progress${q ? `?${q}` : ""}`,
            { signal: opts.signal },
        );
    },
    /** 逐像元收获状态（lonlat_v1 点集）：0 未收获、1 疑似收获、2 已收获、255 无数据。 */
    harvestPixels: (landId: string, opts: { date?: string; signal?: AbortSignal } = {}) => {
        const q = opts.date ? `?date=${encodeURIComponent(opts.date)}` : "";
        return apiFetch<HarvestPixelsResult>(
            `/agri/lands/${encodeURIComponent(landId)}/harvest-pixels${q}`,
            { signal: opts.signal },
        );
    },
    /**
     * 秋季出苗摘要。网关 `/satellite-api` 转发到 `/v1`。
     * GET /agri/lands/{land_id}/autumn-emergence
     * 可选 season=`YYYY-autumn`（例如 2026-autumn）。
     */
    emergenceSummary: (
        landId: string,
        opts: { season?: string; signal?: AbortSignal } = {},
    ) => {
        const params = new URLSearchParams();
        if (opts.season) params.set("season", opts.season);
        const query = params.toString();
        return apiFetch<unknown>(
            `${autumnEmergencePath(landId)}${query ? `?${query}` : ""}`,
            { signal: opts.signal },
        ).then((payload) => normalizeEmergenceSummary(payload, landId));
    },
    /**
     * 秋季出苗像元。class 为 0 / 1 / 2。
     * GET /agri/lands/{land_id}/autumn-emergence/pixels?date=YYYY-MM-DD
     */
    emergenceMap: (
        landId: string,
        date: string,
        opts: { season?: string; signal?: AbortSignal } = {},
    ) => {
        const params = new URLSearchParams({ date });
        if (opts.season) params.set("season", opts.season);
        return apiFetch<unknown>(
            `${autumnEmergencePath(landId)}/pixels?${params.toString()}`,
            { signal: opts.signal },
        ).then((payload) => normalizeEmergenceMap(payload, landId, date));
    },
    /**
     * 按播种日把出苗排进与“更新影像”相同的领取队列。
     * 202 只表示已登记。不要把响应体当作出苗结果，也不要靠 GET 的 pending 空转。
     * 任务进度读 GET /lands/{landId}/backfill-status（与 backfill-indices 相同）。
     *
     * POST /agri/lands/{landId}/autumn-emergence
     * 网关 /satellite-api/agri/lands/{land_id}/autumn-emergence
     * → API POST /v1/agri/lands/{land_id}/autumn-emergence
     * body: { sowing_date: "YYYY-MM-DD", season?: "YYYY-autumn" }
     *
     * 不要求 crop_type。作物为空的地块（例如生产 33052）也可以手动触发。
     * 浏览器不下载卫星影像。
     */
    computeAutumnEmergence: (
        landId: string,
        body: AutumnEmergenceScheduleRequest,
        opts: { signal?: AbortSignal } = {},
    ) =>
        apiFetch<AutumnEmergenceScheduleResponse>(`${autumnEmergencePath(landId)}`, {
            method: "POST",
            body: JSON.stringify(body),
            signal: opts.signal,
        }),
};

/** POST /agri/lands/{landId}/autumn-emergence */
export interface AutumnEmergenceScheduleRequest {
    sowing_date: string;
    season?: string;
}

/**
 * 202 from the schedule POST. It records the sowing date and joins the same
 * satellite_batch claim path as POST /lands/{landId}/backfill-indices.
 * Watch GET /lands/{landId}/backfill-status for job progress. Read the
 * summary GET when that pull finishes, not while it is still queued.
 * `dispatch` is `compute` when clear S2 is already stored, `s2_download` when
 * an S2 batch is staged, or `frozen` when the season is already emerged.
 */
export interface AutumnEmergenceScheduleResponse {
    land_id?: string;
    field_id?: string;
    season_key?: string;
    sowing_date?: string;
    pending?: boolean;
    eligible?: boolean;
    dispatch?: "compute" | "s2_download" | "frozen";
    status?: string | null;
    date_from?: string;
    date_to?: string;
    sensors?: string[];
    job_ids?: string[];
    message?: string;
}

export type { EmergenceMapLayer, EmergenceSummary } from "@/lib/emergence";

export type HarvestProgressStatus = "off_season" | "growing" | "harvesting" | "harvested";

export type HarvestConfidenceLevel = "high" | "medium" | "low";

/** 置信度原因码（后端可能新增，前端未识别的原样显示）。 */
export type HarvestConfidenceReason =
    | "low_valid_pct"
    | "few_pixels"
    | "long_gap"
    | "small_margin"
    | "unconfirmed"
    | "s1_confirmed"
    | "s1_agree"
    | "s1_disagree"
    | "residue_signature"
    | "suspected_harvest"
    | "promoted_bare"
    | "promoted_abrupt"
    | "promoted_s1"
    | "interpolated";

export interface HarvestProgressItem {
    date: string;
    sensor: string;
    /** 本季已收获作物像元占比 0–100，季内单调不减 */
    harvested_pct: number;
    /** 较同季上一期新增的百分点（不为负）；插值行为日增量 */
    newly_harvested_pct: number;
    harvested_area_mu?: number | null;
    status: HarvestProgressStatus | string;
    /** 无云有效像元占比；插值行为空 */
    valid_pct?: number | null;
    mean_ndvi?: number | null;
    greenness?: number | null;
    peak_greenness?: number | null;
    peak_date?: string | null;
    season_start?: string | null;
    vegetation_index?: string | null;
    /** false：含待下一期影像确认的候选像元 */
    confirmed?: boolean;
    confirmed_by?: "s2" | "s1" | null;
    scene_id?: string | null;
    official?: boolean;
    /** 置信度 0–1 */
    confidence?: number | null;
    confidence_level?: HarvestConfidenceLevel | null;
    confidence_reasons?: (HarvestConfidenceReason | string)[];
    gap_days?: number | null;
    s1_date?: string | null;
    s1_delta_vh_db?: number | null;
    s1_delta_ratio_db?: number | null;
    s1_agreement?: "agree" | "disagree" | "ambiguous" | null;
    threshold_source?: string | null;
    /** 疑似收获占比 0–100（秸秆残茬样、与枯熟站秆难以区分；不含在 harvested_pct 内）；旧版结果为空 */
    suspected_harvest_pct?: number | null;
    /** 已收获 + 疑似收获，0–100，季内单调不减；旧版结果为空 */
    harvested_or_suspected_pct?: number | null;
    /** harvested_pct 中由疑似晋升（经确认）的部分 */
    residue_harvested_pct?: number | null;
    /** true：按日插值的展示点，非真实观测 */
    interpolated?: boolean;
}

export interface HarvestPixelStats {
    unharvested: number;
    suspected: number;
    harvested: number;
    nodata: number;
}

export interface HarvestPixelsResult {
    land_id: string;
    requested_date: string;
    /** 实际使用的观测日（不晚于 requested_date 的最近一期） */
    date: string;
    method_version: string;
    source: "stored" | "live";
    status?: string | null;
    season_start?: string | null;
    scene_id?: string | null;
    harvested_pct?: number | null;
    suspected_harvest_pct?: number | null;
    harvested_or_suspected_pct?: number | null;
    valid_pct?: number | null;
    crop_pixel_count?: number | null;
    format: "lonlat_v1";
    /** 无数据值（云/无效/季外/非作物） */
    nodata: number;
    state_labels: Record<string, string>;
    pixel_count: number;
    counts: HarvestPixelStats;
    /** 占本季作物像元百分比 */
    crop_pct: HarvestPixelStats;
    pixels_lonlat: { lon: number; lat: number; state: number }[];
}

export interface HarvestProgressResult {
    land_id: string;
    date_from: string;
    date_to: string;
    include_zero: boolean;
    parcel_area_mu?: number | null;
    method_version: string;
    heuristic: boolean;
    rule_zh: string;
    source: "stored" | "live";
    thresholds?: Record<string, number>;
    threshold_source?: string | null;
    interpolate?: "none" | "daily";
    items: HarvestProgressItem[];
}

export interface HarvestDetectResult {
    land_id: string;
    status: "detected" | "uncertain" | "no_growth" | string;
    harvest_date?: string | null;
    confidence?: string | null;
    scene_id?: string | null;
    evidence?: Record<string, unknown>;
    alternates?: Record<string, unknown>[];
    window?: Record<string, unknown>;
}

export interface NdviDayGradeShareItem {
    date: string;
    counts: Record<string, number>;
    pct: Record<string, number>;
    n: number;
    mean?: number | null;
    scene_id?: string | null;
}

export interface NdviDayGradeSharesResult {
    land_id: string;
    items: NdviDayGradeShareItem[];
    rule_zh?: string;
}


// ── China overview (全国态势) ──────────────────────────────────────

export type OverviewLevel = "country" | "province" | "city" | "county";

export interface OverviewRegionPathNode {
    level: OverviewLevel;
    code: string | null;
    name: string;
}

export interface OverviewChild {
    level: OverviewLevel;
    code: string | null;
    name: string;
    parcel_count: number;
    drought_severe: number;
    /** severe + moderate + mild */
    drought_alert: number;
    /** open water: flood_severe + flood_moderate */
    flood: number;
    /** confirmed flood only (watch / former mild is not included) */
    flood_alert?: number;
    weak_growth: number;
    area_mu: number;
    /** Affected parcels / total parcels; null means a legacy snapshot predates ratio fields. */
    drought_ratio?: number | null;
    flood_ratio?: number | null;
    weak_growth_ratio?: number | null;
}

export interface OverviewStats {
    region: {
        level: OverviewLevel;
        code: string | null;
        name: string;
        path: OverviewRegionPathNode[];
        adcode?: string | null;
    };
    filters: {
        from: string;
        to: string;
        /** Crop key used for phenology months; null when default Jun–Sep. */
        crop: string | null;
        cloud_max_pct: number;
        phenology_months: number[];
        weak_ndvi_lt: number;
        drought_source?: "pixels" | "scene_avg" | "cache";
        cache_hit?: boolean;
        cache_updated_at?: string;
        snapshot?: boolean;
        as_of_date?: string;
        data_status?: "complete" | "partial";
        freshness?: Record<"s1" | "s2", { today: number; carried: number; unknown: number; oldest: string | null; latest: string | null }>;
        pixels_parcels?: number;
        pixels_classified?: number;
    };
    totals: { parcel_count: number; area_mu: number };
    drought: {
        severe: number;
        moderate: number;
        mild: number;
        normal: number;
        unknown: number;
        area_mu: Record<string, number>;
    };
    flood: {
        flood_severe?: number;
        flood_moderate?: number;
        flood_mild?: number;
        /** open water = severe+moderate (compat) */
        flood: number;
        /** alias of flood_mild */
        wet: number;
        dry: number;
        unknown: number;
        area_mu: Record<string, number>;
    };
    weak_growth: { parcel_count: number; area_mu: number };
    children: OverviewChild[];
}

export interface OverviewDaily {
    stats: OverviewStats | null;
    today: string;
    schedule: { enabled: boolean; time: string; timezone: string };
    run: {
        run_id: string;
        as_of_date: string;
        status: "running" | "completed" | "partial";
        phase: "dispatching" | "downloading" | "waiting_results" | "finished";
        lands_checked?: number;
        group_count?: number;
        job_count?: number;
        pending_jobs?: number;
        failed_jobs?: number;
        results_pending?: number;
        error?: string | null;
    } | null;
}

export interface OverviewHistoryItem {
    as_of_date: string;
    parcel_count: number;
    drought_alert: number;
    flood_alert: number;
    drought_unknown: number;
    flood_unknown: number;
    data_status: "complete" | "partial";
}

export interface OverviewRegions {
    parent_level: OverviewLevel | null;
    parent_code: string | null;
    parent_name: string | null;
    children: {
        level: OverviewLevel;
        code: string | null;
        name: string;
        parcel_count: number;
        area_mu: number;
    }[];
}

export interface OverviewWeakParcel {
    land_id: string;
    land_name: string | null;
    province_name: string | null;
    city_name: string | null;
    county_name: string | null;
    land_area_mu: number;
    ndvi_avg: number;
    scene_date: string | null;
    cloud_pct: number | null;
}

export interface OverviewWeakParcels {
    total: number;
    items: OverviewWeakParcel[];
}

// ── Admin operations ──────────────────────────────────────────────

export interface DownloadWorkerStatus {
    worker_id: string;
    mode: string;
    status: "online" | "stale" | "offline" | "unknown";
    claim_types: string[];
    poll_interval_seconds: number;
    last_claim_count: number;
    total_claims: number;
    queue_name: string;
    queue_depths: Record<string, number>;
    pending_queue_count: number | null;
    last_claim_at: string | null;
    age_seconds: number | null;
}

export interface ScheduledTask {
    key: string;
    label: string;
    description: string;
    task_name: string;
    schedule: string;
    enabled: boolean;
}

export interface AdminTaskRun {
    id: string;
    task_key: string;
    label: string;
    task_name: string;
    celery_task_id: string | null;
    status: "queued" | "running" | "success" | "failed" | "cancelled" | "partial";
    params: Record<string, unknown>;
    result: unknown;
    error: string | null;
    triggered_by: string | null;
    created_at: string | null;
    started_at: string | null;
    finished_at: string | null;
    updated_at: string | null;
}

export interface AdminOpsOverview {
    generated_at: string;
    workers: DownloadWorkerStatus[];
    tasks: ScheduledTask[];
    runs: AdminTaskRun[];
}

export interface AdminExecutionJob {
    id: string;
    land_id: string | null;
    type: string;
    status: string;
    parent_job_id: string | null;
    progress_summary: Record<string, unknown>;
    error: string | null;
    created_at: string | null;
    started_at: string | null;
    finished_at: string | null;
}

export interface AdminExecutionWorkItem {
    id: string;
    type: string;
    status: string;
    parent_job_id: string | null;
    priority: number;
    lease_owner: string | null;
    last_claimed_by: string | null;
    lease_until: string | null;
    attempts: number;
    progress_summary: Record<string, unknown>;
    error: string | null;
    created_at: string | null;
    updated_at: string | null;
}

export interface AdminJobDetail extends AdminExecutionJob {
    params_json: Record<string, unknown> | null;
    progress_json: Record<string, unknown> | null;
}

export interface AdminWorkItemDetail extends AdminExecutionWorkItem {
    idempotency_key: string | null;
    payload_json: Record<string, unknown>;
    progress_json: Record<string, unknown> | null;
    result_json: Record<string, unknown> | null;
}

export interface AdminExecutionGroup {
    id: string;
    parent_job_id: string | null;
    type: string;
    status: string;
    land_id: string | null;
    progress_summary: Record<string, unknown>;
    error: string | null;
    created_at: string | null;
    started_at: string | null;
    finished_at: string | null;
    child_counts: Record<string, number>;
}

export interface AdminExecutionGroupDetail extends AdminExecutionGroup {
    parent_job: AdminExecutionJob | null;
    jobs: AdminExecutionJob[];
    work_items: AdminExecutionWorkItem[];
}

export interface AdminExecutionOverview {
    generated_at: string;
    job_counts: Record<string, number>;
    work_item_counts: Record<string, number>;
    group_counts: Record<string, number>;
    group_has_more: boolean;
    groups: AdminExecutionGroup[];
}

export const adminOpsApi = {
    overview: (limit = 30) =>
        apiFetch<AdminOpsOverview>(`/admin/ops/overview?limit=${limit}`),
    trigger: (body: {
        task_key: string;
        as_of?: string;
        window_days?: number;
        crop?: string;
        landIdList?: Array<string | number>;
        from_land_id?: string | number;
        to_land_id?: string | number;
        years?: number;
        sensors?: Array<"S1" | "S2">;
        force?: boolean;
    }) =>
        apiFetch<AdminTaskRun>("/admin/ops/task-runs", {
            method: "POST",
            body: JSON.stringify(body),
        }),
    execution: (
        limit = 50,
        groupStatus?: string,
        groupOffset = 0,
    ) => {
        const params = new URLSearchParams({ limit: String(limit) });
        if (groupStatus) params.set("group_status", groupStatus);
        if (groupOffset) params.set("group_offset", String(groupOffset));
        return apiFetch<AdminExecutionOverview>(`/admin/ops/execution?${params.toString()}`);
    },
    executionGroup: (groupId: string) =>
        apiFetch<AdminExecutionGroupDetail>(`/admin/ops/execution-groups/${encodeURIComponent(groupId)}`),
    job: (jobId: string) =>
        apiFetch<AdminJobDetail>(`/admin/ops/jobs/${jobId}`),
    workItem: (workItemId: string) =>
        apiFetch<AdminWorkItemDetail>(`/admin/ops/work-items/${workItemId}`),
};

// ── Share Links ──────────────────────────────────────────────────

export const shareApi = {
    list: (landId: string) =>
        apiFetch<ShareLink[]>(`/lands/${landId}/share`),
    create: (landId: string, expiresInDays: number | null) =>
        apiFetch<ShareLink>(`/lands/${landId}/share`, {
            method: "POST",
            body: JSON.stringify({ expires_in_days: expiresInDays }),
        }),
    revoke: (landId: string, token: string) =>
        apiFetch(`/lands/${landId}/share/${token}`, { method: "DELETE" }),
    /** Public endpoint - no auth required. Uses plain fetch. */
    async getReport(token: string): Promise<ShareReport> {
        const res = await fetch(`${getApiBase()}/share/${token}`);
        if (res.status === 410) throw new Error("expired");
        if (res.status === 404) throw new Error("not_found");
        if (!res.ok) throw new Error(`Report fetch failed: ${res.status}`);
        return res.json();
    },
    /** Public agri lonlat pixels for share map 色斑 (gated by share token). */
    async getAgriPixels(
        token: string,
        opts: { indexType?: string; sceneDate?: string } = {},
    ): Promise<ShareAgriPixels> {
        const params = new URLSearchParams();
        if (opts.indexType) params.set("index_type", opts.indexType);
        if (opts.sceneDate) params.set("scene_date", opts.sceneDate);
        const qs = params.toString();
        const res = await fetch(
            `${getApiBase()}/share/${token}/agri-pixels${qs ? `?${qs}` : ""}`,
        );
        if (res.status === 410) throw new Error("expired");
        if (res.status === 404) throw new Error("not_found");
        if (!res.ok) throw new Error(`Agri pixels fetch failed: ${res.status}`);
        return res.json();
    },
};

export default apiFetch;

// ── 全部地块收获进度报表 ─────────────────────────────────────────────

/** 进度分档（按最新合计% = 已收获 + 疑似收获）。none = 已计算但均未超过落库门槛。 */
export type HarvestReportBucket = "none" | "lt30" | "30_90" | "ge90" | "not_computed";

export interface HarvestReportItem {
    land_id: string;
    land_name: string | null;
    group_id: string | null;
    group_name: string | null;
    farm_id: string | null;
    crop_type: string | null;
    province_name: string | null;
    city_name: string | null;
    county_name: string | null;
    area_mu: number | null;
    computed: boolean;
    coverage: "stored" | "full" | "partial" | "none";
    latest_obs_date: string | null;
    days_since_last_image: number | null;
    obs_count: number;
    first_harvest_date: string | null;
    latest_date: string | null;
    status: string | null;
    harvested_pct: number | null;
    suspected_pct: number | null;
    combined_pct: number | null;
    harvested_area_mu: number | null;
    combined_area_mu: number | null;
    newly_combined_pct: number | null;
    newly_harvested_pct: number | null;
    season_start: string | null;
    confidence: number | null;
    confidence_level: string | null;
    confirmed: boolean | null;
    method_version: string | null;
    bucket: HarvestReportBucket;
}

export interface HarvestReportSummary {
    parcel_count: number;
    computed_count: number;
    total_area_mu: number;
    computed_area_mu: number;
    harvested_area_mu: number;
    combined_area_mu: number;
    avg_combined_pct: number | null;
    area_weighted_combined_pct: number | null;
    bucket_counts: Record<HarvestReportBucket, number>;
    min_save_pct: number;
}

export interface HarvestReportResult {
    items: HarvestReportItem[];
    total: number;
    page: number;
    page_size: number;
    summary: HarvestReportSummary;
    facets: {
        groups: { id: string; name: string | null; count: number }[];
        crops: { id: string; count: number }[];
    };
    filters: Record<string, unknown>;
    method_version: string;
}

export interface HarvestReportQuery {
    from?: string;
    to?: string;
    groupId?: string;
    crop?: string;
    status?: HarvestReportBucket[];
    minPct?: number | null;
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
    page?: number;
    pageSize?: number;
}

function harvestReportParams(opts: HarvestReportQuery): URLSearchParams {
    const params = new URLSearchParams();
    if (opts.from) params.set("from", opts.from);
    if (opts.to) params.set("to", opts.to);
    if (opts.groupId) params.set("group_id", opts.groupId);
    if (opts.crop) params.set("crop", opts.crop);
    if (opts.status?.length) params.set("status", opts.status.join(","));
    if (opts.minPct != null && opts.minPct > 0) params.set("min_pct", String(opts.minPct));
    if (opts.q) params.set("q", opts.q);
    if (opts.sort) params.set("sort", opts.sort);
    if (opts.order) params.set("order", opts.order);
    return params;
}

export type HarvestExportJobStatus = "pending" | "running" | "done" | "failed";

export interface HarvestExportJob {
    job_id: string;
    status: HarvestExportJobStatus;
    progress: number;
    stage: string;
    error: string | null;
    file_name: string;
    size_bytes: number | null;
    row_count: number | null;
    created_at: string | null;
    started_at: string | null;
    finished_at: string | null;
    reused?: boolean;
}

export const harvestReportApi = {
    list: (opts: HarvestReportQuery = {}, signal?: AbortSignal) => {
        const params = harvestReportParams(opts);
        if (opts.page) params.set("page", String(opts.page));
        if (opts.pageSize) params.set("page_size", String(opts.pageSize));
        return apiFetch<HarvestReportResult>(`/agri/harvest-report?${params.toString()}`, { signal });
    },
    /** 导出 Excel（汇总/逐日明细/透视/说明），筛选条件与列表一致。 */
    exportXlsx: (opts: HarvestReportQuery = {}) =>
        apiDownload(
            `/agri/harvest-report/export.xlsx?${harvestReportParams(opts).toString()}`,
            `harvest-report_${opts.from ?? ""}_${opts.to ?? ""}.xlsx`,
        ),
    /** 异步导出：创建任务（同参数进行中的任务由后端复用）。 */
    createExportJob: (opts: HarvestReportQuery = {}) =>
        apiFetch<HarvestExportJob>(
            `/agri/harvest-report/export-jobs?${harvestReportParams(opts).toString()}`,
            { method: "POST" },
        ),
    getExportJob: (jobId: string, signal?: AbortSignal) =>
        apiFetch<HarvestExportJob>(`/agri/harvest-report/export-jobs/${encodeURIComponent(jobId)}`, { signal }),
    downloadExportJob: (job: HarvestExportJob) =>
        apiDownload(`/agri/harvest-report/export-jobs/${encodeURIComponent(job.job_id)}/download`, job.file_name),
};

export interface BiweeklySeasonList {
    land_id: string;
    seasons: Array<Record<string, unknown> & { season_id: string; label?: string; crop?: string }>;
    auto_publish?: boolean;
    [key: string]: unknown;
}

export interface BiweeklyPeriodList {
    land_id: string;
    season_id: string;
    periods: Array<Record<string, unknown> & { period_id: string; start: string; end_inclusive: string; end_exclusive: string }>;
    auto_publish?: boolean;
    [key: string]: unknown;
}

export interface BiweeklyReportPeriodSpan {
    label?: string;
    start?: string | null;
    end?: string | null;
}

export interface BiweeklyReportMetric {
    key?: string;
    abbr?: string;
    name?: string;
    unit?: string;
    decimals?: number;
    current?: number | null;
    prior?: number | null;
    current_days?: number | null;
    prior_days?: number | null;
}

export interface BiweeklyReportWeather {
    key?: string;
    name?: string;
    unit?: string;
    decimals?: number;
    current?: number | null;
    prior?: number | null;
}

export interface BiweeklyReportCard {
    job_id?: string;
    status?: string;
    title: string;
    lines: string[];
    source?: string;
    periods?: {
        current?: BiweeklyReportPeriodSpan;
        prior?: BiweeklyReportPeriodSpan;
    };
    metrics?: BiweeklyReportMetric[];
    weather?: BiweeklyReportWeather[];
}

/** 种植双周报：与其他地块接口同一套 /satellite-api 网关和登录态。 */
export const biweeklyApi = {
    seasons: (landId: string, signal?: AbortSignal) =>
        apiFetch<BiweeklySeasonList>(`/lands/${encodeURIComponent(landId)}/biweekly/seasons`, { signal }),
    periods: (landId: string, seasonId: string, signal?: AbortSignal) =>
        apiFetch<BiweeklyPeriodList>(
            `/lands/${encodeURIComponent(landId)}/biweekly/periods?season=${encodeURIComponent(seasonId)}`,
            { signal },
        ),
    backfill: (landId: string, seasonId: string, periodId: string) =>
        apiFetch<Record<string, unknown>>(
            `/lands/${encodeURIComponent(landId)}/biweekly/periods/${encodeURIComponent(periodId)}/backfill?season=${encodeURIComponent(seasonId)}`,
            { method: "POST", body: JSON.stringify({}) },
        ),
    backfillSeason: (landId: string, seasonId: string) =>
        apiFetch<Record<string, unknown>>(
            `/lands/${encodeURIComponent(landId)}/biweekly/backfill-season?season=${encodeURIComponent(seasonId)}`,
            { method: "POST", body: JSON.stringify({ season: seasonId }) },
        ),
    generate: (landId: string, seasonId: string, periodId: string, referencePlantingInstanceId?: string) =>
        apiFetch<Record<string, unknown>>(
            `/lands/${encodeURIComponent(landId)}/biweekly/periods/${encodeURIComponent(periodId)}/generate?season=${encodeURIComponent(seasonId)}`,
            {
                method: "POST",
                body: JSON.stringify(
                    referencePlantingInstanceId
                        ? { reference_planting_instance_id: referencePlantingInstanceId }
                        : {},
                ),
            },
        ),
    job: (landId: string, jobId: string, signal?: AbortSignal) =>
        apiFetch<Record<string, unknown>>(
            `/lands/${encodeURIComponent(landId)}/biweekly/jobs/${encodeURIComponent(jobId)}`,
            { signal },
        ),
    summary: (landId: string, jobId: string, signal?: AbortSignal) =>
        apiFetch<BiweeklyReportCard>(
            `/lands/${encodeURIComponent(landId)}/biweekly/jobs/${encodeURIComponent(jobId)}/summary`,
            { signal },
        ),
    download: (landId: string, jobId: string) =>
        apiDownload(
            `/lands/${encodeURIComponent(landId)}/biweekly/jobs/${encodeURIComponent(jobId)}/download`,
            `biweekly-${landId}-${jobId}.bin`,
        ),
    downloadUrl: (landId: string, jobId: string) =>
        `${getApiBase()}/lands/${encodeURIComponent(landId)}/biweekly/jobs/${encodeURIComponent(jobId)}/download`,
};
