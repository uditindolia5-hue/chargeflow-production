import { describe, expect, it } from "vitest";

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const redirectUri = process.env.GOOGLE_REDIRECT_URI;

describe("Google OAuth configuration", () => {
  it.skipIf(process.env.RUN_EXTERNAL_OAUTH_TESTS !== "true")("is accepted by Google's token endpoint", async () => {
    expect(clientId).toBeTruthy();
    expect(clientSecret).toBeTruthy();
    expect(redirectUri).toBe("https://chargeyourev.com/python-api/auth/google/callback");

    const payload = new URLSearchParams({
      client_id: clientId!,
      client_secret: clientSecret!,
      code: "chargeflow-configuration-check",
      redirect_uri: redirectUri!,
      grant_type: "authorization_code",
    });
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: payload,
    });
    const result = (await response.json()) as { error?: string };

    // Google returns 400 for invalid grants in some environments and 401 for
    // the same deliberately synthetic authorization-code check in others.
    // Either response is acceptable; invalid_client still indicates bad
    // credentials and should fail the configuration check.
    expect([400, 401]).toContain(response.status);
    expect(result.error).not.toBe("invalid_client");
  }, 15_000);
});
