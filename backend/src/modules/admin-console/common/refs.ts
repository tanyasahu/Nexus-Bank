import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

/** TD §5 shared shapes. */
export interface CustomerRef {
  id: string;
  name: string;
  customerNumber: string | null;
}
export interface AdminRef {
  id: string;
  name: string;
}

type NamedCustomer = { id: string; firstName: string; lastName: string; customerNumber: string | null };

export const customerName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`.trim();

export const customerRef = (c: NamedCustomer): CustomerRef => ({ id: c.id, name: customerName(c), customerNumber: c.customerNumber });

export const sentenceCase = (code: string) => {
  const s = code.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const contains = (v: string) => ({ contains: v, mode: 'insensitive' as const });

/**
 * ADR-0036 §2: customer search matches first name, last name, a "first last"
 * pair (each space-separated word must match one of the two), email, customer
 * number and mobile digits. Never PAN or Aadhaar.
 */
export function customerSearchWhere(q: string): Prisma.CustomerWhereInput {
  const words = q.split(/\s+/).filter(Boolean);
  return {
    AND: words.map((w) => ({
      OR: [
        { firstName: contains(w) },
        { lastName: contains(w) },
        { email: contains(w) },
        { customerNumber: contains(w) },
        ...(/^\+?\d+$/.test(w) ? [{ mobile: { contains: w.replace(/\D/g, '') } }] : []),
      ],
    })),
  };
}

/** Name or number only (lists of other entities, where email/mobile search is not specified). */
export function customerNameWhere(q: string): Prisma.CustomerWhereInput {
  const words = q.split(/\s+/).filter(Boolean);
  return { AND: words.map((w) => ({ OR: [{ firstName: contains(w) }, { lastName: contains(w) }, { customerNumber: contains(w) }] })) };
}

/** Ids of customers whose name or number matches `q` (for models with no customer relation). */
export async function customerIdsMatching(prisma: PrismaService, q: string): Promise<string[]> {
  return (await prisma.customer.findMany({ where: customerNameWhere(q), select: { id: true } })).map((c) => c.id);
}

export async function customerRefs(prisma: PrismaService, ids: string[]): Promise<Map<string, CustomerRef>> {
  const uniq = [...new Set(ids)];
  const rows = uniq.length
    ? await prisma.customer.findMany({ where: { id: { in: uniq } }, select: { id: true, firstName: true, lastName: true, customerNumber: true } })
    : [];
  return new Map(rows.map((c) => [c.id, customerRef(c)]));
}

export async function adminRefs(prisma: PrismaService, ids: Array<string | null | undefined>): Promise<Map<string, AdminRef>> {
  const uniq = [...new Set(ids.filter((i): i is string => !!i))];
  const rows = uniq.length ? await prisma.adminUser.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true } }) : [];
  return new Map(rows.map((a) => [a.id, { id: a.id, name: a.name }]));
}

export const fallbackCustomer = (id: string): CustomerRef => ({ id, name: '', customerNumber: null });


export const dateOnlyStr = (d: Date) => d.toISOString().slice(0, 10);
export const dateOnlyOrNull = (d: Date | null | undefined) => (d ? dateOnlyStr(d) : null);
