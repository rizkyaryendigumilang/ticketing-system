import React, { useState, useEffect } from 'react';
import { UserPlus, Users } from 'lucide-react';
import {
  getTeamMembers,
  addTeamMember,
  removeTeamMember,
  updateMemberRole,
  updateMemberStatus,
  subscribeTeam,
} from '../../../services/teamService';
import {
  provisionAgentAccount,
  removeAgentAccountByEmail,
  syncAgentAccountByEmail,
} from '../../../services/pbClient';
import type { TeamMember, InvitationInput, UserRole } from '../../../types/team';
import { TeamMembersTable } from '../../team/TeamMembersTable';
import { InviteMemberModal } from '../../team/InviteMemberModal';
import { useToast } from '../../../context/ToastContext';
import { useCrm } from '../../../context/CrmContext';

export function TeamTab() {
  const toast = useToast();
  const { adminActor, connection, isSuperadminRole } = useCrm();
  const [members, setMembers] = useState<TeamMember[]>(getTeamMembers);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);

  useEffect(() => {
    setMembers(getTeamMembers());
    return subscribeTeam(() => {
      setMembers(getTeamMembers());
    });
  }, []);

  const handleRoleChange = (id: string, role: UserRole) => {
    const member = members.find((m) => m.id === id);
    updateMemberRole(id, role, adminActor);
    if (member) {
      void syncAgentAccountByEmail(member.email, { role });
    }
    toast.success('Peran petugas berhasil diperbarui.');
  };

  const handleToggleStatus = (id: string, nextStatus: 'active' | 'suspended') => {
    const member = members.find((m) => m.id === id);
    updateMemberStatus(id, nextStatus, adminActor);
    if (member) {
      void syncAgentAccountByEmail(member.email, { status: nextStatus });
    }
    toast.success(`Akses petugas diubah menjadi ${nextStatus === 'active' ? 'Aktif' : 'Ditangguhkan'}.`);
  };

  const handleRemove = (id: string) => {
    const member = members.find((m) => m.id === id);
    removeTeamMember(id);
    if (member) {
      void removeAgentAccountByEmail(member.email);
    }
    toast.success('Petugas dihapus dari tim & akun login agen terkait dicabut.');
  };

  const handleInvite = async (input: InvitationInput) => {
    let authCreated = false;
    if (input.password && connection === 'online' && isSuperadminRole) {
      try {
        const res = await provisionAgentAccount({
          name: input.name,
          email: input.email,
          role: input.role === 'requester' ? 'agent' : input.role,
          assignedApps: input.assignedApps,
          password: input.password,
        });
        authCreated = Boolean(res);
      } catch (err) {
        toast.error(
          err instanceof Error
            ? `Direktori disimpan, namun gagal membuat login agen: ${err.message}`
            : 'Gagal membuat akun login agen PocketBase.',
        );
      }
    }
    addTeamMember(input, adminActor);
    toast.success(
      authCreated
        ? `${input.name} berhasil ditambahkan lengkap dengan akun login PocketBase (koleksi agents).`
        : `${input.name} ditambahkan ke direktori petugas (PIC).`,
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">Tim &amp; Akun Operator Helpdesk (RBAC)</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Kelola petugas (PIC) beserta akun autentikasi agen PocketBase (<code className="font-mono">agents</code>) dengan hak akses peran.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setInviteModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-canvas shadow-xs hover:opacity-95 active:scale-95 transition-all"
        >
          <UserPlus className="h-3.5 w-3.5" />
          <span>Tambah Petugas</span>
        </button>
      </div>

      <div className="rounded-lg border border-line bg-subtle/40 px-3.5 py-2.5 text-[11px] text-ink-muted flex items-center gap-2">
        <Users className="h-3.5 w-3.5 shrink-0 text-ink" />
        <span>
          Mendukung login <strong>Superuser PocketBase</strong> dan akun tim pada koleksi{' '}
          <code className="font-mono text-ink">agents</code> (peran <code className="font-mono">agent</code>,{' '}
          <code className="font-mono">supervisor</code>, <code className="font-mono">superadmin</code>).
        </span>
      </div>

      <TeamMembersTable
        members={members}
        onRoleChange={handleRoleChange}
        onToggleStatus={handleToggleStatus}
        onRemove={handleRemove}
      />

      <InviteMemberModal
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        onInvite={(input) => {
          void handleInvite(input);
        }}
      />
    </div>
  );
}
