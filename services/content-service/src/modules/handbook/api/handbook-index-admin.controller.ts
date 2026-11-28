import { Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";

import {
  ApiZodResponse,
  CurrentPrincipal,
  RequirePermission,
  currentRequestId,
  type StaffPrincipal,
} from "@lavieco/service-kit";
import { handbookIndexStatusSchema } from "@lavieco/shared/content";

import type { HandbookRag } from "../application/handbook-rag";
import { HANDBOOK_RAG_SERVICE } from "../handbook.tokens";

/** LaviAgent's index of the published handbook (ADR-0031), from the admin handbook page. */
@ApiTags("handbook")
@Controller("internal/v1/handbook/index")
export class HandbookIndexAdminController {
  constructor(@Inject(HANDBOOK_RAG_SERVICE) private readonly rag: HandbookRag) {}

  @Get()
  @RequirePermission("handbook:read")
  @ApiOperation({ summary: "How many passages of which version LaviAgent can search" })
  @ApiZodResponse(200, handbookIndexStatusSchema)
  status() {
    return this.rag.status();
  }

  @Post("rebuild")
  @HttpCode(202)
  @RequirePermission("handbook:publish")
  @ApiOperation({ summary: "Re-embed every passage of the published version (outbox, audited)" })
  async rebuild(@CurrentPrincipal() staff: StaffPrincipal) {
    await this.rag.requestRebuild({
      userId: staff.userId,
      name: "",
      roles: staff.roles,
      requestId: currentRequestId() ?? null,
    });
  }
}
