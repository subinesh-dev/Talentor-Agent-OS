import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { getCallbackManagerForConfig, RunnableLambda, type RunnableConfig } from "@langchain/core/runnables";

// Keep provider payloads and job records out of the animation spans.
export async function discoveryOfficePhase<T>(name: "office_discovery_search" | "office_discovery_save" | "office_intake_resume" | "office_draft_save",
  action: () => Promise<T>, config?: RunnableConfig,
  outcome?: (result: T) => "saved" | "empty" | "indexed" | "unreadable"): Promise<T> {
  if (!config || process.env.TALENTOR_IMMEDIATE_MATCH_DEV !== "true") return action();
  let result!: T;
  await RunnableLambda.from(async () => {
    result = await action();
    return { completed: true, ...(outcome ? { officeOutcome: outcome(result) } : {}) };
  }).invoke({}, { ...config, runName: name, runId: undefined });
  return result;
}

const hidden = "[Content omitted. This span records operational metrics only.]";
const serialized = (name: string) => ({ lc: 1, type: "constructor" as const, id: ["Talentor", name], kwargs: {} });

type GeminiUsage = {
  promptTokenCount?: unknown;
  candidatesTokenCount?: unknown;
  thoughtsTokenCount?: unknown;
  totalTokenCount?: unknown;
};

type GeminiMetric = {
  status: "completed" | "timeout" | "network_error" | "rate_limited" | "http_error" | "invalid_response" | "rejected_plan";
  http_status?: number;
  attempts: number;
  duration_ms: number;
  usage?: GeminiUsage;
};

const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

export async function startGeminiDiscoverySpan(config: RunnableConfig | undefined, model: string) {
  if (config?.metadata?.talentor_environment !== "development") return;
  const modelMetadata = { ...config.metadata, ls_provider: "google_genai", ls_model_name: model };
  try {
    const manager = await getCallbackManagerForConfig({ ...config, metadata: modelMetadata });
    const [span] = await manager?.handleChatModelStart(serialized("Gemini"), [[new HumanMessage(hidden)]],
      undefined, undefined, undefined, undefined, undefined, "Gemini") ?? [];
    if (!span) return;
    return async ({ usage, ...metric }: GeminiMetric) => {
      const input = count(usage?.promptTokenCount);
      const reportedOutput = count(usage?.candidatesTokenCount);
      const thinking = count(usage?.thoughtsTokenCount);
      const total = count(usage?.totalTokenCount);
      const output = total !== undefined && input !== undefined && total >= input
        ? total - input : reportedOutput !== undefined ? reportedOutput + (thinking ?? 0) : undefined;
      const metadata = { ...modelMetadata, ...metric, input_tokens: input, output_tokens: output, total_tokens: total };
      try {
        if (metric.status !== "completed") {
          await span.handleLLMError(new Error("Gemini discovery " + metric.status), undefined, undefined, undefined, { metadata });
          return;
        }
        const message = new AIMessage({
          content: hidden,
          usage_metadata: input === undefined || output === undefined ? undefined : {
            input_tokens: input,
            output_tokens: output,
            total_tokens: input + output,
            ...(thinking ? { output_token_details: { reasoning: thinking } } : {}),
          },
        });
        const generation = { text: hidden, message };
        await span.handleLLMEnd({ generations: [[generation]], llmOutput: metric },
          undefined, undefined, undefined, { metadata });
      } catch {
        // Trace delivery should never change a discovery result.
      }
    };
  } catch {
    return undefined;
  }
}

export async function startMindcaseDiscoverySpan(config: RunnableConfig | undefined, operation: "submit" | "poll", requested: number) {
  if (config?.metadata?.talentor_environment !== "development") return;
  try {
    const manager = await getCallbackManagerForConfig(config);
    const span = await manager?.handleToolStart(serialized("Mindcase"), {
      operation,
      jobs_requested: requested,
    }, undefined, undefined, undefined, undefined, "Mindcase");
    if (!span) return;
    return async (outcome: {
      status: string;
      http_status?: number;
      duration_ms: number;
      jobs_requested: number;
      jobs_returned?: number;
    }) => {
      try {
        await span.handleToolEnd(outcome);
      } catch {
        // Trace delivery should never change a discovery result.
      }
    };
  } catch {
    return undefined;
  }
}
