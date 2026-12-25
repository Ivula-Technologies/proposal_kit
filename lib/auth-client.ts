import { createAuthClient } from "better-auth/react";
import { magicLinkClient } from "better-auth/client/plugins";

// Same-origin: the browser talks to /api/auth on whatever address it's on.
export const authClient = createAuthClient({
  plugins: [magicLinkClient()],
});
