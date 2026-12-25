import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8"
};

export function createStaticServer(rootDir) {
  const absRoot = fs.realpathSync(path.resolve(rootDir));
  return http.createServer((req, res) => {
    const reqPath = (req.url || "/").split("?")[0];
    let decoded;
    try {
      decoded = decodeURIComponent(reqPath);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("Bad Request");
      return;
    }
    const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    const candidate = path.resolve(absRoot, rel);
    if (!candidate.startsWith(absRoot + path.sep) && candidate !== absRoot) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden");
      return;
    }
    let filePath = candidate;
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, {
        "Content-Type": "text/plain",
        "Access-Control-Allow-Origin": "*"
      });
      res.end("Not Found");
      return;
    }
    let realTarget;
    try {
      realTarget = fs.realpathSync(filePath);
    } catch {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden");
      return;
    }
    if (!realTarget.startsWith(absRoot + path.sep) && realTarget !== absRoot) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden");
      return;
    }
    if (!fs.statSync(realTarget).isFile()) {
      res.writeHead(404, {
        "Content-Type": "text/plain",
        "Access-Control-Allow-Origin": "*"
      });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(realTarget).toLowerCase();
    const headers = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, headers);
      res.end();
      return;
    }
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(realTarget).pipe(res);
  });
}

if (import.meta.url === "file://" + process.argv[1]) {
  const dir = process.argv[2] || "site-a-desk";
  const port = Number(process.argv[3] || 4101);
  const server = createStaticServer(dir);
  server.listen(port, "127.0.0.1", () => {
    console.log("Serving " + path.resolve(dir) + " at http://127.0.0.1:" + port);
  });
}
