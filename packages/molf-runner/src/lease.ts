import { createHash } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export interface VillageLease {
  release(): void;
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
      // リース基点を作れない環境では排他を諦めて続行する（同プロセス内はMapで排他）
      return { release: () => undefined };
    }
    const content = `${JSON.stringify({
      pid: process.pid,
      villageId,
      acquiredAt: new Date().toISOString(),
    })}\n`;
    const release = (): void => {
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
        let holderPid: number | null = null;
        try {
          const holder: unknown = JSON.parse(readFileSync(path, "utf8"));
          if (
            typeof holder === "object" &&
            holder !== null &&
            typeof (holder as { pid?: unknown }).pid === "number"
          ) {
            holderPid = (holder as { pid: number }).pid;
          }
        } catch {
          holderPid = null;
        }
        if (
          holderPid !== null &&
          holderPid !== process.pid &&
          isProcessAlive(holderPid)
        ) {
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
