import { createHash } from "node:crypto";
import { glob, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { GraphQLError, Kind, parse } from "graphql";
import type { OperationManifest, OperationRecord } from "./types.js";

const GQL_TAG_PATTERN = /(?<![$\p{ID_Continue}\u200c\u200d])gql\s*`([^`]+)`/gu;

async function globFiles(patterns: string[]): Promise<string[]> {
  const files = new Set<string>();
  for await (const entry of glob(patterns, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      files.add(resolve(entry.parentPath, entry.name));
    }
  }
  return Array.from(files).sort();
}

export interface ExtractOptions {
  output: string;
  patterns: string[];
}

export async function extractOperations(
  opts: ExtractOptions
): Promise<OperationManifest> {
  const seen = new Map<string, OperationRecord>();

  const filePaths = await globFiles(opts.patterns);
  const files = await Promise.all(
    filePaths.map(async (filePath) => ({
      content: await readFile(filePath, "utf-8"),
      filePath,
    }))
  );

  for (const { content, filePath } of files) {
    const ext = filePath.split(".").pop();

    if (ext === "graphql" || ext === "gql") {
      addOperation(seen, content.trim());
    } else {
      // Look for gql`...` template literals
      extractGqlTags(seen, content);
    }
  }

  const manifest: OperationManifest = {
    operations: Array.from(seen.values()),
    version: 1,
  };

  await writeFile(opts.output, JSON.stringify(manifest, null, 2), "utf-8");
  return manifest;
}

function extractGqlTags(
  seen: Map<string, OperationRecord>,
  content: string
): void {
  // Match gql`...` template literals (no interpolation support)
  for (const match of content.matchAll(GQL_TAG_PATTERN)) {
    addOperation(seen, match[1].trim());
  }
}

function addOperation(
  seen: Map<string, OperationRecord>,
  document: string
): void {
  if (!document) {
    return;
  }
  const hash = createHash("sha256").update(document).digest("hex");
  if (seen.has(hash)) {
    return;
  }

  let name: string | undefined;
  try {
    const { definitions } = parse(document, { noLocation: true });
    for (const definition of definitions) {
      if (definition.kind === Kind.OPERATION_DEFINITION && definition.name) {
        name = definition.name.value;
        break;
      }
    }
  } catch (error) {
    // Names are optional metadata. Keep the original document when it cannot be parsed.
    if (!(error instanceof GraphQLError)) {
      throw error;
    }
  }

  seen.set(hash, {
    document,
    hash,
    name,
  });
}
