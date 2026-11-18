import { BadRequestException, Injectable } from '@nestjs/common';
import { ActorType, AuditLogEntry } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { istDate } from '../../banking/common/money';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { AdminContext, adminAudit } from '../../customer-identity/admin-rbac/admin-identity';
import { ADMIN_ROLES } from '../../customer-identity/admin-rbac/rbac.constants';
import { AuditQuery, AuditService } from '../../customer-identity/audit/audit.service';
import { parseCsvEnum, parseDateRange, parsePaging, parseString, rangeFilter } from '../common/admin-query';
import { CustomerRef, customerName, customerRef } from '../common/refs';
import { AUDIT_ACTION_LABELS, actionLabel } from './audit-actions';
import { AUDIT_EXPORT_CAP, AuditCsvRow, auditCsv } from './audit-csv';

const ACTOR_TYPES: ActorType[] = ['CUSTOMER', 'ADMIN', 'SYSTEM'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdminAuditEntry {
  id: string;
  createdAt: Date;
  actorType: ActorType;
  actorId: string | null;
  actorName: string;
  actorRole: string | null;
  action: string;
  actionLabel: string;
  reason: string | null;
  customer: CustomerRef | null;
  metadata: unknown;
}

type RawFilters = Record<string, unknown>;

const FILTER_KEYS = ['from', 'to', 'actorType', 'actorId', 'action', 'customerId', 'q'] as const;

/** Audit log reads and the CSV export (TD §5.11, ADR-0031). Nothing here can change an entry. */
@Injectable()
export class AuditLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clock: SandboxClock,
  ) {}

  private parseFilters(q: RawFilters): { filters: AuditQuery; echo: Record<string, string> } {
    const customerId = parseString(q.customerId, 'customerId');
    if (customerId && !UUID_RE.test(customerId)) throw new BadRequestException('customerId must be a customer id.');
    const actions = parseString(q.action, 'action', 1000)
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const filters: AuditQuery = {
      createdAt: rangeFilter(parseDateRange(q.from, q.to)),
      actorTypes: parseCsvEnum(q.actorType, ACTOR_TYPES, 'actorType'),
      actorId: parseString(q.actorId, 'actorId'),
      actions: actions?.length ? actions : undefined,
      customerId,
      q: parseString(q.q, 'q'),
    };
    const echo: Record<string, string> = {};
    for (const k of FILTER_KEYS) if (typeof q[k] === 'string' && (q[k] as string).trim()) echo[k] = (q[k] as string).trim();
    return { filters, echo };
  }

  /** Names and customer refs for a batch of rows, in three queries. */
  private async enrich(rows: AuditLogEntry[]): Promise<AdminAuditEntry[]> {
    const adminIds = [...new Set(rows.filter((r) => r.actorType === 'ADMIN' && r.actorId).map((r) => r.actorId!))];
    const customerIds = [
      ...new Set(rows.flatMap((r) => [r.customerId, r.actorType === 'CUSTOMER' ? r.actorId : null]).filter((x): x is string => !!x)),
    ];
    const [admins, customers] = await Promise.all([
      adminIds.length ? this.prisma.adminUser.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true } }) : [],
      customerIds.length ? this.prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, firstName: true, lastName: true, customerNumber: true } }) : [],
    ]);
    const adminName = new Map(admins.map((a) => [a.id, a.name]));
    const byCustomer = new Map(customers.map((c) => [c.id, c]));
    return rows.map((r) => {
      let actorName = r.actorId ?? 'System';
      if (r.actorType === 'SYSTEM') actorName = 'System';
      else if (r.actorType === 'ADMIN') actorName = (r.actorId && adminName.get(r.actorId)) || r.actorId || 'Unknown';
      else if (r.actorId && byCustomer.has(r.actorId)) actorName = customerName(byCustomer.get(r.actorId)!);
      const meta = r.metadata && typeof r.metadata === 'object' && !Array.isArray(r.metadata) ? (r.metadata as Record<string, unknown>) : null;
      const roleCode = r.actorType === 'ADMIN' && typeof meta?.role === 'string' ? meta.role : null;
      const owner = r.customerId ? byCustomer.get(r.customerId) : undefined;
      return {
        id: r.id,
        createdAt: r.createdAt,
        actorType: r.actorType,
        actorId: r.actorId,
        actorName,
        actorRole: roleCode ? (ADMIN_ROLES.find((x) => x.code === roleCode)?.name ?? roleCode) : null,
        action: r.action,
        actionLabel: actionLabel(r.action),
        reason: r.reason,
        customer: owner ? customerRef(owner) : null,
        metadata: r.metadata ?? null,
      };
    });
  }

  async list(q: RawFilters) {
    const { page, pageSize, skip } = parsePaging(q, 25);
    const { filters } = this.parseFilters(q);
    const { rows, total } = await this.audit.query({ ...filters, skip, take: pageSize });
    return { items: await this.enrich(rows), total, page, pageSize };
  }

  /** The catalog plus every code actually in the table, labelled and sorted by label. */
  async actions() {
    const present = await this.audit.distinctActions();
    const codes = [...new Set([...Object.keys(AUDIT_ACTION_LABELS), ...present])];
    return { actions: codes.map((code) => ({ code, label: actionLabel(code) })).sort((a, b) => a.label.localeCompare(b.label) || a.code.localeCompare(b.code)) };
  }

  /** Selects up to the cap (plus one, to detect truncation), builds the CSV, then audits the export (ADR-0031 §6). */
  async exportCsv(admin: AdminContext, q: RawFilters) {
    const { filters, echo } = this.parseFilters(q);
    const { rows } = await this.audit.query({ ...filters, take: AUDIT_EXPORT_CAP + 1 }, false);
    const enriched = await this.enrich(rows);
    const numbers = new Map(
      (await this.prisma.customer.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.customerId).filter((x): x is string => !!x))] } }, select: { id: true, customerNumber: true } })).map((c) => [c.id, c.customerNumber]),
    );
    const csvRows: AuditCsvRow[] = enriched.map((e) => ({
      id: e.id,
      createdAt: e.createdAt.toISOString(),
      actorType: e.actorType,
      actorId: e.actorId,
      actorName: e.actorName,
      action: e.action,
      customerId: e.customer?.id ?? null,
      customerNumber: e.customer ? (numbers.get(e.customer.id) ?? null) : null,
      reason: e.reason,
      metadata: e.metadata,
    }));
    const csv = auditCsv(csvRows);
    await this.audit.write(adminAudit(admin, { action: 'AUDIT_LOG_EXPORTED', metadata: { filters: echo, rowCount: csv.rowCount, truncated: csv.truncated } }));
    return { ...csv, filename: `audit-log-${istDate(this.clock.now()).replace(/-/g, '')}.csv` };
  }
}
