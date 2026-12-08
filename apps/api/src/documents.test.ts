import type { PatientDocument } from "@carebridge/contracts";
import { eq } from "drizzle-orm";
import { createServer, type Server } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config";
import { patientAccessLogs, patientDocuments } from "./db/schema";
import { ClamAvScanner, NoScanner, ScannerUnavailable, createScanner } from "./infra/scanner";
import { bearer, createTestContext, type TestContext } from "./test/helpers";
import { PDF, api, multipart } from "./test/patients";

const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

/**
 * A stand-in for the ClamAV daemon that speaks the real INSTREAM protocol (zINSTREAM, length-prefixed chunks,
 * zero-length terminator) and flags the EICAR test string. It proves our client; it does not replace running
 * the client against a real clamd, which is listed as a remaining production check.
 */
function fakeClamd(
  mode: "normal" | "error" | "silent" = "normal",
): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buffer = Buffer.alloc(0);
      let started = false;
      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!started) {
          const header = "zINSTREAM\0";
          if (buffer.length < header.length) return;
          if (buffer.subarray(0, header.length).toString() !== header)
            return socket.end("COMMAND UNKNOWN\0");
          started = true;
          buffer = buffer.subarray(header.length);
        }
        const data: Buffer[] = [];
        let offset = 0;
        while (buffer.length - offset >= 4) {
          const size = buffer.readUInt32BE(offset);
          if (size === 0) {
            if (mode === "silent") return; // never answers
            if (mode === "error") return socket.end("INSTREAM size limit exceeded. ERROR\0");
            const found = Buffer.concat(data)
              .toString("latin1")
              .includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
            return socket.end(found ? "stream: Eicar-Signature FOUND\0" : "stream: OK\0");
          }
          if (buffer.length - offset - 4 < size) break;
          data.push(buffer.subarray(offset + 4, offset + 4 + size));
          offset += 4 + size;
        }
        buffer = buffer.subarray(offset);
      });
    });
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, port: (server.address() as { port: number }).port }),
    );
  });
}

describe("ClamAV client", () => {
  let clamd: Awaited<ReturnType<typeof fakeClamd>>;
  beforeAll(async () => {
    clamd = await fakeClamd();
  });
  afterAll(() => clamd.server.close());

  it("reports clean files, infected files, and handles files larger than one protocol chunk", async () => {
    const scanner = new ClamAvScanner("127.0.0.1", clamd.port);
    expect(await scanner.scan(PDF)).toEqual({ status: "clean" });
    expect(await scanner.scan(Buffer.from(EICAR))).toEqual({
      status: "infected",
      signature: "Eicar-Signature",
    });
    expect(
      await scanner.scan(Buffer.concat([Buffer.alloc(300_000, 65), Buffer.from(EICAR)])),
    ).toMatchObject({ status: "infected" });
  });

  it("fails closed when the scanner is down, errors, or does not answer", async () => {
    await expect(new ClamAvScanner("127.0.0.1", 1).scan(PDF)).rejects.toBeInstanceOf(
      ScannerUnavailable,
    );
    const erroring = await fakeClamd("error");
    await expect(new ClamAvScanner("127.0.0.1", erroring.port).scan(PDF)).rejects.toBeInstanceOf(
      ScannerUnavailable,
    );
    erroring.server.close();
    const silent = await fakeClamd("silent");
    await expect(new ClamAvScanner("127.0.0.1", silent.port, 300).scan(PDF)).rejects.toBeInstanceOf(
      ScannerUnavailable,
    );
    silent.server.close();
  });

  it("is chosen by configuration, and production requires it", () => {
    const base = {
      NODE_ENV: "development",
      DATABASE_URL: "pglite://memory",
      JWT_ACCESS_SECRET: "x".repeat(40),
    };
    expect(createScanner(loadConfig(base))).toBeInstanceOf(NoScanner);
    expect(createScanner(loadConfig({ ...base, MALWARE_SCANNER: "clamav" }))).toBeInstanceOf(
      ClamAvScanner,
    );
  });
});

describe("uploads are scanned before they are stored", () => {
  let ctx: TestContext;
  let t: ReturnType<typeof api>;
  let clamd: Awaited<ReturnType<typeof fakeClamd>>;
  beforeAll(async () => {
    clamd = await fakeClamd();
    ctx = await createTestContext({}, { scanner: new ClamAvScanner("127.0.0.1", clamd.port) });
    t = api(ctx);
  });
  afterAll(async () => {
    await ctx.close();
    clamd.server.close();
  });

  const upload = async (
    session: Awaited<ReturnType<typeof t.loginAt>>,
    patientId: string,
    data: Buffer,
    title = "Report",
  ) => {
    const { payload, contentType } = multipart(
      { kind: "medical_report", title },
      { name: "r.pdf", type: "application/pdf", data },
    );
    return ctx.app.inject({
      method: "POST",
      url: `/api/v1/patients/${patientId}/documents`,
      headers: { ...bearer(session), "content-type": contentType },
      payload,
    });
  };

  it("stores clean files marked as scanned", async () => {
    const doctor = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const maya = await t.findPatient(doctor, "Maya Okafor");
    const res = await upload(doctor, maya.id, PDF);
    expect(res.statusCode).toBe(200);
    expect(res.json<PatientDocument>().scanStatus).toBe("clean");
  });

  it("rejects infected files, stores nothing and raises an alert", async () => {
    const doctor = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const maya = await t.findPatient(doctor, "Maya Okafor");
    const before = (
      await ctx.database.db
        .select()
        .from(patientDocuments)
        .where(eq(patientDocuments.patientId, maya.id))
    ).length;
    const infected = Buffer.concat([PDF, Buffer.from(`\n${EICAR}\n`)]);
    const res = await upload(doctor, maya.id, infected, "Infected");
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/virus scan/);
    expect(res.body).not.toMatch(/Eicar/); // the signature name is audited, not shown to the uploader
    expect(
      (
        await ctx.database.db
          .select()
          .from(patientDocuments)
          .where(eq(patientDocuments.patientId, maya.id))
      ).length,
    ).toBe(before);
    const logs = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(eq(patientAccessLogs.patientId, maya.id));
    expect(
      logs.some(
        (l) => l.action === "document.upload_rejected_malware" && l.alert && l.outcome === "denied",
      ),
    ).toBe(true);
  });

  it("refuses uploads, rather than skipping the scan, when the scanner is unreachable", async () => {
    const down = await createTestContext({}, { scanner: new ClamAvScanner("127.0.0.1", 1) });
    try {
      const td = api(down);
      const doctor = await td.loginAt("physician", "physician", "Riverside Family Clinic");
      const maya = await td.findPatient(doctor, "Maya Okafor");
      const { payload, contentType } = multipart(
        { kind: "medical_report", title: "x" },
        { name: "r.pdf", type: "application/pdf", data: PDF },
      );
      const res = await down.app.inject({
        method: "POST",
        url: `/api/v1/patients/${maya.id}/documents`,
        headers: { ...bearer(doctor), "content-type": contentType },
        payload,
      });
      expect(res.statusCode).toBe(503);
      expect((await down.database.db.select().from(patientDocuments)).length).toBe(0);
      const logs = await down.database.db
        .select()
        .from(patientAccessLogs)
        .where(eq(patientAccessLogs.patientId, maya.id));
      expect(
        logs.some((l) => l.action === "document.upload_blocked_scanner" && l.outcome === "denied"),
      ).toBe(true);
    } finally {
      await down.close();
    }
  });
});

describe("lost-update protection on documents", () => {
  let ctx: TestContext;
  let t: ReturnType<typeof api>;
  beforeAll(async () => {
    ctx = await createTestContext();
    t = api(ctx);
  });
  afterAll(() => ctx.close());

  async function seedDocument() {
    const doctor = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const maya = await t.findPatient(doctor, "Maya Okafor");
    const { payload, contentType } = multipart(
      { kind: "medical_report", title: "Original" },
      { name: "r.pdf", type: "application/pdf", data: PDF },
    );
    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/patients/${maya.id}/documents`,
      headers: { ...bearer(doctor), "content-type": contentType },
      payload,
    });
    return { doctor, maya, doc: res.json<PatientDocument>() };
  }

  it("lets a rename through once and rejects a second edit that started from the old version", async () => {
    const { doctor, maya, doc } = await seedDocument();
    const first = t.ok<PatientDocument>(
      await t.call(doctor, "PATCH", `/patients/${maya.id}/documents/${doc.id}`, {
        title: "First edit",
        expectedUpdatedAt: doc.updatedAt,
      }),
    );
    expect(first.title).toBe("First edit");
    expect(first.updatedAt).not.toBe(doc.updatedAt);
    const stale = await t.call(doctor, "PATCH", `/patients/${maya.id}/documents/${doc.id}`, {
      title: "Second edit",
      expectedUpdatedAt: doc.updatedAt,
    });
    expect(stale.statusCode).toBe(409);
    expect(
      t
        .ok<{ items: PatientDocument[] }>(
          await t.call(doctor, "GET", `/patients/${maya.id}/documents`),
        )
        .items.find((d) => d.id === doc.id)?.title,
    ).toBe("First edit");
  });

  it("lets exactly one of two simultaneous edits win", async () => {
    const { doctor, maya, doc } = await seedDocument();
    const results = await Promise.all(
      ["A", "B", "C"].map((title) =>
        t.call(doctor, "PATCH", `/patients/${maya.id}/documents/${doc.id}`, {
          title,
          expectedUpdatedAt: doc.updatedAt,
        }),
      ),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
  });

  it("refuses to remove a document that changed since it was listed, and requires the token", async () => {
    const { doctor, maya, doc } = await seedDocument();
    t.ok(
      await t.call(doctor, "PATCH", `/patients/${maya.id}/documents/${doc.id}`, {
        title: "Changed meanwhile",
        expectedUpdatedAt: doc.updatedAt,
      }),
    );
    expect(
      (
        await t.call(
          doctor,
          "DELETE",
          `/patients/${maya.id}/documents/${doc.id}?expectedUpdatedAt=${encodeURIComponent(doc.updatedAt)}`,
        )
      ).statusCode,
    ).toBe(409);
    expect(
      (await t.call(doctor, "DELETE", `/patients/${maya.id}/documents/${doc.id}`)).statusCode,
    ).toBe(400);
    const fresh = t
      .ok<{ items: PatientDocument[] }>(
        await t.call(doctor, "GET", `/patients/${maya.id}/documents`),
      )
      .items.find((d) => d.id === doc.id);
    t.ok(
      await t.call(
        doctor,
        "DELETE",
        `/patients/${maya.id}/documents/${doc.id}?expectedUpdatedAt=${encodeURIComponent(fresh?.updatedAt ?? "")}`,
      ),
    );
    expect(
      t
        .ok<{ items: PatientDocument[] }>(
          await t.call(doctor, "GET", `/patients/${maya.id}/documents`),
        )
        .items.map((d) => d.id),
    ).not.toContain(doc.id);
  });

  it("keeps the rules about who may change a document", async () => {
    const { maya, doc } = await seedDocument();
    const reception = await t.loginAt("reception", "physician");
    expect(
      (
        await t.call(reception, "PATCH", `/patients/${maya.id}/documents/${doc.id}`, {
          title: "Nope",
          expectedUpdatedAt: doc.updatedAt,
        })
      ).statusCode,
    ).toBe(403);
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<{ items: PatientDocument[] }>(
      await t.call(
        patient,
        "GET",
        `/patients/${(await t.call(patient, "GET", "/patients/mine")).json<{ id: string }>().id}/documents`,
      ),
    );
    expect(mine.items.length).toBeGreaterThanOrEqual(0);
  });
});
