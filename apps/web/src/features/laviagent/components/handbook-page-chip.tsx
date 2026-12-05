import Link from "next/link";
import { FiArrowRight, FiBookOpen } from "react-icons/fi";

import { handbookPageHref } from "../constants/config";
import { TEXT } from "../constants/text";
import type { HandbookSources } from "../types";

const t = TEXT.vi.chat;

/** `[[trang:<key>]]`: the handbook page an answer drew on, opened in reading mode. */
export function HandbookPageChip({ page }: { page: HandbookSources["pages"][number] }) {
  return (
    <Link
      href={handbookPageHref(page.key)}
      aria-label={`${t.handbookChipHint}: ${page.title}`}
      className="group flex items-center gap-3 rounded-2xl border border-hairline bg-mint-mist/60 p-2 pr-3 transition-colors hover:border-emerald-brand"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-soft-white text-emerald-ink">
        <FiBookOpen aria-hidden="true" size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold text-emerald-ink">
          {t.handbookChip(page.number)}
        </span>
        <span className="mt-0.5 block truncate text-sm text-deep-blue">{page.title}</span>
      </span>
      <FiArrowRight aria-hidden="true" size={15} className="shrink-0 text-emerald-ink" />
    </Link>
  );
}
