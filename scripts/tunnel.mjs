import { execFile, spawn } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openCloudPubRelay, VpnAgent, vpnProxy } from './cloudpub-proxy.mjs';
import demoPorts from '../shared/demo-ports.json' with { type: 'json' };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = path.join(root, '.runtime', 'cloudpub.toml');
const vpnConfig = path.join(root, '.runtime', 'cloudpub-vpn.toml');
const exe = path.join(root, '.tools', 'cloudpub', 'clo.exe');
const runCli = promisify(execFile);
const publicationName = '[ozon-fresh]';
const localAddress = `127.0.0.1:${demoPorts.windows}`;
const localEndpoint = `http://${localAddress} ->`;
const publicAddress = /https:\/\/[a-z0-9.-]+\.cloudpub\.(?:ru|net)\b/i;

function findPublicUrl(output) {
  return output.split(/\r?\n/).find((line) => line.includes(localEndpoint) && publicAddress.test(line))
    ?.match(publicAddress)?.[0];
}

async function listPublications(configPath, timeout) {
  try {
    const { stdout } = await runCli(exe, ['--readonly', '--conf', configPath, 'ls'], {
      cwd: root, windowsHide: true, timeout,
    });
    return stdout;
  } catch (error) {
    if (error.killed) throw new Error(`clo ls timed out after ${timeout / 1000} seconds`);
    throw new Error(`clo ls failed (${error.code})`);
  }
}

async function checkPublicHealth(url, agent, timeout) {
  const target = new URL('/api/health', url);
  if (!agent && process.platform === 'win32') {
    // Verify HTTPS with the Windows TLS stack used by the system curl.
    const curl = path.join(process.env.SystemRoot, 'System32', 'curl.exe');
    const { stdout } = await runCli(curl, [
      '--disable', '--silent', '--proto', '=https', '--max-time', String(timeout / 1000),
      '--max-filesize', '8192', '--write-out', '\n%{http_code}', target.href,
    ], { windowsHide: true, timeout: timeout + 500, maxBuffer: 16384 });
    return stdout.endsWith('\n200') && JSON.parse(stdout.slice(0, -4)).app === 'ozon-fresh-week';
  }
  const response = await new Promise((resolve, reject) => {
    https.get(target, { agent, rejectUnauthorized: true, signal: AbortSignal.timeout(timeout) }, resolve)
      .once('error', reject);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    return false;
  }
  let body = '';
  for await (const chunk of response) {
    body += chunk.toString('utf8');
    if (body.length > 8192) return false;
  }
  return JSON.parse(body).app === 'ozon-fresh-week';
}

let stopping = false;
let runningAgent;

async function runTunnel(route, configPath, agent, listTimeout, healthTimeout) {
  const listing = await listPublications(configPath, listTimeout);
  if (stopping) return;
  const namedPublication = listing.split(/\r?\n/).find((line) => line.includes(publicationName));
  if (namedPublication && !namedPublication.includes(localEndpoint)) {
    const error = new Error(`Set the local address of the existing ozon-fresh publication to ${localAddress} in CloudPub.`);
    error.code = 'CLOUDPUB_LOCAL_ADDRESS';
    throw error;
  }
  let url = findPublicUrl(listing);
  const action = url
    ? ['run']
    : ['publish', '--auth', 'none', '--name', 'ozon-fresh', 'http', localAddress];
  // CloudPub keeps the tunnel running as long as its stdin stays open.
  const child = spawn(exe, ['--conf', configPath, ...action], { cwd: root, windowsHide: true });
  runningAgent = child;
  child.stdout.pipe(process.stdout, { end: false });
  child.stderr.pipe(process.stderr, { end: false });
  let closed = false;
  const finished = new Promise((resolve) => {
    child.once('error', (error) => console.error(`CloudPub process failed (${error.code})`));
    child.once('close', () => { closed = true; resolve(); });
  });
  let output = '';
  function captureUrl(chunk) {
    output = (output + chunk.toString('utf8')).slice(-8192);
    const lastLine = output.lastIndexOf('\n');
    if (lastLine === -1) return;
    url = findPublicUrl(output.slice(0, lastLine)) || url;
    output = output.slice(lastLine + 1);
  }
  if (!url) child.stdout.on('data', captureUrl);

  try {
    const deadline = Date.now() + healthTimeout;
    while (!closed && !stopping && Date.now() < deadline) {
      if (url) {
        try {
          const timeout = Math.min(5000, Math.max(1, deadline - Date.now()));
          if (await checkPublicHealth(url, agent, timeout) && !closed && !stopping) {
            child.stdout.off('data', captureUrl);
            console.log(`CloudPub ready (${route}): ${url}`);
            await finished;
            return;
          }
        } catch (error) {
          if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(error.code || '')) throw error;
        }
      }
      await delay(500);
    }
    if (!stopping) throw new Error(closed ? 'the tunnel process exited' : 'public health check timed out');
  } finally {
    if (!closed) child.kill();
    await finished;
    runningAgent = undefined;
  }
}

function withRelayConfig(source, relayUrl) {
  const serverLine = /^server[ \t]*=[^\r\n]*$/m;
  const server = `server = "${relayUrl}"`;
  const updated = serverLine.test(source) ? source.replace(serverLine, server) : `${server}\n${source}`;
  const websocket = /^\[transport\.websocket\][ \t]*\r?\n([^[]*)/m;
  if (!websocket.test(updated)) return `${updated}\n[transport.websocket]\ntls = false\n`;
  // Plain WebSocket is used only on the loopback hop. The relay verifies upstream TLS.
  return updated.replace(websocket, (_, settings) => {
    const tlsLine = /^tls[ \t]*=[^\r\n]*$/m;
    const overrides = tlsLine.test(settings) ? settings.replace(tlsLine, 'tls = false') : `tls = false\n${settings}`;
    return `[transport.websocket]\n${overrides}`;
  });
}

async function launch() {
  const source = await readFile(config, 'utf8');
  if (!/^token[ \t]*=[ \t]*["'][^"'\r\n]+["']/m.test(source)) {
    throw new Error('CloudPub needs sign-in. Run setup-cloudpub.cmd once, then start-demo.cmd again.');
  }
  try {
    await runTunnel('direct', config, undefined, 8000, 15000);
    return;
  } catch (error) {
    if (stopping) return;
    if (error.code === 'CLOUDPUB_LOCAL_ADDRESS') throw error;
    console.error(`Direct CloudPub attempt failed: ${error.message}`);
  }

  console.log(`CloudPub: trying VPN proxy ${vpnProxy.host}:${vpnProxy.port}`);
  const server = source.match(/^server[ \t]*=[ \t]*["']([^"'\r\n]+)["']/m)?.[1] || 'https://cloudpub.ru';
  const upstream = new URL(server);
  if (upstream.protocol !== 'https:') throw new Error('CloudPub upstream must use HTTPS for VPN fallback.');
  const agent = new VpnAgent();
  const relay = await openCloudPubRelay(upstream, agent);
  try {
    await writeFile(vpnConfig, withRelayConfig(source, relay.url), { mode: 0o600 });
    await runTunnel('VPN', vpnConfig, agent, 15000, 20000);
  } finally {
    relay.close();
    agent.destroy();
    await rm(vpnConfig, { force: true });
  }
}

function stop() {
  stopping = true;
  runningAgent?.kill();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

if (process.argv[2] === '--verify') {
  const agent = process.argv[4] === 'VPN' ? new VpnAgent() : undefined;
  try {
    if (!await checkPublicHealth(process.argv[3], agent, 6000)) process.exitCode = 1;
  } catch {
    process.exitCode = 1;
  } finally {
    agent?.destroy();
  }
} else {
  try {
    await launch();
  } catch (error) {
    console.error(error.code === 'ENOENT'
      ? 'CloudPub configuration is missing. Run setup-cloudpub.cmd once, then start-demo.cmd again.'
      : `CloudPub: ${error.message}`);
    process.exitCode = 1;
  }
}
