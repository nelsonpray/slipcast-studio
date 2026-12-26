import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';

const PORT = Number(process.env.PORT || 8765);
const VIRTUAL_IFACE_RE =
  /^(lo|docker|br-|veth|virbr|tun|tap|wg|tailscale|podman|cni|flannel|zt|utun|awdl|llw)/i;
const PHYSICAL_IFACE_RE = /^(wlan|wlp|wlx|en|eth|enp)/i;

function isPrivateLan(ip) {
  return ip.startsWith('192.168.') || ip.startsWith('10.');
}

function isPrivate172(ip) {
  const parts = ip.split('.').map(Number);
  return parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}

/**
 * Smart LAN IPv4 detection: skips virtual/container/tunnel interfaces and prefers
 * physical Wi-Fi/Ethernet adapters on 192.168.x.x / 10.x.x.x.
 */
function detectLanIp() {
  if (process.env.HOST_IP) return process.env.HOST_IP.trim();

  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list || VIRTUAL_IFACE_RE.test(name)) continue;
    const isPhysical = PHYSICAL_IFACE_RE.test(name);
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      let score = 0;
      if (isPhysical) score += 100;
      if (isPrivateLan(addr.address)) score += 50;
      else if (isPrivate172(addr.address)) score += 20;
      candidates.push({ name, address: addr.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || '127.0.0.1';
}

function checkPortAvailable(port) {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once('error', (err) => {
        if (err && err.code === 'EADDRINUSE') resolve(false);
        else resolve(false);
      })
      .once('listening', () => {
        tester.close(() => resolve(true));
      })
      .listen(port, '0.0.0.0');
  });
}

async function printQrIfAvailable(url) {
  try {
    const mod = await import('qrcode-terminal');
    const qrcode = mod.default ?? mod;
    if (qrcode && typeof qrcode.generate === 'function') {
      console.log('\n  Scan on your phone (same Wi-Fi network):\n');
      qrcode.generate(url, { small: true }, (qrText) => {
        for (const line of qrText.trimEnd().split('\n')) {
          console.log(`  ${line}`);
        }
      });
    }
  } catch {
    // Graceful fallback if qrcode-terminal isn't installed
  }
}

async function main() {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    console.error(`Invalid PORT: ${process.env.PORT}`);
    process.exit(1);
  }

  const free = await checkPortAvailable(PORT);
  if (!free) {
    console.error(
      `\n[SlipCast LAN] Port ${PORT} is already in use.\n` +
        `Stop the running sidecar/server on port ${PORT}, or launch on another port:\n` +
        `  PORT=8766 npm run studio:lan\n`
    );
    process.exit(1);
  }

  console.log('\n[SlipCast LAN] Building production bundle (dist/)...');
  const build = spawnSync('npm', ['run', 'build'], { stdio: 'inherit' });
  if (build.status !== 0) {
    console.error('[SlipCast LAN] Build failed.');
    process.exit(build.status ?? 1);
  }

  const lanIp = detectLanIp();
  const localUrl = `http://127.0.0.1:${PORT}`;
  const lanUrl = `http://${lanIp}:${PORT}`;

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  SlipCast Studio — Single-Port LAN Server');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  Local (this machine):  ${localUrl}`);
  console.log(`  Phone / Tablet (LAN):  ${lanUrl}`);
  console.log('  API & Repair Sidecar:  /api/sidecar/health');
  await printQrIfAvailable(lanUrl);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const server = spawn(
    'uv',
    ['--directory', 'sidecar', 'run', 'uvicorn', 'app:app', '--host', '0.0.0.0', '--port', String(PORT)],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        SLIPCAST_SERVE_DIST: '1',
      },
    }
  );

  const forwardSignal = (signal) => {
    if (!server.killed) server.kill(signal);
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  server.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

main();
