import type { RunnableConfig } from "@langchain/core/runnables";
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import { LangChainTracer } from "@langchain/core/tracers/tracer_langchain";
import { agentServerEnabled } from "./config.js";

const projects = {
  // Registry display names were swapped to keep Coordinator on the existing server.
  discovery: "talentor-coordinator-development",
  intake: "talentor-candidate-intake-development",
  drafting: "talentor-job-post-drafting-development",
  match: "talentor-match-evidence-development",
};

export function invokeDevWorkflow<Result>(
  workflow: keyof typeof projects,
  options: Pick<RunnableConfig, "runName" | "runId" | "metadata">,
  invoke: (config: RunnableConfig) => Promise<Result>,
) {
  const tracingKey = process.env.LANGSMITH_API_KEY || process.env.LANGCHAIN_API_KEY;
  if (agentServerEnabled() || process.env.TALENTOR_LANGSMITH_TRACING !== "true" || !tracingKey)
    return invoke(options);
  // Give each scheduled workflow its own trace instead of inheriting the server trace project.
  return AsyncLocalStorageProviderSingleton.getInstance().run(undefined, () => invoke({
    ...options,
    callbacks: [new LangChainTracer({ projectName: projects[workflow] })],
  }));
}
