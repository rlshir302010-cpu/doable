import type { GoogleRequest, GoogleResponse } from '../sync/googleApi';

export interface GoogleAccountStatus {
  /** The user has entered their Google app's Client ID and secret. */
  configured: boolean;
  signedIn: boolean;
  /** Google ended the sign-in (it does so every 7 days for personal apps in "Testing"); signing in again resumes sync. */
  expired: boolean;
  email: string | null;
  clientId: string;
}

/** Google sign-in lives in the main process (electron/google.cjs); the page never sees tokens. */
export interface DesktopGoogle {
  status(): Promise<GoogleAccountStatus>;
  setClient(clientId: string, clientSecret: string): Promise<GoogleAccountStatus>;
  signIn(): Promise<{ email: string | null }>;
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
  request(req: GoogleRequest): Promise<GoogleResponse>;
}

/** Features only available when running inside the Electron shell (see electron/preload.cjs). */
export interface DesktopBridge {
  google: DesktopGoogle;
  writeBackup(json: string): Promise<string>;
  openBackupsFolder(): Promise<void>;
  getAutoStart(): Promise<boolean>;
  setAutoStart(enabled: boolean): Promise<void>;
  showWindow(): void;
  onQuickAdd(cb: () => void): () => void;
}

declare global {
  interface Window {
    desktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window !== 'undefined' ? window.desktop : undefined;
