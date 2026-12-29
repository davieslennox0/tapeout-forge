// Home page extras: the npx copy button and the "Report a problem" buttons.
import { installReportButtons } from './report.js';

installReportButtons();

const copyBtn = document.getElementById('npx-copy') as HTMLButtonElement | null;
copyBtn?.addEventListener('click', async () => {
  const cmd = document.getElementById('npx-cmd')?.textContent ?? 'npx forgeout';
  try {
    await navigator.clipboard.writeText(cmd);
    copyBtn.textContent = 'Copied';
  } catch {
    copyBtn.textContent = 'Select and copy';
  }
  setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
});
