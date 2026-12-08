/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_DEMO_DATA?: "true" | "false";
  /** "TEST" or "DEMO" shows a banner on every page. Leave unset for production. */
  readonly VITE_ENV_LABEL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
