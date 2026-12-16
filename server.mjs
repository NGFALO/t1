import http from "node:http";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

let sea = false;
try {
  sea = (await import("node:sea")).isSea();
} catch {
  sea = false;
}

const HERE = sea ? path.dirname(process.execPath) : path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, sea ? "app" : "public");
const LISTEN = 4173;
const DEFAULT_HOST = "192.168.4.1";
const TCP_PORT = 8080;

const state = {
  host: DEFAULT_HOST,
  socket: null,
  buffer: "",
  lines: [],
  waiters: [],
  identity: "",
  settings: {},
  job: idleJob(),
};

function idleJob() {
  return { running: false, phase: "idle", progress: 0, message: "", error: "" };
}

function pushLine(line) {
  const text = line.trim();
  if (!text) return;
  state.lines.push({ t: Date.now(), line: text });
  if (state.lines.length > 500) state.lines.splice(0, state.lines.length - 500);
  state.waiters = state.waiters.filter((waiter) => !waiter.test(text));
}

function onSocketData(chunk) {
  state.buffer += chunk.toString("latin1");
  let index = state.buffer.indexOf("\n");
  while (index >= 0) {
    pushLine(state.buffer.slice(0, index).replace(/\r/g, ""));
    state.buffer = state.buffer.slice(index + 1);
    index = state.buffer.indexOf("\n");
  }
}

function connected() {
  return Boolean(state.socket && !state.socket.destroyed);
}

function writeRaw(bytes) {
  if (!connected()) throw new Error("Not connected");
  state.socket.write(bytes);
}

function waitForLine(start, test, timeout) {
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      state.waiters = state.waiters.filter((item) => item !== waiter);
      resolve(state.lines.slice(start).map((item) => item.line));
    };
    const timer = setTimeout(finish, timeout);
    const waiter = {
      test(text) {
        if (test(text)) {
          finish();
          return true;
        }
        return false;
      },
      finish,
    };
    state.waiters.push(waiter);
  });
}

function stopMachine() {
  state.job.running = false;
  state.job.phase = "stopped";
  state.job.message = "Stopped";
  if (connected()) {
    realtime(0x21);
    realtime(0x18);
  }
  for (const waiter of [...state.waiters]) waiter.finish?.();
}

function transact(line, timeout = 4000) {
  const start = state.lines.length;
  const pending = waitForLine(start, (text) => {
    const low = text.toLowerCase();
    return low === "ok" || low.startsWith("error");
  }, timeout);
  const payload = line.endsWith("\n") ? line : `${line}\n`;
  writeRaw(payload);
  return pending;
}

function realtime(byte) {
  writeRaw(Buffer.from([byte]));
}

function closeSocket() {
  const socket = state.socket;
  state.socket = null;
  state.identity = "";
  state.settings = {};
  if (socket) socket.destroy();
}

function connect(host) {
  closeSocket();
  state.host = host || DEFAULT_HOST;
  state.buffer = "";
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: state.host, port: TCP_PORT, timeout: 5000 });
    const fail = (error) => {
      socket.destroy();
      if (state.socket === socket) state.socket = null;
      reject(error);
    };
    socket.setTimeout(5000);
    socket.once("timeout", () => fail(new Error("Timed out opening port 8080. Join the engraver Wi-Fi on this computer, then try again.")));
    socket.once("error", () => fail(new Error("Could not reach the engraver. This computer must be the one device joined to its Wi-Fi.")));
    socket.once("connect", async () => {
      socket.setTimeout(0);
      socket.setNoDelay(true);
      state.socket = socket;
      socket.on("data", onSocketData);
      socket.on("close", () => {
        if (state.socket === socket) {
          state.socket = null;
          state.identity = "";
        }
      });
      try {
        const identity = await transact("$I", 3000);
        const settings = await transact("$$", 4000);
        state.identity = identity.join("\n");
        state.settings = parseSettings(settings);
        const known = /thmg|mks|grbl/i.test(state.identity);
        resolve({
          ok: true,
          host: state.host,
          port: TCP_PORT,
          identity: state.identity,
          known,
          settings: state.settings,
        });
      } catch (error) {
        fail(error);
      }
    });
  });
}

function parseSettings(lines) {
  const settings = {};
  for (const line of lines) {
    const match = /^\$(\d+)=([^\s]+)/.exec(line);
    if (match) settings[`$${match[1]}`] = match[2];
  }
  return settings;
}

function parseFiles(lines) {
  const files = [];
  const blob = lines.join("\n");
  const lower = blob.toLowerCase();
  const begin = lower.indexOf("begin file list");
  const end = lower.indexOf("end file list");
  if (begin >= 0 && end > begin) {
    for (const line of blob.slice(begin + "begin file list".length, end).split("\n")) {
      const name = line.trim();
      if (name && !name.toLowerCase().startsWith("ok")) files.push({ name, size: "" });
    }
  }
  const filePattern = /\[FILE:([^\]|]+)(?:\|([^\]]*))?\]/gi;
  let match = filePattern.exec(blob);
  while (match) {
    files.push({ name: match[1].trim(), size: (match[2] || "").trim() });
    match = filePattern.exec(blob);
  }
  const seen = new Set();
  return files.filter((file) => {
    const key = file.name.toLowerCase();
    if (!key || seen.has(key) || key === "ok") return false;
    seen.add(key);
    return true;
  });
}

async function listFiles(dir) {
  const folder = dir ? `/${dir.replace(/^\/+|\/+$/g, "")}` : "";
  const attempts = [`[ESP210]${folder}\n`, "M20 1:\n", "M20 1:/\n", "M20\n"];
  for (const command of attempts) {
    const lines = await transact(command, 4000);
    const files = parseFiles(lines);
    if (files.length || lines.some((line) => /file list|\[file:/i.test(line))) {
      return { files, raw: lines, command: command.trim() };
    }
  }
  return { files: [], raw: [], command: attempts[0].trim() };
}

function uploadBody(filename, bytes, field) {
  const boundary = `----THMG${Date.now().toString(16)}`;
  const sizeField =
    field === "myfile[]"
      ? `--${boundary}\r\nContent-Disposition: form-data; name="/${filename}S"\r\n\r\n${bytes.length}\r\n`
      : "";
  const head =
    `--${boundary}\r\nContent-Disposition: form-data; name="path"\r\n\r\n/\r\n` +
    sizeField +
    `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  return {
    boundary,
    body: Buffer.concat([Buffer.from(head), Buffer.from(bytes), Buffer.from(tail)]),
  };
}

function postUpload(filename, bytes, field) {
  const { boundary, body } = uploadBody(filename, bytes, field);
  return new Promise((resolve) => {
    const request = http.request(
      {
        host: state.host,
        port: 80,
        path: "/upload",
        method: "POST",
        timeout: 65000,
        headers: {
          Connection: "close",
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length,
        },
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const ok = response.statusCode >= 200 && response.statusCode < 300 && !/error|fail/i.test(text);
          resolve({ ok, status: response.statusCode, text });
        });
      },
    );
    request.on("timeout", () => {
      request.destroy();
      resolve({ ok: false, status: 0, text: "Upload timed out" });
    });
    request.on("error", (error) => resolve({ ok: false, status: 0, text: error.message }));
    request.end(body);
  });
}

async function upload(filename, gcode) {
  const bytes = Buffer.from(gcode, "utf8");
  const first = await postUpload(filename, bytes, "myfile[]");
  if (first.ok) return first;
  return postUpload(filename, bytes, "file");
}

async function streamJob(gcode) {
  const lines = gcode.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  state.job = { running: true, phase: "stream", progress: 0, message: "Sending G-code", error: "" };
  for (let index = 0; index < lines.length; index++) {
    if (!state.job.running) {
      realtime(0x18);
      state.job = { running: false, phase: "stopped", progress: index / lines.length, message: "Stopped", error: "" };
      return;
    }
    if (!connected()) {
      state.job = { running: false, phase: "error", progress: index / lines.length, message: "", error: "Connection lost" };
      return;
    }
    await transact(lines[index], 8000);
    if (!state.job.running) return;
    state.job.progress = (index + 1) / lines.length;
    state.job.message = `Line ${index + 1} of ${lines.length}`;
  }
  if (!state.job.running) return;
  state.job = { running: false, phase: "done", progress: 1, message: "Engraving file sent", error: "" };
}

async function startJob(filename, gcode) {
  if (state.job.running) throw new Error("A job is already running");
  const safe = filename.replace(/[^A-Za-z0-9._-]/g, "") || "job.nc";
  state.job = { running: true, phase: "upload", progress: 0.05, message: "Uploading to the card", error: "" };
  const uploaded = await upload(safe, gcode);
  if (!state.job.running) {
    state.job = { running: false, phase: "stopped", progress: state.job.progress, message: "Stopped", error: "" };
    return { mode: "stopped", filename: safe };
  }
  if (uploaded.ok) {
    state.job = { running: true, phase: "start", progress: 0.9, message: "Starting the file on the machine", error: "" };
    const response = await transact(`[ESP220]/${safe}`, 4000);
    if (state.job.phase === "stopped") return { mode: "stopped", filename: safe };
    const text = response.join("\n");
    const failed = /error|fail/i.test(text) && !/ok/i.test(text);
    state.job = failed
      ? { running: false, phase: "error", progress: 1, message: text, error: "The controller rejected the file" }
      : { running: false, phase: "done", progress: 1, message: "The machine is running the file from its card", error: "" };
    return { mode: "card", filename: safe, response };
  }
  state.job.message = "Card upload was refused. Sending the job line by line.";
  await streamJob(gcode);
  return { mode: "stream", filename: safe, upload: uploaded.text };
}

function publicFile(urlPath) {
  const requested = urlPath === "/" ? "/index.html" : urlPath;
  const file = path.normalize(path.join(PUBLIC, requested));
  if (!file.startsWith(PUBLIC)) return null;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return file;
}

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  response.end(payload);
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://127.0.0.1:${LISTEN}`);
    if (url.pathname === "/api/state") {
      sendJson(response, 200, {
        connected: connected(),
        host: state.host,
        port: TCP_PORT,
        identity: state.identity,
        settings: state.settings,
        job: state.job,
        recent: state.lines.slice(-12),
      });
      return;
    }
    if (url.pathname === "/api/connect" && request.method === "POST") {
      const body = await readBody(request);
      const result = await connect(String(body.host || DEFAULT_HOST).trim());
      sendJson(response, 200, result);
      return;
    }
    if (url.pathname === "/api/disconnect" && request.method === "POST") {
      closeSocket();
      sendJson(response, 200, { ok: true });
      return;
    }
    if (url.pathname === "/api/stop" && request.method === "POST") {
      stopMachine();
      sendJson(response, 200, { ok: true, connected: connected() });
      return;
    }
    if (url.pathname === "/api/command" && request.method === "POST") {
      const body = await readBody(request);
      const line = String(body.line || "");
      if (line === "\u0018" || body.command === "stop") {
        stopMachine();
        sendJson(response, 200, { ok: true });
        return;
      }
      if (line === "!") {
        realtime(0x21);
        sendJson(response, 200, { ok: true });
        return;
      }
      if (line === "~") {
        realtime(0x7e);
        sendJson(response, 200, { ok: true });
        return;
      }
      if (line === "?") {
        const start = state.lines.length;
        const pending = waitForLine(start, (text) => text.startsWith("<"), 800);
        realtime(0x3f);
        const lines = await pending;
        sendJson(response, 200, { ok: true, lines });
        return;
      }
      if (body.wait === false) {
        const payload = line.endsWith("\n") ? line : `${line}\n`;
        writeRaw(payload);
        sendJson(response, 200, { ok: true, lines: [] });
        return;
      }
      const lines = await transact(line, Number(body.timeout) || 4000);
      sendJson(response, 200, { ok: true, lines });
      return;
    }
    if (url.pathname === "/api/files" && request.method === "GET") {
      const listed = await listFiles(url.searchParams.get("path") || "");
      sendJson(response, 200, listed);
      return;
    }
    if (url.pathname === "/api/files/delete" && request.method === "POST") {
      const body = await readBody(request);
      const name = String(body.name || "").replace(/[^A-Za-z0-9._/-]/g, "");
      if (!name || name.includes("..")) {
        sendJson(response, 400, { error: "That file name cannot be deleted." });
        return;
      }
      const lines = await transact(`[ESP215]/${name.replace(/^\/+/, "")}`, 4000);
      const text = lines.join("\n");
      sendJson(response, 200, { ok: /file deleted/i.test(text), lines, text });
      return;
    }
    if (url.pathname === "/api/job" && request.method === "POST") {
      const body = await readBody(request);
      const result = await startJob(String(body.filename || "job.nc"), String(body.gcode || ""));
      sendJson(response, 200, { ...result, job: state.job });
      return;
    }
    if (url.pathname === "/api/job" && request.method === "GET") {
      sendJson(response, 200, state.job);
      return;
    }
    const file = publicFile(decodeURIComponent(url.pathname));
    if (!file) {
      sendJson(response, 404, { error: "Not found" });
      return;
    }
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".webmanifest": "application/manifest+json",
      ".woff2": "font/woff2",
      ".png": "image/png",
    };
    response.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(response);
  } catch (error) {
    sendJson(response, 500, { error: error.message || "Request failed" });
  }
});

function openPage() {
  const page = `http://127.0.0.1:${LISTEN}/`;
  spawn("cmd.exe", ["/d", "/c", "start", "", page], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.log("T1 Engraver is already open.");
    if (sea) openPage();
    return;
  }
  console.log(error.message || "Could not start.");
});

server.listen(LISTEN, "127.0.0.1", () => {
  if (!sea) {
    console.log(`THMG laser is at http://127.0.0.1:${LISTEN}`);
    return;
  }
  if (!fs.existsSync(path.join(PUBLIC, "index.html"))) {
    console.log("Keep T1 Engraver inside its folder, next to the app folder.");
    return;
  }
  console.log("T1 Engraver");
  console.log("");
  console.log("The app is open in your browser.");
  console.log('Join the Wi-Fi "handboost_XXX". Password: 12345678.');
  console.log("Then tap Look.");
  console.log("");
  console.log("Leave this window open. Close it when you are done.");
  openPage();
});
