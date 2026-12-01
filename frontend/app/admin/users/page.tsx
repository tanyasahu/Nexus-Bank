"use client";

import { Fragment, useEffect, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import { ApiError, getAuthConfig } from "@/lib/api";
import type { AdminUserView, RoleView } from "@/lib/admin-types";
import {
  AdminTabs, Async, Btn, Card, DataTable, FilterBar, Initials, Modal, PageHeader, Pagination, ReasonField, RequirePerms, SearchBox, Sel, SelectField, StatusChip, TextInput,
  errorMessage, useAsync, useDebounced, useUrlParam, validReason,
} from "@/components/admin/ui";
import { useAdmin } from "@/components/admin/provider";
import { formatRelative } from "@/components/admin/format";

export default function UsersPage() {
  return (
    <RequirePerms any={["users.manage"]}>
      <Users />
    </RequirePerms>
  );
}

const CODE_TEXT: Record<string, string> = {
  ADMIN_EXISTS: "An admin with that name already exists.",
  NAME_INVALID: "Use 2 to 60 letters, spaces and . ' - only.",
  UNKNOWN_ROLE: "That role doesn't exist.",
  LAST_IAM_ADMIN: "At least one active IAM Administrator is required.",
  SELF_CHANGE_FORBIDDEN: "You can't change your own access.",
  INVALID_STATE: "That admin is already in that state.",
};
const apiMessage = (e: unknown) => (e instanceof ApiError && e.code && CODE_TEXT[e.code]) || errorMessage(e);

function Users() {
  const [tab, setTab] = useUrlParam("tab", "users");
  const roles = useAsync(() => adminApi.roles(), []);
  const active = ["users", "roles", "matrix"].includes(tab) ? tab : "users";
  return (
    <>
      <PageHeader title="Users, roles & permissions" />
      <AdminTabs label="User management sections" tabs={[{ key: "users", label: "Admin users" }, { key: "roles", label: "Roles" }, { key: "matrix", label: "Permission matrix" }]} value={active} onChange={(k) => setTab(k === "users" ? null : k)} />
      <div role="tabpanel" aria-labelledby={`tab-${active}`} className="min-w-0">
        {active === "users" && <AdminUsers roles={roles.data?.roles ?? []} onChanged={roles.reload} />}
        {active === "roles" && <Async state={roles}>{(r) => <RoleCards roles={r.roles} />}</Async>}
        {active === "matrix" && <Async state={roles}>{(r) => <Matrix roles={r.roles} permissions={r.permissions} />}</Async>}
      </div>
    </>
  );
}

type ModalState = { kind: "add" } | { kind: "role" | "suspend" | "reactivate"; user: AdminUserView } | null;

function AdminUsers({ roles, onChanged }: { roles: RoleView[]; onChanged: () => void }) {
  const { admin } = useAdmin();
  const [q, setQ] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [modal, setModal] = useState<ModalState>(null);
  const dq = useDebounced(q);
  const state = useAsync(() => adminApi.users({ q: dq.trim(), roleCode, status, page, pageSize }), [dq, roleCode, status, page, pageSize]);
  const d = state.data;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const done = () => { setModal(null); state.reload(); onChanged(); };
  const roleOpts = roles.map((r) => [r.code, r.name] as [string, string]);
  return (
    <Card className="min-w-0">
      <FilterBar tight>
        <SearchBox label="Search admin users" placeholder="Name or ID" value={q} onChange={(v) => reset(() => setQ(v))} />
        <Sel label="Role" value={roleCode} onChange={(v) => reset(() => setRoleCode(v))} options={[["", "Role: any"], ...roleOpts]} />
        <Sel label="Status" value={status} onChange={(v) => reset(() => setStatus(v))} options={[["", "Status: any"], ["ACTIVE", "Active"], ["SUSPENDED", "Suspended"]]} />
        <div className="ml-auto"><Btn variant="primary" className="!h-[34px] !px-3 !text-[12px]" onClick={() => setModal({ kind: "add" })}>Add admin user</Btn></div>
      </FilterBar>
      <Async state={state}>
        {(r) => (
          <>
            <DataTable<AdminUserView>
              label="Admin users"
              minWidth={900}
              rows={r.items}
              rowKey={(u) => u.id}
              empty="No admin users match these filters."
              columns={[
                { key: "a", header: "Admin", render: (u) => (<div className="flex items-center gap-2.5"><Initials name={u.name} size={32} soft /><div><div className="font-semibold">{u.name}</div><div className="text-[11px] text-admin-muted">{u.id}</div></div></div>) },
                { key: "r", header: "Role", render: (u) => u.role.name },
                { key: "s", header: "Status", render: (u) => (<><StatusChip tone={u.status === "ACTIVE" ? "ok" : "fail"}>{u.status === "ACTIVE" ? "Active" : "Suspended"}</StatusChip>{u.statusReason ? <div className="mt-0.5 text-[11px] text-admin-muted">{u.statusReason}</div> : null}</>) },
                { key: "l", header: "Last action", render: (u) => formatRelative(u.lastActionAt) },
                {
                  key: "act",
                  header: <span className="sr-only">Actions</span>,
                  render: (u) =>
                    u.id === admin.id ? null : (
                      <div className="flex justify-end gap-2">
                        <Btn size="sm" aria-label={`Change role for ${u.name}`} onClick={() => setModal({ kind: "role", user: u })}>Change role</Btn>
                        {u.status === "ACTIVE" ? (
                          <Btn size="sm" variant="dangerTint" aria-label={`Suspend ${u.name}`} onClick={() => setModal({ kind: "suspend", user: u })}>Suspend</Btn>
                        ) : (
                          <Btn size="sm" aria-label={`Reactivate ${u.name}`} onClick={() => setModal({ kind: "reactivate", user: u })}>Reactivate</Btn>
                        )}
                      </div>
                    ),
                },
              ]}
            />
            <Pagination page={page} pageSize={pageSize} total={r.total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} sizes={[10, 20, 50]} />
          </>
        )}
      </Async>
      {modal?.kind === "add" ? <AddModal roles={roleOpts} onClose={() => setModal(null)} onDone={done} /> : null}
      {modal && modal.kind !== "add" ? <ReasonModal kind={modal.kind} user={modal.user} roles={roleOpts} onClose={() => setModal(null)} onDone={done} /> : null}
    </Card>
  );
}

function AddModal({ roles, onClose, onDone }: { roles: [string, string][]; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [roleCode, setRoleCode] = useState(roles[0]?.[0] ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Keycloak mode needs a first password for the new admin's Keycloak user (Real identity TD §7).
  const [keycloak, setKeycloak] = useState(false);
  const [initialPassword, setInitialPassword] = useState("");
  useEffect(() => {
    let alive = true;
    getAuthConfig().then((c) => alive && setKeycloak(c.identityProvider === "keycloak"));
    return () => {
      alive = false;
    };
  }, []);
  async function submit() {
    if (name.trim().length < 2) return setError(CODE_TEXT.NAME_INVALID);
    if (keycloak && initialPassword.length < 8) return setError("Initial password must be at least 8 characters.");
    setBusy(true);
    setError(null);
    try {
      await adminApi.createUser(name.trim(), roleCode, keycloak ? initialPassword : undefined);
      onDone();
    } catch (e) {
      setError(apiMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Add admin user" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <TextInput label="Name" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={60} autoComplete="off" />
        <SelectField label="Role" value={roleCode} onChange={setRoleCode} options={roles} />
        {keycloak ? (
          <TextInput label="Initial password" type="password" value={initialPassword} onChange={(e) => { setInitialPassword(e.target.value); setError(null); }} minLength={8} autoComplete="new-password" />
        ) : null}
        {error ? <p role="alert" className="m-0 text-[13px] text-admin-fail-fg">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Btn size="lg" onClick={onClose}>Cancel</Btn>
          <Btn size="lg" variant="primary" disabled={busy} onClick={submit}>Add admin user</Btn>
        </div>
      </div>
    </Modal>
  );
}

function ReasonModal({ kind, user, roles, onClose, onDone }: { kind: "role" | "suspend" | "reactivate"; user: AdminUserView; roles: [string, string][]; onClose: () => void; onDone: () => void }) {
  const [roleCode, setRoleCode] = useState(roles.find(([c]) => c !== user.role.code)?.[0] ?? "");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = kind === "role" ? `Change role for ${user.name}` : kind === "suspend" ? `Suspend ${user.name}?` : `Reactivate ${user.name}?`;
  const label = kind === "role" ? "Change role" : kind === "suspend" ? "Suspend" : "Reactivate";
  async function submit() {
    if (!validReason(reason)) return setReasonError("Enter a reason of 3 to 500 characters.");
    setBusy(true);
    setError(null);
    try {
      if (kind === "role") await adminApi.changeUserRole(user.id, roleCode, reason.trim());
      else if (kind === "suspend") await adminApi.suspendUser(user.id, reason.trim());
      else await adminApi.reactivateUser(user.id, reason.trim());
      onDone();
    } catch (e) {
      setError(apiMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {kind === "role" ? <SelectField label="New role" value={roleCode} onChange={setRoleCode} options={roles} /> : null}
        <ReasonField label="Reason (visible in audit log)" value={reason} onChange={(v) => { setReason(v); setReasonError(null); }} error={reasonError} />
        {error ? <p role="alert" className="m-0 text-[13px] text-admin-fail-fg">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Btn size="lg" onClick={onClose}>Cancel</Btn>
          <Btn size="lg" variant={kind === "suspend" ? "danger" : "primary"} disabled={busy} onClick={submit}>{label}</Btn>
        </div>
      </div>
    </Modal>
  );
}

function RoleCards({ roles }: { roles: RoleView[] }) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
      {roles.map((r) => (
        <section key={r.code} aria-label={r.name} className="flex flex-col gap-1.5 rounded-xl border border-admin-border bg-white p-4">
          <div className="flex items-baseline justify-between gap-2"><h2 className="m-0 text-[15px] font-semibold">{r.name}</h2><span className="text-[12px] text-admin-muted">{r.userCount} users</span></div>
          <p className="m-0 text-[13px] leading-[19px] text-admin-muted">{r.description}</p>
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {r.permissions.length === 0 ? <li className="text-[12px] text-admin-muted">No permissions</li> : r.permissions.map((p) => <li key={p} className="rounded bg-admin-divider px-1.5 py-0.5 text-[11px] font-medium text-admin-ink-2">{p}</li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Matrix({ roles, permissions }: { roles: RoleView[]; permissions: { code: string; module: string; label: string }[] }) {
  const modules: string[] = [];
  permissions.forEach((p) => { if (!modules.includes(p.module)) modules.push(p.module); });
  return (
    <Card className="min-w-0">
      <div className="px-4 py-3.5">
        <b className="text-[15px] font-semibold">Permission matrix</b>
        <div className="text-[12px] text-admin-muted">Roles and their permissions are defined in code and change with a release.</div>
      </div>
      <div className="overflow-x-auto" role="region" aria-label="Permission matrix" tabIndex={0}>
        <table className="w-full border-collapse text-[13px]" style={{ minWidth: 800 }}>
          <caption className="sr-only">Permission matrix</caption>
          <thead>
            <tr className="bg-admin-canvas text-left">
              <th scope="col" className="py-2.5 pl-4 pr-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-muted">Permission</th>
              {roles.map((r) => <th key={r.code} scope="col" className="px-2 py-2.5 text-center text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-muted">{r.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {modules.map((m) => (
              <Fragment key={m}>
                <tr className="border-t border-admin-divider bg-admin-canvas"><th scope="rowgroup" colSpan={roles.length + 1} className="py-1.5 pl-4 text-left text-[12px] font-semibold text-admin-ink">{m}</th></tr>
                {permissions.filter((p) => p.module === m).map((p) => (
                  <tr key={p.code} className="border-t border-admin-divider">
                    <th scope="row" className="py-2 pl-4 pr-2 text-left font-normal">{p.label}</th>
                    {roles.map((r) => (
                      <td key={r.code} className="px-2 py-2 text-center">{r.permissions.includes(p.code) ? <span aria-label="Granted" role="img" className="font-bold text-admin-success">✓</span> : null}</td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
