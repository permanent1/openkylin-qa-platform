import { createHash, randomUUID } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { ArtifactKind } from '@openkylin/contracts';

const maxBytes = 16 * 1024 * 1024;
export type ArtifactWrite = {
  id: string; kind: ArtifactKind; availability: 'AVAILABLE' | 'NOT_CAPTURED' | 'UPLOAD_FAILED' | 'RESTRICTED';
  key?: string; length?: number; sha256?: string;
};

export class EvidenceStorage {
  private readonly client: S3Client;
  constructor(endpoint: string, private readonly bucket: string, accessKeyId: string, secretAccessKey: string) {
    this.client = new S3Client({ endpoint, region: process.env.S3_REGION || 'us-east-1', forcePathStyle: true,
      maxAttempts: 1, credentials: { accessKeyId, secretAccessKey } });
  }

  static fromEnvironment() {
    const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
    if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) throw new Error('执行器需要配置 MinIO 证据存储');
    return new EvidenceStorage(S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY);
  }

  async save(variantId: string, kind: ArtifactKind, body?: Buffer): Promise<ArtifactWrite> {
    const id = randomUUID();
    if (!body) return { id, kind, availability: 'NOT_CAPTURED' };
    if (body.length > maxBytes) return { id, kind, availability: 'RESTRICTED' };
    const sha256 = createHash('sha256').update(body).digest('hex');
    const key = 'execution/' + variantId + '/' + id;
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body }), { abortSignal: AbortSignal.timeout(2500) });
      return { id, kind, availability: 'AVAILABLE', key, length: body.length, sha256 };
    } catch {
      return { id, kind, length: body.length, sha256, availability: 'UPLOAD_FAILED' };
    }
  }

  async read(key: string) {
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal: AbortSignal.timeout(2500) });
    if (!object.Body || !object.ContentLength || object.ContentLength > maxBytes) {
      object.Body?.transformToWebStream().cancel().catch(() => {});
      throw new Error('Invalid evidence object');
    }
    return Buffer.from(await object.Body.transformToByteArray());
  }

  close() { this.client.destroy(); }
}
