export const DEFAULT_REMOTE_MCP_URL =
  "https://molf-mcp.euros21st.workers.dev/mcp";

export function resolveDefaultMuseMcpUrl(): string {
  const configured: unknown = import.meta.env.VITE_MCP_URL;
  if (typeof configured === "string" && configured.trim().length > 0) {
    return configured.trim();
  }
  if (
    typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" ||
      window.location.hostname === "localhost")
  ) {
    return "http://127.0.0.1:8788/mcp";
  }
  return DEFAULT_REMOTE_MCP_URL;
}
