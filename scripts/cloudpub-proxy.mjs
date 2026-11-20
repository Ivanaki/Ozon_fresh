import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

export const vpnProxy = { host: '127.0.0.1', port: 10808 };

// Keep TLS between this launcher and the real CloudPub host. The VPN only
// forwards bytes after establishing an HTTP CONNECT tunnel.
export class VpnAgent extends https.Agent {
  createConnection({ host, port }, callback) {
    const connect = http.request({
      ...vpnProxy,
      method: 'CONNECT',
      path: `${host}:${port}`,
      headers: { host: `${host}:${port}` },
      agent: false,
      signal: AbortSignal.timeout(10000),
    });
    connect.once('error', callback);
    connect.once('connect', (response, socket, head) => {
      connect.removeListener('error', callback);
      if (response.statusCode !== 200) {
        socket.destroy();
        callback(new Error(`VPN proxy returned HTTP ${response.statusCode}`));
        return;
      }
      if (head.length) socket.unshift(head);
      const secure = tls.connect({ socket, servername: host, rejectUnauthorized: true });
      const timeout = setTimeout(() => secure.destroy(new Error('VPN TLS handshake timed out')), 10000);
      function onError(error) {
        clearTimeout(timeout);
        callback(error);
      }
      secure.once('error', onError);
      secure.once('secureConnect', () => {
        clearTimeout(timeout);
        secure.off('error', onError);
        callback(null, secure);
      });
    });
    connect.end();
  }
}

export async function openCloudPubRelay(upstream, agent) {
  const server = http.createServer((_, response) => response.writeHead(404).end());
  const clients = new Set();
  server.on('connection', (client) => {
    clients.add(client);
    client.once('close', () => clients.delete(client));
  });
  server.on('upgrade', (incoming, client, pendingClientData) => {
    const request = https.request(upstream, {
      path: incoming.url,
      headers: { ...incoming.headers, host: upstream.host },
      agent,
    });
    client.on('error', () => client.destroy());
    client.once('close', () => request.destroy());
    request.on('error', () => client.destroy());
    request.on('response', (response) => {
      response.destroy();
      client.destroy();
    });
    request.on('upgrade', (response, remote, pendingRemoteData) => {
      const lines = [];
      for (let index = 0; index < response.rawHeaders.length; index += 2) {
        lines.push(`${response.rawHeaders[index]}: ${response.rawHeaders[index + 1]}\r\n`);
      }
      client.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('')}\r\n`);
      if (pendingRemoteData.length) client.write(pendingRemoteData);
      if (pendingClientData.length) remote.write(pendingClientData);
      client.once('close', () => remote.destroy());
      remote.on('error', () => client.destroy());
      remote.once('close', () => client.destroy());
      remote.pipe(client).pipe(remote);
    });
    request.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close() {
      server.close();
      for (const client of clients) client.destroy();
    },
  };
}
