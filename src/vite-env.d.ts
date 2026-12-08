/// <reference types="vite/client" />

interface Window {
  tikuDesktop?: {
    checkForUpdates: () => Promise<{ ok: boolean; version: string }>;
    getVersion: () => Promise<string>;
  };
}
