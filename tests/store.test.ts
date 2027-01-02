import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { MemoryStorage } from "../src/storage/memory.ts";
import { createOperationStore, OperationStore } from "../src/store.ts";
import type { OperationManifest } from "../src/types.ts";

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

describe("MemoryStorage", () => {
  it("get returns null for unknown key", async () => {
    const storage = new MemoryStorage();
    assert.equal(await storage.get("unknown"), null);
  });

  it("set and get round-trips", async () => {
    const storage = new MemoryStorage();
    await storage.set("abc", "query { hello }");
    assert.equal(await storage.get("abc"), "query { hello }");
  });

  it("has returns false for unknown key", async () => {
    const storage = new MemoryStorage();
    assert.equal(await storage.has("missing"), false);
  });

  it("has returns true after set", async () => {
    const storage = new MemoryStorage();
    await storage.set("key1", "doc");
    assert.equal(await storage.has("key1"), true);
  });
});

describe("OperationStore", () => {
  it("resolves a known hash", async () => {
    const storage = new MemoryStorage();
    const doc = "query { users { id name } }";
    const hash = sha256(doc);
    await storage.set(hash, doc);

    const store = createOperationStore({ mode: "strict", storage });
    const result = await store.resolve(hash);
    assert.equal(result, doc);
  });

  it("returns null for unknown hash in strict mode", async () => {
    const storage = new MemoryStorage();
    const store = createOperationStore({ mode: "strict", storage });
    const result = await store.resolve("nonexistent-hash");
    assert.equal(result, null);
  });

  it("rejects a known hash paired with a different query in strict mode", async () => {
    const storage = new MemoryStorage();
    const storedQuery = "query { users { id } }";
    const hash = sha256(storedQuery);
    await storage.set(hash, storedQuery);

    const store = createOperationStore({ mode: "strict", storage });
    const result = await store.resolvePersisted(
      hash,
      "query { products { id } }"
    );
    assert.equal(result, null);
  });

  it("rejects a known hash paired with a different query in allow-unknown mode", async () => {
    const storage = new MemoryStorage();
    const storedQuery = "query { users { id } }";
    const hash = sha256(storedQuery);
    await storage.set(hash, storedQuery);

    const store = createOperationStore({ mode: "allow-unknown", storage });
    const result = await store.resolvePersisted(
      hash,
      "query { products { id } }"
    );
    assert.equal(result, null);
  });

  it("rejects a non-string query even when its hash is known", async () => {
    const storage = new MemoryStorage();
    const storedQuery = "query { users { id } }";
    const hash = sha256(storedQuery);
    await storage.set(hash, storedQuery);

    const store = createOperationStore({ mode: "strict", storage });
    let result: string | null | undefined;
    await assert.doesNotReject(async () => {
      result = await Reflect.apply(store.resolvePersisted, store, [
        hash,
        { operationName: "Users" },
      ]);
    });
    assert.equal(result, null);
  });

  it("rejects a non-string persisted hash before storage lookup", async () => {
    class StringAssumingStorage extends MemoryStorage {
      override get(hash: string): Promise<string | null> {
        hash.toLowerCase();
        return super.get(hash);
      }
    }

    const store = createOperationStore({
      mode: "strict",
      storage: new StringAssumingStorage(),
    });
    const result = await Reflect.apply(store.resolvePersisted, store, [
      { digest: "invalid" },
    ]);

    assert.equal(result, null);
  });

  it("allows unknown query in allow-unknown mode", async () => {
    const storage = new MemoryStorage();
    const store = createOperationStore({ mode: "allow-unknown", storage });

    const query = "query { products { id title } }";
    const result = await store.resolve(query);
    assert.equal(result, query);

    // Should now be stored by its hash
    const hash = sha256(query);
    const stored = await storage.get(hash);
    assert.equal(stored, query);
  });

  it("loadManifest populates storage", async () => {
    const storage = new MemoryStorage();
    const store = createOperationStore({ mode: "strict", storage });

    const doc1 = "query GetUser { user { id } }";
    const doc2 = "mutation CreateUser { createUser { id } }";
    const manifest: OperationManifest = {
      operations: [
        { document: doc1, hash: sha256(doc1), name: "GetUser" },
        { document: doc2, hash: sha256(doc2), name: "CreateUser" },
      ],
      version: 1,
    };

    await store.loadManifest(manifest);

    assert.equal(await store.resolve(sha256(doc1)), doc1);
    assert.equal(await store.resolve(sha256(doc2)), doc2);
  });

  it("createOperationStore returns an OperationStore instance", () => {
    const storage = new MemoryStorage();
    const store = createOperationStore({ mode: "strict", storage });
    assert.ok(store instanceof OperationStore);
  });

  it("rejects conflicting operation IDs without modifying storage", async () => {
    const storage = new MemoryStorage();
    const store = createOperationStore({ mode: "strict", storage });
    await storage.set("known", "query { previous }");

    await assert.rejects(
      store.loadManifest({
        operations: [
          { document: "query { newOperation }", hash: "new" },
          { document: "query { first }", hash: "known" },
          { document: "query { second }", hash: "known" },
        ],
        version: 1,
      }),
      { message: "Conflicting documents for manifest operation known" }
    );

    assert.equal(await store.resolve("known"), "query { previous }");
    assert.equal(await store.resolve("new"), null);
  });
});
