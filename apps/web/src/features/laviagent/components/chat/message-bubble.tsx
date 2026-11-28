import Image from "next/image";
import { useMemo, type ReactNode } from "react";
import { FiUser } from "react-icons/fi";

import { cn } from "@lavieco/ui";

import { LaviAgentMascot } from "@/shared/components/illustrations/laviagent-mascot";

import { TEXT } from "../../constants/text";
import { textOf } from "../../hooks/use-conversation";
import type { AgentMessage, Catalog, HandbookSources } from "../../types";
import { parseCardTokens, type KnownIds } from "../../utils/parse-card-tokens";
import { AnalysisCard, HazardCard, PickerCard, type CardActions } from "../cards";
import { HandbookPageChip } from "../handbook-page-chip";
import { IdeaChip } from "../idea-card";
import { KitChip } from "../kit-card";
import { MarkdownText } from "./markdown-text";
import { StatusLine } from "./status-line";

const t = TEXT.vi.chat;

/** 15px on phones (easier to read at arm's length), the usual 14px from `sm` up. */
const BUBBLE_TEXT = "text-[15px] leading-relaxed sm:text-sm";

type MessageBubbleProps = {
  message: AgentMessage;
  catalog: Catalog;
  known: KnownIds;
  /** The answer still arriving: hide half-written card tokens, show the caret. */
  streaming: boolean;
  actions: CardActions;
  /** Thumbnail of the photo right before this message (shown in its analysis card). */
  photo?: string | null;
};

/** The handbook pages the server gave this answer: the only ones it may link. */
function sourcesOf(message: AgentMessage): HandbookSources["pages"] {
  const part = message.parts.find((item) => item.type === "data-sources");
  return part?.type === "data-sources" ? part.data.pages : [];
}

export function MessageBubble({
  message,
  catalog,
  known,
  streaming,
  actions,
  photo = null,
}: MessageBubbleProps) {
  const pages = useMemo(() => sourcesOf(message), [message]);
  const knownHere = useMemo(
    () => ({ ...known, pages: new Set(pages.map((page) => page.key)) }),
    [known, pages],
  );

  if (message.role === "user") {
    const text = textOf(message);
    return (
      <li className="flex justify-end gap-2.5">
        <div className="flex min-w-0 max-w-[85%] flex-col items-end gap-1.5">
          <span className="sr-only">{t.you}</span>
          {message.parts.map((part, index) =>
            part.type === "file" && part.mediaType.startsWith("image/") ? (
              <Image
                key={index}
                src={part.url}
                alt={t.sentImageAlt}
                width={112}
                height={112}
                // History thumbnails are data URLs; samples are static files.
                unoptimized={part.url.startsWith("data:")}
                className="size-28 rounded-2xl border border-hairline object-cover"
              />
            ) : null,
          )}
          {text && text !== t.photoMarker ? (
            <p
              className={cn(
                "whitespace-pre-wrap break-words rounded-3xl rounded-br-md border border-emerald-brand/20 bg-mint-mist px-4 py-2.5 text-charcoal",
                BUBBLE_TEXT,
              )}
            >
              {text}
            </p>
          ) : null}
        </div>
        <span
          aria-hidden="true"
          className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full bg-deep-blue text-soft-white"
        >
          <FiUser size={14} />
        </span>
      </li>
    );
  }

  // Cards posted by LaviAgent itself (no model): full width, no bubble.
  const cards = message.parts.flatMap((part, index) => {
    if (part.type === "data-analysis") {
      return [
        <AnalysisCard
          key={index}
          data={part.data}
          catalog={catalog}
          actions={actions}
          photo={photo}
        />,
      ];
    }
    if (part.type === "data-hazard") return [<HazardCard key={index} data={part.data} />];
    if (part.type === "data-picker") {
      return [
        <PickerCard key={index} reason={part.data.reason} catalog={catalog} actions={actions} />,
      ];
    }
    return [];
  });
  if (cards.length > 0) {
    return (
      <li className="flex gap-2.5">
        <LaviAgentMascot className="mt-1 hidden size-7 sm:block" />
        <div className="min-w-0 flex-1">
          <span className="sr-only">{t.agent}</span>
          {cards}
        </div>
      </li>
    );
  }

  const text = textOf(message);
  // An answer that ended empty is removed by the conversation; never show a frozen bubble.
  if (!text && !streaming) return null;
  const segments = text ? parseCardTokens(text, knownHere, streaming) : [];
  return (
    <AgentBubble
      note={
        message.metadata?.fallback
          ? t.fallbackNote
          : message.metadata?.truncated
            ? t.truncatedNote
            : null
      }
    >
      {segments.length === 0 ? (
        <StatusLine />
      ) : (
        segments.map((segment, index) => {
          if (segment.type === "text") {
            return (
              <MarkdownText
                key={index}
                text={segment.text}
                // The caret follows the last words; a chip at the very end needs none.
                caret={streaming && index === segments.length - 1}
              />
            );
          }
          if (segment.type === "idea") {
            const idea = catalog.ideas.find((item) => item.id === segment.id);
            return idea ? (
              <IdeaChip key={index} idea={idea} conversationId={actions.conversationId} />
            ) : null;
          }
          if (segment.type === "page") {
            const page = pages.find((item) => item.key === segment.id);
            return page ? <HandbookPageChip key={index} page={page} /> : null;
          }
          const kit = catalog.kits.find((item) => item.id === segment.id);
          return kit ? <KitChip key={index} kit={kit} /> : null;
        })
      )}
    </AgentBubble>
  );
}

/** Assistant row: mascot avatar and a soft bubble, with an optional small note under it. */
export function AgentBubble({
  children,
  note = null,
  className,
}: {
  children: ReactNode;
  note?: string | null;
  className?: string;
}) {
  return (
    <li className="flex gap-2.5">
      <LaviAgentMascot className="mt-1 size-7" />
      <div className="min-w-0 max-w-[88%]">
        <span className="sr-only">{t.agent}</span>
        <div
          className={cn(
            "space-y-2.5 break-words rounded-3xl rounded-tl-md border border-hairline bg-soft-white px-4 py-3 text-charcoal shadow-ambient",
            BUBBLE_TEXT,
            className,
          )}
        >
          {children}
        </div>
        {note ? <span className="mt-1 block pl-2 text-[11px] text-charcoal/60">{note}</span> : null}
      </div>
    </li>
  );
}
