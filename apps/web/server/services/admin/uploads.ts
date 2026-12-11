import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PutObjectCommand, S3Client, type S3ClientConfig } from '@aws-sdk/client-s3';
import { ApiError, LOGO_PATH_PREFIX, LOGO_UPLOAD, loadStorageEnv } from '@kiskis/shared';

const EXT_BY_TYPE = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;
type LogoType = keyof typeof EXT_BY_TYPE;
const TYPE_BY_EXT: Record<string, LogoType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

/** Определяет тип по сигнатуре файла (заявленный `Content-Type` не доверяем). */
export function sniffImageType(b: Uint8Array): LogoType | null {
  const eq = (off: number, sig: number[]) => sig.every((v, i) => b[off + i] === v);
  if (b.length >= 8 && eq(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (b.length >= 3 && eq(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (b.length >= 12 && eq(0, [0x52, 0x49, 0x46, 0x46]) && eq(8, [0x57, 0x45, 0x42, 0x50]))
    return 'image/webp';
  return null;
}

export interface LogoStorage {
  /** Сохраняет файл и возвращает URL для `homeLogoUrl` / `awayLogoUrl`. */
  put(name: string, bytes: Uint8Array, contentType: LogoType): Promise<string>;
}

class LocalLogoStorage implements LogoStorage {
  constructor(private readonly dir: string) {}
  async put(name: string, bytes: Uint8Array): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(path.join(this.dir, name), bytes, { flag: 'wx' });
    return `${LOGO_PATH_PREFIX}${name}`;
  }
}

class S3LogoStorage implements LogoStorage {
  private readonly client: S3Client;
  constructor(
    private readonly bucket: string,
    private readonly publicBase: string,
    cfg: S3ClientConfig,
  ) {
    this.client = new S3Client(cfg);
  }
  async put(name: string, bytes: Uint8Array, contentType: LogoType): Promise<string> {
    const key = `logos/${name}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
    return `${this.publicBase.replace(/\/+$/, '')}/${key}`;
  }
}

let override: LogoStorage | null = null;
export function setLogoStorage(s: LogoStorage | null): void {
  override = s;
}

export function getLogoStorage(): LogoStorage {
  if (override) return override;
  const env = loadStorageEnv();
  if (env.S3_BUCKET) {
    return new S3LogoStorage(env.S3_BUCKET, env.S3_PUBLIC_BASE_URL!, {
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID!,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
      },
    });
  }
  return new LocalLogoStorage(path.resolve(env.UPLOADS_DIR, 'logos'));
}

/** Валидирует (тип по сигнатуре, ≤ 1 МБ, без SVG) и сохраняет логотип. Журнал не пишется (API_CONTRACT §6). */
export async function uploadLogo(file: File | null): Promise<{ url: string }> {
  if (!file || typeof file.arrayBuffer !== 'function')
    throw new ApiError('VALIDATION_ERROR', 'multipart field "file" is required');
  if (file.size === 0) throw new ApiError('VALIDATION_ERROR', 'File is empty');
  if (file.size > LOGO_UPLOAD.maxBytes)
    throw new ApiError('VALIDATION_ERROR', `File is larger than ${LOGO_UPLOAD.maxBytes} bytes`);
  if (!(LOGO_UPLOAD.mimeTypes as readonly string[]).includes(file.type))
    throw new ApiError('VALIDATION_ERROR', 'Only image/png, image/jpeg, image/webp are allowed');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const real = sniffImageType(bytes);
  if (!real || real !== file.type)
    throw new ApiError('VALIDATION_ERROR', 'File content does not match its declared image type');
  const name = `${randomBytes(16).toString('hex')}.${EXT_BY_TYPE[real]}`;
  return { url: await getLogoStorage().put(name, bytes, real) };
}

/** Чтение локально сохранённого логотипа для публичной раздачи; `null`, если имя неверно или файла нет. */
export async function readLocalLogo(
  name: string,
): Promise<{ bytes: Buffer; contentType: LogoType } | null> {
  const m = /^[a-f0-9]{32}\.(png|jpg|webp)$/.exec(name);
  if (!m) return null;
  try {
    const bytes = await readFile(path.resolve(loadStorageEnv().UPLOADS_DIR, 'logos', name));
    return { bytes, contentType: TYPE_BY_EXT[m[1]!]! };
  } catch {
    return null;
  }
}
