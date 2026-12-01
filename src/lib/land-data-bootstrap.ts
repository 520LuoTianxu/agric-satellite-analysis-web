import type {
    DataBootstrapSideResult,
    DataBootstrapStatus,
    LandDataBootstrapRequest,
    LandDataBootstrapResponse,
    LandParcel,
} from "./api";

export const BOOTSTRAP_SIDES = ["satellite", "weather", "soil", "risk"] as const;
export type BootstrapSideKey = (typeof BOOTSTRAP_SIDES)[number];

export function landSearchLabel(land: Pick<LandParcel, "land_id" | "land_name">): string {
    const name = (land.land_name || "").trim();
    return name ? `${name}（${land.land_id}）` : land.land_id;
}

export function buildBootstrapPayload(start: string, end?: string): LandDataBootstrapRequest {
    const payload: LandDataBootstrapRequest = { start: start.trim() };
    if (end?.trim()) payload.end = end.trim();
    return payload;
}

export function sideStatusLabel(side: DataBootstrapSideResult): DataBootstrapStatus {
    return side.status;
}

export function sideDetail(side: DataBootstrapSideResult, reasonLabel = side.reason): string {
    const bits: string[] = [];
    if (reasonLabel) bits.push(reasonLabel);
    if (side.note) bits.push(side.note);
    if (side.job_ids.length) bits.push(`jobs ${side.job_ids.join(", ")}`);
    return bits.join(" · ");
}

export function bootstrapDispatchSummary(result: LandDataBootstrapResponse): {
    key: BootstrapSideKey;
    status: DataBootstrapStatus;
    detail: string;
    reason: string | null;
}[] {
    return BOOTSTRAP_SIDES.map((key) => ({
        key,
        status: sideStatusLabel(result[key]),
        detail: sideDetail(result[key], null),
        reason: result[key].reason,
    }));
}

/** The API only queues work; this copy must not claim downloads have finished. */
export function isDispatchOnlyResult(result: LandDataBootstrapResponse): boolean {
    return Boolean(result.request_job_id) && BOOTSTRAP_SIDES.every((key) => {
        const status = result[key]?.status;
        return status === "queued" || status === "skipped" || status === "failed";
    });
}


export function bootstrapNotice(result: LandDataBootstrapResponse): "queued" | "skipped" | "partial" | "failed" {
    const sides = BOOTSTRAP_SIDES.map(key => result[key]);
    const queued = sides.some(side => side.status === "queued");
    const failed = sides.some(side => side.status === "failed" || side.reason === "satellite_dispatch_failed"
        || side.reason === "publish_failed" || side.reason === "land_risk_unavailable");
    if (failed) return queued ? "partial" : "failed";
    return queued ? "queued" : "skipped";
}
