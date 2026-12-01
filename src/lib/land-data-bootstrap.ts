import type {
    DataBootstrapSideResult,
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

export function sideStatusLabel(side: DataBootstrapSideResult): "queued" | "skipped" {
    return side.status === "queued" ? "queued" : "skipped";
}

export function sideDetail(side: DataBootstrapSideResult): string {
    const bits: string[] = [];
    if (side.reason) bits.push(side.reason);
    if (side.note) bits.push(side.note);
    if (side.job_ids.length) bits.push(`jobs ${side.job_ids.join(", ")}`);
    return bits.join(" · ");
}

export function bootstrapDispatchSummary(result: LandDataBootstrapResponse): {
    key: BootstrapSideKey;
    status: "queued" | "skipped";
    detail: string;
}[] {
    return BOOTSTRAP_SIDES.map((key) => ({
        key,
        status: sideStatusLabel(result[key]),
        detail: sideDetail(result[key]),
    }));
}

/** The API only queues work; this copy must not claim downloads have finished. */
export function isDispatchOnlyResult(result: LandDataBootstrapResponse): boolean {
    return Boolean(result.request_job_id) && BOOTSTRAP_SIDES.every((key) => {
        const status = result[key]?.status;
        return status === "queued" || status === "skipped";
    });
}
