/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_WW_CLIENT_ID?: string;
  readonly VITE_WW_TENANT_ID?: string;
  readonly VITE_WW_ENABLE_COPILOT_APIS?: string;
  readonly VITE_WW_MCP_ORIGIN?: string;
  readonly VITE_WW_API_SCOPE?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
declare module "*?raw" {
  const content: string;
  export default content;
}
