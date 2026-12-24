import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { makeDb, ownerRunner, userRunner, type Db } from "@/lib/db/client";

export type { Db } from "@/lib/db/client";

export interface SessionUser {
  id: string;
  email: string;
  user_metadata: { full_name: string | null };
}

async function currentUser(): Promise<SessionUser | null> {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) return null;
    return {
      id: session.user.id,
      email: session.user.email,
      user_metadata: { full_name: session.user.name || null },
    };
  } catch {
    return null;
  }
}

/**
 * Database handle for the signed-in person (row-level security applies),
 * plus auth.getUser() for the session, as the routes used it before.
 */
export async function createClient(): Promise<
  Db & { auth: { getUser(): Promise<{ data: { user: SessionUser | null } }> } }
> {
  const user = await currentUser();
  return {
    ...makeDb(userRunner(user?.id ?? null)),
    auth: { getUser: async () => ({ data: { user } }) },
  };
}

/**
 * Owner handle for privileged server-only work (webhooks, crons, the public
 * signing page, and routes after they have checked the user). Never import
 * this into client components.
 */
export function createServiceClient(): Db {
  return makeDb(ownerRunner);
}
