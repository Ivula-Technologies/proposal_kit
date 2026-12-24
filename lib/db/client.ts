import { getPool } from "@/lib/db/pool";
import {
  Query,
  callFunction,
  type DbResult,
  type Runner,
} from "@/lib/db/query";

/**
 * A database handle. Owner handles (createServiceClient) see every row and
 * are only used after a route has checked who is asking. User handles run
 * each statement as the app_user role with the person's id set, so the
 * row-level security policies in db/schema.sql decide what they see.
 */
export interface Db {
  from(table: string): Query;
  rpc(fn: string, args: Record<string, unknown>): Promise<DbResult>;
  storage: Storage;
}

export interface StoredFile {
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface Bucket {
  upload(
    path: string,
    body: Buffer | Uint8Array,
    opts?: { contentType?: string },
  ): Promise<{
    data: { path: string } | null;
    error: { message: string } | null;
  }>;
  download(
    path: string,
  ): Promise<{ data: StoredFile | null; error: { message: string } | null }>;
  remove(
    paths: string[],
  ): Promise<{ data: null; error: { message: string } | null }>;
}

interface Storage {
  from(bucket: string): Bucket;
}

export const ownerRunner: Runner = async (sql, params) => {
  const { rows } = await getPool().query(sql, params);
  return rows;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function userRunner(userId: string | null): Runner {
  if (userId !== null && !UUID.test(userId)) throw new Error("Invalid user id");
  // One round trip to start (the id is a checked UUID, so it is safe inline),
  // one for the statement, one to commit.
  const start = `begin; set local role app_user; select set_config('request.jwt.claim.sub', '${userId ?? ""}', true);`;
  return async (sql, params) => {
    const client = await getPool().connect();
    try {
      await client.query(start);
      const { rows } = await client.query(sql, params);
      await client.query("commit");
      return rows;
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };
}

function message(err: unknown) {
  return { message: err instanceof Error ? err.message : String(err) };
}

function storageFor(run: Runner): Storage {
  return {
    from(bucket: string): Bucket {
      return {
        async upload(path, body, opts) {
          try {
            await run(
              "insert into files (bucket, path, content, content_type) values ($1, $2, $3, $4)",
              [
                bucket,
                path,
                Buffer.from(body),
                opts?.contentType ?? "application/octet-stream",
              ],
            );
            return { data: { path }, error: null };
          } catch (err) {
            return { data: null, error: message(err) };
          }
        },
        async download(path) {
          try {
            const rows = await run(
              "select content from files where bucket = $1 and path = $2",
              [bucket, path],
            );
            const content: Buffer | undefined = rows[0]?.content;
            if (!content)
              return { data: null, error: { message: "Not found" } };
            return {
              data: {
                arrayBuffer: async () =>
                  content.buffer.slice(
                    content.byteOffset,
                    content.byteOffset + content.byteLength,
                  ) as ArrayBuffer,
              },
              error: null,
            };
          } catch (err) {
            return { data: null, error: message(err) };
          }
        },
        async remove(paths) {
          try {
            await run(
              "delete from files where bucket = $1 and path = any($2)",
              [bucket, paths],
            );
            return { data: null, error: null };
          } catch (err) {
            return { data: null, error: message(err) };
          }
        },
      };
    },
  };
}

export function makeDb(run: Runner): Db {
  return {
    from: (table) => new Query(run, table),
    rpc: (fn, args) => callFunction(run, fn, args),
    storage: storageFor(run),
  };
}
