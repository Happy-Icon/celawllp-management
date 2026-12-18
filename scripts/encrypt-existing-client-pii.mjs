import crypto from "node:crypto";
import postgres from "postgres";

function deriveAesKey(rawKey) {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, "hex");
  }
  return crypto.createHash("sha256").update(rawKey, "utf8").digest();
}

function encryptPiiValue(plaintext, rawKey) {
  const key = deriveAesKey(rawKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function maskId(value) {
  const clean = value.trim();
  if (clean.length <= 4) return "*".repeat(clean.length);
  return `${"*".repeat(clean.length - 4)}${clean.slice(-4)}`;
}

function maskPin(value) {
  const clean = value.trim().toUpperCase();
  if (clean.length <= 4) return "*".repeat(clean.length);
  return `${clean[0]}${"*".repeat(clean.length - 3)}${clean.slice(-2)}`;
}

async function main() {
  const dbUrl = process.env["DATABASE_URL"]?.trim() || process.env["MANAGEMENT_DATABASE_URL"]?.trim();
  const piiKey = process.env["PII_ENCRYPTION_KEY"]?.trim();

  if (!dbUrl || !piiKey) {
    console.error(
      "Usage: DATABASE_URL=... PII_ENCRYPTION_KEY=... node scripts/encrypt-existing-client-pii.mjs",
    );
    process.exit(1);
  }

  const parsedUrl = new URL(dbUrl);
  const isLoopback = parsedUrl.hostname === "127.0.0.1" || parsedUrl.hostname === "localhost";
  const sql = postgres(dbUrl, {
    ssl: isLoopback ? false : "require",
    max: 1,
    prepare: false,
  });
  try {
    const updated = await sql.begin(async (tx) => {
      const rows = await tx`
        SELECT id, id_number, kra_pin
        FROM public.clients
        WHERE (id_number IS NOT NULL AND id_number <> '')
           OR (kra_pin IS NOT NULL AND kra_pin <> '')
      `;

      console.log(`Found ${rows.length} client record(s) with plaintext PII.`);
      let count = 0;

      for (const row of rows) {
        const idEnc = row.id_number ? encryptPiiValue(String(row.id_number).trim(), piiKey) : null;
        const idMask = row.id_number ? maskId(String(row.id_number)) : null;
        const pinEnc = row.kra_pin ? encryptPiiValue(String(row.kra_pin).trim(), piiKey) : null;
        const pinMask = row.kra_pin ? maskPin(String(row.kra_pin)) : null;

        await tx`
          UPDATE public.clients
          SET id_number_encrypted = COALESCE(id_number_encrypted, ${idEnc}),
              id_number_masked = COALESCE(id_number_masked, ${idMask}),
              id_number = NULL,
              kra_pin_encrypted = COALESCE(kra_pin_encrypted, ${pinEnc}),
              kra_pin_masked = COALESCE(kra_pin_masked, ${pinMask}),
              kra_pin = NULL
          WHERE id = ${row.id}::uuid
        `;
        count += 1;
      }

      return count;
    });

    console.log(`Successfully encrypted & redacted plaintext PII on ${updated} client record(s).`);
  } finally {
    await sql.end();
  }
}

await main();
