import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
  ) {}

  notify(customerId: string, kind: string, title: string, body: string, tx?: Prisma.TransactionClient) {
    return (tx ?? this.prisma).notification.create({
      data: { customerId, kind, title, body, createdAt: this.clock.now() },
    });
  }

  async list(customerId: string) {
    const items = await this.prisma.notification.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return {
      items: items.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        kind: n.kind,
        createdAt: n.createdAt,
        read: n.readAt !== null,
      })),
      unread: items.filter((n) => !n.readAt).length,
    };
  }

  unreadCount(customerId: string) {
    return this.prisma.notification.count({ where: { customerId, readAt: null } });
  }

  async markAllRead(customerId: string) {
    await this.prisma.notification.updateMany({
      where: { customerId, readAt: null },
      data: { readAt: this.clock.now() },
    });
  }
}
