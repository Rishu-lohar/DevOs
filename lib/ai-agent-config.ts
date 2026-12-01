const DEFAULT_AI_BACKEND_URL = "http://127.0.0.1:8001";

export function getAiBackendUrl() {
  return (
    process.env.DEVOS_AI_BACKEND_URL ||
    process.env.DevHub_AI_BACKEND_URL ||
    DEFAULT_AI_BACKEND_URL
  );
}
