import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import { cp, mkdtemp, rm, symlink, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
const mockRecordMetrics = mock(() => Promise.resolve("mock-metrics.json"));

mock.module("../../../../metrics/record", () => ({
  recordMetrics: mockRecordMetrics,
}));

import {
  DUPLICATE_HEADERS_PREFIX,
  EMPTY_FILE,
  FILE_NOT_UTF8,
  FILE_KEY_NOT_FOUND,
  FILE_TOO_LARGE,
  SAMPLE_ROW_COUNT,
} from "../constants";
import { analyzeCsvStep } from "../";

type StepOutput = {
  headerRow?: Array<string>;
  sampleRows?: Array<Array<string>>;
  totalRows?: number;
  reason?: string;
};

const SAMPLES_DIR = join(import.meta.dir, "../../../../../../samples");
const STARTED_AT = new Date().toISOString();

function runStep(fileKey: string, maxFileSize = Infinity): Promise<StepOutput> {
  return analyzeCsvStep.execute({
    inputData: {
      fileKey,
      maxFileSize,
    },
    state: {
      runMetrics: {},
      startedAt: STARTED_AT,
      totalTemplateColumns: 3,
    },
    bail: (r: unknown) => r,
  } as any) as Promise<StepOutput>;
}

const failedPayload = (reason: string) => ({
  status: "failed",
  failedAt: "analyze-csv",
  reason,
  metricsFileKey: "mock-metrics.json",
  metricsFilePath: expect.stringMatching(/mock-metrics\.json$/),
});

describe("analyzeCsvStep", () => {
  const originalInputDir = process.env.INPUT_DIR;
  let workDir: string;
  let inputDir: string;

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "analyze-csv-"));
    inputDir = join(workDir, "inbox");
    await cp(SAMPLES_DIR, inputDir, { recursive: true });
    await writeFile(
      join(inputDir, "invalid-encoding.csv"),
      "name,price\nProduct\uFFFD,10",
    );
    await writeFile(join(inputDir, "empty.csv"), "");
    await writeFile(
      join(inputDir, "duplicate-headers.csv"),
      "name,Price, price ,sku,Name\nA,1,2,x,B",
    );
    await writeFile(join(workDir, "secret.csv"), "name,price\nB,2");
    await symlink(join(workDir, "secret.csv"), join(inputDir, "link.csv"));
    process.env.INPUT_DIR = inputDir;
  });

  afterAll(async () => {
    if (originalInputDir === undefined) {
      delete process.env.INPUT_DIR;
    } else {
      process.env.INPUT_DIR = originalInputDir;
    }
    await rm(workDir, { recursive: true, force: true });
  });

  beforeEach(() => mockRecordMetrics.mockClear());

  describe("well-formed CSV", () => {
    const fileKey = "well-formed.csv";

    it("parses header row", async () => {
      const result = await runStep(fileKey);

      expect(result.headerRow).toEqual(["name", "price", "sku", "quantity"]);
    });

    it("excludes header from totalRows count", async () => {
      const result = await runStep(fileKey);

      expect(result.totalRows).toBe(3);
    });

    it("returns all data rows in sampleRows when count is within limit", async () => {
      const result = await runStep(fileKey);

      expect(result.sampleRows).toHaveLength(3);
    });
  });

  describe("header-only CSV", () => {
    it("returns empty sampleRows and totalRows of 0", async () => {
      const result = await runStep("header-only.csv");

      expect(result.sampleRows).toEqual([]);
      expect(result.totalRows).toBe(0);
    });
  });

  describe(`CSV with more than ${SAMPLE_ROW_COUNT} data rows`, () => {
    it(`caps sampleRows at ${SAMPLE_ROW_COUNT} while totalRows reflects the real count`, async () => {
      const result = await runStep("large.csv");

      expect(result.sampleRows).toHaveLength(SAMPLE_ROW_COUNT);
      expect(result.totalRows).toBe(8);
    });
  });

  describe("Windows line endings (\\r\\n)", () => {
    it("parses correctly without errors", async () => {
      const result = await runStep("windows-line-endings.csv");

      expect(result.headerRow).toEqual(["name", "price", "sku"]);
      expect(result.totalRows).toBe(2);
      expect(result.reason).toBeUndefined();
    });
  });

  describe("UTF-8 special characters", () => {
    it("preserves non-ASCII characters in values", async () => {
      const result = await runStep("special-chars.csv");

      expect(result.sampleRows?.[0]).toContain("Ñoño Product");
      expect(result.reason).toBeUndefined();
    });
  });

  describe("file containing UTF-8 replacement character (\\uFFFD)", () => {
    it("bails with the encoding reason and records metrics", async () => {
      const result = await runStep("invalid-encoding.csv");

      expect(result).toEqual(failedPayload(FILE_NOT_UTF8));
      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
      expect(mockRecordMetrics).toHaveBeenCalledWith(
        expect.objectContaining({
          startedAt: STARTED_AT,
          totalTemplateColumns: 3,
        }),
      );
    });
  });

  describe("empty file", () => {
    it("bails with the empty-file reason and records metrics", async () => {
      const result = await runStep("empty.csv");

      expect(result).toEqual(failedPayload(EMPTY_FILE));
      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
    });
  });

  describe("duplicate headers", () => {
    it("bails listing repeated headers (case-insensitive, trimmed) and records metrics", async () => {
      const result = await runStep("duplicate-headers.csv");

      expect(result).toEqual(
        failedPayload(`${DUPLICATE_HEADERS_PREFIX}price, Name`),
      );
      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
    });
  });

  describe("input store restriction", () => {
    it("bails on an absolute key and records metrics", async () => {
      const result = await runStep(join(workDir, "secret.csv"));

      expect(result).toEqual(failedPayload(FILE_KEY_NOT_FOUND));
      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
    });

    it("bails on ../ traversal out of INPUT_DIR", async () => {
      const result = await runStep("../secret.csv");

      expect(result).toEqual(failedPayload(FILE_KEY_NOT_FOUND));
    });

    it("bails on a symlink inside INPUT_DIR that points outside", async () => {
      const result = await runStep("link.csv");

      expect(result).toEqual(failedPayload(FILE_KEY_NOT_FOUND));
    });

    it("bails on a ../../etc/passwd style key", async () => {
      const result = await runStep("../../etc/passwd");

      expect(result).toEqual(failedPayload(FILE_KEY_NOT_FOUND));
    });

    it("bails when the file does not exist", async () => {
      const result = await runStep("missing.csv");

      expect(result).toEqual(failedPayload(FILE_KEY_NOT_FOUND));
    });

    it("bails when the key is a directory", async () => {
      const result = await runStep("templates");

      expect(result).toEqual(failedPayload(FILE_KEY_NOT_FOUND));
    });
  });

  describe("file size validation", () => {
    it("bails with FILE_TOO_LARGE and records metrics when file exceeds maxFileSize", async () => {
      const result = await runStep("well-formed.csv", 50);

      expect(result).toEqual(failedPayload(FILE_TOO_LARGE));
      expect(mockRecordMetrics).toHaveBeenCalledTimes(1);
    });

    it("parses normally when file is within maxFileSize", async () => {
      const result = await runStep("well-formed.csv", 200);

      expect(result.reason).toBeUndefined();
      expect(result.headerRow).toEqual(["name", "price", "sku", "quantity"]);
    });
  });
});
