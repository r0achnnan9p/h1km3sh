import fs from 'node:fs';
import path from 'node:path';

// The native deploy wrapper publishes one nonce before waiting for any leases.
// Acknowledge only from the FIFO owner, including during startup recovery.
export function deploymentDrain(root, queue) {
  const marker = path.join(root, '.deployment-drain');
  function paused() {
    try { fs.lstatSync(marker); return true; }
    catch (error) { return error.code !== 'ENOENT'; }
  }
  function poll() {
    if (!paused()) return queue.resume();
    if (queue.runningTask) return;
    try {
      const request = fs.readFileSync(marker, 'utf8');
      if (/^[a-f0-9]{32}\.[0-9]+$/.test(request) && request.endsWith('.' + process.pid))
        fs.writeFileSync(marker + '.' + request, '', { flag: 'wx', mode: 0o600 });
    } catch { /* Missing acknowledgement makes deployment time out safely. */ }
  }
  setInterval(poll, 500).unref();
  return paused;
}
