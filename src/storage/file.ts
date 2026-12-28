import { readFile } from "node:fs/promises";
import type { Storage } from "../types.js";

export class FileStorage implements Storage {
  private readonly manifestPath: string;
  private map: Map<string, string> | null = null;
  private loadPromise: Promise<void> | null = null;

  constructor(manifestPath: string) {
    this.manifestPath = manifestPath;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.map) {
      return;
    }
    if (this.loadPromise) {
      await this.loadPromise;
      return;
    }
    this.loadPromise = this.load();
    try {
      await this.loadPromise;
    } finally {
      this.loadPromise = null;
    }
  }

  private async load(): Promise<void> {
    const raw = await readFile(this.manifestPath, "utf-8");
    const manifest = JSON.parse(raw) as { operations?: unknown } | null;
    if (!Array.isArray(manifest?.operations)) {
      throw new TypeError(
        "Operation manifest must contain an operations array"
      );
    }

    const map = new Map<string, string>();
    for (const entry of manifest.operations) {
      const op = entry as { hash?: unknown; document?: unknown } | null;
      if (typeof op?.hash !== "string" || typeof op.document !== "string") {
        throw new TypeError("Manifest operations require a hash and document");
      }
      map.set(op.hash, op.document);
    }
    this.map = map;
  }

  async get(hash: string): Promise<string | null> {
    await this.ensureLoaded();
    return this.requireMap().get(hash) ?? null;
  }

  async set(hash: string, document: string): Promise<void> {
    await this.ensureLoaded();
    this.requireMap().set(hash, document);
  }

  async has(hash: string): Promise<boolean> {
    await this.ensureLoaded();
    return this.requireMap().has(hash);
  }

  private requireMap(): Map<string, string> {
    if (!this.map) {
      throw new Error("Operation manifest failed to load");
    }
    return this.map;
  }
}
