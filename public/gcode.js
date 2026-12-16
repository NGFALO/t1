const BED = 55;

export const MACHINE = {
  t1: { id: "t1", name: "T1", watts: 0.5 },
  t1pro: { id: "t1pro", name: "T1 Pro", watts: 1.6 },
};

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function formatMm(value) {
  return (Math.round(value * 100) / 100).toFixed(2);
}

function header(speed, cool) {
  const lines = ["G21", "G90", "M5", "$32=1", "M4 S0"];
  if (cool) lines.push("M7");
  lines.push(`G0 X0 Y0 F${Math.round(speed)} S0`);
  return lines;
}

function footer(speed, cool) {
  const lines = ["M5"];
  if (cool) lines.push("M9");
  lines.push(`G0 X0 Y0 F${Math.round(speed)} S0`);
  return lines;
}

export function frameGcode(box, speed, frameS) {
  const x1 = formatMm(box.x);
  const y1 = formatMm(box.y);
  const x2 = formatMm(box.x + box.w);
  const y2 = formatMm(box.y + box.h);
  const feed = Math.round(speed);
  const power = clamp(Math.round(frameS), 0, 50);
  const lines = [
    "G21",
    "G90",
    "M5",
    "$32=1",
    `G0 X${x1} Y${y1} F${feed} S0`,
  ];
  if (power > 0) {
    lines.push(`M3 S${power}`);
    lines.push(`G1 X${x2} Y${y1} F${feed}`);
    lines.push(`G1 X${x2} Y${y2}`);
    lines.push(`G1 X${x1} Y${y2}`);
    lines.push(`G1 X${x1} Y${y1}`);
    lines.push("M5");
  } else {
    lines.push(`G1 X${x2} Y${y1} F${feed} S0`);
    lines.push(`G1 X${x2} Y${y2} S0`);
    lines.push(`G1 X${x1} Y${y2} S0`);
    lines.push(`G1 X${x1} Y${y1} S0`);
  }
  lines.push(`G0 X0 Y0 F${feed} S0`);
  return lines.join("\n") + "\n";
}

export function adjustLuma(luma, brightness, contrast) {
  let value = luma + brightness * 2.55;
  const gain = 1 + contrast / 100;
  value = (value - 128) * gain + 128;
  return clamp(value, 0, 255);
}

export function rasterGcode(pixels, width, height, box, options) {
  const speed = Math.round(options.speed);
  const power = clamp(Math.round(options.powerS), 0, 1000);
  const threshold = clamp(options.threshold, 0, 255);
  const stepX = box.w / width;
  const stepY = box.h / height;
  const lines = header(speed, options.cool);
  const passes = clamp(Math.round(options.passes || 1), 1, 8);
  let travelRight = true;

  for (let pass = 0; pass < passes; pass++) {
  for (let row = 0; row < height; row++) {
    const runs = [];
    let start = -1;
    for (let col = 0; col <= width; col++) {
      let dark = false;
      if (col < width) {
        const index = (row * width + col) * 4;
        const alpha = pixels[index + 3] / 255;
        const luma =
          pixels[index] * 0.299 +
          pixels[index + 1] * 0.587 +
          pixels[index + 2] * 0.114;
        const mixed = luma * alpha + 255 * (1 - alpha);
        dark = adjustLuma(mixed, options.brightness, options.contrast) < threshold;
      }
      if (dark && start < 0) start = col;
      if (!dark && start >= 0) {
        runs.push([start, col]);
        start = -1;
      }
    }
    if (!runs.length) continue;

    const y = box.y + box.h - (row + 0.5) * stepY;
    const ordered = travelRight ? runs : [...runs].reverse();
    const entry = travelRight ? ordered[0][0] : ordered[0][1];
    lines.push(
      `G1 X${formatMm(box.x + entry * stepX)} Y${formatMm(y)} F${speed} S0`,
    );
    for (const run of ordered) {
      const from = travelRight ? run[0] : run[1];
      const to = travelRight ? run[1] : run[0];
      lines.push(
        `G1 X${formatMm(box.x + from * stepX)} Y${formatMm(y)} F${speed} S0`,
      );
      lines.push(
        `G1 X${formatMm(box.x + to * stepX)} Y${formatMm(y)} F${speed} S${power}`,
      );
    }
    const exit = travelRight ? ordered[ordered.length - 1][1] : ordered[ordered.length - 1][0];
    lines.push(
      `G1 X${formatMm(box.x + exit * stepX)} Y${formatMm(y)} F${speed} S0`,
    );
    travelRight = !travelRight;
  }
  }

  lines.push(...footer(speed, options.cool));
  return lines.join("\n") + "\n";
}

export function burnSpan(gcode) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const line of gcode.split("\n")) {
    const power = /S(\d+)/.exec(line);
    if (!power || Number(power[1]) <= 0 || !line.startsWith("G1")) continue;
    const x = Number(/X(-?\d+(?:\.\d+)?)/.exec(line)?.[1]);
    const y = Number(/Y(-?\d+(?:\.\d+)?)/.exec(line)?.[1]);
    if (Number.isFinite(x)) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    if (Number.isFinite(y)) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  return {
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function contentBounds(objects) {
  if (!objects.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const object of objects) {
    const bounds = objectBounds(object);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.w);
    maxY = Math.max(maxY, bounds.y + bounds.h);
  }
  const box = {
    x: clamp(minX, 0, BED),
    y: clamp(minY, 0, BED),
    w: clamp(maxX, 0, BED) - clamp(minX, 0, BED),
    h: clamp(maxY, 0, BED) - clamp(minY, 0, BED),
  };
  if (box.w < 0.1 || box.h < 0.1) return null;
  return box;
}

export function outlineGcode(objects, speed, frameS) {
  const feed = Math.round(speed);
  const power = clamp(Math.round(frameS), 0, 50);
  const lines = ["G21", "G90", "M5", "$32=1"];
  let laserOn = false;
  const off = () => {
    if (!laserOn) return;
    lines.push("M5");
    laserOn = false;
  };
  for (const object of objects) {
    const path = outlinePoints(object);
    if (path.length < 2) continue;
    off();
    lines.push(`G0 X${formatMm(path[0].x)} Y${formatMm(path[0].y)} F${feed} S0`);
    if (power > 0) {
      lines.push(`M3 S${power}`);
      laserOn = true;
    }
    for (const point of path.slice(1)) lines.push(`G1 X${formatMm(point.x)} Y${formatMm(point.y)} F${feed}`);
    const closed = object.type !== "pen" && object.type !== "line";
    if (closed) lines.push(`G1 X${formatMm(path[0].x)} Y${formatMm(path[0].y)} F${feed}`);
  }
  off();
  return lines.join("\n") + "\n";
}

export function outlinePoints(object) {
  if (object.type === "pen" && object.points?.length) return object.points;
  if (object.type === "line") return [{ x: object.x, y: object.y }, { x: object.x2, y: object.y2 }];
  if (object.type === "ellipse") {
    const cx = object.x + object.w / 2;
    const cy = object.y + object.h / 2;
    const rx = object.w / 2;
    const ry = object.h / 2;
    const points = [];
    for (let step = 0; step < 36; step++) {
      const turn = (step / 36) * Math.PI * 2;
      points.push({ x: cx + Math.cos(turn) * rx, y: cy + Math.sin(turn) * ry });
    }
    return points;
  }
  const bounds = objectBounds(object);
  return [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.w, y: bounds.y },
    { x: bounds.x + bounds.w, y: bounds.y + bounds.h },
    { x: bounds.x, y: bounds.y + bounds.h },
  ];
}

export function objectBounds(object) {
  if (object.type === "pen" && object.points?.length) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of object.points) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    return { x: minX, y: minY, w: Math.max(0.2, maxX - minX), h: Math.max(0.2, maxY - minY) };
  }
  if (object.type === "line") {
    return {
      x: Math.min(object.x, object.x2),
      y: Math.min(object.y, object.y2),
      w: Math.abs(object.x2 - object.x),
      h: Math.abs(object.y2 - object.y),
    };
  }
  return { x: object.x, y: object.y, w: object.w, h: object.h };
}

export { BED };
