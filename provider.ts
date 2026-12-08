import { defineProvider, object, secrets, string } from "apps";

export const BOAT_API_BASE = "https://boat.dev/api/v1";

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

export const boat = defineProvider({
  name: "Boat",
  hosts: ["boat.dev"],
  auth: {
    apiKey: secrets({
      label: "API key",
      guide:
        "Create a Boat API key with `boat api-key create executor --preset ci` or at https://boat.dev/dashboard. Keys start with `boat_`.",
      fields: object({
        token: string({
          minLength: 1,
          title: "Boat API key",
          description:
            "Starts with boat_ (or legacy box_). Recommended: `ci` preset for full sandbox control without account-admin access, or `admin` if you also want network policies and API key management.",
        }),
      }),
    }),
  },
  async health({ account, fetch, signal }) {
    const init: RequestInit = {
      method: "GET",
      headers: { Authorization: `Bearer ${account.fields.token}`, Accept: "application/json" },
      redirect: "manual",
      signal,
    };

    // Every key preset can list sandboxes, so this is the check that decides.
    const res = await fetch(`${BOAT_API_BASE}/sandboxes?limit=1`, init);
    if (res.status >= 300 && res.status < 400) {
      throw new Error("Boat API key check received an unexpected redirect.");
    }
    const data = (await res.json().catch(() => undefined)) as { ok?: unknown } | undefined;
    if (!res.ok || data === undefined || data === null || data.ok === false) {
      if (res.status === 401) {
        throw new Error("Boat rejected this API key (HTTP 401). Check that the key is valid and active.");
      }
      if (res.status === 403) {
        throw new Error("This Boat API key lacks permission to read sandboxes (HTTP 403).");
      }
      throw new Error(`Boat API key check failed (HTTP ${res.status || "network"}).`);
    }

    // Identity is a bonus: sandbox-only keys may not read /me.
    try {
      const me = await fetch(`${BOAT_API_BASE}/me`, init);
      if (!me.ok || (me.status >= 300 && me.status < 400)) return {};
      const body = (await me.json()) as { user?: Record<string, unknown> } & Record<string, unknown>;
      const user: Record<string, unknown> = body.user ?? body;
      const id = text(user.id);
      const displayName = text(user.displayName);
      const login = text(user.login);
      const email = text(user.email);
      return {
        accountInfo: {
          ...(id ? { externalId: id } : {}),
          ...(displayName ? { displayName } : {}),
          ...(login ? { username: login } : {}),
          ...(email ? { email } : {}),
        },
      };
    } catch {
      return {};
    }
  },
});
