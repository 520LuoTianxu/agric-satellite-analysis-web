"use client";

import { FieldTabSkeleton } from "@/components/field/field-tab-skeleton";

import React, { useState, useCallback, useEffect } from "react";
import { alertsApi, ApiError, landRiskApi, type Alert } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { cropContextLabel, observationDateFromRisk, type RiskAlertList } from "@/lib/land-risk";
import { toast } from "sonner";
import {
    CheckCircle2,
    Eye,
    EyeOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "next-intl";
import { AlertRow } from "@/components/alert-row";
import { formatAlertCount } from "@/lib/alert-session";

/* ── Props ────────────────────────────────────────────────────── */

interface AlertsTabProps {
    landId: string;
    seasonId?: string | null;
    onOpenRisk?: (seasonId: string, riskId: string) => void;
    /** Called with the count of open alerts (for badge). */
    onOpenCountChange?: (count: number) => void;
}

function statusVariant(status: string | undefined): "destructive" | "secondary" | "outline" {
    if (status === "observed_anomaly") return "destructive";
    if (status === "insufficient_data" || status === "waiting_input") return "secondary";
    return "outline";
}

export default function AlertsTab({ landId, seasonId, onOpenRisk, onOpenCountChange }: AlertsTabProps) {
    const t = useTranslations("alertsTab");
    const tRead = useTranslations("alertReading");
    const tRisk = useTranslations("seasonRisk");
    const [loadFailed, setLoadFailed] = useState(false);
    const [alerts, setAlerts] = useState<Alert[]>([]);
    const [loading, setLoading] = useState(true);
    const [riskState, setRiskState] = useState<{ scope: string; data?: RiskAlertList; failed?: boolean }>();
    const [riskRetry, setRiskRetry] = useState(0);
    const riskScope = JSON.stringify([landId, seasonId ?? null, riskRetry]);
    const risk = riskState?.scope === riskScope ? riskState : undefined;
    const [showClosed, setShowClosed] = useState(false);
    const [togglingId, setTogglingId] = useState<string | null>(null);

    const loadAlerts = useCallback(async () => {
        setLoading(true);
        setLoadFailed(false);
        try {
            const res = await alertsApi.listForLand(landId, 200);
            setAlerts(res.items ?? []);
        } catch {
            setLoadFailed(true);
        } finally {
            setLoading(false);
        }
    }, [landId]);

    useEffect(() => {
        loadAlerts();
    }, [loadAlerts]);

    // 二期投影独立加载，未迁移或关闭风险读取时仍可使用原有预警。
    useEffect(() => {
        const controller = new AbortController();
        void landRiskApi.alerts(landId, seasonId || undefined, controller.signal).then(data => {
            if (!controller.signal.aborted) setRiskState({ scope: riskScope, data });
        }).catch((error: unknown) => {
            if (controller.signal.aborted) return;
            const unavailable = error instanceof ApiError && (
                error.status === 404 || (error.status === 503 && error.detail === "LAND_RISK_READ_DISABLED")
            );
            if (!unavailable) setRiskState({ scope: riskScope, failed: true });
        });
        return () => controller.abort();
    }, [landId, seasonId, riskScope]);

    const openCount = alerts.filter(alert => alert.status === "open").length;
    // 已进入原预警流的风险沿用该记录的已读及关闭状态，不另做一张卡。
    const existingRisks = new Set(alerts.map(alert => alert.risk_id));
    const items = (risk?.data?.items ?? []).filter(item => !existingRisks.has(item.risk_id));
    const projectedCount = items.length;
    useEffect(() => {
        if (!loading && !loadFailed) onOpenCountChange?.(openCount + projectedCount);
    }, [loading, loadFailed, onOpenCountChange, openCount, projectedCount]);

    const toggleStatus = async (alert: Alert) => {
        const newStatus = alert.status === "open" ? "closed" : "open";
        setTogglingId(alert.id);
        try {
            const updated = await alertsApi.update(alert.id, { status: newStatus });
            setAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            toast.success(
                newStatus === "closed" ? t("alertClosed") : t("alertReopened"),
            );
        } catch (err: any) {
            toast.error(err.detail || t("failedUpdate"));
        } finally {
            setTogglingId(null);
        }
    };

    const openAlerts = alerts.filter((a) => a.status === "open");
    const closedAlerts = alerts.filter((a) => a.status === "closed");
    // 待处理项先按严重程度、再按观测日期排列，历史记录单独排在末尾。
    const severityRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
    openAlerts.sort((a, b) => (severityRank[b.severity] ?? 0) - (severityRank[a.severity] ?? 0) || b.date.localeCompare(a.date));
    const visibleAlerts = showClosed ? [...openAlerts, ...closedAlerts.sort((a, b) => b.date.localeCompare(a.date))] : openAlerts;

    const crop = risk?.data?.crop_context;
    const phenology = risk?.data?.phenology;
    const legacyContent = loading ? <FieldTabSkeleton variant="alerts" /> : loadFailed ? (
        <div role="alert" className="flex items-center justify-between gap-3 py-3 text-sm">
            {tRead("loadFailed")}
            <Button size="sm" variant="outline" onClick={loadAlerts}>{tRead("retry")}</Button>
        </div>
    ) : null;

    return (
        <div className="space-y-3">
            {risk?.data && (
                <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs leading-relaxed space-y-1">
                    <p>
                        <span className="text-muted-foreground">{t("cropSource")}：</span>
                        <span className="font-medium text-foreground">
                            {cropContextLabel(crop)}
                        </span>
                        {crop?.pending ? null : crop?.note ? (
                            <span className="ml-1 text-muted-foreground">· {crop.note}</span>
                        ) : crop && !crop.crop_confirmed ? (
                            <span className="ml-1 text-muted-foreground">· {t("notFieldVerified")}</span>
                        ) : null}
                    </p>
                    <p>
                        <span className="text-muted-foreground">{t("phenology")}：</span>
                        <span className="font-medium text-foreground">
                            {crop?.pending || !phenology?.available
                                ? t("stageUnavailable")
                                : phenology?.stage_name || t("stageUnavailable")}
                        </span>
                        {phenology?.review_status === "PENDING_AGRONOMY_REVIEW" && phenology.available && (
                            <span className="ml-1 text-muted-foreground">· {t("mappingPending")}</span>
                        )}
                    </p>
                </div>
            )}
            {legacyContent}
            {!loading && !loadFailed && !alerts.length && !items.length && !risk?.failed && (
                <div className="flex flex-col items-center justify-center py-5 text-center">
                    <CheckCircle2 className="mb-2 h-8 w-8 text-primary/40" />
                    <p className="text-sm font-medium">{t("noAlerts")}</p>
                    <p className="mt-1 text-xs text-muted-foreground max-md:hidden">{t("noAlertsDesc")}</p>
                </div>
            )}
            {!loading && !loadFailed && alerts.length > 0 && (<>
                {/* 原预警继续处理、关闭及重开。 */}
                <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground max-md:text-2xl max-md:font-semibold max-md:tabular-nums">{formatAlertCount(openAlerts.length)}</span>{" "}
                        {t("open")}
                        {closedAlerts.length > 0 && (
                            <span className="ml-1">
                                · {formatAlertCount(closedAlerts.length)} {t("closed")}
                            </span>
                        )}
                    </p>
                    {closedAlerts.length > 0 && (
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowClosed(!showClosed)}
                            className="px-2 text-xs"
                        >
                            {showClosed ? (
                                <><EyeOff className="h-3 w-3 mr-1" />{t("hideClosed")}</>
                            ) : (
                                <><Eye className="h-3 w-3 mr-1" />{t("showClosed")}</>
                            )}
                        </Button>
                    )}
                </div>

                {/* Alert list */}
                <div className="space-y-2">
                    {visibleAlerts.map((alert) => (
                        <AlertRow
                            key={alert.id}
                            alert={alert}
                            compact
                            showActions
                            onToggleStatus={toggleStatus}
                            togglingId={togglingId}
                            actionLabels={{ close: t("close"), reopen: t("reopen") }}
                        />
                    ))}
                </div>
            </>)}
            {items.length > 0 && (
                <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">{t("publishedAlerts")}</p>
                    {items.map((item) => (
                        <button
                            key={item.risk_id}
                            type="button"
                            className="block w-full rounded-md border bg-background px-3 py-2 text-left"
                            onClick={() => onOpenRisk?.(item.season_id, item.risk_id)}
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <Badge variant={statusVariant(item.card_status)} className="text-[10px]">
                                    {item.card_status_label || (item.card_status ? tRisk(`status_${item.card_status}`) : "")}
                                </Badge>
                                {item.observed_at && (
                                    <span className="text-xs text-muted-foreground">
                                        {observationDateFromRisk(item)}
                                    </span>
                                )}
                            </div>
                            <p className="mt-1 text-sm leading-relaxed">{item.summary}</p>
                            <p className="mt-1 text-xs text-primary">{t("openInGrowth")}</p>
                        </button>
                    ))}
                </div>
            )}
            {risk?.failed && (
                <div className="flex items-center justify-between gap-3 py-3 text-sm">
                    {t("publishedAlerts")} · {tRead("loadFailed")}
                    <Button size="sm" variant="outline" onClick={() => setRiskRetry(value => value + 1)}>
                        {tRead("retry")}
                    </Button>
                </div>
            )}
        </div>
    );
}
