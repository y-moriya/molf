import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { isPlainObject } from "@molf/engine";

export interface VillageLease {
  release(): void;
}

interface LeasePayload {
  readonly pid: number | null;
  readonly ownerToken: string | null;
  readonly raw: string;
}

function readLeasePayload(path: string): LeasePayload | null {
  try {
    const raw = readFileSync(path, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return { pid: null, ownerToken: null, raw };
    }
    return {
      pid: typeof parsed.pid === "number" ? parsed.pid : null,
      ownerToken:
        typeof parsed.ownerToken === "string" ? parsed.ownerToken : null,
      raw,
    };
  } catch {
    return null;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export class VillageLeaseManager {
  private readonly leasesDir: string;

  constructor(sessionStorePath: string) {
    this.leasesDir = join(dirname(sessionStorePath), "leases");
  }

  leasePathFor(villageId: string): string {
    const hash = createHash("sha256")
      .update(villageId)
      .digest("hex")
      .slice(0, 16);
    return join(this.leasesDir, `${hash}.lease`);
  }

  acquire(villageId: string): VillageLease | null {
    const path = this.leasePathFor(villageId);
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    } catch {
      return { release: () => undefined };
    }
    const ownerToken = randomUUID();
    const content = `${JSON.stringify({
      pid: process.pid,
      ownerToken,
      villageId,
      acquiredAt: new Date().toISOString(),
    })}\n`;
    const release = (): void => {
      const current = readLeasePayload(path);
      if (current === null) {
        return;
      }
      if (current.ownerToken !== ownerToken) {
        return;
      }
      try {
        unlinkSync(path);
      } catch {
        // already released
      }
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = openSync(path, "wx", 0o600);
        try {
          writeFileSync(fd, content);
        } finally {
          closeSync(fd);
        }
        return { release };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          return { release: () => undefined };
        }
        const holder = readLeasePayload(path);
        const holderPid = holder?.pid ?? null;
        if (
          holderPid !== null &&
          holderPid !== process.pid &&
          isProcessAlive(holderPid)
        ) {
          return null;
        }
        const recheck = readLeasePayload(path);
        if (recheck !== null && holder !== null && recheck.raw !== holder.raw) {
          return null;
        }
        try {
          unlinkSync(path);
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}
