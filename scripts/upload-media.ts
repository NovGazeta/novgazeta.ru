/**
 * Upload local images to S3-compatible object storage.
 *
 * Targets:
 *   --target=r2        Cloudflare R2 (default)
 *   --target=supabase  Supabase Storage S3 API
 *
 * Shared flags: --dir, --prefix, --env-file, --dry-run, --force
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { loadEnvFile } from '../src/lib/env';
import { getMarkdownArticlesDir } from '../src/lib/db/markdown';

type UploadTarget = 'r2' | 'supabase';

interface CliOptions {
  target: UploadTarget;
  sourceDir?: string;
  prefix: string;
  envFile?: string;
  dryRun: boolean;
  force: boolean;
}

interface StorageConfig {
  label: string;
  client: S3Client;
  bucket: string;
  publicBaseUrl?: string;
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  let target: UploadTarget | undefined;
  let sourceDir: string | undefined;
  let prefix = '';
  let envFile: string | undefined;
  let dryRun = false;
  let force = false;

  for (const [index, arg] of args.entries()) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg.startsWith('--target=')) {
      target = normalizeTarget(arg.slice('--target='.length));
    } else if (arg === '--target' && args[index + 1]) {
      target = normalizeTarget(args[index + 1]);
    } else if (arg.startsWith('--dir=')) {
      sourceDir = arg.slice('--dir='.length);
    } else if (arg === '--dir' && args[index + 1]) {
      sourceDir = args[index + 1];
    } else if (arg.startsWith('--prefix=')) {
      prefix = arg.slice('--prefix='.length);
    } else if (arg === '--prefix' && args[index + 1]) {
      prefix = args[index + 1];
    } else if (arg.startsWith('--env-file=')) {
      envFile = arg.slice('--env-file='.length);
    } else if (arg === '--env-file' && args[index + 1]) {
      envFile = args[index + 1];
    }
  }

  const fromEnv = normalizeTarget(process.env.PRIVATE_MEDIA_UPLOAD_TARGET || '');
  return {
    target: target ?? fromEnv ?? 'r2',
    sourceDir,
    prefix,
    envFile,
    dryRun,
    force,
  };
}

function normalizeTarget(raw: string): UploadTarget | undefined {
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  if (value === 'r2' || value === 'cloudflare' || value === 'cloudflare-r2') return 'r2';
  if (value === 'supabase' || value === 'sb' || value === 'supabase-s3') return 'supabase';
  throw new Error(`Unknown --target "${raw}". Use: r2 | supabase`);
}

const MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

function getContentType(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || null;
}

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const result: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile()) {
      result.push(fullPath);
    }
  }

  return result;
}

function buildObjectKey(absSourceDir: string, filePath: string, rawPrefix: string): string {
  const relPosix = path.relative(absSourceDir, filePath).split(path.sep).join('/');
  const assetMatch = relPosix.match(/(?:^|\/)(_assets\/.+)$/);

  const baseKey = assetMatch
    ? assetMatch[1]
    : relPosix.startsWith('_assets/')
      ? relPosix
      : `_assets/${relPosix.replace(/^\/+/, '')}`;

  const cleanPrefix = rawPrefix.trim().replace(/^\/+|\/+$/g, '');
  return cleanPrefix ? `${cleanPrefix}/${baseKey}` : baseKey;
}

function requireEnv(name: string, value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(`Missing env ${name}`);
  }
  return trimmed;
}

function createR2Config(): StorageConfig {
  const accountId = process.env.PRIVATE_R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.PRIVATE_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.PRIVATE_R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.PRIVATE_R2_BUCKET_NAME?.trim();
  const endpoint =
    process.env.PRIVATE_R2_ENDPOINT?.trim() ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined);
  const publicBaseUrl = process.env.PUBLIC_MEDIA_BASE_URL?.replace(/\/$/, '');

  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error(
      'R2 env required: PRIVATE_R2_BUCKET_NAME, PRIVATE_R2_ACCESS_KEY_ID, PRIVATE_R2_SECRET_ACCESS_KEY, and PRIVATE_R2_ACCOUNT_ID (or PRIVATE_R2_ENDPOINT)'
    );
  }

  return {
    label: 'Cloudflare R2',
    bucket,
    publicBaseUrl,
    client: new S3Client({
      region: 'auto',
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
    }),
  };
}

function createSupabaseS3Config(): StorageConfig {
  // Dashboard → Storage → S3 connection / Access keys
  const accessKeyId = requireEnv(
    'PRIVATE_SUPABASE_S3_ACCESS_KEY_ID',
    process.env.PRIVATE_SUPABASE_S3_ACCESS_KEY_ID
  );
  const secretAccessKey = requireEnv(
    'PRIVATE_SUPABASE_S3_SECRET_ACCESS_KEY',
    process.env.PRIVATE_SUPABASE_S3_SECRET_ACCESS_KEY
  );
  const bucket = requireEnv(
    'PRIVATE_SUPABASE_S3_BUCKET',
    process.env.PRIVATE_SUPABASE_S3_BUCKET || process.env.PRIVATE_SUPABASE_STORAGE_BUCKET
  );
  const region = requireEnv(
    'PRIVATE_SUPABASE_S3_REGION',
    process.env.PRIVATE_SUPABASE_S3_REGION ||
      process.env.PRIVATE_SUPABASE_STORAGE_REGION ||
      'us-east-1'
  );

  const supabaseUrl = (process.env.PRIVATE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const projectRef = supabaseUrl?.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co$/i)?.[1];

  const endpoint =
    process.env.PRIVATE_SUPABASE_S3_ENDPOINT?.trim() ||
    (projectRef
      ? `https://${projectRef}.storage.supabase.co/storage/v1/s3`
      : undefined);

  if (!endpoint) {
    throw new Error(
      'Supabase S3 endpoint required: set PRIVATE_SUPABASE_S3_ENDPOINT or PRIVATE_SUPABASE_URL (https://<ref>.supabase.co)'
    );
  }

  const publicBaseUrl =
    process.env.PUBLIC_SUPABASE_MEDIA_URL?.replace(/\/$/, '') ||
    process.env.PUBLIC_MEDIA_BASE_URL?.replace(/\/$/, '') ||
    (supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/${bucket}` : undefined);

  return {
    label: 'Supabase Storage (S3)',
    bucket,
    publicBaseUrl,
    client: new S3Client({
      region,
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    }),
  };
}

function createStorageConfig(target: UploadTarget): StorageConfig {
  return target === 'supabase' ? createSupabaseS3Config() : createR2Config();
}

async function objectAlreadyExistsWithSameSize(
  client: S3Client,
  bucket: string,
  key: string,
  localSize: number
): Promise<boolean> {
  try {
    const head = await client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    );
    return head.ContentLength === localSize;
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && '$metadata' in err
        ? (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        : undefined;
    if (statusCode === 404 || (err instanceof Error && err.name === 'NotFound')) {
      return false;
    }
    throw err;
  }
}

async function main() {
  const options = parseArgs();
  loadEnvFile(options.envFile);

  const sourceDir = options.sourceDir?.trim() ? options.sourceDir.trim() : getMarkdownArticlesDir();
  const absSourceDir = path.isAbsolute(sourceDir)
    ? path.normalize(sourceDir)
    : path.resolve(process.cwd(), sourceDir);
  if (!fsSync.existsSync(absSourceDir)) {
    throw new Error(`Media source directory not found: ${absSourceDir}`);
  }

  const { label, client, bucket, publicBaseUrl } = createStorageConfig(options.target);
  console.log(`[upload-media] target=${options.target} (${label}), bucket=${bucket}`);

  const allFiles = await collectFiles(absSourceDir);
  const imageFiles = allFiles.filter((file) => getContentType(file) !== null);

  if (imageFiles.length === 0) {
    console.log(`No images found under ${absSourceDir}`);
    return;
  }

  let uploaded = 0;
  let skipped = 0;

  for (const filePath of imageFiles) {
    const key = buildObjectKey(absSourceDir, filePath, options.prefix);
    const contentType = getContentType(filePath)!;
    const stat = await fs.stat(filePath);
    const fallbackUrl = `${options.target}://${bucket}/${key}`;
    const publicUrl = publicBaseUrl ? `${publicBaseUrl}/${key}` : fallbackUrl;

    if (options.dryRun) {
      console.log(`[dry-run] ${filePath} -> ${key} (${contentType}) => ${publicUrl}`);
      continue;
    }

    if (!options.force) {
      const exists = await objectAlreadyExistsWithSameSize(client, bucket, key, stat.size);
      if (exists) {
        skipped++;
        console.log(`Skipped (already present): ${key}`);
        continue;
      }
    }

    const body = await fs.readFile(filePath);

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      })
    );

    uploaded++;
    console.log(`Uploaded: ${key} -> ${publicUrl}`);
  }

  console.log(
    `Done (${options.target}). uploaded=${uploaded}, skipped=${skipped}, images=${imageFiles.length}`
  );
}

main().catch((err) => {
  console.error('Media upload failed:', err);
  process.exit(1);
});
