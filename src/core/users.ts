import type { ActiveUserRef } from "./protocol";

/**
 * Other active sessions in the file, excluding the current tab's own sessionId.
 * Another tab under the same account is tagged so agents can tell a collaborator from the user's own window.
 */
export function otherUsers(me: ActiveUserRef | null, active: readonly ActiveUserRef[] | null): string[] | null {
  if (!active) return null;
  const out: string[] = [];

  for (const user of active) {
    if (me && user.sessionId === me.sessionId) continue;
    out.push(me && me.id !== null && user.id === me.id ? `${user.name} (another session)` : user.name);
  }

  return out;
}
