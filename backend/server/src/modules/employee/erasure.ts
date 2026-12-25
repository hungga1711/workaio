import type { PoolClient } from "pg";

/** The name an erased person's profile carries (identity stores the same; the web shows its own translation). */
const ERASED_NAME = "Deleted member";

/**
 * A former member was erased (identity, docs/compliance.md "Erasing a former member"): the profile keeps its row and
 * employee code (attendance, leave and org history point at it) and loses the name, job title, phone, location, level,
 * hire date, department and manager. Salary history is deleted. Free text they or their approvers wrote about them
 * (leave reasons and decision notes, attendance correction reasons and notes) is blanked. Attendance and leave days
 * themselves stay under the opaque id: payroll and working-time records usually have to be kept (docs/compliance.md).
 * Their direct reports and pending approvals were handed over before the erasure was allowed.
 */
export async function eraseMember(c: PoolClient, userId: string): Promise<void> {
  await c.query(
    `UPDATE employees SET display_name = $2, title = '', phone = '', location = '', job_level = NULL, hire_date = NULL, department_id = NULL, manager_id = NULL,
            active = false, version = version + 1
      WHERE user_id = $1`,
    [userId, ERASED_NAME],
  );
  await c.query("DELETE FROM compensation WHERE user_id = $1", [userId]);
  await c.query("UPDATE leave_requests SET reason = '', decision_note = NULL WHERE user_id = $1", [userId]);
  // The reason is required (1–300 characters): a dash stands for "removed".
  await c.query("UPDATE attendance_corrections SET reason = '-' WHERE user_id = $1", [userId]);
  await c.query("UPDATE attendance SET correction_note = NULL WHERE user_id = $1 AND correction_note IS NOT NULL", [userId]);
  await c.query("DELETE FROM delegations WHERE user_id = $1 OR delegate_id = $1", [userId]);
  await c.query("DELETE FROM announcement_reads WHERE user_id = $1", [userId]);
}
