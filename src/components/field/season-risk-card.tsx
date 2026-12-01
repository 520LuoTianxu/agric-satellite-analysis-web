"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, landRiskApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
    type RiskEventView,
    type RiskChartSeries,
    type RiskMapFocus,
    type RiskStableLowLayer,
    type RiskSummary,
    type RiskSeason,
    type RiskEvidenceScene,
    riskMapFocusFromEvent,
    riskObservedDate,
    groupRiskEventsBySeason,
    seasonFromEvent,
    riskTypeMessageKey,
} from "@/lib/land-risk";

interface SeasonRiskCardProps {
    landId: string;
    seasonId?: string | null;
    riskId?: string | null;
    onSeasonChange?: (seasonId: string | null) => void;
    onRiskSelect?: (event: RiskEventView) => void;
    onFocusDate?: (date: string | null, series?: RiskChartSeries) => void;
    onViewAnomaly?: (focus: RiskMapFocus | null) => void;
    readOnly?: boolean;
    stableLowOn?: boolean;
    onToggleStableLow?: (layer: RiskStableLowLayer | null, on: boolean) => void;
    onSeasonBounds?: (windows: RiskSeason[]) => void;
}

function statusVariant(status: string | undefined): "destructive" | "secondary" | "outline" | "default" {
    if (status === "observed_anomaly") return "destructive";
    if (status === "insufficient_data" || status === "waiting_input") return "secondary";
    if (status === "recovered") return "outline";
    return "outline";
}

function seasonWindowLabel(
    t: (key: string, values?: Record<string, string>) => string,
    season: Pick<RiskSeason, "start_date" | "end_date" | "crop_label" | "crop_confirmed"> | null | undefined,
): string | null {
    if (!season?.start_date) return null;
    const window = season.end_date
        ? t("seasonWindow", { start: season.start_date, end: season.end_date })
        : t("seasonWindowOpen", { start: season.start_date });
    const crop = season.crop_label
        ? (season.crop_confirmed ? season.crop_label : t("cropJudged", { crop: season.crop_label }))
        : t("cropPending");
    return `${window} · ${crop}`;
}

export default function SeasonRiskCard({
    landId, seasonId, riskId, onSeasonChange, onRiskSelect, onFocusDate, onViewAnomaly,
    readOnly = false, stableLowOn = false, onToggleStableLow, onSeasonBounds,
}: SeasonRiskCardProps) {
    const t = useTranslations("seasonRisk");
    const [retry, setRetry] = useState(0);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [boundsOpen, setBoundsOpen] = useState(false);
    const [compare, setCompare] = useState<"later" | "earlier">("later");
    const [focusLabel, setFocusLabel] = useState<string | null>(null);
    const [response, setResponse] = useState<{
        key: string;
        data?: RiskSummary;
        event?: RiskEventView;
        error?: "disabled" | "missing" | "failed";
    } | null>(null);
    const [history, setHistory] = useState<{ land: string; items: RiskEventView[]; failed: boolean } | null>(null);
    const requestKey = JSON.stringify([landId, seasonId, riskId, retry]);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        setBoundsOpen(false);
        setCompare("later");
        setFocusLabel(null);
        onFocusDate?.(null);
        onViewAnomaly?.(null);
        async function load() {
            let event: RiskEventView | undefined;
            try {
                // 预警链接的事件是权威来源。旧作季退出当前列表后仍可打开已发布事件。
                if (riskId) event = await landRiskApi.get(landId, riskId, signal);
                let data: RiskSummary;
                try {
                    data = await landRiskApi.summary(landId, event?.season_id || seasonId || undefined, signal);
                } catch (error) {
                    if (!event || !(error instanceof ApiError) || error.status !== 404) throw error;
                    data = await landRiskApi.summary(landId, undefined, signal);
                }
                if (!signal.aborted) setResponse({ key: requestKey, data, event });
            } catch (error) {
                if (signal.aborted) return;
                // 迁移前风险服务按开关停用，只隐藏风险卡，保留同页长势分析。
                const disabled = error instanceof ApiError
                    && error.status === 503
                    && error.detail === "LAND_RISK_READ_DISABLED";
                const missing = riskId && !event && error instanceof ApiError && error.status === 404;
                setResponse({
                    key: requestKey,
                    error: disabled ? "disabled" : missing ? "missing" : "failed",
                });
            }
        }
        void load();
        return () => controller.abort();
    }, [landId, seasonId, riskId, requestKey, onFocusDate, onViewAnomaly]);

    useEffect(() => {
        if (!onSeasonBounds) return;
        if (!response || response.key !== requestKey) return;
        onSeasonBounds(response.data?.attribution?.windows ?? response.data?.seasons ?? []);
    }, [onSeasonBounds, requestKey, response]);

    useEffect(() => {
        if (!historyOpen) return;
        const controller = new AbortController();
        void landRiskApi.history(landId, { signal: controller.signal }).then(
            ({ items }) => { if (!controller.signal.aborted) setHistory({ land: landId, items, failed: false }); },
            () => { if (!controller.signal.aborted) setHistory({ land: landId, items: [], failed: true }); },
        );
        return () => controller.abort();
    }, [landId, historyOpen, retry]);

    const active = response?.key === requestKey ? response : null;
    const selectedEvent = active?.event;
    useEffect(() => {
        if (!selectedEvent || readOnly) return;
        const focus = riskMapFocusFromEvent(selectedEvent);
        if (focus) {
            onFocusDate?.(focus.date || null, focus.series);
            onViewAnomaly?.(focus);
            setFocusLabel(focus.label || null);
        }
    }, [selectedEvent, onFocusDate, onViewAnomaly, readOnly]);

    const data = active?.data;
    const error = active?.error;
    const loading = !active;
    const focused = selectedEvent ?? data?.primary;
    const runAction = (kind: string | undefined, period = compare) => {
        if (kind === "view_season_bounds") {
            setBoundsOpen(true);
            return;
        }
        if (!kind || !["compare_patches", "compare_wind", "view_anomaly", "view_ponding", "view_greenup", "view_moisture", "toggle_stable_low"].includes(kind)) return;
        const focus = riskMapFocusFromEvent(focused, period);
        if (!focus) return;
        onFocusDate?.(focus.date || null, focus.series);
        onViewAnomaly?.(focus);
        setFocusLabel(focus.label || null);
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

    if (error === "disabled") return null;

    if (error) {
        return (
            <Card>
                <CardHeader className="pb-2 pt-3 px-3">
                    <CardTitle className="text-xs font-semibold">{t("title")}</CardTitle>
                </CardHeader>
                <CardContent className="px-3 pb-3 pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span>{t(error === "missing" ? "eventMissing" : "loadFailed")}</span>
                        <Button type="button" size="sm" variant="outline" onClick={() => setRetry(value => value + 1)}>
                            {t("retry")}
                        </Button>
                    </div>
                </CardContent>
            </Card>
        );
    }

    if (!data) return null;
    const selectedDate = riskObservedDate(selectedEvent);
    const headline = selectedEvent ? {
        summary: selectedEvent.summary,
        card_status: selectedEvent.card_status ?? "waiting_input",
        card_status_label: selectedEvent.card_status_label,
        observed_label: selectedDate ? t("observedOn", { date: selectedDate }) : null,
        action_kind: selectedEvent.action_kind ?? "none",
        action_label: selectedEvent.action_label,
        greenup_supplement: null,
    } : data.headline;
    const historyResult = history?.land === landId ? history : null;
    const mapFocus = riskMapFocusFromEvent(focused);
    const compareAvailable = (headline.action_kind === "compare_patches" || headline.action_kind === "compare_wind")
        && Boolean(mapFocus?.date && mapFocus.compareDate);
    const actionAvailable = headline.action_kind === "view_season_bounds"
        || (headline.action_kind === "compare_wind" ? compareAvailable : Boolean(mapFocus));
    const detailAttribution = selectedEvent?.evidence?.attribution;
    const bounds: RiskSeason[] = detailAttribution?.windows ?? data.attribution.windows;
    const evidenceScenes: RiskEvidenceScene[] = selectedEvent?.evidence?.scenes ?? (
        !selectedEvent || data.primary?.risk_id === selectedEvent.risk_id ? data.evidence_scenes : []
    );
    const seasons = data.seasons || [];
    const observedDate = riskObservedDate(selectedEvent) || (headline.observed_label ? null : riskObservedDate(data.primary));
    const observedLabel = headline.observed_label
        || (observedDate ? t("observedOn", { date: observedDate }) : null);
    const focusSeason = seasonFromEvent(selectedEvent ?? data.primary, seasons);
    const seasonLabel = seasonWindowLabel(t, focusSeason);
    const currentEvents = (data.events || []).filter((item) => item.summary);
    const currentGroups = groupRiskEventsBySeason(currentEvents, seasons);
    const historyGroups = historyResult?.items
        ? groupRiskEventsBySeason(historyResult.items, seasons)
        : [];

    const renderEventButton = (item: RiskEventView, opts?: { showSeason?: boolean }) => {
        const when = riskObservedDate(item);
        const seasonText = opts?.showSeason ? seasonWindowLabel(t, seasonFromEvent(item, seasons)) : null;
        const typeLabel = t(riskTypeMessageKey(item.risk_type) as Parameters<typeof t>[0]);
        const statusLabel = item.card_status_label || (item.card_status ? t(`status_${item.card_status}` as Parameters<typeof t>[0]) : null);
        return (
            <button
                key={item.risk_id}
                type="button"
                className={cn(
                    "block w-full rounded-md px-2.5 py-2 text-left transition-colors",
                    riskId === item.risk_id ? "bg-muted/80 ring-1 ring-foreground/15" : "hover:bg-muted/40",
                )}
                onClick={() => onRiskSelect?.(item)}
            >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[11px] font-semibold tracking-wide text-foreground">{typeLabel}</span>
                    {statusLabel && (
                        <Badge variant={statusVariant(item.card_status)} className="text-[10px] font-normal">
                            {statusLabel}
                        </Badge>
                    )}
                    {when && (
                        <span className="text-[11px] tabular-nums text-muted-foreground">{t("observedOn", { date: when })}</span>
                    )}
                </div>
                {seasonText && (
                    <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{seasonText}</p>
                )}
                {item.summary && (
                    <p className="mt-1 text-sm leading-relaxed text-foreground">{item.summary}</p>
                )}
            </button>
        );
    };

    return (
        <Card>
            <CardHeader className="pb-2 pt-3 px-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-xs font-semibold">{t("title")}</CardTitle>
                    {(seasons.length > 1 || data.next_season || (selectedEvent && seasons.length > 0)) && (
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span>{t("season")}</span>
                            <Select
                                value={selectedEvent?.season_id || seasonId || "__current__"}
                                onValueChange={(value) => onSeasonChange?.(value === "__current__" ? null : value)}
                            >
                                <SelectTrigger className="h-7 w-[min(100%,16rem)] px-2 text-xs">
                                    <SelectValue placeholder={t("season")} />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="__current__" className="text-xs">{t("currentSeason")}</SelectItem>
                                    {seasons.map((season) => (
                                        <SelectItem key={season.season_id} value={season.season_id} className="text-xs">
                                            {(data.next_season?.season_id === season.season_id ? t("nextSeason") + " · " : "") + (season.crop_label ? (season.crop_confirmed ? season.crop_label : t("cropJudged", { crop: season.crop_label })) : season.start_date)
                                                + (season.end_date ? ` · ${season.start_date}–${season.end_date}` : "")
                                                + (season.crop_label || season.crop_confirmed ? "" : ` · ${t("cropPending")}`)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                </div>
            </CardHeader>
            <CardContent className="px-3 pb-3 pt-0 space-y-3">
                <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={statusVariant(headline.card_status)} className="text-[10px]">
                            {headline.card_status_label || t(`status_${headline.card_status}` as Parameters<typeof t>[0])}
                        </Badge>
                        {observedLabel && (
                            <span className="text-xs tabular-nums text-muted-foreground">{observedLabel}</span>
                        )}
                    </div>
                    {seasonLabel && (
                        <p className="text-xs leading-snug text-muted-foreground">{seasonLabel}</p>
                    )}
                    <p className="text-sm font-medium leading-relaxed">{headline.summary || t("noPublished")}</p>
                    {!readOnly && actionAvailable && headline.action_kind !== "none" && headline.action_label && (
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
                {!readOnly && compareAvailable && (
                    <div className="flex flex-wrap items-center gap-1">
                        {(["later", "earlier"] as const).map((key) => (
                            <button
                                key={key}
                                type="button"
                                aria-pressed={compare === key}
                                onClick={() => {
                                    setCompare(key);
                                    runAction(headline.action_kind, key);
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
                {focusLabel && <p className="text-xs text-muted-foreground">{focusLabel}</p>}
                {boundsOpen && (
                    <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs leading-relaxed space-y-1">
                        <p className="font-medium text-foreground">{t("seasonBounds")}</p>
                        {bounds.map((window) => (
                            <p key={window.season_id}>
                                {window.start_date} – {window.end_date || "…"}
                                {window.crop_label ? ` · ${window.crop_confirmed ? window.crop_label : t("cropJudged", { crop: window.crop_label })}` : ""}
                                {window.crop_label || window.crop_confirmed ? "" : ` · ${t("cropPending")}`}
                            </p>
                        ))}
                    </div>
                )}
                {currentEvents.length > 0 && (
                    <div>
                        <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">{t("thisSeasonEvents")}</p>
                        <div className="space-y-1 border-l border-border pl-2.5">
                            {currentGroups.flatMap((group) => group.items).map((item) => renderEventButton(item))}
                        </div>
                    </div>
                )}
                {(headline.greenup_supplement || data.supplements?.greenup) && (
                    <div className="rounded-md bg-muted/30 px-3 py-2 text-xs leading-relaxed">
                        <p className="font-medium text-foreground">{t("greenupTitle")}</p>
                        <p>{(headline.greenup_supplement || data.supplements?.greenup)?.summary}</p>
                    </div>
                )}
                {data.layers?.stable_low_zone && !readOnly && onToggleStableLow && (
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
                    <div className="mt-2 space-y-3">
                        {!historyResult ? (
                            <p role="status">{t("historyLoading")}</p>
                        ) : historyResult.failed ? (
                            <Button type="button" size="sm" variant="outline" onClick={() => setRetry(value => value + 1)}>{t("retry")}</Button>
                        ) : historyResult.items.length === 0 ? (
                            <p>{t("historyEmpty")}</p>
                        ) : historyGroups.map((group) => (
                            <section key={group.seasonId} className="border-l border-border pl-2.5">
                                <h3 className="mb-1 text-[11px] font-medium leading-snug text-muted-foreground">
                                    {seasonWindowLabel(t, group.season) || t("season")}
                                </h3>
                                <div className="space-y-1">
                                    {group.items.map((item) => renderEventButton(item))}
                                </div>
                            </section>
                        ))}
                    </div>
                </details>
                <details className="text-xs text-muted-foreground">
                    <summary className="w-fit cursor-pointer font-medium text-foreground">{t("evidence")}</summary>
                    <p className="mt-2">{t("evidenceNote")}</p>
                    <ul className="mt-1 space-y-1">
                        {evidenceScenes.map((scene) => (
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
