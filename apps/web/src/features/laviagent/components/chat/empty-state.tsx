"use client";

import Image from "next/image";
import { FiArrowUpRight, FiCamera, FiImage, FiLock } from "react-icons/fi";

import { Button, cn } from "@lavieco/ui";

import { LaviAgentMascot } from "@/shared/components/illustrations/laviagent-mascot";

import { TEXT } from "../../constants/text";
import type { Catalog, FallbackAnswer, Material } from "../../types";

const t = TEXT.vi;

/** A few questions are an invitation; the whole list is a menu. */
const QUESTIONS_SHOWN = 3;

type EmptyStateProps = {
  catalog: Catalog;
  dragging: boolean;
  onOpenCamera: () => void;
  onOpenGallery: () => void;
  onPickSample: (material: Material) => void;
  onAsk: (suggestion: FallbackAnswer) => void;
};

/**
 * A conversation before its first message: one question, one main action (a photo), and
 * two quiet ways in for someone without an object at hand (sample photos, a question).
 * The composer below already takes text and photos, so nothing here repeats it. Fits one
 * phone screen; the whole area takes a dropped photo on desktop.
 */
export function EmptyState({
  catalog,
  dragging,
  onOpenCamera,
  onOpenGallery,
  onPickSample,
  onAsk,
}: EmptyStateProps) {
  return (
    <div className="flex min-h-full px-4 py-6 sm:px-6 sm:py-10">
      <div
        className={cn(
          "m-auto w-full max-w-xl rounded-[2rem] p-1 transition-colors duration-200 sm:p-4",
          dragging &&
            "bg-mint-mist outline-2 outline-offset-4 outline-dashed outline-emerald-brand",
        )}
      >
        <div className="flex items-center gap-3">
          <LaviAgentMascot className="size-10 shrink-0" label={t.mascotAlt} />
          <p className="text-sm text-charcoal/75">{t.home.hello}</p>
        </div>
        <h1 className="mt-4 text-balance font-display text-3xl leading-tight text-deep-blue sm:text-4xl">
          {dragging ? t.home.dropActive : t.home.title}
        </h1>
        <p className="mt-2 max-w-md text-pretty text-[15px] leading-relaxed text-charcoal/80 sm:text-base">
          {t.home.lead}
        </p>

        {/* Two equal halves on a phone (one row, no wrap), natural widths from `sm`. */}
        <div className="mt-6 grid grid-cols-2 items-center gap-2 whitespace-nowrap sm:flex sm:flex-wrap sm:gap-3">
          <Button type="button" onClick={onOpenCamera}>
            <FiCamera aria-hidden="true" size={17} />
            {t.home.takePhoto}
          </Button>
          <Button type="button" variant="secondary" onClick={onOpenGallery}>
            <FiImage aria-hidden="true" size={17} />
            {t.home.choosePhoto}
          </Button>
          {/* Drag and drop only makes sense with a mouse. */}
          <span className="hidden text-sm text-charcoal/70 lg:inline">{t.home.dropHint}</span>
        </div>

        <section className="mt-9" aria-labelledby="laviagent-samples">
          <h2 id="laviagent-samples" className="text-sm font-medium text-charcoal/80">
            {t.home.samplesTitle}
          </h2>
          <ul className="mt-3 grid grid-cols-4 gap-2 sm:gap-3">
            {catalog.materials
              .filter((material) => material.sample.listed)
              .map((material) => (
                <li key={material.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onPickSample(material)}
                    className="group w-full rounded-2xl text-center outline-offset-2"
                  >
                    <span className="relative block aspect-square overflow-hidden rounded-2xl border border-hairline bg-mint-mist">
                      <Image
                        src={material.sample.image}
                        alt={material.sample.alt}
                        fill
                        sizes="(min-width: 640px) 136px, 22vw"
                        className="object-cover transition-transform duration-200 ease-out group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                      />
                    </span>
                    <span className="mt-1.5 block text-xs leading-tight text-deep-blue group-hover:text-emerald-ink">
                      {material.name}
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        </section>

        <section className="mt-8" aria-labelledby="laviagent-questions">
          <h2 id="laviagent-questions" className="text-sm font-medium text-charcoal/80">
            {t.home.quickQuestions}
          </h2>
          <ul className="mt-1 divide-y divide-hairline">
            {catalog.suggestions.slice(0, QUESTIONS_SHOWN).map((suggestion) => (
              <li key={suggestion.id}>
                <button
                  type="button"
                  onClick={() => onAsk(suggestion)}
                  className="group flex min-h-12 w-full items-center justify-between gap-3 py-2.5 text-left text-[15px] text-deep-blue transition-colors duration-150 hover:text-emerald-ink sm:text-sm"
                >
                  <span className="min-w-0">{suggestion.question}</span>
                  <FiArrowUpRight
                    aria-hidden="true"
                    size={16}
                    className="shrink-0 text-charcoal/40 transition-colors duration-150 group-hover:text-emerald-ink"
                  />
                </button>
              </li>
            ))}
          </ul>
        </section>

        <p className="mt-8 flex items-start gap-2 text-xs text-charcoal/70">
          <FiLock aria-hidden="true" size={13} className="mt-0.5 shrink-0" />
          {t.home.privacy}
        </p>
      </div>
    </div>
  );
}
