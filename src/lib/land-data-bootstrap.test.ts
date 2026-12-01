import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    bootstrapDispatchSummary,
    bootstrapNotice,
    buildBootstrapPayload,
    isDispatchOnlyResult,
    landSearchLabel,
    sideDetail,
} from "./land-data-bootstrap.ts";
import type { DataBootstrapSideResult, LandDataBootstrapResponse } from "./api";

const skipped: DataBootstrapSideResult = {
    status: "skipped",
    reason: "weather_already_present",
    job_ids: [],
    work_item_ids: [],
    task_ids: [],
    note: "2 historical days already exist in weather_daily",
};

const queued: DataBootstrapSideResult = {
    status: "queued",
    reason: null,
    job_ids: ["job-1"],
    work_item_ids: ["w-1"],
    task_ids: ["t-1"],
    note: "queued 3 missing weather days",
};

function result(overrides: Partial<LandDataBootstrapResponse> = {}): LandDataBootstrapResponse {
    return {
        land_id: "33118",
        start: "2024-03-01",
        end: "2024-04-01",
        timezone: "Asia/Shanghai",
        request_job_id: "req-1",
        satellite: queued,
        weather: skipped,
        soil: { ...skipped, reason: "soil_profile_present", note: "usable soil profile already exists" },
        risk: queued,
        ...overrides,
    };
}

describe("land data bootstrap helpers", () => {
    it("labels a land by name and id, and falls back to id", () => {
        assert.equal(landSearchLabel({ land_id: "33118", land_name: "东滩一号" }), "东滩一号（33118）");
        assert.equal(landSearchLabel({ land_id: "33118", land_name: "  " }), "33118");
    });

    it("omits an empty end so the API defaults to now", () => {
        assert.deepEqual(buildBootstrapPayload("2024-03-01", "  "), { start: "2024-03-01" });
        assert.deepEqual(buildBootstrapPayload("2024-03-01", "2024-04-01"), {
            start: "2024-03-01",
            end: "2024-04-01",
        });
    });

    it("summarizes queued and skipped sides with reasons, not a completed download", () => {
        const summary = bootstrapDispatchSummary(result());
        assert.equal(summary[0].key, "satellite");
        assert.equal(summary[0].status, "queued");
        assert.equal(summary[1].status, "skipped");
        assert.match(sideDetail(skipped), /weather_already_present/);
        assert.equal(isDispatchOnlyResult(result()), true);
    });
    it("distinguishes all skipped, partial errors, and newly queued work", () => {
        const onlySkipped = { satellite: skipped, weather: skipped, soil: skipped, risk: skipped };
        const failed: DataBootstrapSideResult = { ...skipped, status: "failed", reason: "satellite_dispatch_failed" };
        assert.equal(bootstrapNotice(result(onlySkipped)), "skipped");
        assert.equal(bootstrapNotice(result({ ...onlySkipped, satellite: failed })), "failed");
        assert.equal(bootstrapNotice(result({ satellite: failed })), "partial");
        assert.equal(bootstrapNotice(result()), "queued");
        assert.equal(bootstrapDispatchSummary(result({ satellite: failed }))[0].status, "failed");
    });
});
