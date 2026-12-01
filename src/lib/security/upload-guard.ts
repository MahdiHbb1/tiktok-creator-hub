export type UploadBucket = 'assets-permanent' | 'inputs-ephemeral';
export type StorageBucket = UploadBucket | 'renders-public';
export type UploadSource = 'pwa' | 'telegram';
export type UploadErrorCode = 'SIZE_EXCEEDED' | 'INVALID_TYPE' | 'MAGIC_MISMATCH';

export type ValidateUploadResult =
  | { ok: true; detectedMime: string }
  | { ok: false; code: UploadErrorCode; messageId: string };

const MB = 1024 * 1024;
const MAX_ASSET_BYTES = 5 * MB;
const MAX_TELEGRAM_BYTES = 20 * MB;
const MAX_PWA_INPUT_BYTES = 50 * MB;

const ALLOWED_MIMES_BY_BUCKET: Record<UploadBucket, ReadonlySet<string>> = {
  'assets-permanent': new Set(['image/jpeg', 'image/png', 'image/webp']),
  'inputs-ephemeral': new Set([
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'audio/mp4',
    'audio/m4a',
    'audio/x-m4a',
    'audio/ogg',
    'audio/opus',
    'audio/webm',
    'audio/mpeg',
    'audio/mp3',
  ]),
};

const VALID_STORAGE_BUCKETS: ReadonlySet<StorageBucket> = new Set([
  'assets-permanent',
  'inputs-ephemeral',
  'renders-public',
]);

function normalizeMime(mime: string): string {
  return mime.split(';')[0].trim().toLowerCase();
}

function getMaxBytes(bucket: UploadBucket, source: UploadSource): number {
  if (bucket === 'assets-permanent') {
    return MAX_ASSET_BYTES;
  }
  return source === 'telegram' ? MAX_TELEGRAM_BYTES : MAX_PWA_INPUT_BYTES;
}

function matchesBytes(bytes: Uint8Array, offset: number, signature: number[]): boolean {
  if (bytes.length < offset + signature.length) {
    return false;
  }
  for (let i = 0; i < signature.length; i++) {
    if (bytes[offset + i] !== signature[i]) {
      return false;
    }
  }
  return true;
}

function detectContainerMime(
  bytes: Uint8Array,
  declaredMime: string,
): string | null {
  // JPEG: FF D8 FF
  if (matchesBytes(bytes, 0, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47
  if (matchesBytes(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    matchesBytes(bytes, 0, [0x52, 0x49, 0x46, 0x46]) &&
    matchesBytes(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return 'image/webp';
  }
  // ISO BMFF (MP4 / MOV / M4A): ....ftyp
  if (matchesBytes(bytes, 4, [0x66, 0x74, 0x79, 0x70])) {
    const brand =
      bytes.length >= 12
        ? String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
        : '';
    if (brand === 'qt  ') {
      return 'video/quicktime';
    }
    if (brand === 'M4A ' || brand === 'M4B ') {
      if (declaredMime === 'audio/m4a' || declaredMime === 'audio/x-m4a') {
        return declaredMime;
      }
      return 'audio/mp4';
    }
    if (
      declaredMime === 'video/quicktime' ||
      declaredMime === 'audio/mp4' ||
      declaredMime === 'audio/m4a' ||
      declaredMime === 'audio/x-m4a'
    ) {
      return declaredMime;
    }
    return 'video/mp4';
  }
  // OGG / Opus: OggS
  if (matchesBytes(bytes, 0, [0x4f, 0x67, 0x67, 0x53])) {
    return declaredMime === 'audio/opus' ? 'audio/opus' : 'audio/ogg';
  }
  // WEBM (EBML): 1A 45 DF A3
  if (matchesBytes(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) {
    return declaredMime === 'audio/webm' ? 'audio/webm' : 'video/webm';
  }
  // MP3: ID3 or MPEG-1 Layer III frame sync (FF FB / FF F3 / FF F2)
  if (
    matchesBytes(bytes, 0, [0x49, 0x44, 0x33]) ||
    matchesBytes(bytes, 0, [0xff, 0xfb]) ||
    matchesBytes(bytes, 0, [0xff, 0xf3]) ||
    matchesBytes(bytes, 0, [0xff, 0xf2])
  ) {
    return declaredMime === 'audio/mp3' ? 'audio/mp3' : 'audio/mpeg';
  }
  return null;
}

function isCompatibleMime(declaredMime: string, detectedMime: string): boolean {
  if (declaredMime === detectedMime) {
    return true;
  }
  if (
    detectedMime === 'video/quicktime' &&
    declaredMime === 'video/mp4'
  ) {
    return true;
  }
  if (
    detectedMime === 'audio/mp4' &&
    (declaredMime === 'audio/m4a' || declaredMime === 'audio/x-m4a')
  ) {
    return true;
  }
  return false;
}

/**
 * Validates file size limits, bucket MIME allowlists, and real magic-byte signatures.
 */
export function validateUploadFile(input: {
  bytes: Uint8Array;
  declaredMime: string;
  bucket: UploadBucket;
  source?: UploadSource;
}): ValidateUploadResult {
  const source: UploadSource = input.source ?? 'pwa';
  const maxBytes = getMaxBytes(input.bucket, source);

  if (input.bytes.byteLength > maxBytes) {
    const maxMb = Math.round(maxBytes / MB);
    return {
      ok: false,
      code: 'SIZE_EXCEEDED',
      messageId: `Ukuran file melebihi batas maksimal ${maxMb} MB.`,
    };
  }

  const declaredMime = normalizeMime(input.declaredMime);
  const allowedMimes = ALLOWED_MIMES_BY_BUCKET[input.bucket];
  if (!allowedMimes.has(declaredMime)) {
    return {
      ok: false,
      code: 'INVALID_TYPE',
      messageId: 'Tipe file tidak diizinkan untuk bucket penyimpanan ini.',
    };
  }

  const detectedMime = detectContainerMime(input.bytes, declaredMime);
  if (!detectedMime || !isCompatibleMime(declaredMime, detectedMime)) {
    return {
      ok: false,
      code: 'MAGIC_MISMATCH',
      messageId: 'Isi file tidak cocok dengan tipe MIME yang dideklarasikan.',
    };
  }

  return { ok: true, detectedMime };
}

function hasUnsafePathToken(value: string): boolean {
  if (
    !value ||
    value.includes('\0') ||
    value.includes('\\') ||
    value.startsWith('/') ||
    value.includes('..')
  ) {
    return true;
  }
  const segments = value.split('/');
  return segments.some((seg) => seg === '' || seg === '.' || seg === '..');
}

/**
 * Ensures a storage object key is strictly scoped to `{creatorId}/...` with no path traversal.
 */
export function assertCreatorStoragePath(
  storagePath: string,
  creatorId: string,
  allowedBucket: StorageBucket,
): string {
  if (!VALID_STORAGE_BUCKETS.has(allowedBucket)) {
    throw new Error(`Invalid storage bucket: ${allowedBucket}`);
  }
  if (
    !creatorId ||
    creatorId.includes('/') ||
    creatorId.includes('\\') ||
    creatorId.includes('..') ||
    creatorId.includes('\0')
  ) {
    throw new Error('Invalid creatorId for storage path');
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(storagePath);
  } catch {
    throw new Error('Malformed URI encoding in storage path');
  }

  if (hasUnsafePathToken(storagePath) || hasUnsafePathToken(decodedPath)) {
    throw new Error('Unsafe storage path rejected');
  }

  const segments = storagePath.split('/');
  if (segments.length < 2 || segments[0] !== creatorId) {
    throw new Error('Storage path must be prefixed by the owning creatorId');
  }

  return storagePath;
}
