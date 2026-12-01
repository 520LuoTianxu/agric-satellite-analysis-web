"use client";

import { FieldTabSkeleton } from "@/components/field/field-tab-skeleton";

import React, { useState, useCallback, useEffect } from "react";
import { landRiskApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useTranslations } from "next-intl";
import { CheckCircle2 } from "lucide-react";
import {
    cropContextLabel,
    type RiskAlertList,
    type RiskEventView,
} from "@/lib/land-risk";

interface AlertsTabProps {
    landId: string;
    seasonId?: string | null;
    onOpenCountChange?: (count: number) => void;
    onOpenRisk?: (seasonId: string, riskId: string) => void;
}

function statusVariant(status: string | undefined): "destructive" | "secondary" | "outline" {
    if (status === "observed_anomaly") return "destructive";
    if (status === "insufficient_data" || status === "waiting_input") return "secondary";
    return "outline";
}

export default function AlertsTab({
    landId, seasonId, onOpenCountChange, onOpenRisk,
}: AlertsTabProps) {
    const t = useTranslations("alertsTab");
    const tRead = useTranslations("alertReading");
    const tRisk = useTranslations("seasonRisk");
    const [loadFailed, setLoadFailed] = useState(false);
    const [data, setData] = useState<RiskAlertList | null>(null);
    const [loading, setLoading] = useState(true);

    const loadAlerts = useCallback(async () => {
        setLoading(true);
        setLoadFailed(false);
        try {
            const res = await landRiskApi.alerts(landId, seasonId || undefined);
            setData(res);
        } catch {
            setLoadFailed(true);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [landId, seasonId]);

    useEffect(() => {
        void loadAlerts();
    }, [loadAlerts]);

    useEffect(() => {
        if (loading || loadFailed) return;
        onOpenCountChange?.(data?.items?.length ?? 0);
    }, [data, loading, loadFailed, onOpenCountChange]);

    if (loading) return <FieldTabSkeleton variant="alerts" />;

    if (loadFailed) {
        return (
            <div role="alert" className="flex items-center justify-between gap-3 py-3 text-sm">
                {tRead("loadFailed")}
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void loadAlerts()}>
                    {tRead("retry")}
                </Button>
            </div>
        );
    }

    const crop = data?.crop_context;
    const phenology = data?.phenology;
    const items: RiskEventView[] = data?.items ?? [];

    return (
        <div className="space-y-3">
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
                            ? t("pendingCrop")
                            : phenology?.stage_name || t("pendingCrop")}
                    </span>
                    {phenology?.review_status === "PENDING_AGRONOMY_REVIEW" && phenology.available && (
                        <span className="ml-1 text-muted-foreground">· {t("mappingPending")}</span>
                    )}
                </p>
            </div>

            {items.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-5">
                    <CheckCircle2 className="h-8 w-8 text-primary/40 mb-2" />
                    <p className="text-sm font-medium">{t("noPublishedAlerts")}</p>
                    <p className="text-xs text-muted-foreground mt-1">
                        {t("noPublishedAlertsDesc")}
                    </p>
                </div>
            ) : (
                <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">{items.length}</span>{" "}
                        {t("publishedAlerts")}
                    </p>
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
                                        {item.observed_at.slice(0, 10)}
                                    </span>
                                )}
                            </div>
                            <p className="mt-1 text-sm leading-relaxed">{item.summary}</p>
                            <p className="mt-1 text-xs text-primary">{t("openInGrowth")}</p>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
