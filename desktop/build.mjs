import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stage = path.join(root, "dist", "stage");
const outDir = path.join(root, "dist", "T1 Engraver");
const exe = path.join(stage, "T1Engraver.exe");
const blob = path.join(root, "sea-prep.blob");

function run(command, args, shell = false) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell });
  if (result.status !== 0) process.exit(result.status || 1);
}

function unsign(file) {
  const buf = fs.readFileSync(file);
  const pe = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(pe) !== 0x4550) throw new Error("Not a Windows program");
  const magic = buf.readUInt16LE(pe + 24);
  const directories = magic === 0x20b ? pe + 24 + 112 : pe + 24 + 96;
  const cert = directories + 32;
  const start = buf.readUInt32LE(cert);
  const size = buf.readUInt32LE(cert + 4);
  if (!start || !size) return;
  buf.writeUInt32LE(0, cert);
  buf.writeUInt32LE(0, cert + 4);
  fs.writeFileSync(file, start < buf.length ? buf.subarray(0, start) : buf);
}

const serverSource = fs.readFileSync(path.join(root, "server.mjs"));
const entry = `import("data:text/javascript;charset=utf-8,${encodeURIComponent(serverSource.toString("utf8"))}").catch((error) => {
  console.log(error && error.stack ? error.stack : "Could not start.");
});
`;
fs.writeFileSync(path.join(root, "desktop", "sea-entry.cjs"), entry);
fs.rmSync(path.join(root, "dist"), { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
run(process.execPath, ["--experimental-sea-config", "sea-config.json"]);
fs.copyFileSync(process.execPath, exe);
unsign(exe);
run("npx.cmd", ["--yes", "postject", exe, "NODE_SEA_BLOB", blob, "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"], true);
fs.copyFileSync(exe, path.join(outDir, "T1 Engraver.exe"));
fs.cpSync(path.join(root, "public"), path.join(outDir, "app"), { recursive: true });
fs.copyFileSync(path.join(root, "desktop", "Read me.txt"), path.join(outDir, "Read me.txt"));
const zip = path.join(root, "dist", "T1-WiFi.zip");
run("tar.exe", ["-a", "-c", "-f", zip, "-C", path.join(root, "dist"), "T1 Engraver"]);
console.log(zip);
