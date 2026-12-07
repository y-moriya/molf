import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/api/[[path]]";

describe("@molf/ui", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is ready for phase 4", () => {
    expect(true).toBe(true);
  });

  it("preserves manual redirect mode on Pages /api/* proxy for OAuth redirects", async () => {
    const authRedirectHeaders = new Headers({
      Location: "https://discord.com/oauth2/authorize?client_id=test&state=abc",
    });
    authRedirectHeaders.append(
      "Set-Cookie",
      "__Host-molf_oauth_tx=tx_val; Path=/; HttpOnly; Secure; SameSite=Lax",
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const forwarded = input as Request;
      expect(forwarded.redirect).toBe("manual");
      expect(forwarded.url).toBe(
        "https://molf-api.example/auth/discord?returnTo=%2Fmuse",
      );
      return new Response(null, { status: 302, headers: authRedirectHeaders });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await onRequest({
      request: new Request(
        "https://molf-ui.pages.dev/api/auth/discord?returnTo=%2Fmuse",
      ),
      env: { API_BASE_URL: "https://molf-api.example" },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(
      "https://discord.com/oauth2/authorize?client_id=test&state=abc",
    );
    expect(res.headers.get("Set-Cookie")).toContain("__Host-molf_oauth_tx=");

    const bindingFetch = vi.fn(async (input: Request | string) => {
      const forwarded = input as Request;
      expect(forwarded.redirect).toBe("manual");
      return new Response(null, {
        status: 302,
        headers: { Location: "https://molf-ui.pages.dev/muse" },
      });
    });

    const sbRes = await onRequest({
      request: new Request(
        "https://molf-ui.pages.dev/api/auth/discord/callback?code=c&state=s",
      ),
      env: { MOLF_API: { fetch: bindingFetch } },
    });
    expect(bindingFetch).toHaveBeenCalledTimes(1);
    expect(sbRes.status).toBe(302);
    expect(sbRes.headers.get("Location")).toBe(
      "https://molf-ui.pages.dev/muse",
    );
  });
});
