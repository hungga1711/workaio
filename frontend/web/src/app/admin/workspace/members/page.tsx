import { gw } from "@/lib/gateway";
import { adminLoad, sectionGate } from "@/components/admin/guard";
import { MembersAdmin } from "@/components/admin/MembersAdmin";
import type { MemberEmp, MembersPage } from "@/components/admin/useMembersPage";

export default async function MembersPage() {
  const gate = await sectionGate("/admin/workspace/members");
  if (gate) return gate;
  const r = await adminLoad(() =>
    Promise.all([
      // The first fifty people and the workspace's counts; the list asks for the rest, and for filters, itself.
      // No `limit`: the endpoint's default is the page size (useMembersPage's MEMBERS_PAGE lives in a client module,
      // and a server component cannot read a value from one: it would send a reference, and the API answers 400).
      gw<MembersPage>("/api/identity/members/page"),
      // The roles only feed the invite and role pickers; the member list stands without them.
      gw<{ roles: { id: string; name: string; system: boolean }[] }>("/api/identity/roles").catch(() => null),
      gw<{ departments: { id: string; name: string }[] }>("/api/employee/departments").catch(() => ({ departments: [] })),
    ]),
  );
  if ("denied" in r) return r.denied;
  const [first, roles, depts] = r.data;
  // Title, department and manager of the people on that page (it needs their ids, so it follows the read above).
  const ids = first.members.map((m) => encodeURIComponent(m.userId)).join(",");
  const emps = ids ? await gw<{ employees: MemberEmp[] }>(`/api/employee/employees?ids=${ids}`).catch(() => ({ employees: [] })) : { employees: [] };
  return <MembersAdmin first={first} roles={roles?.roles ?? null} employees={emps.employees} departments={depts.departments} />;
}
