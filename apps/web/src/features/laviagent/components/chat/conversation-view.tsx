"use client";

import { useChat } from "@ai-sdk/react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { FiArrowDown, FiRotateCw } from "react-icons/fi";

import { Button } from "@lavieco/ui";

import { ACCEPTED_IMAGE_TYPES, NEAR_BOTTOM_PX } from "../../constants/config";
import { TEXT } from "../../constants/text";
import { RETRYABLE_FAILURES, textOf, useConversation } from "../../hooks/use-conversation";
import type { AgentMessage, Catalog } from "../../types";
import { prefersNativeCapture } from "../../utils/camera";
import { prepareImage, type PrepareFailure, type PreparedImage } from "../../utils/resize-image";
import type { CardActions } from "../cards";
import { AnalyzingBubble } from "./analyzing-bubble";
import { Composer } from "./composer";
import { EmptyState } from "./empty-state";
import { AgentBubble, MessageBubble } from "./message-bubble";
import { StatusLine } from "./status-line";
import { WebcamDialog } from "./webcam-dialog";

const t = TEXT.vi;

const IMAGE_NOTICE: Record<PrepareFailure, string> = {
  invalid: t.imageErrors.invalid,
  heic: t.imageErrors.heic,
  too_large: t.imageErrors.tooLarge,
};

/** The photo (thumbnail or sample) of the user message just before `index`, if any. */
function photoBefore(messages: readonly AgentMessage[], index: number): string | null {
  const previous = messages[index - 1];
  if (previous?.role !== "user") return null;
  const file = previous.parts.find((part) => part.type === "file");
  return file?.type === "file" ? file.url : null;
}

/** Changes when something worth saving changed (not on every streamed token). */
const persistKey = (messages: readonly AgentMessage[]) => {
  const last = messages.at(-1);
  return `${messages.length}:${last?.id ?? ""}:${textOf(last).length}:${last?.parts.length ?? 0}`;
};

type ConversationViewProps = {
  catalog: Catalog;
  conversationId: string;
  initialMessages: AgentMessage[];
  ideaId: string | null;
  /** Handbook page the visitor asked from, and the text offered in the composer. */
  handbookPage?: string | null;
  initialInput?: string;
  /** Called after each settled change (never mid-stream). */
  onPersist: (messages: AgentMessage[]) => void;
};

/**
 * One conversation: the thread (or the empty state) and the composer pinned under it.
 * Mounted with a `key` per conversation, so switching conversations starts afresh.
 */
export function ConversationView({
  catalog,
  conversationId,
  initialMessages,
  ideaId,
  handbookPage = null,
  initialInput = "",
  onPersist,
}: ConversationViewProps) {
  const controls = useConversation(catalog, initialMessages, ideaId, handbookPage);
  const { messages, status } = useChat({ chat: controls.chat, throttle: 50 });
  const [attachment, setAttachment] = useState<PreparedImage | null>(null);
  const [imageNotice, setImageNotice] = useState<PrepareFailure | null>(null);
  const [dragging, setDragging] = useState(false);
  const [webcamOpen, setWebcamOpen] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const savedKey = useRef(persistKey(initialMessages));

  const streaming = status === "submitted" || status === "streaming";
  const busy = streaming || controls.analyzing !== null;

  const known = useMemo(
    () => ({
      ideas: new Set(catalog.ideas.map((idea) => idea.id)),
      kits: new Set(catalog.kits.map((kit) => kit.id)),
    }),
    [catalog],
  );

  // Save settled conversations only; a reopened one is not re-saved (nor re-dated).
  useEffect(() => {
    if (busy || messages.length === 0) return;
    const key = persistKey(messages);
    if (key === savedKey.current) return;
    const timer = window.setTimeout(() => {
      savedKey.current = key;
      onPersist(messages);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [busy, messages, onPersist]);

  // Follow the conversation while it grows, but only when the visitor is at the bottom:
  // someone scrolling back up to reread a step must not be pulled down by every word.
  const atBottom = useRef(true);
  const lastUserId = useRef<string | null>(null);
  const [unseen, setUnseen] = useState(false);

  const onLogScroll = useCallback(() => {
    const log = logRef.current;
    if (!log) return;
    atBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight <= NEAR_BOTTOM_PX;
    if (atBottom.current) setUnseen(false);
  }, []);

  const scrollToBottom = useCallback((smooth: boolean) => {
    const log = logRef.current;
    if (!log) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    log.scrollTo({ top: log.scrollHeight, behavior: smooth && !reduced ? "smooth" : "auto" });
    atBottom.current = true;
    setUnseen(false);
  }, []);

  useEffect(() => {
    const log = logRef.current;
    if (!log || messages.length === 0) return;
    // The visitor just spoke (typed, chip, photo): always show their message and the answer.
    const last = messages.at(-1);
    const spoke = last?.role === "user" && last.id !== lastUserId.current;
    if (spoke) lastUserId.current = last.id;
    if (spoke || atBottom.current) {
      log.scrollTop = log.scrollHeight;
      atBottom.current = true;
    } else {
      setUnseen(true);
    }
  }, [messages, status, controls.analyzing]);

  // The preview URL lives as long as the attachment.
  useEffect(
    () => () => {
      if (attachment) URL.revokeObjectURL(attachment.url);
    },
    [attachment],
  );

  const takeFile = async (file: File | undefined) => {
    if (!file) return;
    const prepared = await prepareImage(file);
    if (typeof prepared === "string") {
      setImageNotice(prepared);
      return;
    }
    setImageNotice(null);
    setAttachment(prepared);
  };

  const submit = (text: string) => {
    setImageNotice(null);
    if (attachment) {
      void controls.sendPhoto(attachment, text);
      setAttachment(null);
    } else if (text) {
      controls.send(text);
    }
  };

  // Phones: the camera app through `capture`. Laptops: the webcam dialog.
  const openCamera = () => {
    if (prefersNativeCapture()) cameraRef.current?.click();
    else setWebcamOpen(true);
  };
  const openGallery = () => galleryRef.current?.click();

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void takeFile(event.dataTransfer.files[0]);
  };

  const actions: CardActions = {
    conversationId,
    onPickMaterial: controls.pickMaterial,
    onPickSample: controls.pickSample,
    disabled: busy,
  };

  // A failed or empty answer (not a quota or a bad input): offer to ask the same again.
  const canRetry =
    !busy &&
    controls.failure !== null &&
    RETRYABLE_FAILURES.has(controls.failure) &&
    messages.at(-1)?.role === "user";

  const notice = imageNotice
    ? IMAGE_NOTICE[imageNotice]
    : controls.failure && !busy
      ? t.chat.errors[controls.failure]
      : null;

  const fileInput = (ref: typeof cameraRef, capture: boolean) => (
    <input
      ref={ref}
      type="file"
      accept={ACCEPTED_IMAGE_TYPES}
      // `capture` opens the camera directly on phones; desktops fall back to a file picker.
      {...(capture ? { capture: "environment" as const } : {})}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(event) => {
        void takeFile(event.target.files?.[0]);
        event.target.value = "";
      }}
    />
  );

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {fileInput(cameraRef, true)}
      {fileInput(galleryRef, false)}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={logRef}
          onScroll={onLogScroll}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          {messages.length === 0 && !controls.analyzing ? (
            <EmptyState
              catalog={catalog}
              dragging={dragging}
              onOpenCamera={openCamera}
              onOpenGallery={openGallery}
              onPickMaterial={(material) => controls.pickMaterial(material)}
              onPickSample={controls.pickSample}
              onAsk={controls.ask}
            />
          ) : (
            <ol
              role="log"
              aria-live="polite"
              // Screen readers wait for the whole answer instead of reading every word.
              aria-busy={streaming}
              aria-label={t.chat.logLabel}
              className="mx-auto w-full max-w-3xl space-y-5 px-3 py-6 sm:px-4"
            >
              {messages.map((message, index) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  catalog={catalog}
                  known={known}
                  streaming={streaming && index === messages.length - 1}
                  actions={actions}
                  photo={photoBefore(messages, index)}
                />
              ))}
              {controls.analyzing ? (
                <AnalyzingBubble
                  thumbnail={controls.analyzing.thumbnail}
                  onCancel={controls.stop}
                />
              ) : null}
              {status === "submitted" ? (
                <AgentBubble>
                  <StatusLine />
                </AgentBubble>
              ) : null}
              {canRetry ? (
                <li className="flex flex-wrap items-center gap-3 pl-9.5 text-sm text-charcoal/70">
                  <span>{t.chat.retryHint}</span>
                  <Button variant="secondary" size="sm" onClick={controls.retry}>
                    <FiRotateCw aria-hidden="true" size={14} className="mr-1.5" />
                    {t.chat.retry}
                  </Button>
                </li>
              ) : null}
            </ol>
          )}
        </div>
        {unseen ? (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-3 left-1/2 inline-flex min-h-10 -translate-x-1/2 items-center gap-1.5 rounded-full border border-hairline bg-soft-white px-4 text-sm font-semibold text-deep-blue shadow-ambient transition-colors hover:border-emerald-brand"
          >
            <FiArrowDown aria-hidden="true" size={15} />
            {t.chat.newMessages}
          </button>
        ) : null}
      </div>

      {dragging && messages.length > 0 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-[1.75rem] border-2 border-dashed border-emerald-brand bg-mint-mist/80 font-display text-2xl text-deep-blue"
        >
          {t.chat.dropOverlay}
        </div>
      ) : null}

      <WebcamDialog
        open={webcamOpen}
        onClose={() => setWebcamOpen(false)}
        onCapture={(file) => void takeFile(file)}
        onFallback={openGallery}
      />

      <Composer
        attachment={attachment}
        onRemoveAttachment={() => setAttachment(null)}
        onOpenCamera={openCamera}
        onOpenGallery={openGallery}
        onSubmit={submit}
        onStop={controls.stop}
        busy={busy}
        locked={controls.failure === "rate_limited"}
        notice={notice}
        initialInput={initialInput}
      />
    </div>
  );
}
