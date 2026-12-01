"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { landRiskApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
    type RiskMapFocus,
    type RiskStableLowLayer,
    type RiskSummary,
    riskMapFocusFromEvent,
} from "@/lib/land-risk";

interface SeasonRiskCardProps {
    landId: string;
    seasonId?: string | null;
    riskId?: string | null;
    onSeasonChange?: (seasonId: string | null) => void;
    onFocusDate?: (date: string | null) => void;
    onViewAnomaly?: (focus: RiskMapFocus) => void;
    readOnly?: boolean;
    stableLowOn?: boolean;
    onToggleStableLow?: (layer: RiskStableLowLayer | null, on: boolean) => void;
}

function statusVariant(status: string | undefined): "destructive" | "secondary" | "outline" | "default" {
    if (status === "observed_anomaly") return "destructive";
    if (status === "insufficient_data" || status === "waiting_input") return "secondary";
    if (status === "recovered") return "outline";
    return "outline";
}

export default function SeasonRiskCard({
    landId, seasonId, riskId, onSeasonChange, onFocusDate, onViewAnomaly,
    readOnly = false, stableLowOn = false, onToggleStableLow,
}: SeasonRiskCardProps) {
    const t = useTranslations("seasonRisk");
    const [data, setData] = useState<RiskSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(Boolean(riskId));
    const [boundsOpen, setBoundsOpen] = useState(false);
    const [compare, setCompare] = useState<"later" | "earlier">("later");

    const load = useCallback(async () => {
        setLoading(true);
        setError(false);
        try {
            const summary = await landRiskApi.summary(landId, seasonId || undefined);
            setData(summary);
        } catch {
            setError(true);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [landId, seasonId]);

    useEffect(() => { void load(); }, [load]);

    const focused = useMemo(() => {
        if (!data || !riskId) return data?.primary ?? null;
        return data.events.find((item) => item.risk_id === riskId) || data.primary;
    }, [data, riskId]);

    useEffect(() => {
        if (!focused) return;
        const focus = riskMapFocusFromEvent(focused);
        if (focus?.date) onFocusDate?.(focus.date);
    }, [focused, onFocusDate]);

    const runAction = (kind: string | undefined, event = focused) => {
        if (!event) {
            if (kind === "view_season_bounds") setBoundsOpen(true);
            return;
        }
        if (kind === "view_season_bounds") {
            setBoundsOpen(true);
            return;
        }
        const focus = riskMapFocusFromEvent(event);
        if (!focus) return;
        if (kind === "compare_patches") {
            const useEarlier = compare === "earlier";
            onFocusDate?.(useEarlier ? focus.compareDate || focus.date || null : focus.date || null);
            onViewAnomaly?.({
                ...focus,
                geometry: useEarlier ? focus.compareGeometry || focus.geometry : focus.geometry,
            });
            return;
        }
        if (kind === "view_anomaly" || kind === "view_ponding" || kind === "view_greenup" || kind === "view_moisture" || kind === "compare_wind") {
            onFocusDate?.(focus.date || null);
            onViewAnomaly?.(focus);
        }
        if (kind === "toggle_stable_low") {
            return;
        }
    };

    if (loading) {
        return (
            <Card>
                <CardHeader className="pb-2 pt-3 px-3">
                    <CardTitle className="text-xs font-semibold">{t("title")}</CardTitle>
                </CardHeader>
                <CardContent className="px-3 pb-3 pt-0 space-y-2">
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-4 w-1/2" />
                </CardContent>
            </Card>
        );
    }

    if (error) {
        return (
            <Card>
                <CardHeader className="pb-2 pt-3 px-3">
                    <CardTitle className="text-xs font-semibold">{t("title")}</CardTitle>
                </CardHeader>
                <CardContent className="px-3 pb-3 pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span>{t("loadFailed")}</span>
                        <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
                            {t("retry")}
                        </Button>
                    </div>
                </CardContent>
            </Card>
        );
    }

    if (!data) return null;
    const headline = data.headline;
    const seasons = data.seasons || [];

    return (
        <Card>
            <CardHeader className="pb-2 pt-3 px-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-xs font-semibold">{t("title")}</CardTitle>
                    {seasons.length > 1 && (
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span>{t("season")}</span>
                            <Select
                                value={data.season?.season_id || ""}
                                onValueChange={(value) => onSeasonChange?.(value || null)}
                            >
                                <SelectTrigger className="h-7 w-[min(100%,16rem)] px-2 text-xs">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {seasons.map((season) => (
                                        <SelectItem key={season.season_id} value={season.season_id} className="text-xs">
                                            {(season.crop_label || season.start_date)
                                                + (season.end_date ? ` · ${season.start_date}–${season.end_date}` : "")
                                                + (season.crop_confirmed ? "" : ` · ${t("cropPending")}`)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                </div>
            </CardHeader>
            <CardContent className="px-3 pb-3 pt-0 space-y-3">
                <p className="text-sm font-medium leading-relaxed">{headline.summary || t("noPublished")}</p>
                <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={statusVariant(headline.card_status)} className="text-[10px]">
                        {headline.card_status_label || t(`status_${headline.card_status}`)}
                    </Badge>
                    {headline.observed_label && (
                        <span className="text-xs text-muted-foreground">{headline.observed_label}</span>
                    )}
                    {!readOnly && headline.action_kind !== "none" && headline.action_label && (
                        <Button
                            type="button"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => runAction(headline.action_kind)}
                        >
                            {headline.action_label}
                        </Button>
                    )}
                </div>
                {!readOnly && headline.action_kind === "compare_patches" && (
                    <div className="flex flex-wrap items-center gap-1">
                        {(["later", "earlier"] as const).map((key) => (
                            <button
                                key={key}
                                type="button"
                                aria-pressed={compare === key}
                                onClick={() => {
                                    setCompare(key);
                                    runAction("compare_patches");
                                }}
                                className={cn(
                                    "rounded-full px-3 py-1 text-xs font-medium",
                                    compare === key ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
                                )}
                            >
                                {t(key === "later" ? "compareB" : "compareA")}
                            </button>
                        ))}
                    </div>
                )}
                {boundsOpen && (
                    <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs leading-relaxed space-y-1">
                        <p className="font-medium text-foreground">{t("seasonBounds")}</p>
                        {(data.attribution.windows || []).map((window) => (
                            <p key={window.season_id}>
                                {window.start_date} – {window.end_date || "…"}
                                {window.crop_label ? ` · ${window.crop_label}` : ""}
                                {window.crop_confirmed ? "" : ` · ${t("cropPending")}`}
                            </p>
                        ))}
                    </div>
                )}
                {(headline.greenup_supplement || data.supplements?.greenup) && (
                    <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs leading-relaxed">
                        <p className="font-medium text-foreground">{t("greenupTitle")}</p>
                        <p>{(headline.greenup_supplement || data.supplements?.greenup)?.summary}</p>
                    </div>
                )}
                {data.layers?.stable_low_zone && !readOnly && (
                    <Button
                        type="button"
                        size="sm"
                        variant={stableLowOn ? "default" : "outline"}
                        className="h-7 text-xs"
                        onClick={() => onToggleStableLow?.(data.layers?.stable_low_zone || null, !stableLowOn)}
                    >
                        {stableLowOn ? t("hideStableLow") : t("stableLow")}
                    </Button>
                )}
                {data.events?.some((item) => item.risk_type === "post_rain_ponding" && item.evidence?.recovery) && (
                    <p className="text-xs text-muted-foreground">{t("recoveryNote")}</p>
                )}
                {readOnly && (
                    <p className="text-xs text-muted-foreground">{t("readOnly")}</p>
                )}
                <details className="text-xs text-muted-foreground" open={historyOpen} onToggle={(event) => setHistoryOpen((event.target as HTMLDetailsElement).open)}>
                    <summary className="w-fit cursor-pointer font-medium text-foreground">{t("history")}</summary>
                    <div className="mt-2 space-y-1.5">
                        {(data.history || []).length === 0 ? (
                            <p>{t("historyEmpty")}</p>
                        ) : data.history.map((item) => (
                            <button
                                key={item.risk_id}
                                type="button"
                                className={cn(
                                    "block w-full rounded-md border px-2 py-1.5 text-left text-foreground",
                                    riskId === item.risk_id && "border-primary",
                                )}
                                onClick={() => {
                                    onSeasonChange?.(item.season_id);
                                    runAction(item.action_kind, item);
                                }}
                            >
                                <span className="font-medium">{item.summary}</span>
                                {item.published_at && (
                                    <span className="ml-2 text-muted-foreground">{item.published_at.slice(0, 10)}</span>
                                )}
                            </button>
                        ))}
                    </div>
                </details>
                <details className="text-xs text-muted-foreground">
                    <summary className="w-fit cursor-pointer font-medium text-foreground">{t("evidence")}</summary>
                    <p className="mt-2">{t("evidenceNote")}</p>
                    <ul className="mt-1 space-y-1">
                        {(data.evidence_scenes || []).map((scene) => (
                            <li key={`${scene.source_type}-${scene.source_id}`}>
                                {scene.observed_at?.slice(0, 10) || scene.source_id}
                                {" · "}
                                {scene.qualified ? t("qualified") : t("unqualified")}
                                {scene.is_decloud ? ` · ${t("decloud")}` : ""}
                            </li>
                        ))}
                    </ul>
                </details>
            </CardContent>
        </Card>
    );
}
