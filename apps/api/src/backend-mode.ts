export type BackendMode = "instabox" | "vercel";

export function backendMode(
  env: NodeJS.ProcessEnv = process.env,
): BackendMode | "invalid" | "unconfigured" {
  const selected = env.TALENTOR_BACKEND_MODE;
  if (selected === "instabox" || selected === "vercel") return selected;
  if (selected !== undefined) return "invalid";

  const hostedApi = env.TALENTOR_HOSTED_API === "true";
  const backendOrigin = Boolean(env.TALENTOR_BACKEND_ORIGIN);
  if (hostedApi && backendOrigin) return "invalid";
  if (hostedApi) return "vercel";
  if (backendOrigin) return "instabox";
  return "unconfigured";
}
