'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from './toast';
import Modal from './Modal';
import { saveUser, deleteUser } from '@/app/(app)/users/actions';
import { sendUserResetEmail, getInviteLink } from '@/app/password/actions';
import { STAFF_MODULES, MODULE_GROUPS, ROLE_PRESETS, parseUserModules, type ModuleKey } from '@/lib/modules';
import { useT } from '@/components/I18nProvider';

type Role = 'OWNER' | 'STAFF';
type User = {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  title: string | null;
  modules: string; // comma-separated module keys
  branchId: string | null;
  branchName: string | null;
  invitePending: boolean; // invited, hasn't chosen a password yet
};
type BranchOpt = { id: string; name: string };

const moduleLabel = new Map<ModuleKey, string>(STAFF_MODULES.map((m) => [m.key, m.label]));

export default function UsersView({
  users,
  branches,
  currentUserId,
}: {
  users: User[];
  branches: BranchOpt[];
  currentUserId: string;
}) {
  const t = useT();
  const router = useRouter();
  const [editing, setEditing] = useState<User | null>(null);
  const [creating, setCreating] = useState(false);

  async function remove(u: User) {
    if (!confirm(t("Remove “{0}”? This staff account will be deleted for good.", [u.name || u.email]))) return;
    const res = await deleteUser(u.id);
    if (res.ok) { toast(t("User removed")); router.refresh(); }
    else toast(res.error, true);
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
        <div>
          <h1 className="page-title">{t("Staff")}</h1>
          <p className="page-sub">{t("Add any staff — cashier, accountant, manager — and pick exactly which modules each one can open.")}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>{t("+ Add user")}</button>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr><th>{t("User")}</th><th>{t("Role")}</th><th>{t("Branch")}</th><th>{t("Access")}</th><th></th></tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const grants = u.role === 'OWNER' ? null : Array.from(parseUserModules(u.modules));
                return (
                  <tr key={u.id}>
                    <td>
                      <button className="text-left" onClick={() => setEditing(u)}>
                        <div className="text-strong font-semibold">{u.name || u.email}</div>
                        <div className="text-[12px]" style={{ color: 'var(--color-muted)' }}>{u.email}</div>
                        {u.invitePending && (
                          <span className="badge mt-1" style={{ color: 'var(--color-brand)', background: 'var(--color-ink-1)' }}>
                            {t("Invite pending")}
                          </span>
                        )}
                      </button>
                    </td>
                    <td>
                      <span className="badge" style={{ color: u.role === 'OWNER' ? 'var(--color-brand)' : 'var(--color-muted)', background: 'var(--color-ink-1)' }}>
                        {u.role === 'OWNER' ? t("Owner") : u.title?.trim() || t("Staff")}
                      </span>
                    </td>
                    <td className="text-[13px]" style={{ color: 'var(--color-ash)' }}>
                      {u.role === 'OWNER' || !u.branchId ? t("All branches") : u.branchName ?? '—'}
                    </td>
                    <td className="text-[12px]" style={{ color: 'var(--color-ash)', maxWidth: 260 }}>
                      {u.role === 'OWNER'
                        ? t("Everything")
                        : grants && grants.length
                          ? grants.map((k) => t(moduleLabel.get(k) ?? k)).join(', ')
                          : '—'}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(u)}>{t("Edit")}</button>
                      {u.id !== currentUserId && (
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ color: 'var(--color-brand)' }}
                          onClick={() => remove(u)}
                          title={t("Delete this staff account")}
                        >
                          {t("Delete")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {(creating || editing) && (
        <UserModal
          user={editing}
          branches={branches}
          isSelf={editing?.id === currentUserId}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { setEditing(null); setCreating(false); router.refresh(); }}
        />
      )}
    </>
  );
}

function UserModal({
  user,
  branches,
  isSelf,
  onClose,
  onSaved,
}: {
  user: User | null;
  branches: BranchOpt[];
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const editing = !!user;
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'STAFF');
  const [title, setTitle] = useState(user?.title ?? '');
  const [modules, setModules] = useState<Set<ModuleKey>>(
    () => (user && user.role === 'STAFF' ? parseUserModules(user.modules) : new Set<ModuleKey>(['pos'])),
  );
  // '' = all branches; otherwise a concrete branch id.
  const [branchId, setBranchId] = useState<string>(user?.branchId ?? '');
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  // Set when the invite email could not be delivered (after create, or on resend),
  // so the owner can hand the link over another way.
  const [inviteError, setInviteError] = useState<string | null>(null);
  // Set once a new account exists but its invite email failed.
  const [created, setCreated] = useState<{ id: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  // Nobody's password is ever typed in here — a one-time link goes to the email
  // address on file, and the person picks their own.
  async function sendReset() {
    if (!user) return;
    setSending(true);
    setInviteError(null);
    const res = await sendUserResetEmail(user.id);
    setSending(false);
    if (res.ok) toast(user.invitePending ? t("Invite sent to {0}", [res.email]) : t("Reset link sent to {0}", [res.email]));
    else if (user.invitePending) setInviteError(res.error);
    else toast(res.error, true);
  }

  function toggleModule(key: ModuleKey) {
    setModules((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else {
        next.add(key);
        // Full finance already covers adding expenses.
        if (key === 'finance') next.delete('expenses_add');
      }
      return next;
    });
  }

  function applyPreset(keys: ModuleKey[]) {
    setModules(new Set(keys));
  }

  const activePreset =
    ROLE_PRESETS.find((p) => p.modules.length === modules.size && p.modules.every((k) => modules.has(k)))?.id ?? 'custom';

  const summary = MODULE_GROUPS.flatMap((g) => g.items)
    .filter((m) => modules.has(m.key))
    .map((m) => t(m.short));

  async function save() {
    if (!email.trim()) { toast(t("Enter an email."), true); return; }
    if (role === 'STAFF' && modules.size === 0) { toast(t("Tick at least one module for this staff member."), true); return; }
    setSaving(true);
    const res = await saveUser({
      id: user?.id,
      name,
      email,
      role,
      title: role === 'STAFF' ? title : undefined,
      modules: role === 'STAFF' ? Array.from(modules) : undefined,
      branchId: role === 'STAFF' ? branchId || null : null,
    });
    setSaving(false);
    if (!res.ok) { toast(res.error, true); return; }
    if (editing) { toast(t("User updated")); onSaved(); return; }
    if (res.invite?.sent) { toast(t("User added — invite sent to {0}", [res.invite.email])); onSaved(); return; }
    // The account exists, but the email didn't go out: stay open and say so.
    setInviteError(res.invite && !res.invite.sent ? res.invite.error : t("The invite email could not be sent."));
    setCreated({ id: res.id });
  }

  async function remove() {
    setSaving(true);
    const res = await deleteUser(user!.id);
    setSaving(false);
    if (res.ok) { toast(t("User removed")); onSaved(); }
    else toast(res.error, true);
  }

  if (created) {
    return (
      <Modal
        title={t("User added")}
        onClose={onSaved}
        maxWidth={520}
        footer={<button className="btn btn-primary" onClick={onSaved}>{t("Done")}</button>}
      >
        <p className="text-[13px] mb-3" style={{ color: 'var(--color-ash)' }}>
          {t("{0} was added, but nobody has a password yet. You can resend the invite from their row once email works.", [name || email])}
        </p>
        <InviteFallback userId={created.id} error={inviteError} />
      </Modal>
    );
  }

  return (
    <Modal
      title={editing ? t("Edit user") : t("Add user")}
      onClose={onClose}
      maxWidth={520}
      footer={
        <>
          {editing && !isSelf && (
            <button className="btn btn-danger mr-auto" onClick={() => (confirmDel ? remove() : setConfirmDel(true))} disabled={saving}>
              {confirmDel ? t("Confirm delete") : t("Delete")}
            </button>
          )}
          <button className="btn btn-ghost" onClick={onClose} disabled={saving}>{t("Cancel")}</button>
          <button className="btn btn-primary" onClick={save} aria-busy={saving} disabled={saving}>
            {saving ? t("Saving…") : editing ? t("Save changes") : t("Add user")}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label">{t("Name")}</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Nimal Perera")} autoFocus />
          </div>
          <div>
            <label className="field-label">{t("Email")}</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("nimal@store.local")} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label">{t("Role")}</label>
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="STAFF">{t("Staff (limited access)")}</option>
              <option value="OWNER">{t("Owner (full access)")}</option>
            </select>
          </div>
          {role === 'STAFF' && (
            <div>
              <label className="field-label">{t("Title")}</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("Accountant, Cashier…")} />
            </div>
          )}
        </div>

        {role === 'STAFF' && (
          <>
            <div>
              <label className="field-label">{t("Branch")}</label>
              <select className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">{t("All branches")}</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>

            <div>
              <label className="field-label">{t("What can this user open?")}</label>

              <div className="text-[12px] mt-1 mb-1.5" style={{ color: 'var(--color-muted)' }}>{t("Quick start — pick a role, then adjust below")}</div>
              <div className="flex flex-wrap gap-1.5">
                {ROLE_PRESETS.map((p) => {
                  const active = activePreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => applyPreset(p.modules)}
                      style={{
                        background: active ? 'var(--color-brand)' : 'var(--color-ink-1)',
                        color: active ? '#fff' : 'var(--color-ash)',
                        border: '1px solid var(--color-line-2)',
                      }}
                    >
                      {t(p.label)}
                    </button>
                  );
                })}
                <span
                  className="btn btn-sm"
                  style={{
                    pointerEvents: 'none',
                    background: activePreset === 'custom' ? 'var(--color-brand)' : 'transparent',
                    color: activePreset === 'custom' ? '#fff' : 'var(--color-muted)',
                    border: '1px dashed var(--color-line-2)',
                  }}
                >
                  {t("Custom")}
                </span>
              </div>

              <div className="flex flex-col gap-3.5 mt-3.5">
                {MODULE_GROUPS.map((g) => (
                  <div key={g.title}>
                    <div className="text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--color-muted)' }}>
                      {t(g.title)}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {g.items.map((m) => {
                        const covered = m.key === 'expenses_add' && modules.has('finance');
                        const on = modules.has(m.key) || covered;
                        return (
                          <label
                            key={m.key}
                            className="flex items-start gap-2.5 select-none rounded-lg px-3 py-2.5"
                            style={{
                              background: 'var(--color-ink-1)',
                              border: `1px solid ${on && !covered ? 'var(--color-brand)' : 'var(--color-line-2)'}`,
                              cursor: covered ? 'not-allowed' : 'pointer',
                              opacity: covered ? 0.55 : 1,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={covered}
                              onChange={() => toggleModule(m.key)}
                              style={{ width: 18, height: 18, marginTop: 1, accentColor: 'var(--color-brand)' }}
                            />
                            <span className="flex-1">
                              <span className="flex items-center gap-2 text-[13px] text-strong font-semibold">
                                {t(moduleLabel.get(m.key))}
                                {m.sensitive && (
                                  <span className="badge" style={{ color: 'var(--color-brand)', background: 'var(--color-ink-2, var(--color-ink-1))' }}>{t("Sensitive")}</span>
                                )}
                              </span>
                              <span className="block text-[12px] mt-0.5" style={{ color: 'var(--color-muted)' }}>
                                {covered ? t("Already included in Full finance.") : t(m.description)}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-lg px-3 py-2 mt-3.5 text-[12px]" style={{ background: 'var(--color-ink-1)', border: '1px solid var(--color-line-2)', color: 'var(--color-ash)' }}>
                <b>{t("This user will see:")}</b>{' '}
                {summary.length ? summary.join(' · ') : t("Nothing yet — tick at least one module.")}
              </div>
              <p className="text-[12px] mt-1.5" style={{ color: 'var(--color-muted)' }}>
                {t("Only company-enabled modules take effect. Settings stays owner-only.")}
              </p>
            </div>
          </>
        )}

        {editing && user!.invitePending ? (
          <div className="rounded-lg px-3 py-3" style={{ background: 'var(--color-ink-1)', border: '1px solid var(--color-line-2)' }}>
            <div className="text-[13px] text-strong font-semibold">{t("Invite pending")}</div>
            <p className="text-[12px] mt-0.5 mb-2" style={{ color: 'var(--color-muted)' }}>
              {t("This person hasn't chosen a password yet. The invite link goes to")}{' '}<b>{user!.email}</b>{t(". It works once and expires in 3 days.")}
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={sendReset} disabled={sending || saving}>
              {sending ? t("Sending…") : t("Resend invite email")}
            </button>
            {inviteError && <div className="mt-3"><InviteFallback userId={user!.id} error={inviteError} /></div>}
          </div>
        ) : editing ? (
          <div className="rounded-lg px-3 py-3" style={{ background: 'var(--color-ink-1)', border: '1px solid var(--color-line-2)' }}>
            <div className="text-[13px] text-strong font-semibold">{t("Password")}</div>
            <p className="text-[12px] mt-0.5 mb-2" style={{ color: 'var(--color-muted)' }}>
              {t("Passwords change only through a one-time link sent to")}{' '}<b>{user!.email}</b>{t(". The link works once and expires in 30 minutes.")}
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={sendReset} disabled={sending || saving}>
              {sending ? t("Sending…") : t("Send password reset email")}
            </button>
          </div>
        ) : (
          <div className="rounded-lg px-3 py-3 text-[12px]" style={{ background: 'var(--color-ink-1)', border: '1px solid var(--color-line-2)', color: 'var(--color-muted)' }}>
            <div className="text-[13px] text-strong font-semibold mb-0.5">{t("Password")}</div>
            {t("No password to set. We'll email an invite link so this person chooses their own — you won't see it. The link works once and expires in 3 days.")}
          </div>
        )}
      </div>
    </Modal>
  );
}

// Shown when the invite email could not be delivered. The owner can get the
// one-time link and hand it over another way (e.g. WhatsApp). It is only ever
// made for someone who has no password yet, and the activity log records it.
function InviteFallback({ userId, error }: { userId: string; error: string | null }) {
  const t = useT();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true);
    const res = await getInviteLink(userId);
    setBusy(false);
    if (res.ok) setLink(res.link);
    else toast(res.error, true);
  }

  async function copy() {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); toast(t("Link copied")); }
    catch { toast(t("Could not copy — select the link and copy it by hand."), true); }
  }

  return (
    <div className="flex flex-col gap-2">
      {error && (
        <div className="text-[12px] rounded-lg px-3 py-2" style={{ color: 'var(--color-brand)', background: 'rgba(239, 68, 68, .1)', border: '1px solid rgba(239, 68, 68, .3)' }}>
          {error}
        </div>
      )}
      {link ? (
        <>
          <div className="flex gap-2">
            <input className="input" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>{t("Copy")}</button>
          </div>
          <p className="text-[12px]" style={{ color: 'var(--color-muted)' }}>
            {t("Send this to the person yourself. It works once, expires in 3 days, and is shown only now.")}
          </p>
        </>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm self-start" onClick={make} disabled={busy}>
          {busy ? t("Making link…") : t("Get invite link to share by hand")}
        </button>
      )}
    </div>
  );
}
