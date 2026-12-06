#!/usr/bin/env node
/**
 * 仅提供播放器程序文件的本地静态服务，不接收、不保存、不转发视频。
 * 适合在 Windows 上预览界面。长期使用请发布到你自己的固定 HTTPS 域名。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../web");
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json",
};

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const item of list || []) {
      if (item.internal) continue;
      if (item.family === "IPv4" || item.family === 4) out.push(item.address);
    }
  }
  return out;
}

function safeJoin(root, reqPath) {
  const decoded = decodeURIComponent((reqPath || "/").split("?")[0]);
  const rel = decoded.replace(/\\/g, "/");
  if (rel.includes("\0")) return null;
  const joined = path.resolve(root, "." + rel);
  if (!joined.startsWith(root)) return null;
  return joined;
}

function send(res, status, headers, body) {
  res.writeHead(status, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-cache",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src blob:; connect-src 'self'; font-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    ...headers,
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const method = req.method || "GET";
  if (method !== "GET" && method !== "HEAD") {
    send(res, 405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" }, "Method Not Allowed");
    return;
  }

  // 不接受请求体；此服务不处理上传
  req.resume();

  let urlPath = "/";
  try {
    urlPath = new URL(req.url || "/", "http://127.0.0.1").pathname;
  } catch {
    send(res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "Bad Request");
    return;
  }
  if (urlPath === "/") urlPath = "/index.html";

  const filePath = safeJoin(ROOT, urlPath);
  if (!filePath) {
    send(res, 400, { "Content-Type": "text/plain; charset=utf-8" }, "Bad Request");
    return;
  }

  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      send(res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || "application/octet-stream";
    if (method === "HEAD") {
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": st.size,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache",
      });
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": st.size,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-cache",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src blob:; connect-src 'self'; font-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    stream.pipe(res);
    stream.on("error", () => {
      if (!res.headersSent) send(res, 500, { "Content-Type": "text/plain; charset=utf-8" }, "Error");
      else res.destroy();
    });
  });
});

server.listen(PORT, HOST, () => {
  const lans = lanAddresses();
  console.log("");
  console.log("私密播放器本地预览服务已启动");
  console.log(`  程序目录：${ROOT}`);
  console.log(`  本机预览：http://127.0.0.1:${PORT}/`);
  for (const ip of lans) console.log(`  局域网  ：http://${ip}:${PORT}/`);
  console.log("");
  console.log("重要说明：");
  console.log("  1. 本服务只提供播放器网页，不会接收或保存任何视频。");
  console.log("  2. 请只在本机浏览器打开 http://127.0.0.1 来预览界面。");
  console.log("  3. 不要把局域网 IP 当作长期安装地址。IP 会变，数据会看起来“丢失”；");
  console.log("     而且 iPhone 访问 http://局域网IP 不是安全上下文，无法使用加密接口，");
  console.log("     Service Worker 通常也无法注册。");
  console.log("  4. 要在 iPhone 上正式使用，请把 web/ 发布到你自己控制的固定 HTTPS");
  console.log("     域名（例如 GitHub Pages 或 Cloudflare Pages），再用 Safari 打开并");
  console.log("     「添加到主屏幕」。详见 README.md。");
  console.log("");
  console.log("按 Ctrl+C 结束。");
});
