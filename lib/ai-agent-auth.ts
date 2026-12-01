/** Headers for server-to-server requests to the private FastAPI agent. */
export function getAiAgentHeaders() {
  const serviceToken =
    process.env.DEVOS_AI_SERVICE_TOKEN || process.env.DEVHUB_AI_SERVICE_TOKEN;
  if (!serviceToken && process.env.NODE_ENV === "production") {
    throw new Error("DEVOS_AI_SERVICE_TOKEN is required in production.");
  }

  return {
    "Content-Type": "application/json",
    ...(serviceToken ? { Authorization: `Bearer ${serviceToken}` } : {}),
  };
}
