import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * S3, for files too large to pass through the host: it refuses any request
 * body over about 4.5 MB, so a big upload goes from the app straight to S3 on
 * a presigned URL and this server only signs the URL and checks the result.
 *
 * Configure in .env:
 *   AWS_REGION                e.g. ap-south-1
 *   AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY
 *   STAFF_RECORDINGS_BUCKET   the bucket the call recordings go in
 *
 * The bucket stays private: nothing in it is reachable without a signed URL.
 */

let client;
function s3() {
  if (!client) {
    client = new S3Client({
      region: process.env.AWS_REGION || 'ap-south-1',
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
      },
    });
  }
  return client;
}

export function recordingsBucket() {
  return process.env.STAFF_RECORDINGS_BUCKET || '';
}

/** Whether S3 is set up for call recordings. */
export function s3Configured() {
  return Boolean(recordingsBucket() && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

/** A URL the app can PUT one file to, with that exact content type and size. */
export function presignPut(key, { contentType, size, expiresIn = 600 }) {
  return getSignedUrl(
    s3(),
    new PutObjectCommand({ Bucket: recordingsBucket(), Key: key, ContentType: contentType, ContentLength: size }),
    { expiresIn }
  );
}

/** Upload a file from this server (small files that already came through it). */
export async function putObject(key, body, contentType) {
  await s3().send(new PutObjectCommand({ Bucket: recordingsBucket(), Key: key, Body: body, ContentType: contentType }));
}

/** A short-lived URL to play or download a file. */
export function presignGet(key, { expiresIn = 600, contentType } = {}) {
  return getSignedUrl(
    s3(),
    new GetObjectCommand({ Bucket: recordingsBucket(), Key: key, ...(contentType ? { ResponseContentType: contentType } : {}) }),
    { expiresIn }
  );
}

/** The object's size and type, or null when it is not there. */
export async function headObject(key) {
  try {
    const res = await s3().send(new HeadObjectCommand({ Bucket: recordingsBucket(), Key: key }));
    return { size: Number(res.ContentLength || 0), contentType: res.ContentType || '' };
  } catch (err) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return null;
    throw err;
  }
}

/** Delete a file; a missing one is not an error. */
export async function deleteObject(key) {
  try {
    await s3().send(new DeleteObjectCommand({ Bucket: recordingsBucket(), Key: key }));
  } catch (err) {
    console.warn('s3 delete failed', key, err?.message);
  }
}
