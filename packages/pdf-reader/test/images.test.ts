import assert from "node:assert/strict";
import { test } from "node:test";
import { PhotonImage } from "@silvia-odwyer/photon-node";
import { processImage } from "../src/image-processing/index.ts";

function png(width: number, height: number) {
  const image = new PhotonImage(
    new Uint8Array(width * height * 4).fill(180),
    width,
    height
  );
  try {
    return image.get_bytes();
  } finally {
    image.free();
  }
}
function dimensions(data: string) {
  const image = PhotonImage.new_from_byteslice(Buffer.from(data, "base64"));
  try {
    return [image.get_width(), image.get_height()];
  } finally {
    image.free();
  }
}
test("real Photon worker keeps canonical small PNG bytes unchanged, no hints", async () => {
  const bytes = png(32, 16);
  const result = await processImage(bytes, "image/png");
  assert.ok(result.ok);
  assert.equal(result.mimeType, "image/png");
  assert.equal(result.data, Buffer.from(bytes).toString("base64"));
  assert.deepEqual(result.hints, []);
});
test("real resize obeys default dimensions and selected model dimensions + encoded-byte cap", async () => {
  const large = await processImage(png(2200, 1100), "image/png");
  assert.ok(large.ok);
  assert.deepEqual(dimensions(large.data), [2000, 1000]);
  const capped = await processImage(png(800, 400), "image/png", {
    resizeOptions: { maxBytes: 1000, maxHeight: 80, maxWidth: 120 },
  });
  assert.ok(capped.ok);
  const [w, h] = dimensions(capped.data);
  assert.ok(w! <= 120 && h! <= 80);
  assert.ok(Buffer.byteLength(capped.data, "utf8") < 1000);
  assert.match(capped.hints.join(" "), /original 800x400/);
});
test("undefined catalog resize overrides retain defaults", async () => {
  const result = await processImage(png(2200, 1100), "image/png", {
    resizeOptions: {
      jpegQuality: undefined,
      maxBytes: undefined,
      maxHeight: undefined,
      maxWidth: undefined,
    },
  });
  assert.ok(result.ok);
  assert.deepEqual(dimensions(result.data), [2000, 1000]);
});

test("impossible encoded-byte bound and invalid PNG yield explicit omission notes", async () => {
  for (const bytes of [png(10, 10), new Uint8Array([0, 1, 2])]) {
    const result = await processImage(bytes, "image/png", {
      resizeOptions: { maxBytes: 1 },
    });
    assert.ok(!result.ok);
    assert.match(result.message, /Image omitted: could not be resized/);
  }
});
