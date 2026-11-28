export const API_BASE = (
  (import.meta.env.VITE_API_URL as string | undefined) ||
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  "/api"
).replace(/\/$/, "");
export function apiUrl(path: string) {
  const base = new URL(API_BASE, window.location.origin);
  if (base.origin !== window.location.origin)
    throw new Error(
      "Use the same-origin /api proxy. Configure TALENTOR_BACKEND_ORIGIN on Vercel and remove VITE_API_URL.",
    );
  return (
    base.pathname.replace(/\/$/, "") +
    (path.startsWith("/") ? path : "/" + path)
  );
}
export class ApiError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function api(path: string, method = "GET", body?: unknown) {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      credentials: "include",
      headers:
        body instanceof FormData ? {} : { "Content-Type": "application/json" },
      body:
        body instanceof FormData
          ? body
          : body === undefined
            ? undefined
            : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("same-origin"))
      throw error;
    throw new Error(
      "Cannot reach the recruitment server. Check the backend connection and try again.",
    );
  }
  const text = await response.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      import.meta.env.DEV
        ? "The local API did not return a valid response. Check that the dev backend is running, then retry."
        : "The API returned an empty or invalid response. Check the Vercel API proxy and backend connection.",
    );
  }
  if (!response.ok)
    throw new ApiError(data.error || "Request failed (" + response.status + ")", response.status);
  return data;
}
