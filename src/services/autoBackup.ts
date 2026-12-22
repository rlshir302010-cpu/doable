import { exportAll } from '../data/backup';
import { desktop } from './desktop';

const EVERY_MS = 6 * 60 * 60_000;

/** On desktop, writes a dated backup file shortly after start and every few hours (the shell keeps the last 14 days). */
export function startAutoBackup(): () => void {
  if (!desktop) return () => {};
  const run = async () => {
    try {
      await desktop!.writeBackup(await exportAll());
    } catch (err) {
      console.error('Automatic backup failed', err);
    }
  };
  const first = setTimeout(run, 10_000);
  const repeat = setInterval(run, EVERY_MS);
  return () => {
    clearTimeout(first);
    clearInterval(repeat);
  };
}
