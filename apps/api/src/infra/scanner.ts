import { Socket } from "node:net";
import type { AppConfig } from "../config";
import { AppError } from "../http/errors";

export type ScanResult =
  { status: "clean" } | { status: "infected"; signature: string } | { status: "unscanned" };

/** Checks uploaded bytes before they are stored. Throws `ScannerUnavailable` when the scanner cannot be reached. */
export interface MalwareScanner {
  readonly kind: "none" | "clamav";
  scan(data: Buffer): Promise<ScanResult>;
}

export class ScannerUnavailable extends AppError {
  constructor() {
    super("internal_error", "Uploads are temporarily unavailable", undefined, 503);
  }
}

/** Development only. Production configuration refuses this scanner. */
export class NoScanner implements MalwareScanner {
  readonly kind = "none" as const;
  scan(): Promise<ScanResult> {
    return Promise.resolve({ status: "unscanned" });
  }
}

/** ClamAV daemon over TCP using the INSTREAM protocol. Fails closed: any error means "do not store". */
export class ClamAvScanner implements MalwareScanner {
  readonly kind = "clamav" as const;
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 15_000,
  ) {}

  scan(data: Buffer): Promise<ScanResult> {
    return new Promise((resolve, reject) => {
      const socket = new Socket();
      const chunks: Buffer[] = [];
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        action();
      };
      socket.setTimeout(this.timeoutMs, () => finish(() => reject(new ScannerUnavailable())));
      socket.on("error", () => finish(() => reject(new ScannerUnavailable())));
      socket.on("data", (chunk) => chunks.push(chunk));
      socket.on("end", () => {
        const reply = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
        if (/\bOK$/.test(reply)) return finish(() => resolve({ status: "clean" }));
        const found = /: (.+) FOUND$/.exec(reply);
        if (found?.[1])
          return finish(() => resolve({ status: "infected", signature: found[1] as string }));
        finish(() => reject(new ScannerUnavailable())); // ERROR or anything unexpected
      });
      socket.connect(this.port, this.host, () => {
        socket.write("zINSTREAM\0");
        const CHUNK = 64 * 1024;
        for (let offset = 0; offset < data.length; offset += CHUNK) {
          const part = data.subarray(offset, offset + CHUNK);
          const length = Buffer.alloc(4);
          length.writeUInt32BE(part.length);
          socket.write(length);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4)); // zero-length chunk ends the stream
      });
    });
  }
}

export function createScanner(config: AppConfig): MalwareScanner {
  return config.MALWARE_SCANNER === "clamav"
    ? new ClamAvScanner(config.CLAMAV_HOST, config.CLAMAV_PORT)
    : new NoScanner();
}
