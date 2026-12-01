import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    applyRiskDeepLinkParams,
    fieldRiskHref,
    missingDataIsNotClear,
    observationDateFromRisk,
    readRiskDeepLink,
    riskMapFocusFromEvent,
    eventIsAlertEligible,
    type RiskEventView,
    chartWindowsFromSeasonBounds,
    seasonCropDisplay,
} from "./land-risk.ts";

describe("risk deep links", () => {
    it("writes fieldId, seasonId and riskId", () => {
        const href = fieldRiskHref({
            farmId: "12",
            fieldId: "24561",
            seasonId: "rec-ww-2024",
            riskId: "evt-1",
        });
        const params = new URLSearchParams(href.split("?")[1]);
        assert.equal(params.get("farmId"), "12");
        assert.equal(params.get("fieldId"), "24561");
        assert.equal(params.get("seasonId"), "rec-ww-2024");
        assert.equal(params.get("riskId"), "evt-1");
    });

    it("reads and clears deep-link params without touching fieldId", () => {
        const params = new URLSearchParams("fieldId=24561&seasonId=s1&riskId=r1&tab=alerts");
        assert.deepEqual(readRiskDeepLink(params), { seasonId: "s1", riskId: "r1" });
        applyRiskDeepLinkParams(params, null, null);
        assert.equal(params.get("fieldId"), "24561");
        assert.equal(params.get("tab"), "alerts");
        assert.equal(params.get("seasonId"), null);
        assert.equal(params.get("riskId"), null);
    });
});

describe("risk presentation helpers", () => {
    it("does not treat missing data as a clear field", () => {
        assert.equal(missingDataIsNotClear("insufficient_data"), true);
        assert.equal(missingDataIsNotClear("waiting_input"), true);
        assert.equal(missingDataIsNotClear("no_new_risk"), false);
    });

    it("prefers the later patch date when comparing two observations", () => {
        const event: RiskEventView = {
            risk_id: "1",
            season_id: "s",
            risk_type: "patch_expansion",
            lifecycle: "monitoring",
            observed_at: "2023-05-22T00:00:00+00:00",
            evidence: {
                patch_replay: {
                    earlier_date: "2023-04-07",
                    later_date: "2023-05-22",
                    later_geojson: { type: "Point", coordinates: [0, 0] },
                    earlier_geojson: { type: "Point", coordinates: [1, 1] },
                },
            },
        };
        assert.equal(observationDateFromRisk(event), "2023-05-22");
        const focus = riskMapFocusFromEvent(event);
        assert.equal(focus?.date, "2023-05-22");
        assert.equal(focus?.compareDate, "2023-04-07");
        const earlier = riskMapFocusFromEvent(event, "earlier");
        assert.equal(earlier?.date, "2023-04-07");
        assert.equal(earlier?.compareDate, "2023-05-22");
        assert.deepEqual(earlier?.geometry, { type: "Point", coordinates: [1, 1] });
        assert.deepEqual(earlier?.compareGeometry, { type: "Point", coordinates: [0, 0] });
    });

    it("uses the local field date for a UTC observation after local midnight", () => {
        assert.equal(observationDateFromRisk({
            risk_id: "1", season_id: "s", risk_type: "growth_lag",
            lifecycle: "monitoring", observed_at: "2025-07-01T17:00:00+00:00",
        }), "2025-07-02");
    });
});

describe("phase 2 focus and eligibility", () => {
    it("treats a fingerprint layer as a tool overlay, not an expanding patch", () => {
        const event: RiskEventView = {
            risk_id: "fp",
            season_id: "s",
            risk_type: "stable_low_zone",
            lifecycle: "open",
            alert_eligible: false,
            evidence: {
                fingerprint: {
                    layer_available: true,
                    geojson: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
                    expanding: false,
                },
                alert_eligible: false,
            },
        };
        const focus = riskMapFocusFromEvent(event);
        assert.equal(focus?.kind, "stable_low");
        assert.equal(eventIsAlertEligible(event), false);
    });

    it("uses the same rain event for ponding focus", () => {
        const event: RiskEventView = {
            risk_id: "rain",
            season_id: "s",
            risk_type: "post_rain_ponding",
            lifecycle: "monitoring",
            evidence: {
                ponding: {
                    optical_date: "2023-08-04",
                    rain_end: "2023-07-31",
                    inundation_geojson: { type: "Point", coordinates: [0, 0] },
                },
                recovery: { started: true, awaiting: true },
                alert_eligible: true,
            },
        };
        const focus = riskMapFocusFromEvent(event);
        assert.equal(focus?.kind, "ponding");
        assert.equal(focus?.date, "2023-08-04");
        assert.equal(observationDateFromRisk(event), "2023-08-04");
        assert.equal(eventIsAlertEligible(event), true);
    });

    it("switches both periods using the same sensor for wind comparisons", () => {
        const event: RiskEventView = {
            risk_id: "wind",
            season_id: "s",
            risk_type: "post_wind_lodging",
            lifecycle: "monitoring",
            evidence: {
                lodging: {
                    wind_date: "2026-07-18",
                    post_date: "2026-07-21",
                    s1_pre_date: "2026-07-12",
                    s1_post_date: "2026-07-20",
                },
            },
        };
        assert.equal(riskMapFocusFromEvent(event)?.date, "2026-07-20");
        assert.equal(riskMapFocusFromEvent(event)?.compareDate, "2026-07-12");
        const earlier = riskMapFocusFromEvent(event, "earlier");
        assert.equal(earlier?.date, "2026-07-12");
        assert.equal(earlier?.compareDate, "2026-07-20");
        assert.equal(earlier?.series, "vv");
    });

    it("focuses the moisture observation on NDMI from the current-card action", () => {
        const event: RiskEventView = {
            risk_id: "summary",
            season_id: "s",
            risk_type: "season_status",
            lifecycle: "open",
            action_kind: "view_moisture",
            evidence: { moisture: { date: "2026-07-18" } },
        };
        assert.equal(riskMapFocusFromEvent(event)?.series, "ndmi");
        assert.equal(riskMapFocusFromEvent(event)?.date, "2026-07-18");
    });
});

describe("season bounds for the growth chart", () => {
    it("keeps the merged overwinter window continuous and does not invent a January split", () => {
        const bounds = [
            { start_date: "2023-02-16", end_date: "2023-06-01" },
            { start_date: "2023-07-06", end_date: "2023-09-14" },
            { start_date: "2023-11-08", end_date: "2024-05-26" },
            { start_date: "2024-11-02", end_date: "2025-05-26" },
            { start_date: "2025-07-05", end_date: "2025-10-13" },
            { start_date: "2025-11-22", end_date: "2026-05-11" },
        ];
        const windows = chartWindowsFromSeasonBounds(bounds);
        assert.deepEqual(windows.at(-1), { start_date: "2025-11-22", end_date: "2026-05-11" });
        assert.equal(windows.some((window) => window.end_date === "2026-01-11"), false);
        assert.equal(windows.some((window) => window.start_date === "2026-01-21"), false);
    });

    it("shows judged crop names instead of pending when a fallback label exists", () => {
        assert.deepEqual(
            seasonCropDisplay({ crop_label: "冬小麦", crop_confirmed: false }),
            { label: "判断为冬小麦", pending: false },
        );
        assert.deepEqual(
            seasonCropDisplay({ crop_label: "夏玉米", crop_confirmed: true }),
            { label: "夏玉米", pending: false },
        );
        assert.deepEqual(
            seasonCropDisplay({ crop_label: null, crop_confirmed: false }),
            { label: null, pending: true },
        );
    });
});
