// Local Soroban RPC relay (dev-only, testnet).
// The Stellar CLI on this VM cannot use the egress proxy, so its RPC calls
// fail with a Connect error. This relay listens on localhost, forwards the
// JSON-RPC body to the public testnet RPC via proxy-aware fetch
// (NODE_USE_ENV_PROXY=1), and returns the response unchanged.
// Run it in the same shell as the CLI command, then kill it:
//   node scripts/rpc-relay.mjs & sleep 1; stellar contract deploy \
//     --rpc-url http://127.0.0.1:18080 --network testnet ...; kill %1
import http from "node:http";

const UPSTREAM = "https://soroban-testnet.stellar.org";
const PORT = 18080;

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const upstream = await fetch(UPSTREAM, {
      method: req.method,
      headers: {
        "content-type":
          req.headers["content-type"] || "application/json",
      },
      body: body.length ? body : undefined,
    });
    const text = await upstream.text();
    res.writeHead(upstream.status, {
      "content-type":
        upstream.headers.get("content-type") || "application/json",
    });
    res.end(text);
  } catch (e) {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: String(e) }));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`rpc relay on 127.0.0.1:${PORT} -> ${UPSTREAM}`);
});
