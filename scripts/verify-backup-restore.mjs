import { execFileSync } from "node:child_process";
import { rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function main() {
  const encPath = process.argv[2]?.trim();
  const passphrase = process.env["BACKUP_ENCRYPTION_KEY"]?.trim();

  if (!encPath) {
    console.error("Usage: BACKUP_ENCRYPTION_KEY=... node scripts/verify-backup-restore.mjs <file.dump.enc>");
    process.exit(1);
  }
  if (!passphrase) {
    console.error("BACKUP_ENCRYPTION_KEY environment variable is required.");
    process.exit(1);
  }

  const info = await stat(encPath);
  if (!info.isFile() || info.size < 32) {
    console.error(`Encrypted backup file is missing or unexpectedly small: ${encPath}`);
    process.exit(1);
  }

  const tempDecrypted = path.join(os.tmpdir(), `verify-restore-${Date.now()}.dump`);
  try {
    execFileSync(
      "openssl",
      [
        "enc",
        "-d",
        "-aes-256-cbc",
        "-pbkdf2",
        "-in",
        encPath,
        "-out",
        tempDecrypted,
        "-pass",
        "env:BACKUP_ENCRYPTION_KEY",
      ],
      { stdio: "inherit", env: { ...process.env, BACKUP_ENCRYPTION_KEY: passphrase } },
    );

    const decStat = await stat(tempDecrypted);
    if (decStat.size < 32) {
      throw new Error("Decrypted dump file is unexpectedly small.");
    }

    const tocOutput = execFileSync("pg_restore", ["--list", tempDecrypted], {
      encoding: "utf8",
    });
    const lineCount = tocOutput.split(/\r?\n/).filter((l) => l && !l.startsWith(";")).length;
    console.log(
      `Verified encrypted backup (${info.size} bytes enc -> ${decStat.size} bytes dump, ${lineCount} pg_restore TOC entries).`,
    );
  } finally {
    await rm(tempDecrypted, { force: true }).catch(() => undefined);
  }
}

await main();
