"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, MapPinned, Search, Sprout } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { canAccessPrivilegedMenus } from "@/lib/auth/privileged-access";
import { landsApi, type LandDataBootstrapResponse, type LandParcel } from "@/lib/api";
import {
    bootstrapDispatchSummary,
    bootstrapNotice,
    buildBootstrapPayload,
    landSearchLabel,
} from "@/lib/land-data-bootstrap";
import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";

const SEARCH_DEBOUNCE_MS = 300;

export function LandDataBootstrapCard() {
    const t = useTranslations("adminOps");
    const { session } = useAuth();
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<LandParcel[]>([]);
    const [searching, setSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [selected, setSelected] = useState<LandParcel | null>(null);
    const [start, setStart] = useState("");
    const [end, setEnd] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [dispatch, setDispatch] = useState<LandDataBootstrapResponse | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const allowed = canAccessPrivilegedMenus(session);

    useEffect(() => {
        abortRef.current?.abort();
        const needle = query.trim();
        if (!allowed || !needle || (selected && landSearchLabel(selected) === needle)) {
            setResults([]);
            setSearching(false);
            setSearchError(null);
            return;
        }
        const timer = window.setTimeout(async () => {
            const controller = new AbortController();
            abortRef.current = controller;
            setSearching(true);
            setSearchError(null);
            try {
                const page = await landsApi.searchBootstrapLands(needle, controller.signal);
                if (!controller.signal.aborted) setResults(page.items);
            } catch (err) {
                if (controller.signal.aborted) return;
                setResults([]);
                setSearchError(err instanceof Error ? err.message : t("bootstrapSearchFailed"));
            } finally {
                if (!controller.signal.aborted) setSearching(false);
            }
        }, SEARCH_DEBOUNCE_MS);
        return () => {
            window.clearTimeout(timer);
            abortRef.current?.abort();
        };
    }, [allowed, query, selected, t]);

    if (!allowed) return null;

    function reasonLabel(reason: string | null) {
        if (!reason) return null;
        if (reason.endsWith("_already_queued")) return t("bootstrapAlreadyQueued");
        if (reason.endsWith("_already_present") || reason === "soil_profile_present"
            || reason === "risk_already_evaluated" || reason === "satellite_already_checked") {
            return t("bootstrapAlreadyCovered");
        }
        if (reason === "invalid_geometry") return t("bootstrapInvalidBoundary");
        if (reason === "weather_not_yet_historical") return t("bootstrapWeatherNotHistorical");
        return null;
    }


    function chooseLand(land: LandParcel) {
        setSelected(land);
        setQuery(landSearchLabel(land));
        setResults([]);
        setDispatch(null);
        setNotice(null);
        setError(null);
    }

    async function triggerBootstrap() {
        if (!selected) {
            setError(t("bootstrapLandRequired"));
            return;
        }
        if (!start) {
            setError(t("bootstrapStartRequired"));
            return;
        }
        setSubmitting(true);
        setError(null);
        setNotice(null);
        setDispatch(null);
        try {
            const result = await landsApi.dataBootstrap(selected.land_id, buildBootstrapPayload(start, end));
            setDispatch(result);
            const outcome = bootstrapNotice(result);
            if (outcome === "failed" || outcome === "partial") {
                setError(t(outcome === "failed" ? "bootstrapFailed" : "bootstrapPartialHint"));
            } else {
                setNotice(t(outcome === "queued" ? "bootstrapQueuedHint" : "bootstrapSkippedHint"));
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : t("bootstrapFailed"));
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Sprout className="h-5 w-5 text-primary" />
                    {t("bootstrapTitle")}
                </CardTitle>
                <CardDescription>{t("bootstrapDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-2">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor="ops-bootstrap-land-search">
                        {t("bootstrapSearchLabel")}
                    </label>
                    <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            id="ops-bootstrap-land-search"
                            value={query}
                            onChange={(event) => {
                                setQuery(event.target.value);
                                setSelected(null);
                                setDispatch(null);
                                setNotice(null);
                                setError(null);
                                setResults([]);
                            }}
                            placeholder={t("bootstrapSearchPlaceholder")}
                            className="pl-9"
                            autoComplete="off"
                            disabled={submitting}
                        />
                        {searching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
                    </div>
                    {searchError && <p className="text-xs text-destructive">{searchError}</p>}
                    {results.length > 0 && (
                        <ul className="max-h-56 overflow-y-auto rounded-lg border bg-background text-sm shadow-sm" role="listbox">
                            {results.map((land) => (
                                <li key={land.land_id}>
                                    <button
                                        type="button"
                                        className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-primary-subtle"
                                        onClick={() => chooseLand(land)}
                                        disabled={submitting}
                                    >
                                        <MapPinned className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                                        <span>
                                            <span className="block font-medium">{land.land_name || land.land_id}</span>
                                            <span className="block text-xs text-muted-foreground">
                                                {land.land_id}
                                                {land.group_name ? ` · ${land.group_name}` : ""}
                                            </span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {selected && (
                        <p className="text-xs text-muted-foreground">
                            {t("bootstrapSelected", { name: landSearchLabel(selected) })}
                        </p>
                    )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                        <label className="text-xs font-medium text-muted-foreground" htmlFor="ops-bootstrap-start">
                            {t("bootstrapStart")}
                        </label>
                        <Input id="ops-bootstrap-start" type="date" value={start} disabled={submitting} onChange={(event) => setStart(event.target.value)} required />
                    </div>
                    <div className="space-y-2">
                        <label className="text-xs font-medium text-muted-foreground" htmlFor="ops-bootstrap-end">
                            {t("bootstrapEnd")}
                        </label>
                        <Input id="ops-bootstrap-end" type="date" value={end} disabled={submitting} onChange={(event) => setEnd(event.target.value)} />
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    <Button size="sm" onClick={triggerBootstrap} disabled={submitting}>
                        {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sprout className="mr-2 h-4 w-4" />}
                        {t("bootstrapRun")}
                    </Button>
                    <p className="text-xs text-muted-foreground">{t("bootstrapDispatchOnly")}</p>
                </div>

                {notice && (
                    <div className="rounded-lg border border-primary/20 bg-primary-subtle px-4 py-3 text-sm text-primary" role="status">
                        {notice}
                    </div>
                )}
                {error && (
                    <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
                        {error}
                    </div>
                )}
                {dispatch && (
                    <div className="space-y-2 rounded-lg border bg-background/60 p-4">
                        <p className="text-sm font-medium">
                            {t("bootstrapResultTitle", { landId: dispatch.land_id, requestId: dispatch.request_job_id })}
                        </p>
                        <p className="text-xs text-muted-foreground">
                            {t("bootstrapWindow", { start: dispatch.start, end: dispatch.end, timezone: dispatch.timezone })}
                        </p>
                        <ul className="space-y-2">
                            {bootstrapDispatchSummary(dispatch).map((side) => (
                                <li key={side.key} className="flex flex-col gap-1 rounded-md border px-3 py-2 sm:flex-row sm:items-start sm:justify-between">
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-medium">{t(`bootstrapSide.${side.key}`)}</span>
                                        <Badge
                                            variant={side.status === "queued" ? "default" : side.status === "failed" ? "destructive" : "outline"}
                                            className={cn(side.status === "skipped" && "text-muted-foreground")}
                                        >
                                            {t(side.status === "queued" ? "bootstrapQueued" : side.status === "failed" ? "bootstrapSideFailed" : "bootstrapSkipped")}
                                        </Badge>
                                    </div>
                                    <p className="text-xs text-muted-foreground sm:max-w-xl sm:text-right">{[reasonLabel(side.reason), side.detail].filter(Boolean).join(" · ") || t("bootstrapNoDetail")}</p>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
