import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  page: { type: 'string' }, out: { type: 'string', default: 'screenshots' }
} });
assert(values.page, 'Usage: node scripts/capture.mjs --page <index.html> [--out <dir>]');
const page = pathToFileURL(realpathSync(values.page)).href;
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const chrome = process.env.CHROME_BIN || '/workspace/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';

async function capture(route) {
  const profile = mkdtempSync(resolve('.tmp-'));
  const child = spawn(chrome, [
    '--no-zygote', '--single-process', '--disable-extensions', '--disable-dev-shm-usage',
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=4000',
    '--force-device-scale-factor=1', '--window-size=1440,900', '--lang=en-US', '--no-first-run',
    '--disable-background-networking', '--disable-component-update', '--no-default-browser-check',
    '--user-data-dir=' + profile, '--remote-debugging-pipe', '--no-startup-window'
  ], {
    env: { ...process.env, TZ: 'UTC', HOME: profile, TMPDIR: profile.replace(process.cwd(), `/proc/${process.pid}/cwd`),
      LD_LIBRARY_PATH: '/workspace/tmp-feasibility/sys/usr/lib/x86_64-linux-gnu' },
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe']
  });
  let log = '';
  child.stdio[3].on('error', error => log += error.message);
  child.stderr.on('data', chunk => log += chunk);
  const closed = once(child, 'close');
  const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
  try {
    // Chrome's debugging pipe carries NUL-delimited JSON. Send one command at a time.
    let id = 0, sessionId, buffer = '';
    const stream = child.stdio[4].setEncoding('utf8')[Symbol.asyncIterator]();
    const requests = [];
    async function send(method, params = {}) {
      child.stdio[3].write(JSON.stringify({ id: ++id, method, params, sessionId }) + '\0');
      while (true) {
        while (!buffer.includes('\0')) {
          const chunk = await stream.next();
          if (chunk.done) throw Error('Chrome exited during ' + method + '\n' + log);
          buffer += chunk.value;
        }
        const end = buffer.indexOf('\0');
        const msg = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
        if (msg.id !== id) continue;
        if (msg.error) throw Error(method + ': ' + msg.error.message);
        return msg.result;
      }
    }
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', {
      offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1
    });
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await send('Page.navigate', { url: page + route });
    async function evaluate(expression) {
      const { exceptionDetails, result } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    }
    while (!await evaluate("location.protocol === 'file:' && document.readyState === 'complete'")) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const renderedRoute = await evaluate(`(async () => {
      const rendered = () => document.querySelector('main[data-ready="true"]');
      if (!rendered()) await new Promise(done => setTimeout(done, 500));
      if (!rendered()) throw Error(document.body.innerText || 'Dashboard did not render');
      await document.fonts.ready;
      scrollTo(0, 0);
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      return location.hash;
    })()`);
    assert.equal(renderedRoute, route);
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    assert(requests.length && requests.every(url => url.startsWith('file:')), requests.join('\n'));
    return Buffer.from(data, 'base64');
  } finally {
    child.kill();
    await closed;
    clearTimeout(timer);
    rmSync(profile, { recursive: true, force: true });
  }
}

for (const [name, route] of [
  ['1-board.png', '#view=pre'],
  ['2-detail.png', '#view=pre&p=steakhouse-financial'],
  ['3-filtered.png', '#view=pre&set=early&chain=Solana&sort=growth&dir=desc']
]) {
  const png = await capture(route);
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  assert.deepEqual([width, height], [1440, 900]);
  assert(png.length <= 512 * 1024, name + ' exceeds 512 KiB');
  writeFileSync(join(out, name), png);
  console.log(name, png.length, 'bytes', width + '×' + height);
}
