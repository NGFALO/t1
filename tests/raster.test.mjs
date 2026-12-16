import assert from "node:assert/strict";
import { burnSpan, frameGcode, outlineGcode, rasterGcode } from "../public/gcode.js";

const size = 40;
const pixels = new Uint8ClampedArray(size * size * 4);
for (let row = 8; row < 32; row++) {
  for (let col = 8; col < 32; col++) {
    const index = (row * size + col) * 4;
    pixels[index + 3] = 255;
  }
}

const box = { x: 10, y: 12, w: 20, h: 20 };
const gcode = rasterGcode(pixels, size, size, box, {
  speed: 800,
  powerS: 200,
  threshold: 128,
  brightness: 0,
  contrast: 0,
  cool: false,
});
const span = burnSpan(gcode);
assert.ok(Math.abs(span.width - 12) < 0.75, `width ${span.width}`);
assert.ok(Math.abs(span.height - 12) < 0.75, `height ${span.height}`);
assert.ok(Math.abs(span.width - span.height) < 0.55, `aspect ${span.width} x ${span.height}`);

const frame = frameGcode(box, 1500, 8);
assert.match(frame, /G1 X30\.00 Y12\.00/);
assert.match(frame, /G1 X10\.00 Y32\.00/);
assert.match(frame, /M3 S8/);
assert.doesNotMatch(gcode, /1\.6/);

const circle = outlineGcode([{ type: "ellipse", x: 5, y: 5, w: 4, h: 4 }], 1500, 8);
const circleSpan = burnSpan(circle.replace(/G1 /g, "G1 S8 ").replace("M3 S8\n", ""));
assert.ok(circleSpan.width < 4.2 && circleSpan.width > 3.5, `circle width ${circleSpan.width}`);
assert.ok(Math.abs(circleSpan.width - circleSpan.height) < 0.2, `circle aspect ${circleSpan.width} x ${circleSpan.height}`);
assert.doesNotMatch(circle, /X0\.00 Y0\.00/);

console.log("raster span", span);
