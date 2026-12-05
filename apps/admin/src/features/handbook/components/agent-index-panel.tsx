"use client";

import { useState } from "react";
import { FiCpu, FiRefreshCw } from "react-icons/fi";

import type { HandbookIndexStatus } from "@lavieco/shared/content";
import { Button, useToast } from "@lavieco/ui";

import { callAction } from "@/shared/call-action";

import { rebuildAgentIndex } from "../actions/handbook";
import { TEXT } from "../constants/text";
import type { HandbookFailure } from "../types";

const t = TEXT.vi.agentIndex;
const date = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Ho_Chi_Minh",
});

/**
 * What LaviAgent can read of the published book (ADR-0031), and "Lập chỉ mục lại" for
 * `handbook:publish`. Indexing runs on its own after each publish; this is the manual
 * nudge when answers look stale. The service checks the permission and audits it.
 */
export function AgentIndexPanel({
  status,
  canRebuild,
}: {
  status: HandbookIndexStatus;
  canRebuild: boolean;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stale =
    status.publishedVersionNumber !== null &&
    status.versionNumber !== null &&
    status.versionNumber !== status.publishedVersionNumber;

  const rebuild = async () => {
    setBusy(true);
    setError(null);
    const result = await callAction(() => rebuildAgentIndex());
    setBusy(false);
    if (result.status === "ok") {
      toast({ tone: "success", message: t.queued });
      return;
    }
    const reason = (
      result.reason in TEXT.vi.errors ? result.reason : "unavailable"
    ) as HandbookFailure;
    setError(TEXT.vi.errors[reason]);
  };

  return (
    <section className="space-y-3 rounded-3xl border border-hairline bg-white p-5">
      <div className="flex items-center gap-2">
        <FiCpu aria-hidden="true" size={18} className="text-emerald-ink" />
        <h2 className="font-display text-xl text-deep-blue">{t.heading}</h2>
      </div>
      <p className="max-w-3xl text-[14px] text-charcoal/75">{t.intro}</p>
      <div className="space-y-1 text-[14px] text-charcoal/85">
        {!status.enabled ? (
          <p>{t.off}</p>
        ) : status.versionNumber === null ? (
          <p>{t.never}</p>
        ) : (
          <p>{t.summary(status.versionNumber, status.pages, status.chunks)}</p>
        )}
        {status.indexedAt ? (
          <p className="text-[12.5px] text-charcoal/70">
            {t.indexedAt(date.format(new Date(status.indexedAt)))}
          </p>
        ) : null}
        {stale && status.publishedVersionNumber !== null ? (
          <p className="text-[12.5px] text-charcoal/80">{t.stale(status.publishedVersionNumber)}</p>
        ) : null}
        <p className="text-[12.5px] text-charcoal/60">{t.model(status.embeddingModel)}</p>
      </div>
      {canRebuild && status.enabled ? (
        <div className="space-y-2">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void rebuild()}>
            <FiRefreshCw aria-hidden="true" size={14} className="mr-1.5" />
            {busy ? t.rebuilding : t.rebuild}
          </Button>
          {error ? (
            <p role="alert" className="text-[13px] text-error">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
