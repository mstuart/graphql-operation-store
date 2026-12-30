import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { extractOperations } from "../src/extractor.ts";

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

describe("extractOperations", () => {
  it("extracts gql template literals from .ts files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    try {
      const tsContent = `
import { gql } from 'some-lib';

const GET_USERS = gql\`query GetUsers { users { id name } }\`;
const CREATE_USER = gql\`mutation CreateUser { createUser { id } }\`;
`;
      await writeFile(join(dir, "queries.ts"), tsContent, "utf-8");

      const outputPath = join(dir, "manifest.json");
      const manifest = await extractOperations({
        output: outputPath,
        patterns: [join(dir, "**/*.ts")],
      });

      assert.equal(manifest.version, 1);
      assert.equal(manifest.operations.length, 2);

      const names = manifest.operations
        .map((op) => op.name)
        .sort((a, b) => (a ?? "").localeCompare(b ?? ""));
      assert.deepEqual(names, ["CreateUser", "GetUsers"]);

      // Verify hashes
      for (const op of manifest.operations) {
        assert.equal(op.hash, sha256(op.document));
      }
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("extracts operations from .graphql files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    try {
      const gqlContent = `query GetProduct {
  product {
    id
    title
    price
  }
}`;
      await writeFile(join(dir, "product.graphql"), gqlContent, "utf-8");

      const outputPath = join(dir, "manifest.json");
      const manifest = await extractOperations({
        output: outputPath,
        patterns: [join(dir, "**/*.graphql")],
      });

      assert.equal(manifest.operations.length, 1);
      assert.equal(manifest.operations[0].name, "GetProduct");
      assert.equal(manifest.operations[0].hash, sha256(gqlContent));
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("deduplicates identical operations", async () => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    try {
      const content1 = "const A = gql`query Dup { hello }`;";
      const content2 = "const B = gql`query Dup { hello }`;";
      await writeFile(join(dir, "a.ts"), content1, "utf-8");
      await writeFile(join(dir, "b.ts"), content2, "utf-8");

      const outputPath = join(dir, "manifest.json");
      const manifest = await extractOperations({
        output: outputPath,
        patterns: [join(dir, "**/*.ts")],
      });

      assert.equal(manifest.operations.length, 1);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("ignores blank GraphQL sources and blank tagged templates", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    t.after(() => rm(dir, { recursive: true }));
    await writeFile(join(dir, "blank.graphql"), " \n\t");
    await writeFile(
      join(dir, "mixed.ts"),
      "const a = gql`  `; const b = gql`query Live { hello }`;"
    );

    const manifest = await extractOperations({
      output: join(dir, "manifest.json"),
      patterns: [join(dir, "*.{graphql,ts}")],
    });

    assert.deepEqual(
      manifest.operations.map(({ name }) => name),
      ["Live"]
    );
  });

  it("does not extract templates tagged by longer identifiers ending in gql", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    t.after(() => rm(dir, { recursive: true }));
    const source = join(dir, "tags.ts");
    await writeFile(
      source,
      [
        "const one = notgql`query Ignored { hello }`;",
        "const two = $gql`query AlsoIgnored { hello }`;",
        "const three = gql`query Live { hello }`;",
      ].join("\n")
    );

    const manifest = await extractOperations({
      output: join(dir, "manifest.json"),
      patterns: [source],
    });

    assert.deepEqual(
      manifest.operations.map(({ name }) => name),
      ["Live"]
    );
  });

  it("writes identical manifests when input patterns are reordered", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    t.after(() => rm(dir, { recursive: true }));
    const first = join(dir, "a.graphql");
    const second = join(dir, "b.graphql");
    const output = join(dir, "manifest.json");
    await writeFile(first, "query A { hello }");
    await writeFile(second, "query B { hello }");

    await extractOperations({ output, patterns: [first, second] });
    const original = await readFile(output, "utf-8");
    const manifest = await extractOperations({
      output,
      patterns: [second, first, join(dir, "*.graphql")],
    });

    assert.deepEqual(
      manifest.operations.map(({ name }) => name),
      ["A", "B"]
    );
    assert.equal(await readFile(output, "utf-8"), original);
  });

  it("extracts source files even when a glob also matches directories", async () => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    try {
      const nested = join(dir, "nested");
      await mkdir(nested);
      await writeFile(join(nested, "hello.graphql"), "query Hello { hello }");

      const manifest = await extractOperations({
        output: join(dir, "manifest.json"),
        patterns: [join(dir, "**/*")],
      });

      assert.deepEqual(
        manifest.operations.map(({ name }) => name),
        ["Hello"]
      );
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("derives names from operation definitions and preserves document hashes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "extractor-"));
    try {
      const named =
        "# query Example from a comment\nquery GetProduct { product { id } }";
      const anonymous = '{ search(term: "query example") { id } }';
      const incomplete = "query Incomplete {";
      await Promise.all([
        writeFile(join(dir, "named.graphql"), named, "utf-8"),
        writeFile(join(dir, "anonymous.graphql"), anonymous, "utf-8"),
        writeFile(join(dir, "incomplete.graphql"), incomplete, "utf-8"),
      ]);

      const manifest = await extractOperations({
        output: join(dir, "manifest.json"),
        patterns: [join(dir, "*.graphql")],
      });
      const byDocument = new Map(
        manifest.operations.map((operation) => [operation.document, operation])
      );

      assert.equal(byDocument.size, 3);
      assert.equal(byDocument.get(named)?.name, "GetProduct");
      assert.equal(byDocument.get(anonymous)?.name, undefined);
      assert.equal(byDocument.get(incomplete)?.name, undefined);
      for (const document of [named, anonymous, incomplete]) {
        assert.equal(byDocument.get(document)?.hash, sha256(document));
      }
    } finally {
      await rm(dir, { recursive: true });
    }
  });
});
