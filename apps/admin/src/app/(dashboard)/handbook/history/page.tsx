import type { Metadata } from "next";

import {
  HANDBOOK_TEXT,
  HandbookHistoryPage,
  loadHandbook,
  loadHandbookIndex,
} from "@/features/handbook";
import { requireStaff } from "@/features/shell";

export const metadata: Metadata = { title: HANDBOOK_TEXT.vi.meta.history };

export default async function HandbookHistoryRoute() {
  const staff = await requireStaff("/handbook/history");
  const [overview, agentIndex] = await Promise.all([
    loadHandbook("/handbook/history"),
    loadHandbookIndex("/handbook/history"),
  ]);
  return (
    <HandbookHistoryPage
      overview={overview}
      agentIndex={agentIndex}
      abilities={{
        write: staff.permissions.includes("handbook:write"),
        publish: staff.permissions.includes("handbook:publish"),
      }}
    />
  );
}
