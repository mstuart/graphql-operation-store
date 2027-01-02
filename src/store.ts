import { createHash } from "node:crypto";
import { collectManifestOperations } from "./manifest.ts";
import type { OperationManifest, Storage } from "./types.js";

export interface StoreOptions {
  mode: "strict" | "allow-unknown";
  storage: Storage;
}

export class OperationStore {
  private readonly storage: Storage;
  private readonly mode: StoreOptions["mode"];

  constructor(opts: StoreOptions) {
    this.storage = opts.storage;
    this.mode = opts.mode;
  }

  async loadManifest(manifest: OperationManifest): Promise<void> {
    const operations = collectManifestOperations(manifest.operations);
    await Promise.all(
      Array.from(operations, ([hash, document]) =>
        this.storage.set(hash, document)
      )
    );
  }

  async resolve(hashOrQuery: string): Promise<string | null> {
    // First, try to look up as a hash
    const doc = await this.storage.get(hashOrQuery);
    if (doc) {
      return doc;
    }

    // Not found as a hash — check if it looks like a full query
    if (this.mode === "allow-unknown") {
      // In allow-unknown mode, accept the raw query and register it
      const hash = sha256(hashOrQuery);
      await this.storage.set(hash, hashOrQuery);
      return hashOrQuery;
    }

    // strict mode: unknown hash → null
    return null;
  }

  async resolvePersisted(hash: string, query?: string): Promise<string | null> {
    if (typeof hash !== "string") {
      return null;
    }

    if (query !== undefined && typeof query !== "string") {
      return null;
    }

    if (query !== undefined && sha256(query) !== hash) {
      return null;
    }

    const stored = await this.storage.get(hash);
    if (stored) {
      return stored;
    }

    if (this.mode !== "allow-unknown" || query === undefined) {
      return null;
    }

    await this.storage.set(hash, query);
    return query;
  }
}

export function createOperationStore(opts: StoreOptions): OperationStore {
  return new OperationStore(opts);
}

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}
