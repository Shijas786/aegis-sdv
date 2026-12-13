import http from "node:http";
import net from "node:net";
import { WebSocketServer } from "ws";

const QNX_HOST = process.env.QNX_HOST || "127.0.0.1";
const QNX_PORT = Number(process.env.QNX_PORT || 19400);
const WS_PORT = Number(process.env.WS_PORT || 9401);

let qnxSocket = null;
let qnxConnected = false;
let latestFrame = null;
let rxBuffer = "";

const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        qnxConnected,
        qnxTarget: `${QNX_HOST}:${QNX_PORT}`,
        hasTelemetry: Boolean(latestFrame),
      })
    );
    return;
  }
  res.writeHead(404);
  res.end("Not found");
});

const wss = new WebSocketServer({ server });

function broadcast(payload) {
  const str = typeof payload === "string" ? payload : JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(str);
    }
  }
}

function connectQnx() {
  if (qnxSocket) {
    qnxSocket.destroy();
    qnxSocket = null;
  }

  const sock = new net.Socket();
  sock.setNoDelay(true);

  sock.connect(QNX_PORT, QNX_HOST, () => {
    qnxConnected = true;
    qnxSocket = sock;
    rxBuffer = "";
    console.log(`[bridge] Connected to QNX 8.0 target at ${QNX_HOST}:${QNX_PORT}`);
    broadcast({ type: "bridge_status", qnxConnected: true });
  });

  sock.on("data", (chunk) => {
    rxBuffer += chunk.toString("utf8");
    let nl;
    while ((nl = rxBuffer.indexOf("\n")) !== -1) {
      const line = rxBuffer.slice(0, nl).trim();
      rxBuffer = rxBuffer.slice(nl + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        latestFrame = parsed;
        broadcast({ type: "telemetry", data: parsed });
      } catch {
        // Ignore partial frames
      }
    }
  });

  sock.on("error", () => {
    // Handled on close
  });

  sock.on("close", () => {
    if (qnxConnected) {
      console.log("[bridge] Lost connection to QNX 8.0 target, retrying...");
    }
    qnxConnected = false;
    qnxSocket = null;
    broadcast({ type: "bridge_status", qnxConnected: false });
    setTimeout(connectQnx, 1500);
  });
}

wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "bridge_status", qnxConnected }));
  if (latestFrame) {
    ws.send(JSON.stringify({ type: "telemetry", data: latestFrame }));
  }

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.type === "cmd" && typeof msg.cmd === "string" && qnxSocket && qnxConnected) {
        qnxSocket.write(`${msg.cmd.trim()}\n`);
      }
    } catch {
      // Ignore malformed client message
    }
  });
});

server.listen(WS_PORT, "0.0.0.0", () => {
  console.log(`[bridge] AegisSDV WebSocket bridge listening on ws://0.0.0.0:${WS_PORT}`);
  connectQnx();
});
