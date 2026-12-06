// `npm start`: runs the Test Lab server and starts it again when it asks to be
// restarted (exit code 75), e.g. after switching the app code to another GitHub branch.
// Between the two, with the lab and the app stopped, it does what the lab queued:
// install the libraries of the new code (npm ci) and start the app again.
// Any other exit (Ctrl+C, a crash) ends the lab as before.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESTART_CODE, takePending, installLibraries, startApp, saveLast } from '../lab/code-source.mjs';

const LAB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function between() {
  const job = takePending();
  if (!job) return;
  let ok = true, error = null;
  if (job.install) {
    console.log('\n[lab] installing the libraries of the new app code (npm ci)...\n');
    ok = await installLibraries();
    if (!ok) error = 'Installing the libraries (npm ci) failed. See the Test Lab window for the reason.';
  }
  if (job.startApp) startApp({ log: (l) => console.log(l) });
  saveLast({ ok, error, label: job.label, installed: Boolean(job.install) });
}

function start() {
  const child = spawn(process.execPath, ['--import', '../repo/server/runtime/register.mjs', 'server.mjs'], { cwd: LAB, stdio: 'inherit', env: { ...process.env, LAB_SUPERVISED: '1' } });
  const stop = () => child.kill();
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  child.on('exit', async (code, signal) => {
    process.off('SIGINT', stop); process.off('SIGTERM', stop);
    if (code === RESTART_CODE) {
      console.log('\n[lab] restarting with the new app code...\n');
      await between().catch((e) => console.log('[lab] ' + e.message));
      return start();
    }
    process.exit(code ?? (signal ? 1 : 0));
  });
}
start();
