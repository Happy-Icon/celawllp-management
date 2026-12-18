import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const outputRoots = [
  path.join(root, "dist", "client"),
  path.join(root, ".vercel", "output", "static"),
];
const scanRoots = [];

for (const directory of outputRoots) {
  try {
    if ((await stat(directory)).isDirectory()) scanRoots.push(directory);
  } catch {
    // The alternate build output path may not exist for every configured preset.
  }
}

if (scanRoots.length === 0) {
  console.error(
    "No client build output found. Run the production build before checking client secrets.",
  );
  process.exit(1);
}

const textExtensions = new Set([".js", ".mjs", ".cjs", ".html", ".css", ".json", ".map"]);
const privilegedKeyPattern =
  /sb_secret_[A-Za-z0-9_-]{8,}|re_[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{16,}/g;
const serviceRoleJwtPattern = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const serverSecretNamePattern =
  /\b(?:SUPABASE_SERVICE_ROLE_KEY|INTERNAL_EMAIL_SECRET|INTERNAL_CRON_SECRET|RESEND_API_KEY|MANAGEMENT_DATABASE_URL|MANAGEMENT_BACKUP_DATABASE_URL|MANAGEMENT_DATABASE_CA_CERT|BACKUP_ENCRYPTION_KEY|TURNSTILE_SECRET_KEY|GOOGLE_CLIENT_SECRET|GOOGLE_TOKEN_ENCRYPTION_KEY|PII_ENCRYPTION_KEY|CALENDAR_FEED_ENCRYPTION_KEY)\b/g;
const findings = [];
let scannedFiles = 0;

async function scanDirectory(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await scanDirectory(filePath);
      continue;
    }
    if (!entry.isFile() || !textExtensions.has(path.extname(entry.name).toLowerCase())) continue;

    const content = await readFile(filePath, "utf8");
    scannedFiles += 1;
    const relativePath = path.relative(root, filePath);
    if (privilegedKeyPattern.test(content))
      findings.push(`${relativePath}: privileged credential pattern`);
    privilegedKeyPattern.lastIndex = 0;

    if (serverSecretNamePattern.test(content))
      findings.push(`${relativePath}: server-only secret variable name`);
    serverSecretNamePattern.lastIndex = 0;

    for (const token of content.match(serviceRoleJwtPattern) ?? []) {
      try {
        const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
        if (payload.role === "service_role") {
          findings.push(`${relativePath}: service-role JWT`);
          break;
        }
      } catch {
        // Ignore non-JWT strings that happen to match the token shape.
      }
    }
  }
}

for (const directory of scanRoots) await scanDirectory(directory);

if (findings.length > 0) {
  console.error("Privileged or server-only material was detected in client build output:");
  for (const finding of findings) console.error(`- ${finding}`);
  process.exit(1);
}

console.log(
  `Scanned ${scannedFiles} client build artifacts; no privileged-key patterns were found.`,
);
