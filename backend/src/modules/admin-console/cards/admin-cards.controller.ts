import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../customer-identity/admin-rbac/require-permission.decorator';
import { AdminRoleGuard } from '../../customer-identity/common/guards/admin-role.guard';
import { AdminCardsService } from './admin-cards.service';

/** TD §5.5. Read-only. */
@Controller('admin/cards')
@UseGuards(AdminRoleGuard)
export class AdminCardsController {
  constructor(private readonly cards: AdminCardsService) {}

  @Get()
  @RequirePermission('cards.view')
  list(@Query() q: Record<string, unknown>) {
    return this.cards.list(q);
  }

  @Get(':id')
  @RequirePermission('cards.view')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.cards.detail(id);
  }
}
