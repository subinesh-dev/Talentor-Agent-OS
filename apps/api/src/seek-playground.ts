import { z } from "zod";

const oauthUrl = "https://auth.seek.com/oauth/token";
const graphqlUrl = "https://graphql.seek.com/graphql";
const playgroundAudience = "https://test.graphql.seek.com";
const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive(), token_type: z.literal("Bearer") });
const checkSchema = z.object({ data: z.object({ version: z.string().min(1) }), errors: z.array(z.unknown()).optional() });

type Status = "needs_credentials" | "connected" | "credentials_rejected" | "unavailable";
let cachedToken: { clientId: string; expiresAt: number; token: string } | undefined;

export async function checkSeekPlayground(): Promise<{ status: Status }> {
  const clientId = process.env.TALENTOR_SEEK_PLAYGROUND_CLIENT_ID?.trim();
  const clientSecret = process.env.TALENTOR_SEEK_PLAYGROUND_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return { status: "needs_credentials" };

  try {
    if (cachedToken?.clientId !== clientId || cachedToken.expiresAt <= Date.now()) {
      const response = await fetch(oauthUrl, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8_000),
        headers: { "Content-Type": "application/json", "User-Agent": "Talentor/1.0" },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, audience: playgroundAudience, grant_type: "client_credentials" }),
      });
      if (response.status === 401 || response.status === 403) return { status: "credentials_rejected" };
      if (!response.ok) return { status: "unavailable" };
      const token = tokenSchema.parse(await response.json());
      cachedToken = { clientId, token: token.access_token, expiresAt: Date.now() + Math.max(0, token.expires_in - 60) * 1000 };
    }

    const response = await fetch(graphqlUrl, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: "Bearer " + cachedToken.token,
        "Content-Type": "application/json",
        "User-Agent": "Talentor/1.0",
      },
      body: JSON.stringify({ query: "query TalentorPlaygroundCheck { version }" }),
    });
    if (response.status === 401 || response.status === 403) {
      cachedToken = undefined;
      return { status: "credentials_rejected" };
    }
    if (!response.ok) return { status: "unavailable" };
    const result = checkSchema.safeParse(await response.json());
    return { status: result.success && !result.data.errors?.length ? "connected" : "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}
