/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SERVER_PORT: string;
  readonly VITE_CLIENT_PORT: string;
}

declare module 'uuid' {
  export function v4(): string;
}
