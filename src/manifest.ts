export function collectManifestOperations(
  operations: unknown
): Map<string, string> {
  if (!Array.isArray(operations)) {
    throw new TypeError("Operation manifest must contain an operations array");
  }

  const documents = new Map<string, string>();
  for (const entry of operations) {
    const operation = entry as { hash?: unknown; document?: unknown } | null;
    if (
      typeof operation?.hash !== "string" ||
      typeof operation.document !== "string"
    ) {
      throw new TypeError("Manifest operations require a hash and document");
    }

    const existing = documents.get(operation.hash);
    if (existing !== undefined && existing !== operation.document) {
      throw new TypeError(
        `Conflicting documents for manifest operation ${operation.hash}`
      );
    }
    documents.set(operation.hash, operation.document);
  }
  return documents;
}
