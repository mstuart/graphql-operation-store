import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { FileStorage } from "../src/storage/file.ts";

for (const initial of ["missing", "invalid JSON"]) {
  it(`retries loading a manifest after ${initial}`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "file-storage-"));
    const path = join(dir, "manifest.json");
    const storage = new FileStorage(path);
    try {
      if (initial === "invalid JSON") {
        await writeFile(path, "{");
      }
      await assert.rejects(storage.get("known"));
      await writeFile(
        path,
        JSON.stringify({
          operations: [{ document: "query { hello }", hash: "known" }],
          version: 1,
        })
      );
      assert.deepEqual(
        await Promise.all([storage.get("known"), storage.has("known")]),
        ["query { hello }", true]
      );
      await rm(path);
      assert.equal(await storage.get("known"), "query { hello }");
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
}

it("never exposes partial manifest state after an invalid operation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "file-storage-"));
  const path = join(dir, "manifest.json");
  const storage = new FileStorage(path);
  try {
    await writeFile(
      path,
      JSON.stringify({
        operations: [{ document: "query { partial }", hash: "partial" }, null],
        version: 1,
      })
    );
    await assert.rejects(storage.get("partial"), {
      message: "Manifest operations require a hash and document",
      name: "TypeError",
    });
    await writeFile(
      path,
      JSON.stringify({
        operations: [{ document: "query { complete }", hash: "complete" }],
        version: 1,
      })
    );
    assert.deepEqual(
      await Promise.all([storage.get("complete"), storage.has("partial")]),
      ["query { complete }", false]
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

it("rejects conflicting duplicates and accepts identical repeats on retry", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "file-storage-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const path = join(dir, "manifest.json");
  const storage = new FileStorage(path);
  const original = { document: "query { first }", hash: "known" };
  await writeFile(
    path,
    JSON.stringify({
      operations: [original, { ...original, document: "query { second }" }],
      version: 1,
    })
  );
  await assert.rejects(storage.get("known"), {
    message: "Conflicting documents for manifest operation known",
  });

  await writeFile(
    path,
    JSON.stringify({ operations: [original, original], version: 1 })
  );
  assert.equal(await storage.get("known"), original.document);
});
