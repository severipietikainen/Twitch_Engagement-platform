const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const OVERLAY_FILE = path.join(__dirname, 'overlay', 'index.html');

function startOverlayServer(port) {
  const server = http.createServer((req, res) => {
    if (req.url !== '/' && req.url !== '/index.html') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }


    fs.readFile(OVERLAY_FILE, (error, data) => {
      if (error) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Overlay file could not be read');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });


  });

  const wss = new WebSocketServer({ server });

  wss.on('connection', (socket) => {
    console.log(`Overlay connected (${wss.clients.size} client(s))`);
    socket.on('error', (error) => console.error('Overlay socket error:', error.message));
    socket.on('close', () => console.log(`Overlay disconnected (${wss.clients.size} client(s))`));
  });



  function broadcast(message) {
    const text = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(text);
      }
    }
  }

  server.on('error', (error) => {
    console.error(`Overlay server error: ${error.message}`);
    process.exit(1);
  });
  

  server.listen(port, '127.0.0.1', () => {
    console.log(`Overlay server listening on http://localhost:${port}`);
  });

  return { broadcast };
}

module.exports = { startOverlayServer };