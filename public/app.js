import { BED, MACHINE, adjustLuma, clamp, contentBounds, formatMm, objectBounds, outlineGcode, outlinePoints, rasterGcode } from "./gcode.js";

const els = Object.fromEntries(
  [...document.querySelectorAll("[id]")].map((node) => [node.id.replaceAll("-", "_"), node]),
);

const state = {
  view: "home",
  tool: "select",
  machine: localStorage.getItem("thmg-machine") || "t1pro",
  step: "create",
  link: "",
  penSize: 0.6,
  light: false,
  lightRefresh: false,
  homed: false,
  pos: { x: 0, y: 0 },
  raw: { x: 0, y: 0 },
  ghost: null,
  loupe: false,
  following: false,
  posAt: 0,
  bounds: null,
  corners: [null, null, null, null],
  busy: false,
  material: "Regular Wood",
  cat: "Wood",
  connected: false,
  engraving: false,
  locked: false,
  stopRequested: false,
  sentProgress: 0,
  sawMotion: false,
  jobStarted: 0,
  objects: [],
  selected: null,
  undo: [],
  distance: 10,
  feed: 1800,
  fan: false,
  folder: "",
  drag: null,
  images: new Map(),
};

const canvas = els.canvas;
const ctx = canvas.getContext("2d");
const RULER = 26;

function machine() {
  return MACHINE[state.machine];
}

const MATERIALS = {
  t1pro: [
    ["Regular Wood", "Wood", 500, 800, 1],
    ["Birch Plywood", "Wood", 1000, 1000, 1],
    ["Plywood", "Wood", 1000, 1000, 1],
    ["Bamboo Board", "Wood", 1000, 1000, 1],
    ["Basswood", "Wood", 1200, 800, 1],
    ["MDF", "Wood", 700, 1000, 1],
    ["Hardwood", "Wood", 600, 1000, 1],
    ["3D Prints", "Plastic", 400, 1000, 1],
    ["Aluminum Card", "Metal", 300, 1000, 1],
    ["ABS", "Plastic", 500, 1000, 1],
    ["Envelope", "Paper", 600, 400, 1],
    ["Paperboard", "Paper", 600, 700, 1],
    ["Leather", "Leather", 600, 1000, 1],
    ["Acrylic", "Plastic", 400, 1000, 1],
    ["PCB", "Electronics", 400, 1000, 1],
    ["Phone Case", "Plastic", 600, 1000, 1],
  ],
  t1: [
    ["Regular Wood", "Wood", 300, 1000, 1],
    ["Birch Plywood", "Wood", 300, 1000, 1],
    ["Plywood", "Wood", 300, 1000, 1],
    ["Bamboo Board", "Wood", 300, 1000, 1],
    ["Basswood", "Wood", 400, 900, 1],
    ["MDF", "Wood", 200, 1000, 1],
    ["Hardwood", "Wood", 180, 1000, 1],
    ["3D Prints", "Plastic", 200, 1000, 1],
    ["Aluminum Card", "Metal", 80, 1000, 1],
    ["ABS", "Plastic", 200, 1000, 1],
    ["Envelope", "Paper", 1000, 600, 1],
    ["Paperboard", "Paper", 1000, 1000, 1],
    ["Leather", "Leather", 600, 1000, 1],
    ["Acrylic", "Plastic", 200, 1000, 1],
    ["PCB", "Electronics", 300, 1000, 1],
    ["Phone Case", "Plastic", 200, 1000, 1],
  ],
};

const ART = [
  ["Bee", "bee"], ["Boat anchor", "boat-anchor"], ["Butterfly", "butterfly"], ["Cat", "cat"],
  ["Compass", "compass"], ["Dog", "dog"], ["Dolphin", "dolphin"], ["Swords", "double-swords"],
  ["Dragon", "dragon"], ["Eagle", "eagle"], ["Tree", "life-tree"],
  ["Lion", "lion"], ["Lotus", "lotus"], ["Maple", "maple-leaf"],
  ["Mountain", "mountain"], ["Owl", "owl"], ["Panda", "panda"], ["Rose", "rose"],
  ["Tiger", "tiger"], ["Turtle", "turtle"], ["Vikings", "vikings"], ["Whale", "whale"], ["Wolf", "wolf"],
];

const FONTS = {
  Palatino: "Palatino, Palatino Linotype, serif",
  Georgia: "Georgia, serif",
  "Segoe UI": "Segoe UI, sans-serif",
  Impact: "Impact, sans-serif",
  Courier: "Courier New, monospace",
};

function materialRows() {
  return MATERIALS[state.machine].map(([name, cat, speed, power, passes]) => ({ name, cat, speed, power, passes }));
}

function chooseMachine(id, presets = false) {
  state.machine = id;
  document.querySelectorAll(".machine-pick").forEach((menu) => { menu.value = id; });
  if (presets && state.cat !== "Manual") {
    const same = materialRows().find((item) => item.name === state.material) || materialRows()[0];
    applyMaterial(same.name);
    return;
  }
  renderMaterials();
  readJob();
}

function applyMaterial(name) {
  const item = materialRows().find((row) => row.name === name);
  if (!item) return;
  state.material = item.name;
  state.cat = item.cat;
  els.speed.value = String(item.speed);
  els.power.value = String(item.power);
  els.passes.value = String(item.passes);
  renderMaterials();
  readJob();
}

function loadSettings() {
  const saved = JSON.parse(localStorage.getItem("thmg-settings") || "{}");
  if (saved.speed) els.speed.value = saved.speed;
  if (saved.power != null && saved.power !== "") {
    let power = Number(saved.power);
    if (!saved.scale1000 && power <= 100) power *= 10;
    els.power.value = String(power);
  }
  if (saved.passes) els.passes.value = saved.passes;
  if (saved.frame) els.frame_power.value = saved.frame;
  if (typeof saved.cool === "boolean") els.cool.checked = saved.cool;
  if (saved.brightness) els.brightness.value = saved.brightness;
  if (saved.contrast) els.contrast.value = saved.contrast;
  if (saved.threshold) els.threshold.value = saved.threshold;
  if (saved.material) state.material = saved.material;
  if (saved.cat) state.cat = saved.cat;
  if (!localStorage.getItem("thmg-cal-cleared")) {
    localStorage.removeItem("thmg-bounds");
    localStorage.removeItem("thmg-corners");
    localStorage.setItem("thmg-cal-cleared", "1");
  }
  state.bounds = null;
  state.corners = [null, null, null, null];
  try { state.bounds = JSON.parse(localStorage.getItem("thmg-bounds") || "null"); } catch { state.bounds = null; }
  try {
    const savedCorners = JSON.parse(localStorage.getItem("thmg-corners") || "null");
    if (Array.isArray(savedCorners) && savedCorners.length === 4 && savedCorners.some(Boolean)) state.corners = savedCorners;
    else state.bounds = null;
  } catch { /* The corners stay empty. */ }
  chooseMachine(state.machine);
  if (state.cat !== "Manual") {
    const same = materialRows().find((item) => item.name === state.material) || materialRows()[0];
    applyMaterial(same.name);
  }
}

function saveSettings() {
  localStorage.setItem("thmg-machine", state.machine);
  localStorage.setItem("thmg-settings", JSON.stringify({
    speed: els.speed.value,
    power: els.power.value,
    passes: els.passes.value,
    scale1000: true,
    material: state.material,
    cat: state.cat,
    frame: els.frame_power.value,
    cool: els.cool.checked,
    brightness: els.brightness.value,
    contrast: els.contrast.value,
    threshold: els.threshold.value,
  }));
}

function readJob() {
  if (document.activeElement !== els.set_speed) els.set_speed.value = els.speed.value;
  if (document.activeElement !== els.set_power) els.set_power.value = els.power.value;
  if (document.activeElement !== els.set_passes) els.set_passes.value = els.passes.value;
  if (document.activeElement !== els.set_frame) els.set_frame.value = els.frame_power.value;
  saveSettings();
  paintJob();
}

const FLOW = ["create", "style", "preview", "power", "engrave"];

function showStep(name) {
  if (state.locked) return;
  state.step = name;
  document.querySelectorAll("[data-flow]").forEach((panel) => {
    panel.hidden = panel.dataset.flow !== name;
  });
  const hostId = name === "style" ? "style-host" : name === "preview" ? "preview-host" : "stage-slot";
  if (name === "create" || name === "style" || name === "preview") {
    document.getElementById(hostId).append(els.stage);
  }
  els.flow_back.hidden = FLOW.indexOf(name) <= 0;
  els.flow_next.hidden = name === "engrave";
  paintJob();
  if (state.view === "create") requestAnimationFrame(() => resizeCanvas());
}

const GATED_TABS = new Set(["home", "create", "files", "settings"]);

function needsHome() {
  return state.connected && !state.homed;
}

function paintGate() {
  const gate = needsHome();
  document.querySelectorAll(".tabs [data-view]").forEach((button) => {
    const locked = gate && GATED_TABS.has(button.dataset.view);
    button.disabled = locked;
    button.title = locked ? "Tap Home on Calibrate first. This opens once the head is at 0, 0." : "";
  });
  document.querySelectorAll("#view-calibrate button, #view-calibrate input").forEach((el) => {
    if (el.id === "home-axes") {
      el.disabled = false;
      el.title = gate ? "Sends the laser to 0, 0. Do this before anything else." : "";
      return;
    }
    if (el.id === "motion-stop" || el.id === "cal-undo" || el.matches("[data-capture]")) return;
    el.disabled = gate;
    el.title = gate ? "Tap Home first. This stays closed until the head is at 0, 0." : "";
  });
  if (gate) {
    els.cal_home_hint.hidden = false;
    els.cal_home_hint.textContent = "Tap Home first. The other tabs open after the head finds 0, 0.";
  } else if (!state.homed) {
    els.cal_home_hint.hidden = false;
    els.cal_home_hint.textContent = "Tap Home first. The head goes back to 0, 0.";
  } else {
    els.cal_home_hint.hidden = true;
  }
}

function showView(name) {
  if (state.locked) return;
  if (name === "control") name = "calibrate";
  if (needsHome() && GATED_TABS.has(name)) {
    note("Tap Home on Calibrate first. This opens once the head is at 0, 0.", "");
    name = "calibrate";
  }
  state.view = name;
  for (const button of document.querySelectorAll("[data-view]")) {
    button.classList.toggle("active", button.dataset.view === name && button.closest(".tabs"));
  }
  for (const view of document.querySelectorAll(".view")) view.hidden = view.id !== `view-${name}`;
  if (name === "create") resizeCanvas();
  if (name === "calibrate") requestAnimationFrame(resizeFollow);
  if (name === "files" && state.connected) loadFiles();
}

function setPill(text, kind) {
  els.pill.textContent = text;
  els.pill.className = `pill ${kind || ""}`;
  els.disconnect.hidden = !state.connected;
  if (!state.connected) {
    els.live_state.textContent = "Offline";
    els.live_state.dataset.kind = "";
    els.live_pos.textContent = "";
  }
}

function note(text, kind = "") {
  els.live_note.textContent = text;
  els.live_note.className = kind ? `note ${kind}` : "note";
}

function linked() {
  if (state.connected) return true;
  note("Connect it first.", "bad");
  if (els.control_note) els.control_note.textContent = "Connect it first.";
  return false;
}

function markBusy() {
  state.busy = true;
  els.motion_stop.disabled = false;
  if (els.stop_preview && state.step === "preview") els.stop_preview.disabled = false;
}

function clearBusy() {
  if (state.engraving || state.locked) return;
  state.busy = false;
  els.motion_stop.disabled = true;
  if (els.stop_preview) els.stop_preview.disabled = true;
}

function showIdentity(identity, settings) {
  const known = /thmg|mks|grbl/i.test(identity || "");
  if (!known && identity) els.connect_status.textContent = "Connected, but this doesn't look like the engraver.";
  const x = settings?.$100;
  const y = settings?.$101;
  const mismatch = Boolean(x && y && x !== y);
  els.identity_warn.hidden = !mismatch;
  els.identity_warn.textContent = mismatch
    ? "A square may burn as a rectangle. The head moves differently in each direction."
    : "";
}

function selectTool(name) {
  state.tool = name;
  document.querySelectorAll(".tools > [data-tool]").forEach((item) => item.classList.toggle("active", item.dataset.tool === name));
  const shape = name === "line" || name === "rect" || name === "ellipse";
  els.shape_tool.classList.toggle("active", shape);
  document.querySelectorAll("#shape-menu [data-tool]").forEach((item) => item.classList.toggle("active", item.dataset.tool === name));
  els.shape_menu.hidden = true;
  syncInspector();
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || (options.body ? "POST" : "GET"),
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

function confirmDialog(title, body, okLabel) {
  els.modal_title.textContent = title;
  els.modal_body.textContent = body;
  els.modal_ok.textContent = okLabel;
  els.modal.hidden = false;
  return new Promise((resolve) => {
    const finish = (value) => {
      els.modal.hidden = true;
      els.modal_ok.removeEventListener("click", onOk);
      els.modal_cancel.removeEventListener("click", onCancel);
      resolve(value);
    };
    const onOk = (event) => {
      event.preventDefault();
      finish(true);
    };
    const onCancel = () => finish(false);
    els.modal_ok.addEventListener("click", onOk);
    els.modal_cancel.addEventListener("click", onCancel);
  });
}

async function refreshState() {
  const data = await api("/api/state");
  const wasConnected = state.connected;
  state.connected = data.connected;
  if (data.connected && !state.link) state.link = "wifi";
  setPill(data.connected ? "Connected" : "Not connected", data.connected ? "ok" : "");
  if (els.look) els.look.hidden = data.connected;
  els.disconnect.hidden = !data.connected;
  if (data.identity) showIdentity(data.identity, data.settings);
  if (data.connected) {
    els.live_state.textContent = "Ready";
    els.live_state.dataset.kind = "idle";
  }
  if (!data.connected && wasConnected) state.homed = false;
  if (data.connected && !wasConnected) {
    state.homed = false;
    if (state.view !== "calibrate") showView("calibrate");
    note("Connected. Tap Home so the head can find 0, 0.", "");
  }
  paintGate();
}

function markConnected(kind) {
  state.connected = true;
  state.link = kind;
  state.homed = false;
  const pills = { usb: "Connected by cable", ble: "Connected by Bluetooth" };
  setPill(pills[kind] || "Connected", "ok");
  if (els.look) els.look.hidden = true;
  els.disconnect.hidden = false;
  els.live_state.textContent = "Ready";
  els.live_state.dataset.kind = "idle";
  paintGate();
  showView("calibrate");
}

async function dropOtherLinks(next) {
  if (next !== "ble" && ble.device) {
    try {
      ble.device.removeEventListener("gattserverdisconnected", bleDropped);
      if (ble.device.gatt?.connected) ble.device.gatt.disconnect();
    } catch { /* already closed */ }
    ble.device = null;
    ble.rx = null;
  }
  if (next !== "usb" && usb.port) {
    try { usb.writer?.releaseLock(); await usb.port.close(); } catch { /* already closed */ }
    usb.port = null;
    usb.writer = null;
  }
  if (next !== "wifi" && state.link === "wifi") {
    try { await api("/api/disconnect", { method: "POST", body: {} }); } catch { /* no local connector */ }
  }
  if (next !== "wifi") closeDirect();
}

const direct = {
  socket: null,
  http: false,
  live: false,
  closing: false,
  writing: false,
  buffer: "",
  lines: [],
  waiters: [],
  chain: Promise.resolve(),
};

function closeDirect() {
  direct.closing = true;
  direct.live = false;
  direct.http = false;
  if (direct.socket) {
    direct.socket.onclose = null;
    direct.socket.close();
    direct.socket = null;
  }
  direct.closing = false;
}

function directPush(line) {
  const text = String(line).trim();
  if (!text) return;
  direct.lines.push(text);
  if (direct.lines.length > 400) direct.lines.splice(0, direct.lines.length - 400);
  direct.waiters = direct.waiters.filter((waiter) => !waiter.test(text));
}

function directWait(test, timeout) {
  const start = direct.lines.length;
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      direct.waiters = direct.waiters.filter((item) => item !== waiter);
      resolve(direct.lines.slice(start));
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
    direct.waiters.push(waiter);
  });
}

function directFeed(text) {
  direct.buffer += text;
  let index = direct.buffer.indexOf("\n");
  while (index >= 0) {
    directPush(direct.buffer.slice(0, index).replace(/\r/g, ""));
    direct.buffer = direct.buffer.slice(index + 1);
    index = direct.buffer.indexOf("\n");
  }
}

function openDirectSocket(url) {
  return new Promise((resolve, reject) => {
    let socket;
    try {
      socket = new WebSocket(url);
    } catch (error) {
      reject(error);
      return;
    }
    const fail = (error) => {
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(() => {
      socket.close();
      fail(new Error("timeout"));
    }, 2500);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve(socket);
    };
    socket.onerror = () => fail(new Error("closed"));
  });
}

async function directFetch(line) {
  const response = await fetch(`http://192.168.4.1/command?commandText=${encodeURIComponent(line)}`, {
    cache: "no-store",
    targetAddressSpace: "local",
  });
  return response.text();
}

async function directWriteLine(text, timeout) {
  if (state.stopRequested) return { ok: false, lines: [], stopped: true };
  const realtime = text === "!" || text === "~" || text === "?" || text === "\u0018";
  if (direct.http) {
    direct.writing = true;
    try {
      const body = await directFetch(realtime ? text : text);
      body.split(/\r?\n/).forEach(directPush);
      return { ok: !/error/i.test(body), lines: body.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) };
    } finally {
      direct.writing = false;
    }
  }
  if (!direct.socket || direct.socket.readyState !== WebSocket.OPEN) {
    throw new Error("The engraver disconnected.");
  }
  if (realtime) {
    const byte = text === "!" ? 0x21 : text === "~" ? 0x7e : text === "?" ? 0x3f : 0x18;
    const pending = text === "?" ? directWait((item) => item.startsWith("<"), 1200) : null;
    direct.socket.send(new Uint8Array([byte]));
    return { ok: true, lines: pending ? await pending : [] };
  }
  const pending = directWait((item) => {
    const low = item.toLowerCase();
    return low === "ok" || low.startsWith("error");
  }, timeout);
  direct.socket.send(`${text}\n`);
  const lines = await pending;
  if (state.stopRequested) return { ok: false, lines, stopped: true };
  return { ok: !lines.some((item) => /^error/i.test(item)), lines };
}

async function directCommand(line, timeout = 4000) {
  const run = async () => {
    const parts = String(line).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    let last = { ok: true, lines: [] };
    for (const part of parts) {
      if (state.stopRequested) return { ok: false, lines: [], stopped: true };
      last = await directWriteLine(part, timeout);
      if (last.stopped) return last;
    }
    return last;
  };
  const next = direct.chain.then(run, run);
  direct.chain = next.then(() => {}, () => {});
  return next;
}

function attachDirectSocket(socket) {
  direct.socket = socket;
  direct.http = false;
  direct.buffer = "";
  direct.lines = [];
  socket.onmessage = (event) => {
    if (typeof event.data === "string") directFeed(event.data);
  };
  socket.onclose = () => {
    if (direct.closing || state.link !== "wifi") return;
    direct.live = false;
    direct.socket = null;
    state.connected = false;
    state.link = "";
    state.homed = false;
    setPill("Not connected", "bad");
    if (els.look) els.look.hidden = false;
    els.disconnect.hidden = true;
    els.connect_status.textContent = "The engraver disconnected.";
    note("The engraver disconnected.", "bad");
    paintGate();
  };
}

async function greetDirect() {
  const identity = await directCommand("$I", 2500);
  const settingsLines = await directCommand("$$", 4000);
  const settings = {};
  for (const line of settingsLines.lines || []) {
    const match = /^\$(\d+)=([^\s]+)/.exec(line);
    if (match) settings[`$${match[1]}`] = match[2];
  }
  const text = (identity.lines || []).join("\n");
  if (!text && !(settingsLines.lines || []).length) throw new Error("No reply");
  return { identity: text, settings };
}

async function connectDirectWifi() {
  const sockets = ["ws://192.168.4.1:81", "ws://192.168.4.1:8080"];
  let greeted = null;
  for (const url of sockets) {
    try {
      const socket = await openDirectSocket(url);
      attachDirectSocket(socket);
      direct.live = true;
      greeted = await greetDirect();
      break;
    } catch {
      closeDirect();
    }
  }
  if (!greeted) {
    try {
      const body = await directFetch("$I");
      if (!body.trim()) throw new Error("empty");
      direct.http = true;
      direct.live = true;
      body.split(/\r?\n/).forEach(directPush);
      const settingsBody = await directFetch("$$");
      const settings = {};
      for (const line of settingsBody.split(/\r?\n/)) {
        const match = /^\$(\d+)=([^\s]+)/.exec(line.trim());
        if (match) settings[`$${match[1]}`] = match[2];
      }
      greeted = { identity: body.trim(), settings };
    } catch {
      closeDirect();
    }
  }
  if (!greeted) throw new Error("Can't see it yet");
  await dropOtherLinks("wifi");
  direct.live = true;
  markConnected("wifi");
  els.connect_status.textContent = "Found it on its Wi-Fi.";
  showIdentity(greeted.identity, greeted.settings);
  note("Connected. Tap Home so the head can find 0, 0.", "ok");
}

async function connectWifi() {
  if (els.look) els.look.disabled = true;
  setPill("Looking…", "busy");
  els.connect_status.textContent = "Looking…";
  note("Looking for the engraver…", "busy");
  const localPage = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  try {
    if (localPage) {
      const result = await api("/api/connect", { body: { host: "192.168.4.1" } });
      await dropOtherLinks("wifi");
      markConnected("wifi");
      els.connect_status.textContent = "Found it.";
      showIdentity(result.identity, result.settings);
      note("Connected. Tap Home so the head can find 0, 0.", "ok");
      return;
    }
    els.connect_status.textContent = "Use the USB cable. This page can't reach the engraver over Wi-Fi.";
    note("Use the USB cable.", "bad");
    setPill("Not connected", "bad");
    return;
  } catch {
    state.connected = false;
    state.link = "";
    closeDirect();
    setPill("Not connected", "bad");
    els.connect_status.textContent = "Can't see it yet. Join handboost_XXX, then look again. Allow local network access if the browser asks.";
    note("Can't see it yet.", "bad");
  } finally {
    if (els.look) els.look.disabled = false;
  }
}

function openWifi() {
  const agent = navigator.userAgent || "";
  if (/Android/i.test(agent)) {
    window.location.href = "intent:#Intent;action=android.settings.WIFI_SETTINGS;end";
    return;
  }
  if (/iPhone|iPad|iPod/i.test(agent)) {
    note("Open Settings, tap Wi-Fi, and join the engraver. The password is 12345678.", "");
    return;
  }
  if (/Windows/i.test(agent)) {
    const link = document.createElement("a");
    link.href = "ms-settings:network-wifi";
    document.body.append(link);
    link.click();
    link.remove();
    return;
  }
  note("Open your Wi-Fi list and join the engraver. The password is 12345678.", "");
}

const usb = { port: null, writer: null, buffer: "", lines: [], waiters: [], chain: Promise.resolve(), abort: false, writing: false };

function usbPush(line) {
  const text = line.trim();
  if (!text) return;
  usb.lines.push(text);
  usb.waiters = usb.waiters.filter((waiter) => !waiter.test(text));
}

async function usbReadLoop() {
  const reader = usb.port.readable.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      usb.buffer += decoder.decode(value);
      let index = usb.buffer.indexOf("\n");
      while (index >= 0) {
        usbPush(usb.buffer.slice(0, index).replace(/\r/g, ""));
        usb.buffer = usb.buffer.slice(index + 1);
        index = usb.buffer.indexOf("\n");
      }
    }
  } catch {
    if (state.link === "usb") {
      state.connected = false;
      state.link = "";
      state.homed = false;
      setPill("Not connected", "bad");
      note("The cable came unplugged.", "bad");
      paintGate();
      if (els.look) els.look.hidden = false;
      els.disconnect.hidden = true;
    }
  } finally {
    reader.releaseLock();
  }
}

function usbWait(test, timeout) {
  const start = usb.lines.length;
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      usb.waiters = usb.waiters.filter((item) => item !== waiter);
      resolve(usb.lines.slice(start));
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
    usb.waiters.push(waiter);
  });
}

function usbAbortWaiters() {
  for (const waiter of [...usb.waiters]) waiter.finish?.();
}

async function writeUsb(bytes) {
  usb.writing = true;
  try {
    await usb.writer.write(bytes);
  } finally {
    usb.writing = false;
  }
  if (usb.abort) await flushUsbStop();
}

async function flushUsbStop() {
  if (!usb.writer || !usb.abort) return;
  usb.abort = false;
  await writeUsb(new Uint8Array([0x21, 0x18]));
}

async function usbStopNow() {
  if (!usb.writer) return;
  usb.abort = true;
  usbAbortWaiters();
  if (usb.writing) return;
  await flushUsbStop();
}

async function usbWriteLine(text, timeout, options) {
  if (usb.abort || state.stopRequested) {
    await flushUsbStop();
    return { ok: false, lines: [], stopped: true };
  }
  if (text === "!" || text === "~" || text === "?" || text === "\u0018") {
    const byte = text === "!" ? 0x21 : text === "~" ? 0x7e : text === "?" ? 0x3f : 0x18;
    const pending = text === "?" ? usbWait((item) => item.startsWith("<"), 800) : null;
    await writeUsb(new Uint8Array([byte]));
    if (usb.abort || state.stopRequested) {
      usbAbortWaiters();
      await flushUsbStop();
      return { ok: false, lines: [], stopped: true };
    }
    return { ok: true, lines: pending ? await pending : [] };
  }
  if (options.wait === false) {
    await writeUsb(new TextEncoder().encode(`${text}\n`));
    return { ok: true, lines: [] };
  }
  const pending = usbWait((item) => {
    const low = item.toLowerCase();
    return low === "ok" || low.startsWith("error");
  }, timeout);
  await writeUsb(new TextEncoder().encode(`${text}\n`));
  const lines = await pending;
  if (usb.abort || state.stopRequested) {
    await flushUsbStop();
    return { ok: false, lines, stopped: true };
  }
  return { ok: !lines.some((item) => /^error/i.test(item)), lines };
}

async function usbCommand(line, timeout = 4000, options = {}) {
  const run = async () => {
    const parts = String(line).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    let last = { ok: true, lines: [] };
    for (const part of parts) {
      if (usb.abort || state.stopRequested) {
        await flushUsbStop();
        return { ok: false, lines: [], stopped: true };
      }
      last = await usbWriteLine(part, timeout, options);
      if (last.stopped) return last;
    }
    return last;
  };
  const next = usb.chain.then(run, run);
  usb.chain = next.then(() => {}, () => {});
  return next;
}

async function connectUsb() {
  if (!navigator.serial) {
    els.connect_status.textContent = "This browser can't use the cable. Open the page in Chrome.";
    note("This browser can't use the cable.", "bad");
    return;
  }
  try {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    await port.setSignals?.({ dataTerminalReady: true, requestToSend: true });
    usb.port = port;
    usb.writer = port.writable.getWriter();
    usb.buffer = "";
    usb.lines = [];
    usbReadLoop();
    await dropOtherLinks("usb");
    markConnected("usb");
    els.connect_status.textContent = "Connected over the cable.";
    note("Connected. Tap Home so the head can find 0, 0.", "ok");
    const identity = await usbCommand("$I", 2000);
    const settingsLines = await usbCommand("$$", 3000);
    const settings = {};
    for (const line of settingsLines.lines || []) {
      const match = /^\$(\d+)=([^\s]+)/.exec(line);
      if (match) settings[`$${match[1]}`] = match[2];
    }
    showIdentity(identity.lines?.join("\n") || "", settings);
  } catch (error) {
    if (error?.name === "NotFoundError") {
      note("No cable selected.", "");
      return;
    }
    state.connected = false;
    state.link = "";
    setPill("Not connected", "bad");
    els.connect_status.textContent = "Couldn't open the cable. Plug it in and try again.";
    note("Couldn't open the cable.", "bad");
  }
}

const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
const ble = {
  device: null,
  rx: null,
  buffer: "",
  lines: [],
  waiters: [],
  chain: Promise.resolve(),
  writing: false,
  abort: false,
  known: null,
};

function blePush(line) {
  const text = line.trim();
  if (!text) return;
  ble.lines.push(text);
  if (ble.lines.length > 400) ble.lines.splice(0, ble.lines.length - 400);
  ble.waiters = ble.waiters.filter((waiter) => !waiter.test(text));
}

function bleWait(test, timeout) {
  const start = ble.lines.length;
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ble.waiters = ble.waiters.filter((item) => item !== waiter);
      resolve(ble.lines.slice(start));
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
    ble.waiters.push(waiter);
  });
}

function bleOnNotify(event) {
  ble.buffer += new TextDecoder().decode(event.target.value);
  let index = ble.buffer.indexOf("\n");
  while (index >= 0) {
    blePush(ble.buffer.slice(0, index).replace(/\r/g, ""));
    ble.buffer = ble.buffer.slice(index + 1);
    index = ble.buffer.indexOf("\n");
  }
}

async function bleWrite(bytes) {
  ble.writing = true;
  try {
    const withResponse = ble.rx.properties.write && ble.rx.writeValue;
    for (let index = 0; index < bytes.length; index += 20) {
      if (ble.abort) return;
      const slice = bytes.slice(index, index + 20);
      if (withResponse) await ble.rx.writeValue(slice);
      else await ble.rx.writeValueWithoutResponse(slice);
    }
  } finally {
    ble.writing = false;
  }
}

async function bleWriteLine(text, timeout, options) {
  if (ble.abort || state.stopRequested) return { ok: false, lines: [], stopped: true };
  if (text === "!" || text === "~" || text === "?" || text === "\u0018") {
    const byte = text === "!" ? 0x21 : text === "~" ? 0x7e : text === "?" ? 0x3f : 0x18;
    const pending = text === "?" ? bleWait((item) => item.startsWith("<"), 1200) : null;
    await bleWrite(new Uint8Array([byte]));
    if (ble.abort || state.stopRequested) return { ok: false, lines: [], stopped: true };
    return { ok: true, lines: pending ? await pending : [] };
  }
  if (options.wait === false) {
    await bleWrite(new TextEncoder().encode(`${text}\n`));
    return { ok: true, lines: [] };
  }
  const pending = bleWait((item) => {
    const low = item.toLowerCase();
    return low === "ok" || low.startsWith("error");
  }, timeout);
  await bleWrite(new TextEncoder().encode(`${text}\n`));
  const lines = await pending;
  if (ble.abort || state.stopRequested) return { ok: false, lines, stopped: true };
  return { ok: !lines.some((item) => /^error/i.test(item)), lines };
}

async function bleCommand(line, timeout = 4000, options = {}) {
  const run = async () => {
    const parts = String(line).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    let last = { ok: true, lines: [] };
    for (const part of parts) {
      if (ble.abort || state.stopRequested) return { ok: false, lines: [], stopped: true };
      last = await bleWriteLine(part, timeout, options);
      if (last.stopped) return last;
    }
    return last;
  };
  const next = ble.chain.then(run, run);
  ble.chain = next.then(() => {}, () => {});
  return next;
}

function bleDropped() {
  if (state.link !== "ble") return;
  state.connected = false;
  state.link = "";
  state.homed = false;
  setPill("Not connected", "bad");
  if (els.look) els.look.hidden = false;
  els.disconnect.hidden = true;
  els.connect_status.textContent = "Bluetooth disconnected.";
  note("Bluetooth disconnected.", "bad");
  paintGate();
}

async function bleStopNow() {
  ble.abort = true;
  for (const waiter of [...ble.waiters]) waiter.finish?.();
  const sendStop = async () => {
    ble.abort = false;
    try {
      await bleWrite(new Uint8Array([0x21, 0x18]));
    } catch {
      /* The link may already be gone. */
    }
  };
  const next = ble.chain.then(sendStop, sendStop);
  ble.chain = next.then(() => {}, () => {});
  await next;
}

async function openBle(device) {
  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(NUS_SERVICE);
  const rx = await service.getCharacteristic(NUS_RX);
  const tx = await service.getCharacteristic(NUS_TX);
  ble.device = device;
  ble.rx = rx;
  ble.buffer = "";
  ble.lines = [];
  ble.abort = false;
  tx.addEventListener("characteristicvaluechanged", bleOnNotify);
  await tx.startNotifications();
  device.addEventListener("gattserverdisconnected", bleDropped);
  localStorage.setItem("thmg-ble", device.id);
  ble.known = device;
  markConnected("ble");
  const called = device.name ? `Connected to ${device.name}.` : "Connected over Bluetooth.";
  els.connect_status.textContent = `${called} Wi-Fi is not connected.`;
  note("Connected. Tap Home so the head can find 0, 0.", "ok");
  const identity = await bleCommand("$I", 2500);
  const settingsLines = await bleCommand("$$", 4000);
  const settings = {};
  for (const line of settingsLines.lines || []) {
    const match = /^\$(\d+)=([^\s]+)/.exec(line);
    if (match) settings[`$${match[1]}`] = match[2];
  }
  showIdentity(identity.lines?.join("\n") || "", settings);
}

function paintBleHint() {
  if (!els.ble_hint || !els.ble_forget) return;
  const saved = localStorage.getItem("thmg-ble-name");
  els.ble_forget.hidden = !saved;
  els.ble_hint.textContent = saved
    ? `Only ${saved}. Other machines stay hidden.`
    : "It will not show in your phone's Bluetooth list. Tap Look, then confirm the name. iPhone can't.";
}

async function connectBle() {
  const iphone = /iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  if (iphone || !navigator.bluetooth) {
    els.connect_status.textContent = iphone
      ? "iPhone can't use Bluetooth from the browser."
      : "This browser can't use Bluetooth. On Android, open the page in Chrome.";
    note(els.connect_status.textContent, "bad");
    return;
  }
  const saved = localStorage.getItem("thmg-ble-name");
  els.use_ble.disabled = true;
  setPill("Looking…", "busy");
  els.connect_status.textContent = saved ? `Looking for ${saved}…` : "Looking…";
  note(els.connect_status.textContent, "busy");
  try {
    const device = await navigator.bluetooth.requestDevice(saved
      ? { filters: [{ name: saved }], optionalServices: [NUS_SERVICE] }
      : { acceptAllDevices: true, optionalServices: [NUS_SERVICE] });
    const name = device.name || "Unnamed device";
    const ok = await confirmDialog(
      name,
      "Only this one connects. A different name is a different machine.",
      "Connect",
    );
    if (!ok) {
      setPill("Not connected", "");
      els.connect_status.textContent = "No engraver connected.";
      note("No engraver connected.", "");
      return;
    }
    await dropOtherLinks("ble");
    await openBle(device);
    if (device.name) localStorage.setItem("thmg-ble-name", device.name);
    paintBleHint();
  } catch (error) {
    if (error?.name === "NotFoundError" && /cancel/i.test(error.message || "")) {
      setPill("Not connected", "");
      els.connect_status.textContent = saved
        ? `Can't see ${saved}. Turn that engraver on. Other machines stay hidden.`
        : "Nothing showed up. Turn the engraver on and tap Look again. It will not be in the phone's Bluetooth list.";
      note(els.connect_status.textContent, "");
      return;
    }
    state.connected = false;
    state.link = "";
    setPill("Not connected", "bad");
    const missing = /service|characteristic/i.test(error?.message || "");
    els.connect_status.textContent = missing
      ? "That one isn't the engraver."
      : saved
        ? `Couldn't reach ${saved}. Turn it on and look again.`
        : "Couldn't reach it. Turn the engraver on and look again.";
    note(els.connect_status.textContent, "bad");
  } finally {
    els.use_ble.disabled = false;
  }
}

async function send(line, timeout, options = {}) {
  if (!state.connected) throw new Error("Connect the engraver first.");
  if (state.stopRequested) return { ok: false, lines: [], stopped: true };
  if (state.link === "usb") return usbCommand(line, timeout, options);
  if (state.link === "ble") return bleCommand(line, timeout, options);
  if (direct.live) return directCommand(line, timeout);
  const parts = String(line).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  if (parts.length > 1) {
    let last = { ok: true, lines: [] };
    for (const part of parts) {
      if (state.stopRequested) return last;
      last = await send(part, timeout, options);
    }
    return last;
  }
  return api("/api/command", { body: { line, timeout, wait: options.wait } });
}

function snapshot() {
  state.undo.push(JSON.stringify(state.objects));
  if (state.undo.length > 40) state.undo.shift();
}

function restore() {
  const previous = state.undo.pop();
  if (!previous) return;
  state.objects = JSON.parse(previous);
  state.selected = null;
  draw();
}

function addObject(object) {
  snapshot();
  object.id = crypto.randomUUID();
  state.objects.push(object);
  state.selected = object.id;
  draw();
}

function selectedObject() {
  return state.objects.find((object) => object.id === state.selected) || null;
}

function resizeCanvas() {
  const stage = canvas.parentElement.getBoundingClientRect();
  if (stage.width < 48 || stage.height < 48) return;
  const size = Math.floor(Math.min(stage.width - 28, stage.height - 28, 680));
  const ratio = window.devicePixelRatio || 1;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  canvas.width = Math.round(size * ratio);
  canvas.height = Math.round(size * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
}

function plotSize() {
  return parseFloat(canvas.style.width) - RULER * 2;
}

function mmFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  const width = parseFloat(canvas.style.width) || rect.width;
  const height = parseFloat(canvas.style.height) || rect.height;
  const scaleX = rect.width / width;
  const scaleY = rect.height / height;
  const plot = plotSize();
  const x = (((event.clientX - rect.left) / scaleX) - RULER) / plot * BED;
  const y = BED - ((((event.clientY - rect.top) / scaleY) - RULER) / plot) * BED;
  return { x: clamp(x, 0, BED), y: clamp(y, 0, BED) };
}

function px(mmX, mmY) {
  const plot = plotSize();
  return {
    x: RULER + (mmX / BED) * plot,
    y: RULER + ((BED - mmY) / BED) * plot,
  };
}

function drawGrid(context, size, pointAt, fontPx) {
  const plot = size - RULER * 2;
  const edge = RULER + plot;
  context.save();
  context.lineWidth = 1;
  context.strokeStyle = "#eadfce";
  context.beginPath();
  for (let mm = 5; mm < BED; mm += 5) {
    const at = pointAt(mm, mm);
    context.moveTo(at.x, RULER);
    context.lineTo(at.x, edge);
    context.moveTo(RULER, at.y);
    context.lineTo(edge, at.y);
  }
  context.stroke();
  context.strokeStyle = "#d9cbb8";
  context.beginPath();
  for (let mm = 10; mm < BED; mm += 10) {
    const at = pointAt(mm, mm);
    context.moveTo(at.x, RULER);
    context.lineTo(at.x, edge);
    context.moveTo(RULER, at.y);
    context.lineTo(edge, at.y);
  }
  context.stroke();

  context.font = `${fontPx}px Roboto, sans-serif`;
  context.fillStyle = "#6d645b";
  context.strokeStyle = "#8a7d72";
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  const labels = [0, 10, 20, 30, 40, 50, BED].map((mm) => {
    const text = String(mm);
    const box = context.measureText(text);
    return {
      mm,
      text,
      width: box.width,
      height: (box.actualBoundingBoxAscent || fontPx * 0.7) + (box.actualBoundingBoxDescent || fontPx * 0.15),
      shift: ((box.actualBoundingBoxAscent || fontPx * 0.7) - (box.actualBoundingBoxDescent || fontPx * 0.15)) / 2,
    };
  });
  const place = (coord, spanOf) => {
    const kept = [];
    for (const label of labels) {
      const pos = coord(label.mm);
      const span = spanOf(label);
      const clash = kept.find((item) => Math.abs(item.pos - pos) < (item.span + span) / 2 + 3);
      if (!clash) kept.push({ ...label, pos, span });
      else if ((label.mm === 0 || label.mm === BED) && clash.mm !== 0 && clash.mm !== BED) {
        kept[kept.indexOf(clash)] = { ...label, pos, span };
      }
    }
    return kept;
  };

  const yLabel = size - RULER / 2;
  for (const label of place((mm) => pointAt(mm, 0).x, (label) => label.width)) {
    const top = yLabel - label.height / 2;
    context.beginPath();
    context.moveTo(label.pos, edge);
    context.lineTo(label.pos, top - 2);
    context.stroke();
    context.fillText(label.text, label.pos, yLabel + label.shift);
  }
  const xLabel = RULER / 2;
  for (const label of place((mm) => pointAt(0, mm).y, (label) => label.height)) {
    context.beginPath();
    context.moveTo(RULER, label.pos);
    context.lineTo(xLabel + label.width / 2 + 2, label.pos);
    context.stroke();
    context.fillText(label.text, xLabel, label.pos + label.shift);
  }
  context.restore();
}

function paintText(context, object, x, y, w, h) {
  const family = FONTS[object.font] || FONTS.Palatino;
  const weight = object.bold ? "700" : "500";
  const style = object.italic ? "italic " : "";
  const text = object.text || "Text";
  let size = Math.max(8, Math.abs(h) * 0.72);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `${style}${weight} ${size}px ${family}`;
  const measured = context.measureText(text).width;
  if (measured > Math.abs(w) * 0.92) size *= (Math.abs(w) * 0.92) / Math.max(measured, 1);
  context.font = `${style}${weight} ${Math.max(8, size)}px ${family}`;
  context.fillText(text, x + w / 2, y + h / 2);
}

function boundsAreBed(box) {
  return box.x <= 0.2 && box.y <= 0.2 && box.x + box.w >= BED - 0.2 && box.y + box.h >= BED - 0.2;
}

function drawBounds() {
  if (!state.bounds || boundsAreBed(state.bounds)) return;
  const box = state.bounds;
  const a = px(box.x, box.y + box.h);
  const b = px(box.x + box.w, box.y);
  ctx.save();
  ctx.fillStyle = "rgba(47, 111, 214, 0.08)";
  ctx.strokeStyle = "rgba(47, 111, 214, 0.9)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([7, 5]);
  ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.restore();
}

function drawObject(object) {
  ctx.save();
  ctx.strokeStyle = "#1d1914";
  ctx.fillStyle = "#1d1914";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (object.type === "pen") {
    ctx.lineWidth = Math.max(1.2, ((object.size || state.penSize) / BED) * plotSize());
    ctx.beginPath();
    object.points.forEach((point, index) => {
      const at = px(point.x, point.y);
      if (index === 0) ctx.moveTo(at.x, at.y);
      else ctx.lineTo(at.x, at.y);
    });
    ctx.stroke();
  } else if (object.type === "line") {
    const a = px(object.x, object.y);
    const b = px(object.x2, object.y2);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  } else if (object.type === "rect" || object.type === "ellipse" || object.type === "text" || object.type === "image") {
    const a = px(object.x, object.y + object.h);
    const b = px(object.x + object.w, object.y);
    if (object.type === "image" && state.images.get(object.id)) {
      ctx.drawImage(burnPreview(state.images.get(object.id)), a.x, a.y, b.x - a.x, b.y - a.y);
    } else if (object.type === "ellipse") {
      ctx.beginPath();
      ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (object.type === "text") {
      paintText(ctx, object, a.x, a.y, b.x - a.x, b.y - a.y);
    } else {
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    }
  }
  ctx.restore();
}

function drawHandles(object) {
  const bounds = objectBounds(object);
  const a = px(bounds.x, bounds.y + bounds.h);
  const b = px(bounds.x + bounds.w, bounds.y);
  ctx.save();
  ctx.strokeStyle = "#c4511a";
  ctx.lineWidth = 1.25;
  ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  for (const point of [a, b, { x: a.x, y: b.y }, { x: b.x, y: a.y }]) {
    ctx.fillStyle = "white";
    ctx.fillRect(point.x - 5, point.y - 5, 10, 10);
    ctx.strokeRect(point.x - 5, point.y - 5, 10, 10);
  }
  ctx.restore();
}

function draw() {
  const size = parseFloat(canvas.style.width || "760");
  const plot = plotSize();
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "#f6f1ea";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#fffdf9";
  ctx.fillRect(RULER, RULER, plot, plot);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.strokeRect(RULER, RULER, plot, plot);
  drawGrid(ctx, size, px, 11);
  drawBounds();
  for (const object of state.objects) drawObject(object);
  const current = selectedObject();
  if (current && state.step !== "engrave") drawHandles(current);
  if (state.step === "preview" || state.step === "engrave") drawOutlines(frameTargets());
  syncInspector();
  paintJob();
}

const burnCache = new WeakMap();

function burnPreview(source) {
  const key = `${els.brightness.value}|${els.contrast.value}|${els.threshold.value}`;
  const cached = burnCache.get(source);
  if (cached?.key === key) return cached.canvas;
  const limit = 700;
  const scale = Math.min(1, limit / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const brightness = Number(els.brightness.value);
  const contrast = Number(els.contrast.value);
  const threshold = Number(els.threshold.value);
  const data = image.data;
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] / 255;
    const luma = data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
    const mixed = luma * alpha + 255 * (1 - alpha);
    const burn = adjustLuma(mixed, brightness, contrast) < threshold;
    const color = burn ? 25 : 246;
    data[index] = data[index + 1] = data[index + 2] = color;
    data[index + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  burnCache.set(source, { key, canvas });
  return canvas;
}

function frameTargets() {
  const current = selectedObject();
  return current ? [current] : state.objects;
}

function drawOutlines(objects) {
  ctx.save();
  ctx.strokeStyle = "#ff6a2c";
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 4]);
  for (const object of objects) {
    const path = outlinePoints(object);
    if (path.length < 2) continue;
    ctx.beginPath();
    path.forEach((point, index) => {
      const at = px(point.x, point.y);
      if (index === 0) ctx.moveTo(at.x, at.y);
      else ctx.lineTo(at.x, at.y);
    });
    if (object.type !== "pen" && object.type !== "line") ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function syncInspector() {
  const object = selectedObject();
  const bounds = object ? objectBounds(object) : null;
  els.sel_empty.hidden = Boolean(bounds);
  els.sel_fields.hidden = !bounds;
  for (const key of ["x", "y", "w", "h"]) {
    if (bounds) els[`sel_${key}`].value = formatMm(bounds[key]);
  }
  els.text_field.hidden = object?.type !== "text";
  els.text_style.hidden = object?.type !== "text";
  els.sel_text.value = object?.text || "";
  els.pen_size.hidden = state.tool !== "pen" && object?.type !== "pen";
  if (object?.type === "pen" && document.activeElement !== els.pen_width) {
    els.pen_width.value = String(object.size || state.penSize);
  }
  if (object?.type === "text") {
    els.font.value = object.font || "Palatino";
    els.bold.setAttribute("aria-pressed", object.bold ? "true" : "false");
    els.italic.setAttribute("aria-pressed", object.italic ? "true" : "false");
  }
  els.fit_bounds.hidden = !(state.bounds && object);
}

function hitHandle(object, point) {
  const bounds = objectBounds(object);
  const corners = {
    nw: px(bounds.x, bounds.y + bounds.h),
    se: px(bounds.x + bounds.w, bounds.y),
    sw: px(bounds.x, bounds.y),
    ne: px(bounds.x + bounds.w, bounds.y + bounds.h),
  };
  const here = px(point.x, point.y);
  return Object.entries(corners).find(([, at]) => Math.hypot(at.x - here.x, at.y - here.y) < 22)?.[0] || null;
}

function hitObject(point) {
  for (let index = state.objects.length - 1; index >= 0; index--) {
    const bounds = objectBounds(state.objects[index]);
    if (point.x >= bounds.x && point.x <= bounds.x + bounds.w && point.y >= bounds.y && point.y <= bounds.y + bounds.h) {
      return state.objects[index];
    }
  }
  return null;
}

function placeOriginal(original, box) {
  const object = state.objects.find((item) => item.id === original.id);
  if (!object) return;
  const next = { ...box };
  next.w = clamp(next.w, 0.4, BED);
  next.h = clamp(next.h, 0.4, BED);
  next.x = clamp(next.x, 0, BED - next.w);
  next.y = clamp(next.y, 0, BED - next.h);
  const old = objectBounds(original);
  if (original.type === "line") {
    const scaleX = next.w / Math.max(old.w, 0.01);
    const scaleY = next.h / Math.max(old.h, 0.01);
    object.x = next.x + (original.x - old.x) * scaleX;
    object.x2 = next.x + (original.x2 - old.x) * scaleX;
    object.y = next.y + (original.y - old.y) * scaleY;
    object.y2 = next.y + (original.y2 - old.y) * scaleY;
  } else if (original.type === "pen") {
    object.points = original.points.map((item) => ({
      x: next.x + ((item.x - old.x) / Math.max(old.w, 0.01)) * next.w,
      y: next.y + ((item.y - old.y) / Math.max(old.h, 0.01)) * next.h,
    }));
  } else {
    Object.assign(object, next);
  }
}

function pointerDown(event) {
  const point = mmFromEvent(event);
  const editing = state.tool === "select" || state.step === "preview";
  if (editing) {
    const current = selectedObject();
    const handle = current && hitHandle(current, point);
    const object = handle ? current : hitObject(point);
    state.selected = object?.id || null;
    if (object) {
      snapshot();
      state.drag = {
        mode: handle || "move",
        id: object.id,
        start: point,
        box: { ...objectBounds(object) },
        original: structuredClone(object),
        aspect: objectBounds(object).w / Math.max(objectBounds(object).h, 0.01),
      };
    }
  } else if (state.tool === "pen") {
    addObject({ type: "pen", points: [point], size: state.penSize });
    state.drag = { mode: "pen", id: state.selected };
  } else if (state.tool === "text") {
    addObject({ type: "text", x: point.x - 10, y: point.y - 4, w: 20, h: 8, text: "Text", font: "Palatino", bold: false, italic: false });
    selectTool("select");
  } else {
    state.drag = { mode: "create", tool: state.tool, start: point };
  }
  draw();
}

function pointerMove(event) {
  if (!state.drag) return;
  const point = mmFromEvent(event);
  if (state.drag.mode === "pen") {
    selectedObject()?.points.push(point);
  } else if (state.drag.mode === "create") {
    const box = boxFromPoints(state.drag.start, point, event.shiftKey);
    state.objects = state.objects.filter((object) => object.id !== state.drag.id);
    const object = { id: state.drag.id || "draft", type: state.drag.tool, ...box };
    if (state.drag.tool === "line") {
      object.x = state.drag.start.x;
      object.y = state.drag.start.y;
      object.x2 = point.x;
      object.y2 = point.y;
    }
    state.drag.id = object.id;
    state.objects.push(object);
  } else if (state.drag.mode === "move") {
    const dx = point.x - state.drag.start.x;
    const dy = point.y - state.drag.start.y;
    placeOriginal(state.drag.original, {
      x: state.drag.box.x + dx,
      y: state.drag.box.y + dy,
      w: state.drag.box.w,
      h: state.drag.box.h,
    });
  } else {
    let box = resizeBox(state.drag.box, state.drag.mode, point, state.drag.start);
    if (event.shiftKey) box.h = box.w / state.drag.aspect;
    placeOriginal(state.drag.original, box);
  }
  draw();
}

function pointerUp() {
  if (state.drag?.mode === "create" && state.drag.id === "draft") {
    const draft = state.objects.find((object) => object.id === "draft");
    if (draft) {
      state.objects = state.objects.filter((object) => object !== draft);
      addObject(draft);
    }
  }
  state.drag = null;
}

function boxFromPoints(a, b, square) {
  let w = b.x - a.x;
  let h = b.y - a.y;
  if (square) {
    const side = Math.max(Math.abs(w), Math.abs(h));
    w = Math.sign(w || 1) * side;
    h = Math.sign(h || 1) * side;
  }
  return {
    x: Math.min(a.x, a.x + w),
    y: Math.min(a.y, a.y + h),
    w: Math.abs(w),
    h: Math.abs(h),
  };
}

function resizeBox(box, handle, point, start) {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  let left = box.x;
  let right = box.x + box.w;
  let bottom = box.y;
  let top = box.y + box.h;
  if (handle.includes("e")) right += dx;
  if (handle.includes("w")) left += dx;
  if (handle.includes("n")) top += dy;
  if (handle.includes("s")) bottom += dy;
  if (right < left) [left, right] = [right, left];
  if (top < bottom) [bottom, top] = [top, bottom];
  return { x: left, y: bottom, w: right - left, h: top - bottom };
}

async function renderBed() {
  const scale = 8;
  const raster = document.createElement("canvas");
  raster.width = BED * scale;
  raster.height = BED * scale;
  const context = raster.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, raster.width, raster.height);
  context.strokeStyle = "black";
  context.fillStyle = "black";
  context.lineWidth = 2;
  for (const object of state.objects) {
    const mapX = (value) => value * scale;
    const mapY = (value) => (BED - value) * scale;
    if (object.type === "pen") {
      context.lineWidth = Math.max(1, (object.size || state.penSize) * scale);
      context.beginPath();
      object.points.forEach((point, index) => {
        const x = mapX(point.x);
        const y = mapY(point.y);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
    } else if (object.type === "line") {
      context.beginPath();
      context.moveTo(mapX(object.x), mapY(object.y));
      context.lineTo(mapX(object.x2), mapY(object.y2));
      context.stroke();
    } else if (object.type === "rect") {
      context.strokeRect(mapX(object.x), mapY(object.y + object.h), object.w * scale, object.h * scale);
    } else if (object.type === "ellipse") {
      context.beginPath();
      context.ellipse(mapX(object.x + object.w / 2), mapY(object.y + object.h / 2), (object.w * scale) / 2, (object.h * scale) / 2, 0, 0, Math.PI * 2);
      context.stroke();
    } else if (object.type === "text") {
      paintText(context, object, mapX(object.x), mapY(object.y + object.h), object.w * scale, object.h * scale);
    } else if (object.type === "image" && state.images.get(object.id)) {
      context.drawImage(state.images.get(object.id), mapX(object.x), mapY(object.y + object.h), object.w * scale, object.h * scale);
    }
  }
  const box = contentBounds(state.objects);
  if (!box) return null;
  const image = context.getImageData(box.x * scale, (BED - box.y - box.h) * scale, Math.max(1, box.w * scale), Math.max(1, box.h * scale));
  return { image, box };
}

function jobOptions() {
  return {
    speed: Number(els.speed.value),
    powerS: Number(els.power.value),
    passes: Number(els.passes.value) || 1,
    threshold: Number(els.threshold.value),
    brightness: Number(els.brightness.value),
    contrast: Number(els.contrast.value),
    cool: els.cool.checked,
  };
}

function shapeWords(objects) {
  if (!objects.length) return "This traces the edge of your picture with a dim light, so you can see where it will burn.";
  if (objects.length === 1 && objects[0].type === "ellipse") {
    const shape = objects[0];
    return `This traces the circle. It's ${formatMm(shape.w)} mm across, ${formatMm(shape.x)} mm from the left and ${formatMm(shape.y)} mm from the bottom.`;
  }
  const box = contentBounds(objects);
  if (!box) return "This traces the edge of your picture with a dim light, so you can see where it will burn.";
  const noun = objects.length === 1 ? "the shape" : "each shape";
  return `This traces ${noun}. It's ${formatMm(box.w)} mm wide and ${formatMm(box.h)} mm tall, starting ${formatMm(box.x)} mm from the left and ${formatMm(box.y)} mm from the bottom.`;
}

function formatDuration(minutes) {
  const total = Math.max(1, Math.round(minutes * 60));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins ? `${mins} min ${secs} s` : `${secs} s`;
}

function syncReads() {
  const pairs = [
    ["brightness", "brightness_read"],
    ["contrast", "contrast_read"],
    ["threshold", "threshold_read"],
    ["frame_power", "frame_read"],
    ["speed", "speed_read"],
    ["power", "power_read"],
    ["set_speed", "set_speed_read"],
    ["set_power", "set_power_read"],
    ["set_frame", "set_frame_read"],
    ["passes", "passes_read"],
    ["set_passes", "set_passes_read"],
    ["pen_width", "pen_read"],
  ];
  for (const [input, read] of pairs) {
    if (els[input] && els[read]) els[read].textContent = els[input].value;
  }
}

function jobMinutes() {
  const box = contentBounds(state.objects);
  const speed = Number(els.speed.value);
  return box ? (box.h * 8 * box.w) / Math.max(speed, 1) : 0;
}

function resetBurn(box, passes) {
  state.burnBox = box;
  state.burnPasses = Math.max(1, passes || 1);
  state.burnPass = 0;
  state.burnLastFrac = 0;
  state.burnArmed = false;
  state.burnMeasured = 0;
  state.burnShown = 0;
  state.sentProgress = 0;
}

function noteBurnPosition(x, y) {
  const box = state.burnBox;
  if (!state.engraving || !box || box.h < 0.2) return;
  const top = box.y + box.h;
  if (y < box.y - 1 || y > top + 1) return;
  const yFrac = clamp((top - y) / box.h, 0, 1);
  const topBand = top - Math.max(0.4, box.h * 0.12);
  if (!state.burnArmed) {
    if (y < topBand) return;
    state.burnArmed = true;
  }
  if (state.burnLastFrac > 0.65 && yFrac < 0.2) {
    state.burnPass = Math.min(state.burnPasses - 1, state.burnPass + 1);
  }
  state.burnLastFrac = yFrac;
  const measured = (state.burnPass + yFrac * 0.98) / state.burnPasses;
  if (measured > state.burnMeasured) state.burnMeasured = Math.min(0.99, measured);
}

function advanceBurnShown() {
  const target = (state.burnMeasured || 0) * 100;
  const shown = state.burnShown || 0;
  const gap = Math.max(0, target - shown);
  state.burnShown = shown + Math.min(gap, 2);
}

function progressPercent() {
  if (!state.engraving) return 0;
  return Math.min(99, Math.round(state.burnShown || 0));
}

let progressTimer = 0;
function startProgress() {
  if (progressTimer) return;
  progressTimer = window.setInterval(() => {
    advanceBurnShown();
    paintJob();
  }, 200);
}
function stopProgress() {
  if (progressTimer) window.clearInterval(progressTimer);
  progressTimer = 0;
}
function paintJob() {
  syncReads();
  const box = contentBounds(state.objects);
  const speed = Number(els.speed.value);
  const minutes = jobMinutes() * (Number(els.passes.value) || 1);
  if (state.step === "preview") els.preview_copy.textContent = shapeWords(frameTargets());
  els.job_size.textContent = box ? `${formatMm(box.w)} × ${formatMm(box.h)} mm` : "Nothing here yet";
  els.job_speed.textContent = String(speed);
  els.job_power.textContent = String(Number(els.power.value));
  els.job_passes.textContent = String(Number(els.passes.value) || 1);
  els.job_time.textContent = box ? `About ${formatDuration(minutes)}` : "—";
  if (state.step === "engrave") drawJobPreview();
  if (!state.engraving) return;
  const percent = progressPercent();
  els.job_bar.style.width = `${percent}%`;
  els.engrave_percent.textContent = `${percent}%`;
  const shown = state.burnShown || 0;
  const elapsed = (Date.now() - state.jobStarted) / 60000;
  const left = shown >= 2 ? elapsed * (100 - shown) / shown : minutes * (1 - shown / 100);
  els.engrave_detail.textContent = left >= 1 / 60 ? `${formatDuration(left)} left` : "Almost done";
  drawEngraveBed();
}

function openEngraveScreen() {
  state.locked = true;
  document.body.classList.add("locked");
  els.engrave_screen.hidden = false;
  els.engrave_close.hidden = true;
  els.engrave_kicker.textContent = "Engraving";
  els.engrave_percent.textContent = "0%";
  els.engrave_detail.textContent = "It's engraving.";
  els.job_bar.style.width = "0%";
  startProgress();
  requestAnimationFrame(() => drawEngraveBed());
}

function closeEngraveScreen() {
  state.locked = false;
  state.engraving = false;
  document.body.classList.remove("locked");
  els.engrave_screen.hidden = true;
  stopProgress();
  showView("create");
  showStep("engrave");
}

function markEngraveDone() {
  state.engraving = false;
  stopProgress();
  els.engrave_kicker.textContent = "Finished";
  els.engrave_percent.textContent = "100%";
  els.job_bar.style.width = "100%";
  els.engrave_detail.textContent = "The laser's off.";
  els.engrave_close.hidden = false;
  note("Done.", "ok");
  if (state.connected) setPill("Connected", "ok");
}

async function emergencyStop() {
  const wasLocked = state.locked;
  state.stopRequested = true;
  state.engraving = false;
  stopProgress();
  if (wasLocked) {
    els.engrave_kicker.textContent = "Stopping";
    els.engrave_detail.textContent = "Turning the laser off.";
  }
  try {
    if (!state.connected) {
      note("It isn't connected.", "bad");
      if (wasLocked) els.engrave_detail.textContent = "It isn't connected.";
      return;
    }
    if (state.link === "usb") await usbStopNow();
    else if (state.link === "ble") await bleStopNow();
    else if (direct.live) await directCommand("!\n\u0018", 1500);
    else {
      const response = await fetch("/api/stop", { method: "POST" });
      if (!response.ok) throw new Error("Stop did not reach the engraver.");
    }
    state.light = false;
    state.lightRefresh = false;
    paintLight();
    note("Stopped. The laser's off.", "ok");
    if (state.connected) setPill("Connected", "ok");
    if (wasLocked) {
      els.engrave_kicker.textContent = "Stopped";
      els.engrave_percent.textContent = "—";
      els.engrave_detail.textContent = "The laser's off. Tap Close when you're ready.";
    }
  } catch (error) {
    note(error.message, "bad");
    if (wasLocked) {
      els.engrave_kicker.textContent = "Couldn't stop";
      els.engrave_detail.textContent = error.message;
    }
  } finally {
    if (wasLocked) els.engrave_close.hidden = false;
    window.setTimeout(() => {
      state.stopRequested = false;
      usb.abort = false;
      if (!state.connected) return;
      send("$X", 2000).catch(() => {});
    }, 700);
  }
}

function readUsbPosition() {
  for (let index = usb.lines.length - 1; index >= Math.max(0, usb.lines.length - 8); index -= 1) {
    const match = /^<([^|>]+)(?:\|(?:MPos|WPos):(-?[\d.]+),(-?[\d.]+))/.exec(usb.lines[index]);
    if (!match?.[2]) continue;
    noteBurnPosition(Number(match[2]), Number(match[3]));
    return;
  }
}

function readBlePosition() {
  for (let index = ble.lines.length - 1; index >= Math.max(0, ble.lines.length - 8); index -= 1) {
    const match = /^<([^|>]+)(?:\|(?:MPos|WPos):(-?[\d.]+),(-?[\d.]+))/.exec(ble.lines[index]);
    if (!match?.[2]) continue;
    noteBurnPosition(Number(match[2]), Number(match[3]));
    state.raw = { x: Number(match[2]), y: Number(match[3]) };
    state.pos = { x: clamp(state.raw.x, 0, BED), y: clamp(state.raw.y, 0, BED) };
    state.posAt = Date.now();
    paintPos();
    return;
  }
}

async function sendBleJob(gcode) {
  const lines = gcode.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  let asked = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (state.stopRequested || ble.abort) break;
    if (Date.now() - asked > 800) {
      asked = Date.now();
      await bleCommand("?", 1200);
      readBlePosition();
    }
    const result = await bleCommand(lines[index], 8000);
    readBlePosition();
    if (result.stopped || state.stopRequested) break;
  }
}

async function sendDirectJob(gcode) {
  const lines = gcode.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  let asked = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (state.stopRequested) break;
    if (Date.now() - asked > 800) {
      asked = Date.now();
      await directCommand("?", 1200);
      readDirectPosition();
    }
    const result = await directCommand(lines[index], 8000);
    readDirectPosition();
    if (result.stopped || state.stopRequested) break;
  }
}

function readDirectPosition() {
  for (let index = direct.lines.length - 1; index >= Math.max(0, direct.lines.length - 8); index -= 1) {
    const match = /^<([^|>]+)(?:\|(?:MPos|WPos):(-?[\d.]+),(-?[\d.]+))/.exec(direct.lines[index]);
    if (!match?.[2]) continue;
    noteBurnPosition(Number(match[2]), Number(match[3]));
    state.raw = { x: Number(match[2]), y: Number(match[3]) };
    state.pos = { x: clamp(state.raw.x, 0, BED), y: clamp(state.raw.y, 0, BED) };
    state.posAt = Date.now();
    paintPos();
    return;
  }
}

async function sendUsbJob(gcode) {
  const lines = gcode.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  let asked = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (state.stopRequested || usb.abort) break;
    if (Date.now() - asked > 400 && usb.writer) {
      asked = Date.now();
      try { await writeUsb(new Uint8Array([0x3f])); } catch { /* The next line still sends. */ }
    }
    const result = await usbWriteLine(lines[index], 8000, {});
    readUsbPosition();
    if (result.stopped || state.stopRequested) break;
  }
}

async function runFrame() {
  state.stopRequested = false;
  if (!linked()) return;
  const objects = frameTargets();
  if (!contentBounds(objects)) {
    await confirmDialog("Nothing to preview", "Add something first.", "Close");
    return;
  }
  const ok = await confirmDialog(
    "Preview boundaries",
    `${shapeWords(objects)} The laser stays dim. Wear eye protection.`,
    "Preview",
  );
  if (!ok) return;
  note("Tracing the edge.", "busy");
  if (state.light) state.lightRefresh = true;
  els.stop_preview.disabled = false;
  markBusy();
  try {
    const result = await send(outlineGcode(objects, 1500, Number(els.frame_power.value)), 8000);
    note(result?.stopped || state.stopRequested ? "Stopped. The laser's off." : "Preview's done.", "ok");
    if (state.light && !state.stopRequested) await send("M3 S1", 1500);
  } finally {
    els.stop_preview.disabled = true;
    clearBusy();
  }
}

async function runEngrave() {
  if (!linked()) return;
  const rendered = await renderBed();
  if (!rendered) {
    await confirmDialog("Nothing to engrave", "Add something first.", "Close");
    return;
  }
  const options = jobOptions();
  const gcode = rasterGcode(rendered.image.data, rendered.image.width, rendered.image.height, rendered.box, options);
  const ok = await confirmDialog(
    "Start engraving",
    `This burns a ${formatMm(rendered.box.w)} × ${formatMm(rendered.box.h)} mm area at speed ${options.speed} and power ${options.powerS}, ${options.passes} ${options.passes === 1 ? "pass" : "passes"}. The laser will fire.`,
    "Start",
  );
  if (!ok) return;
  state.stopRequested = false;
  resetBurn(rendered.box, options.passes);
  state.engraving = true;
  state.sawMotion = false;
  state.jobStarted = Date.now();
  setPill("Engraving…", "busy");
  note("Engraving.", "busy");
  openEngraveScreen();
  try {
    if (state.link === "usb" || state.link === "ble" || direct.live) {
      await (state.link === "usb" ? sendUsbJob(gcode) : state.link === "ble" ? sendBleJob(gcode) : sendDirectJob(gcode));
      if (!state.stopRequested) markEngraveDone();
    } else {
      await api("/api/job", { body: { filename: "thmg-job.nc", gcode } });
      if (!state.stopRequested) note("The engraver has the job.", "ok");
    }
  } catch (error) {
    if (state.stopRequested) return;
    state.engraving = false;
    stopProgress();
    els.engrave_kicker.textContent = "Couldn't start";
    els.engrave_detail.textContent = error.message;
    els.engrave_close.hidden = false;
    note(error.message, "bad");
  }
}

const JOG_WORD = { "y+": "up", "y-": "down", "x-": "left", "x+": "right" };
let jogTimer = 0;
let jogWarned = false;

function jogTarget(axis) {
  const rawX = Number.isFinite(state.raw?.x) ? state.raw.x : state.pos.x;
  const rawY = Number.isFinite(state.raw?.y) ? state.raw.y : state.pos.y;
  const step = axis.endsWith("+") ? state.distance : -state.distance;
  const x = axis.startsWith("x") ? clamp(rawX + step, 0, BED) : clamp(rawX, 0, BED);
  const y = axis.startsWith("y") ? clamp(rawY + step, 0, BED) : clamp(rawY, 0, BED);
  return { x, y, moved: Math.abs(x - rawX) >= 0.02 || Math.abs(y - rawY) >= 0.02 };
}

function jogOnce(axis) {
  if (needsHome()) {
    note("Tap Home first. Nothing else moves until it's at 0, 0.", "");
    return;
  }
  const target = jogTarget(axis);
  if (!target.moved) {
    if (!jogTimer) note("That's the edge of the bed.", "");
    return;
  }
  state.raw = { x: target.x, y: target.y };
  state.pos = { x: target.x, y: target.y };
  state.posAt = Date.now();
  paintPos();
  if (!state.connected) {
    if (state.view !== "calibrate" && !jogWarned) {
      note("Connect it first.", "bad");
      els.control_note.textContent = "Connect it first.";
      jogWarned = true;
      window.setTimeout(() => { jogWarned = false; }, 1200);
    }
    return;
  }
  markBusy();
  if (state.light) state.lightRefresh = true;
  note(`Moving ${JOG_WORD[axis]} ${state.distance} mm.`, "busy");
  send(`$J=G90 G21 X${target.x.toFixed(2)} Y${target.y.toFixed(2)} F${state.feed}`, 800, { wait: false }).catch((error) => note(error.message, "bad"));
}

function stopJogTimer() {
  if (jogTimer) window.clearInterval(jogTimer);
  jogTimer = 0;
}

async function loadFiles() {
  els.file_status.textContent = "Reading the card…";
  try {
    const data = await api(`/api/files?path=${encodeURIComponent(state.folder)}`);
    els.file_path.textContent = `/${state.folder}`;
    els.file_list.innerHTML = "";
    if (!data.files.length) {
      els.file_status.textContent = "This folder is empty, or it couldn't be read.";
      return;
    }
    els.file_status.textContent = `${data.files.length} item${data.files.length === 1 ? "" : "s"}.`;
    for (const file of data.files) {
      const item = document.createElement("li");
      const folder = !file.name.includes(".");
      const open = document.createElement("button");
      open.className = "row";
      open.type = "button";
      open.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${folder ? "i-folder" : "i-file"}"/></svg><span></span>`;
      open.querySelector("span").textContent = file.name;
      open.addEventListener("click", () => {
        if (folder) {
          state.folder = [state.folder, file.name].filter(Boolean).join("/");
          loadFiles();
        }
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "trash";
      remove.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg>`;
      remove.setAttribute("aria-label", `Delete ${file.name}`);
      remove.addEventListener("click", () => deleteFile(file.name));
      item.append(open, remove);
      els.file_list.append(item);
    }
  } catch (error) {
    els.file_status.textContent = error.message;
  }
}

async function deleteFile(name) {
  const ok = await confirmDialog("Delete this file?", `${name} comes off the engraver.`, "Delete");
  if (!ok) return;
  const full = [state.folder, name].filter(Boolean).join("/");
  const result = await api("/api/files/delete", { body: { name: full } });
  els.file_status.textContent = result.ok ? `${name} deleted.` : result.text || "The controller did not confirm the delete.";
  if (result.ok) loadFiles();
}

function importImage(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    const aspect = image.width / image.height;
    const w = Math.min(30, 40);
    const h = w / aspect;
    addObject({ type: "image", x: 12, y: 12, w, h: Math.min(h, 40) });
    state.images.set(state.selected, image);
    draw();
  };
  image.src = url;
}

document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.view));
});
document.querySelectorAll("[data-tool]").forEach((button) => {
  button.addEventListener("click", () => selectTool(button.dataset.tool));
});
document.querySelectorAll("[data-step-for]").forEach((button) => {
  button.addEventListener("click", () => {
    const input = document.getElementById(button.dataset.stepFor);
    const step = Number(input.step) || 1;
    const min = Number(input.min);
    const max = Number(input.max);
    let value = Number(input.value);
    if (!Number.isFinite(value)) value = min;
    value = Math.round(value + Number(button.dataset.dir) * step);
    input.value = String(Math.min(max, Math.max(min, value)));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
});
document.querySelector("#modal form").addEventListener("submit", (event) => event.preventDefault());
document.querySelectorAll(".machine-pick").forEach((menu) => {
  menu.addEventListener("change", async () => {
    const id = menu.value;
    if (id === state.machine) return;
    const ok = await confirmDialog("Device", `Switch to ${MACHINE[id].name}? Speed, power and passes change to that device's materials.`, "Accept");
    if (!ok) {
      document.querySelectorAll(".machine-pick").forEach((item) => { item.value = state.machine; });
      return;
    }
    chooseMachine(id, true);
  });
});
els.flow_next.addEventListener("click", () => {
  const index = FLOW.indexOf(state.step);
  if (index >= 0 && index < FLOW.length - 1) showStep(FLOW[index + 1]);
});
els.flow_back.addEventListener("click", () => {
  const index = FLOW.indexOf(state.step);
  if (index > 0) showStep(FLOW[index - 1]);
});
els.set_speed.addEventListener("input", () => { els.speed.value = els.set_speed.value; readJob(); });
els.set_power.addEventListener("input", () => { els.power.value = els.set_power.value; readJob(); });
els.set_passes.addEventListener("input", () => { els.passes.value = els.set_passes.value; readJob(); });
els.set_frame.addEventListener("input", () => { els.frame_power.value = els.set_frame.value; readJob(); });
["speed", "power", "passes", "frame_power", "brightness", "contrast", "threshold"].forEach((id) => {
  els[id].addEventListener("input", () => {
    readJob();
    draw();
  });
});
els.look?.addEventListener("click", () => connectWifi());
els.open_wifi?.addEventListener("click", openWifi);
els.use_usb.addEventListener("click", () => connectUsb());
els.use_ble?.addEventListener("click", () => connectBle());
els.ble_forget?.addEventListener("click", () => {
  localStorage.removeItem("thmg-ble-name");
  localStorage.removeItem("thmg-ble");
  ble.known = null;
  paintBleHint();
  note("Forgot that engraver. Look lists handboost machines again.", "");
});
els.disconnect.addEventListener("click", async () => {
  closeDirect();
  if (state.link === "usb" && usb.port) {
    try { usb.writer?.releaseLock(); await usb.port.close(); } catch { /* already closed */ }
  } else if (state.link === "ble" && ble.device?.gatt?.connected) {
    try { ble.device.removeEventListener("gattserverdisconnected", bleDropped); ble.device.gatt.disconnect(); } catch { /* already closed */ }
  } else if (state.link !== "ble") {
    try { await api("/api/disconnect", { method: "POST", body: {} }); } catch { /* no local connector */ }
  }
  state.connected = false;
  state.link = "";
  state.homed = false;
  state.engraving = false;
  setPill("Not connected", "");
  if (els.look) els.look.hidden = false;
  els.disconnect.hidden = true;
  els.connect_status.textContent = "Disconnected.";
  note("Disconnected.", "");
  paintGate();
});
els.stop.addEventListener("click", () => emergencyStop());
els.motion_stop.addEventListener("click", () => emergencyStop());
els.stop_preview.addEventListener("click", () => emergencyStop());
els.engrave_close.addEventListener("click", () => closeEngraveScreen());
els.undo.addEventListener("click", restore);
els.clear.addEventListener("click", () => {
  snapshot();
  state.objects = [];
  state.selected = null;
  draw();
});
els.import_image.addEventListener("click", () => els.file.click());
els.file.addEventListener("change", () => {
  const file = els.file.files?.[0];
  if (file) importImage(file);
  els.file.value = "";
});
canvas.addEventListener("pointerdown", pointerDown);
canvas.addEventListener("pointermove", pointerMove);
window.addEventListener("pointerup", pointerUp);
els.sel_x.addEventListener("change", () => editBox());
els.sel_y.addEventListener("change", () => editBox());
els.sel_w.addEventListener("change", () => editBox());
els.sel_h.addEventListener("change", () => editBox());
els.sel_text.addEventListener("input", () => {
  const object = selectedObject();
  if (object?.type === "text") {
    object.text = els.sel_text.value;
    draw();
  }
});
function editBox() {
  const object = selectedObject();
  if (!object) return;
  snapshot();
  placeOriginal(structuredClone(object), {
    x: Number(els.sel_x.value),
    y: Number(els.sel_y.value),
    w: Number(els.sel_w.value),
    h: Number(els.sel_h.value),
  });
  draw();
}
els.frame.addEventListener("click", () => runFrame().catch((error) => {
  note(error.message, "bad");
  confirmDialog("Frame", error.message, "Close");
}));
els.engrave.addEventListener("click", () => runEngrave().catch((error) => {
  note(error.message, "bad");
  confirmDialog("Engrave", error.message, "Close");
}));
document.querySelectorAll("[data-distance]").forEach((button) => {
  button.addEventListener("click", () => {
    state.distance = Number(button.dataset.distance);
    document.querySelectorAll("[data-distance]").forEach((item) => item.classList.toggle("active", item.dataset.distance === button.dataset.distance));
    els.pad_read.textContent = `${state.distance} mm`;
  });
});
document.querySelectorAll("[data-feed]").forEach((button) => {
  button.addEventListener("click", () => {
    state.feed = Number(button.dataset.feed);
    document.querySelectorAll("[data-feed]").forEach((item) => item.classList.toggle("active", item.dataset.feed === button.dataset.feed));
  });
});
document.querySelectorAll("[data-jog]").forEach((button) => {
  const axis = button.dataset.jog;
  const end = () => {
    button.classList.remove("held");
    stopJogTimer();
  };
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    button.classList.add("held");
    jogOnce(axis);
    stopJogTimer();
    jogTimer = window.setInterval(() => jogOnce(axis), 180);
  });
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
});
els.home_axes.addEventListener("click", async () => {
  if (!state.connected) {
    state.pos = { x: 0, y: 0 };
    state.homed = true;
    paintCal();
    note("Not connected. The dot is at 0, 0.", "");
    els.control_note.textContent = "Connect the engraver to home the laser.";
    return;
  }
  const ok = await confirmDialog("Home", "The head finds its limits and comes back to 0, 0. Keep the bed clear.", "Home");
  if (!ok) return;
  note("Homing.", "busy");
  markBusy();
  if (state.light) state.lightRefresh = true;
  try {
    const result = await send("$H", 60000);
    const refused = result.lines.some((line) => /^error/i.test(line));
    if (!refused) {
      state.homed = true;
      state.pos = { x: 0, y: 0 };
      state.posAt = Date.now();
      paintCal();
    }
    note(refused ? "It wouldn't go home." : "It's home, at 0, 0.", refused ? "bad" : "ok");
  } catch (error) {
    note(error.message, "bad");
  } finally {
    clearBusy();
  }
});
els.go_center.addEventListener("click", async () => {
  const x = BED / 2;
  const y = BED / 2;
  state.pos = { x, y };
  state.posAt = Date.now();
  paintPos();
  if (!state.connected) {
    note("Not connected. The dot moved to the center.", "");
    return;
  }
  note("Moving to the center.", "busy");
  markBusy();
  if (state.light) state.lightRefresh = true;
  try {
    await send(`$J=G90 G21 X${x.toFixed(2)} Y${y.toFixed(2)} F${state.feed}`, 800, { wait: false });
  } catch (error) {
    note(error.message, "bad");
    clearBusy();
  }
});
els.go_origin?.addEventListener("click", async () => {
  state.pos = { x: 0, y: 0 };
  state.posAt = Date.now();
  paintPos();
  if (!state.connected) {
    note("Not connected. The dot moved to 0, 0.", "");
    els.control_note.textContent = "Connect the engraver first.";
    return;
  }
  note("Moving to zero.", "busy");
  markBusy();
  if (state.light) state.lightRefresh = true;
  try {
    await send("G90", 1500);
    const result = await send(`G0 X0 Y0 F${state.feed}`, 8000);
    const refused = result.lines.some((line) => /^error/i.test(line));
    note(refused ? "It wouldn't make that move." : "It's at 0, 0.", refused ? "bad" : "ok");
  } catch (error) {
    note(error.message, "bad");
  } finally {
    clearBusy();
  }
});
els.set_origin?.addEventListener("click", async () => {
  if (!linked()) return;
  try {
    const result = await send("G92 X0 Y0", 1500);
    const refused = result.lines.some((line) => /^error/i.test(line));
    note(refused ? "Couldn't set 0, 0 here." : "This spot is now 0, 0.", refused ? "bad" : "ok");
  } catch (error) {
    note(error.message, "bad");
  }
});
els.aim.addEventListener("click", () => toggleLight());
els.fan?.addEventListener("click", async () => {
  if (!linked()) return;
  const next = !state.fan;
  note(next ? "Turning the fan on." : "Turning the fan off.", "busy");
  try {
    await send(next ? "M7" : "M9", 1500);
    state.fan = next;
    paintFan();
    note(next ? "Fan is on." : "Fan is off.", "ok");
  } catch (error) {
    note(error.message, "bad");
    els.control_note.textContent = error.message;
  }
});
function paintFan() {
  if (!els.fan) return;
  els.fan_label.textContent = state.fan ? "Fan on" : "Fan off";
  els.fan.classList.toggle("on", state.fan);
  els.fan.setAttribute("aria-pressed", state.fan ? "true" : "false");
}
els.pause?.addEventListener("click", async () => {
  if (!linked()) return;
  try {
    await send("!");
    els.pause.classList.add("active");
    els.resume.classList.remove("active");
    els.live_state.textContent = "Paused";
    els.live_state.dataset.kind = "hold";
    note("Paused.", "ok");
  } catch (error) {
    note(error.message, "bad");
  }
});
els.resume?.addEventListener("click", async () => {
  if (!linked()) return;
  try {
    await send("~");
    els.resume.classList.add("active");
    els.pause.classList.remove("active");
    els.live_state.textContent = "Engraving";
    els.live_state.dataset.kind = "run";
    note("Going again.", "ok");
  } catch (error) {
    note(error.message, "bad");
  }
});
els.file_refresh.addEventListener("click", () => loadFiles().catch((error) => { els.file_status.textContent = error.message; }));
els.file_up.addEventListener("click", () => {
  state.folder = state.folder.split("/").slice(0, -1).join("/");
  loadFiles();
});
window.addEventListener("keydown", (event) => {
  if (state.locked) return;
  if (event.key === "z" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    restore();
  }
  if (event.key === "Delete" && selectedObject() && document.activeElement === document.body) {
    snapshot();
    state.objects = state.objects.filter((object) => object.id !== state.selected);
    state.selected = null;
    draw();
  }
  const arrows = { ArrowUp: "y+", ArrowDown: "y-", ArrowLeft: "x-", ArrowRight: "x+" };
  if (state.view === "calibrate" && arrows[event.key] && !event.target.matches("input, textarea, select")) {
    event.preventDefault();
    jogOnce(arrows[event.key]);
  }
});
let polling = false;
async function pollStatus() {
  if (!state.connected || document.hidden || polling) return;
  if (state.link === "usb" && (usb.writing || state.engraving)) return;
  if (state.link === "ble" && (ble.writing || state.engraving)) return;
  if (direct.live && (direct.writing || state.engraving)) return;
  polling = true;
  try {
    const result = state.link === "usb"
      ? await usbCommand("?", 800)
      : state.link === "ble"
        ? await bleCommand("?", 1200)
        : direct.live
          ? await directCommand("?", 1200)
          : await api("/api/command", { body: { line: "?" } });
    const report = (result.lines || []).find((line) => line.startsWith("<"));
    if (!report) return;
    const match = /^<([^|>]+)(?:\|(?:MPos|WPos):(-?[\d.]+),(-?[\d.]+))?/.exec(report);
    if (!match) return;
    const labels = { Idle: "Ready", Jog: "Moving", Run: "Engraving", Hold: "Paused", Home: "Homing", Alarm: "Alarm", Door: "Door open" };
    els.live_state.textContent = labels[match[1]] || match[1];
    els.live_state.dataset.kind = match[1].toLowerCase();
    if (match[2] && !state.following) {
      state.raw = { x: Number(match[2]), y: Number(match[3]) };
      state.pos = { x: clamp(state.raw.x, 0, BED), y: clamp(state.raw.y, 0, BED) };
      state.posAt = Date.now();
      paintPos();
      if (state.engraving) noteBurnPosition(state.raw.x, state.raw.y);
    }
    if (match[1] === "Alarm" && !state.engraving && !state.stopRequested) {
      if (!state.sawAlarm) {
        state.sawAlarm = true;
        send("$X", 1500).catch(() => {});
      }
    } else if (match[1] !== "Alarm") {
      state.sawAlarm = false;
    }
    els.pause?.classList.toggle("active", match[1] === "Hold");
    if (match[1] !== "Hold") els.resume?.classList.remove("active");
    const moving = match[1] === "Run" || match[1] === "Hold" || match[1] === "Jog" || match[1] === "Home";
    if (moving) {
      state.sawMotion = true;
      markBusy();
    } else if (match[1] === "Idle") {
      clearBusy();
      if (state.lightRefresh && state.light && !state.engraving) {
        state.lightRefresh = false;
        send("$32=0\nM3 S1", 800, { wait: false }).catch(() => { state.lightRefresh = true; });
      }
    }
    if (state.locked) drawEngraveBed();
    if (state.engraving && !state.stopRequested && state.sawMotion && match[1] === "Idle") {
      markEngraveDone();
    } else if (state.engraving) {
      paintJob();
    }
  } catch {
    /* The next tick tries again. */
  } finally {
    polling = false;
  }
}
window.setInterval(pollStatus, 1000);
function onViewportChange() {
  if (state.view === "create") resizeCanvas();
  if (state.view === "calibrate") resizeFollow();
  if (state.locked) drawEngraveBed();
}
window.addEventListener("resize", onViewportChange);
window.visualViewport?.addEventListener("resize", onViewportChange);
window.visualViewport?.addEventListener("scroll", onViewportChange);
screen.orientation?.addEventListener("change", onViewportChange);

const MATERIAL_CATS = ["Wood", "Plastic", "Metal", "Paper", "Leather", "Electronics", "Manual"];
const MATERIAL_ICONS = {
  Wood: "i-wood",
  Plastic: "i-plastic",
  Metal: "i-metal",
  Paper: "i-paper",
  Leather: "i-leather",
  Electronics: "i-chip",
  Manual: "i-sliders",
  "Regular Wood": "i-plank",
  "Birch Plywood": "i-plank",
  Plywood: "i-plank",
  "Bamboo Board": "i-wood",
  Basswood: "i-plank",
  MDF: "i-board",
  Hardwood: "i-plank",
  "3D Prints": "i-print",
  "Aluminum Card": "i-card",
  ABS: "i-abs",
  Envelope: "i-envelope",
  Paperboard: "i-board",
  Acrylic: "i-acrylic",
  PCB: "i-pcb",
  "Phone Case": "i-phone",
};

function materialButton(iconId, label) {
  const button = document.createElement("button");
  button.type = "button";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${iconId}`);
  svg.append(use);
  const text = document.createElement("span");
  text.textContent = label;
  button.append(svg, text);
  return button;
}

function renderMaterials() {
  els.mat_tabs.replaceChildren();
  for (const cat of MATERIAL_CATS) {
    const button = materialButton(MATERIAL_ICONS[cat], cat);
    button.classList.toggle("active", cat === state.cat);
    button.addEventListener("click", () => {
      state.cat = cat;
      if (cat === "Manual") {
        state.material = "";
        renderMaterials();
        readJob();
        return;
      }
      const first = materialRows().find((row) => row.cat === cat);
      if (first) applyMaterial(first.name);
      else renderMaterials();
    });
    els.mat_tabs.appendChild(button);
  }
  els.mat_grid.replaceChildren();
  const manual = state.cat === "Manual";
  els.mat_kicker.textContent = state.cat;
  els.manual_sliders.hidden = !manual;
  els.mat_grid.hidden = manual;
  if (manual) return;
  for (const row of materialRows().filter((item) => item.cat === state.cat)) {
    const button = materialButton(MATERIAL_ICONS[row.name] || "i-plank", row.name);
    button.classList.toggle("active", row.name === state.material);
    button.addEventListener("click", () => applyMaterial(row.name));
    els.mat_grid.appendChild(button);
  }
}

function engravePointer() {
  if (Date.now() - state.posAt < 1500) return state.pos;
  if (!state.engraving) return state.pos;
  const box = contentBounds(state.objects);
  if (!box) return state.pos;
  const along = progressPercent() / 100;
  return { x: box.x + box.w / 2, y: box.y + box.h * (1 - along) };
}

function drawJobPreview() {
  const board = els.job_preview;
  if (!board) return;
  const narrow = window.innerWidth < 720;
  const box = board.parentElement.getBoundingClientRect();
  const room = board.closest(".flow")?.clientHeight || window.innerHeight;
  const size = narrow
    ? Math.floor(Math.min(box.width - 16, Math.max(220, room - 370)))
    : 220;
  const ratio = window.devicePixelRatio || 1;
  board.style.width = `${size}px`;
  board.style.height = `${size}px`;
  const pixels = Math.round(size * ratio);
  if (board.width !== pixels) {
    board.width = pixels;
    board.height = pixels;
  }
  const pen = board.getContext("2d");
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  const mainSize = parseFloat(canvas.style.width);
  if (mainSize > 10 && canvas.width > 0) pen.drawImage(canvas, 0, 0, size, size);
  else {
    pen.fillStyle = "#fffdf9";
    pen.fillRect(0, 0, size, size);
  }
}

function drawEngraveBed() {
  const board = els.engrave_bed;
  if (!board || els.engrave_screen.hidden) return;
  const wrap = board.parentElement.getBoundingClientRect();
  const size = Math.floor(Math.min(wrap.width - 24, wrap.height - 24, 520));
  if (size < 80) return;
  const ratio = window.devicePixelRatio || 1;
  board.style.width = `${size}px`;
  board.style.height = `${size}px`;
  const pixels = Math.round(size * ratio);
  if (board.width !== pixels) {
    board.width = pixels;
    board.height = pixels;
  }
  const pen = board.getContext("2d");
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  const mainSize = parseFloat(canvas.style.width);
  if (mainSize > 10 && canvas.width > 0) pen.drawImage(canvas, 0, 0, size, size);
  else {
    pen.fillStyle = "#fffdf9";
    pen.fillRect(0, 0, size, size);
    return;
  }
  const spot = engravePointer();
  const at = px(spot.x, spot.y);
  const scale = size / mainSize;
  pen.beginPath();
  pen.fillStyle = "#ff6a2c";
  pen.arc(at.x * scale, at.y * scale, 8, 0, Math.PI * 2);
  pen.fill();
  pen.lineWidth = 2;
  pen.strokeStyle = "#ffffff";
  pen.stroke();
}

function cornersFromBox(box) {
  return [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
}

function paintPos() {
  const text = `X ${state.pos.x.toFixed(1)}   Y ${state.pos.y.toFixed(1)}`;
  els.cal_pos.textContent = text;
  if (state.connected) els.live_pos.textContent = `${text} mm`;
  if (state.view === "calibrate") drawFollow();
  if (state.locked) drawEngraveBed();
}

function paintCal() {
  const ready = state.corners.every((corner) => corner) && state.bounds && state.bounds.w > 0.1 && state.bounds.h > 0.1;
  els.cal_check.hidden = !ready;
  document.querySelectorAll("[data-capture]").forEach((button) => {
    button.disabled = !state.homed;
    button.title = state.homed ? "Save this spot as the corner." : "Tap Home first.";
  });
  state.corners.forEach((corner, index) => {
    const row = document.querySelector(`[data-corner="${index}"]`);
    row.classList.toggle("set", Boolean(corner));
    const x = row.querySelector("[data-axis='x']");
    const y = row.querySelector("[data-axis='y']");
    if (document.activeElement !== x) x.value = corner ? Number(corner.x).toFixed(2) : "";
    if (document.activeElement !== y) y.value = corner ? Number(corner.y).toFixed(2) : "";
  });
  paintPos();
  paintGate();
  if (els.cal_undo) {
    els.cal_undo.disabled = needsHome() || !cornerUndo;
    els.cal_undo.title = cornerUndo ? "Put the corners back" : "Nothing to undo";
  }
}

function commitCorners() {
  const ready = state.corners.every((corner) => corner && Number.isFinite(corner.x) && Number.isFinite(corner.y));
  localStorage.setItem("thmg-corners", JSON.stringify(state.corners));
  if (!ready) {
    state.bounds = null;
    localStorage.removeItem("thmg-bounds");
  } else {
    const xs = state.corners.map((corner) => corner.x);
    const ys = state.corners.map((corner) => corner.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    state.bounds = { x, y, w: Math.max(0, Math.max(...xs) - x), h: Math.max(0, Math.max(...ys) - y) };
    localStorage.setItem("thmg-bounds", JSON.stringify(state.bounds));
  }
  paintCal();
  draw();
}

let cornerUndo = null;

function cornerSnapshot() {
  return {
    corners: state.corners.map((corner) => (corner ? { x: corner.x, y: corner.y } : null)),
    bounds: state.bounds ? { ...state.bounds } : null,
  };
}

function rememberCorners() {
  cornerUndo = cornerSnapshot();
}

function restoreCornerSnapshot(snap) {
  state.corners = snap.corners.map((corner) => (corner ? { x: corner.x, y: corner.y } : null));
  state.bounds = snap.bounds ? { ...snap.bounds } : null;
  if (state.bounds) localStorage.setItem("thmg-bounds", JSON.stringify(state.bounds));
  else localStorage.removeItem("thmg-bounds");
  localStorage.setItem("thmg-corners", JSON.stringify(state.corners));
  paintCal();
  draw();
}

function setSquare(size) {
  rememberCorners();
  state.corners = [
    { x: 0, y: 0 },
    { x: size, y: 0 },
    { x: size, y: size },
    { x: 0, y: size },
  ];
  commitCorners();
}

function captureCorner(index) {
  if (!state.homed) {
    note("Home it first.", "bad");
    return;
  }
  rememberCorners();
  state.corners[index] = { x: Number(state.pos.x.toFixed(2)), y: Number(state.pos.y.toFixed(2)) };
  commitCorners();
}

function editCorner(index) {
  rememberCorners();
  const row = document.querySelector(`[data-corner="${index}"]`);
  const x = Number(row.querySelector("[data-axis='x']").value);
  const y = Number(row.querySelector("[data-axis='y']").value);
  state.corners[index] = Number.isFinite(x) && Number.isFinite(y)
    ? { x: clamp(x, 0, BED), y: clamp(y, 0, BED) }
    : null;
  commitCorners();
}

function fitSelection() {
  const object = selectedObject();
  if (!object || !state.bounds) return;
  const old = objectBounds(object);
  const box = state.bounds;
  const scale = Math.min(box.w / Math.max(old.w, 0.01), box.h / Math.max(old.h, 0.01));
  snapshot();
  placeOriginal(structuredClone(object), {
    x: box.x + (box.w - old.w * scale) / 2,
    y: box.y + (box.h - old.h * scale) / 2,
    w: old.w * scale,
    h: old.h * scale,
  });
  draw();
}

function paintLight() {
  els.aim.classList.toggle("on", state.light);
  els.aim.setAttribute("aria-pressed", state.light ? "true" : "false");
  els.aim_state.textContent = state.light ? "On" : "Off";
}

async function toggleLight() {
  if (!linked()) return;
  if (state.light) {
    try {
      await send("M5", 1500);
      state.light = false;
      paintLight();
      note("Light is off.", "ok");
    } catch (error) {
      note(error.message, "bad");
      els.control_note.textContent = error.message;
    }
    return;
  }
  const ok = await confirmDialog("Light", "The pointer stays on until you turn it off. Wear eye protection.", "Turn on");
  if (!ok) return;
  try {
    await send("$32=0\nM3 S1", 2000);
    state.light = true;
    paintLight();
    note("Light is on.", "ok");
  } catch (error) {
    note(error.message, "bad");
    els.control_note.textContent = error.message;
  }
}

let followCss = 640;
function resizeFollow() {
  const stage = els.follow.parentElement.getBoundingClientRect();
  const size = Math.floor(Math.min(stage.width - 40, stage.height - 40, 760));
  if (size < 80) return;
  const ratio = window.devicePixelRatio || 1;
  followCss = size;
  els.follow.style.width = `${size}px`;
  els.follow.style.height = `${size}px`;
  els.follow.width = Math.round(size * ratio);
  els.follow.height = Math.round(size * ratio);
  els.follow.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
  drawFollow();
}

function followPx(mmX, mmY, size) {
  const plot = size - RULER * 2;
  return {
    x: RULER + (mmX / BED) * plot,
    y: RULER + ((BED - mmY) / BED) * plot,
  };
}

function drawFollow() {
  const board = els.follow;
  const pen = board.getContext("2d");
  const size = followCss;
  const plot = size - RULER * 2;
  pen.clearRect(0, 0, size, size);
  pen.fillStyle = "#f6f1ea";
  pen.fillRect(0, 0, size, size);
  pen.fillStyle = "#fffdf9";
  pen.fillRect(RULER, RULER, plot, plot);
  pen.strokeStyle = "#ffffff";
  pen.lineWidth = 2;
  pen.strokeRect(RULER, RULER, plot, plot);
  drawGrid(pen, size, (mmX, mmY) => followPx(mmX, mmY, size), 12);
  if (state.bounds && !boundsAreBed(state.bounds)) {
    const box = state.bounds;
    const a = followPx(box.x, box.y + box.h, size);
    const b = followPx(box.x + box.w, box.y, size);
    pen.fillStyle = "rgba(47, 111, 214, 0.12)";
    pen.strokeStyle = "rgba(47, 111, 214, 0.95)";
    pen.setLineDash([6, 4]);
    pen.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    pen.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    pen.setLineDash([]);
  }
  state.corners.forEach((corner, index) => {
    if (!corner) return;
    const at = followPx(corner.x, corner.y, size);
    pen.fillStyle = "#2f6fd6";
    pen.beginPath();
    pen.arc(at.x, at.y, 4, 0, Math.PI * 2);
    pen.fill();
    pen.fillStyle = "#1d1914";
    pen.font = "12px Roboto, sans-serif";
    pen.textAlign = "left";
    pen.fillText(String(index + 1), at.x + 6, at.y - 6);
  });
  if (state.ghost) {
    const ghost = followPx(state.ghost.x, state.ghost.y, size);
    pen.beginPath();
    pen.arc(ghost.x, ghost.y, 7, 0, Math.PI * 2);
    pen.lineWidth = 1.5;
    pen.strokeStyle = "rgba(255, 106, 44, 0.9)";
    pen.stroke();
  }
  const head = followPx(state.pos.x, state.pos.y, size);
  pen.fillStyle = "#ff6a2c";
  pen.beginPath();
  pen.arc(head.x, head.y, 7, 0, Math.PI * 2);
  pen.fill();
  if (state.loupe) drawLoupe(pen, size, head);
}

function drawLoupe(pen, size, head) {
  const radius = 42;
  const cx = clamp(head.x - 64, radius + 6, size - radius - 6);
  const cy = clamp(head.y - 64, radius + 6, size - radius - 6);
  pen.save();
  pen.beginPath();
  pen.arc(cx, cy, radius, 0, Math.PI * 2);
  pen.clip();
  pen.fillStyle = "#fffdf9";
  pen.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  pen.translate(cx, cy);
  pen.scale(3, 3);
  pen.translate(-head.x, -head.y);
  pen.strokeStyle = "#eadfce";
  pen.lineWidth = 1;
  const plot = size - RULER * 2;
  for (let mm = 0; mm <= BED; mm += 1) {
    const at = RULER + (mm / BED) * plot;
    pen.beginPath();
    pen.moveTo(at, RULER);
    pen.lineTo(at, RULER + plot);
    pen.moveTo(RULER, at);
    pen.lineTo(RULER + plot, at);
    pen.stroke();
  }
  pen.restore();
  pen.beginPath();
  pen.arc(cx, cy, radius, 0, Math.PI * 2);
  pen.lineWidth = 2;
  pen.strokeStyle = "#ff6a2c";
  pen.stroke();
  pen.beginPath();
  pen.moveTo(cx - 8, cy);
  pen.lineTo(cx + 8, cy);
  pen.moveTo(cx, cy - 8);
  pen.lineTo(cx, cy + 8);
  pen.stroke();
  pen.fillStyle = "#1d1914";
  pen.font = "12px Roboto, sans-serif";
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(`${state.pos.x.toFixed(0)}, ${state.pos.y.toFixed(0)}`, cx, cy + 24);
}

function snapMm(value) {
  if (value <= 0.8) return 0;
  if (value >= BED - 0.8) return BED;
  return clamp(Math.round(value), 0, BED);
}

function bedFromPointer(event) {
  const rect = els.follow.getBoundingClientRect();
  const scale = rect.width / followCss || 1;
  const plot = followCss - RULER * 2;
  const x = (((event.clientX - rect.left) / scale) - RULER) / plot * BED;
  const y = BED - ((((event.clientY - rect.top) / scale) - RULER) / plot) * BED;
  return { x: snapMm(clamp(x, 0, BED)), y: snapMm(clamp(y, 0, BED)) };
}

let followTimer = 0;
let loupeTimer = 0;
function followAt(event) {
  if (needsHome()) return;
  const point = bedFromPointer(event);
  state.ghost = null;
  state.raw = { x: point.x, y: point.y };
  state.pos = { x: point.x, y: point.y };
  state.posAt = Date.now();
  paintPos();
  if (!state.connected) return;
  if (state.light) state.lightRefresh = true;
  if (followTimer) return;
  followTimer = window.setTimeout(() => {
    followTimer = 0;
    markBusy();
    send(`$J=G90 G21 X${state.pos.x.toFixed(2)} Y${state.pos.y.toFixed(2)} F${state.feed}`, 800, { wait: false }).catch((error) => note(error.message, "bad"));
  }, 150);
}

function openLibrary() {
  els.library_panel.hidden = false;
  if (els.library_grid.childElementCount) return;
  for (const [label, file] of ART) {
    const button = document.createElement("button");
    button.type = "button";
    const image = document.createElement("img");
    image.alt = "";
    image.src = `library/${file}.png`;
    const caption = document.createElement("span");
    caption.textContent = label;
    button.append(image, caption);
    button.addEventListener("click", () => {
      const art = new Image();
      art.onload = () => {
        const framed = document.createElement("canvas");
        framed.width = art.width;
        framed.height = art.height;
        const ink = framed.getContext("2d");
        ink.fillStyle = "#ffffff";
        ink.fillRect(0, 0, framed.width, framed.height);
        ink.drawImage(art, 0, 0);
        const aspect = framed.width / Math.max(framed.height, 1);
        const w = 24;
        addObject({ type: "image", x: 15, y: 15, w, h: Math.min(w / aspect, 30) });
        state.images.set(state.selected, framed);
        els.library_panel.hidden = true;
        showView("create");
        draw();
      };
      art.src = `library/${file}.png`;
    });
    els.library_grid.appendChild(button);
  }
}

els.shape_tool.addEventListener("click", (event) => {
  event.stopPropagation();
  const opening = els.shape_menu.hidden;
  els.shape_menu.hidden = !opening;
  if (!opening) return;
  const rect = els.shape_tool.getBoundingClientRect();
  els.shape_menu.style.left = `${Math.min(rect.right + 8, window.innerWidth - 140)}px`;
  els.shape_menu.style.top = `${rect.top}px`;
});
document.addEventListener("pointerdown", (event) => {
  if (els.shape_menu.hidden) return;
  if (els.shape_menu.contains(event.target) || els.shape_tool.contains(event.target)) return;
  els.shape_menu.hidden = true;
});
els.library.addEventListener("click", openLibrary);
els.library_close.addEventListener("click", () => { els.library_panel.hidden = true; });
els.pen_width.addEventListener("input", () => {
  state.penSize = Number(els.pen_width.value);
  const object = selectedObject();
  if (object?.type === "pen") object.size = state.penSize;
  syncReads();
  draw();
});
els.font.addEventListener("change", () => {
  const object = selectedObject();
  if (object?.type !== "text") return;
  object.font = els.font.value;
  draw();
});
function toggleTextStyle(key, button) {
  const object = selectedObject();
  if (object?.type !== "text") return;
  object[key] = !object[key];
  button.setAttribute("aria-pressed", object[key] ? "true" : "false");
  draw();
}
els.bold.addEventListener("click", () => toggleTextStyle("bold", els.bold));
els.italic.addEventListener("click", () => toggleTextStyle("italic", els.italic));
els.fit_bounds.addEventListener("click", fitSelection);
document.querySelectorAll("[data-capture]").forEach((button) => {
  button.addEventListener("click", () => captureCorner(Number(button.dataset.capture)));
});
document.querySelectorAll("[data-corner] input").forEach((input) => {
  input.addEventListener("change", () => editCorner(Number(input.closest("[data-corner]").dataset.corner)));
});
els.cal_undo.addEventListener("click", () => {
  if (!cornerUndo) return;
  const back = cornerUndo;
  cornerUndo = null;
  restoreCornerSnapshot(back);
});
els.cal_clear.addEventListener("click", () => {
  rememberCorners();
  state.bounds = null;
  state.corners = [null, null, null, null];
  localStorage.removeItem("thmg-bounds");
  localStorage.removeItem("thmg-corners");
  paintCal();
  draw();
});
document.querySelectorAll("[data-square]").forEach((button) => {
  button.addEventListener("click", () => setSquare(Number(button.dataset.square)));
});
els.follow.addEventListener("pointerdown", (event) => {
  try { els.follow.setPointerCapture(event.pointerId); } catch { /* The drag still tracks the pointer. */ }
  state.following = true;
  if (event.pointerType === "touch") {
    window.clearTimeout(loupeTimer);
    loupeTimer = window.setTimeout(() => {
      state.loupe = true;
      drawFollow();
    }, 320);
  }
  followAt(event);
});
els.follow.addEventListener("pointermove", (event) => {
  if (els.follow.hasPointerCapture(event.pointerId)) {
    followAt(event);
    return;
  }
  if (needsHome()) return;
  state.ghost = bedFromPointer(event);
  drawFollow();
});
function endFollow(event) {
  window.clearTimeout(loupeTimer);
  state.following = false;
  state.loupe = false;
  state.ghost = null;
  if (event?.pointerId != null) {
    try { els.follow.releasePointerCapture(event.pointerId); } catch { /* Already released. */ }
  }
  drawFollow();
}
els.follow.addEventListener("pointerup", endFollow);
els.follow.addEventListener("pointercancel", endFollow);
els.follow.addEventListener("pointerleave", (event) => {
  if (state.following) return;
  state.ghost = null;
  drawFollow();
});

loadSettings();
paintCal();
showStep("create");
showView("home");
refreshState().catch(() => setPill("Not connected", ""));
paintBleHint();
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
document.fonts?.ready?.then(() => {
  if (state.view === "create") draw();
  if (state.view === "calibrate") drawFollow();
});
