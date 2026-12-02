import type { R2Like } from "@/lib/cf/bindings";

export interface StorageFileInfo {
  id: string | null;
  name: string;
  created_at: string | null;
  metadata: { size: number };
}

type UploadBody = ArrayBuffer | ArrayBufferView | string;

function errMsg(err: unknown): { message: string } {
  return { message: err instanceof Error ? err.message : String(err) };
}

/** 기존 스토리지 클라이언트와 같은 호출 형태를 R2에 맞춰 제공한다. */
export function createStorage(bucket: R2Like, baseUrl: string) {
  return {
    from(bucketName: string) {
      void bucketName;
      return {
        async upload(
          path: string,
          body: UploadBody,
          options?: { contentType?: string; upsert?: boolean; cacheControl?: string },
        ) {
          try {
            if (options?.upsert === false && (await bucket.get(path))) {
              return { data: null, error: { message: "The resource already exists" } };
            }
            await bucket.put(path, body, {
              httpMetadata: { contentType: options?.contentType || "application/octet-stream" },
            });
            return { data: { path }, error: null };
          } catch (err) {
            return { data: null, error: errMsg(err) };
          }
        },
        getPublicUrl(path: string) {
          return { data: { publicUrl: `${baseUrl}/media/${path}` } };
        },
        async list(
          folder: string,
          options?: { limit?: number; offset?: number },
        ): Promise<{ data: StorageFileInfo[] | null; error: { message: string } | null }> {
          try {
            const prefix = folder ? `${folder.replace(/\/+$/, "")}/` : "";
            const all: StorageFileInfo[] = [];
            let cursor: string | undefined;
            do {
              const page = await bucket.list({ prefix, cursor, limit: 1000 });
              for (const obj of page.objects) {
                const name = obj.key.slice(prefix.length);
                if (!name || name.includes("/")) continue;
                all.push({
                  id: obj.key,
                  name,
                  created_at: obj.uploaded.toISOString(),
                  metadata: { size: obj.size },
                });
              }
              cursor = page.truncated ? page.cursor : undefined;
            } while (cursor);
            all.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
            const offset = options?.offset ?? 0;
            const limit = options?.limit ?? 100;
            return { data: all.slice(offset, offset + limit), error: null };
          } catch (err) {
            return { data: null, error: errMsg(err) };
          }
        },
        async remove(paths: string[]) {
          try {
            if (paths.length) await bucket.delete(paths);
            return { data: paths, error: null };
          } catch (err) {
            return { data: null, error: errMsg(err) };
          }
        },
      };
    },
  };
}
