/**
 * A small query builder over Postgres with the same chained shape the app
 * has always used (`db.from("proposals").select("*").eq("id", id)`), so the
 * routes read the same after the move from Supabase to Neon.
 *
 * Only what the app uses is supported. Table and column names are checked
 * against a strict pattern and quoted; every value is a bound parameter.
 */

export type DbError = { message: string; code?: string; details?: string };
// Rows come back untyped, as they did from supabase-js without generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = any;
export type DbResult<T = Row> = {
  data: T;
  error: DbError | null;
  count: number | null;
};

/** Runs one statement and returns its rows. Supplied by lib/db/server.ts. */
export type Runner = (sql: string, params: unknown[]) => Promise<Row[]>;

const IDENT = /^[a-z_][a-z0-9_]*$/;

export function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Invalid identifier: ${name}`);
  return `"${name}"`;
}

function columnList(cols: string): string {
  const trimmed = cols.trim();
  if (trimmed === "" || trimmed === "*") return "*";
  return trimmed
    .split(",")
    .map((c) => ident(c.trim()))
    .join(", ");
}

/** JSON columns: objects and arrays are sent as JSON text (pg would turn arrays into Postgres arrays). */
function toParam(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || value instanceof Date || Buffer.isBuffer(value))
    return value;
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

type Filter = { sql: (p: Params) => string };
type Mode = "select" | "insert" | "update" | "upsert" | "delete";

class Params {
  values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

function toError(err: unknown): DbError {
  if (err && typeof err === "object" && "message" in err) {
    const e = err as { message: string; code?: string; detail?: string };
    return { message: e.message, code: e.code, details: e.detail };
  }
  return { message: String(err) };
}

export class Query<T = Row[]> implements PromiseLike<DbResult<T>> {
  private mode: Mode = "select";
  private cols = "*";
  private returning: string | null = null;
  private filters: Filter[] = [];
  private orders: string[] = [];
  private limitN: number | null = null;
  private countMode: { head: boolean } | null = null;
  private payload: Record<string, unknown>[] = [];
  private conflict: { cols: string[]; ignore: boolean } | null = null;
  private expect: "many" | "single" | "maybe" = "many";

  constructor(
    private readonly run: Runner,
    private readonly table: string,
  ) {
    ident(table);
  }

  select(cols = "*", opts?: { count?: "exact"; head?: boolean }) {
    if (this.mode === "select") {
      this.cols = cols;
      if (opts?.count) this.countMode = { head: !!opts.head };
    } else {
      this.returning = cols;
    }
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]) {
    this.mode = "insert";
    this.payload = Array.isArray(values) ? values : [values];
    return this;
  }

  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    opts?: { onConflict?: string; ignoreDuplicates?: boolean },
  ) {
    this.mode = "upsert";
    this.payload = Array.isArray(values) ? values : [values];
    this.conflict = {
      cols: (opts?.onConflict ?? "id").split(",").map((c) => c.trim()),
      ignore: !!opts?.ignoreDuplicates,
    };
    return this;
  }

  update(values: Record<string, unknown>) {
    this.mode = "update";
    this.payload = [values];
    return this;
  }

  delete() {
    this.mode = "delete";
    return this;
  }

  private op(col: string, sqlOp: string, value: unknown) {
    const c = ident(col);
    this.filters.push({ sql: (p) => `${c} ${sqlOp} ${p.add(toParam(value))}` });
    return this;
  }

  eq(col: string, value: unknown) {
    return this.op(col, "=", value);
  }
  neq(col: string, value: unknown) {
    return this.op(col, "<>", value);
  }
  gt(col: string, value: unknown) {
    return this.op(col, ">", value);
  }
  gte(col: string, value: unknown) {
    return this.op(col, ">=", value);
  }
  lt(col: string, value: unknown) {
    return this.op(col, "<", value);
  }
  lte(col: string, value: unknown) {
    return this.op(col, "<=", value);
  }
  ilike(col: string, pattern: string) {
    return this.op(col, "ilike", pattern);
  }

  in(col: string, values: readonly unknown[]) {
    const c = ident(col);
    const list = [...values];
    this.filters.push({
      sql: (p) => (list.length ? `${c} = any(${p.add(list)})` : "false"),
    });
    return this;
  }

  is(col: string, value: null | boolean) {
    const c = ident(col);
    const v = value === null ? "null" : value ? "true" : "false";
    this.filters.push({ sql: () => `${c} is ${v}` });
    return this;
  }

  /** Only the form the app uses: .not(col, "is", null). */
  not(col: string, operator: "is", value: null) {
    if (operator !== "is" || value !== null)
      throw new Error("Unsupported not() filter");
    const c = ident(col);
    this.filters.push({ sql: () => `${c} is not null` });
    return this;
  }

  match(values: Record<string, unknown>) {
    for (const [k, v] of Object.entries(values)) this.eq(k, v);
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push(
      `${ident(col)} ${opts?.ascending === false ? "desc" : "asc"}`,
    );
    return this;
  }

  limit(n: number) {
    this.limitN = Math.max(0, Math.floor(n));
    return this;
  }

  single<R = Row>(): Query<R> {
    this.expect = "single";
    return this as unknown as Query<R>;
  }

  maybeSingle<R = Row>(): Query<R | null> {
    this.expect = "maybe";
    return this as unknown as Query<R | null>;
  }

  private where(p: Params): string {
    return this.filters.length
      ? ` where ${this.filters.map((f) => f.sql(p)).join(" and ")}`
      : "";
  }

  /** Builds the statement. Exposed for tests. */
  toSql(): {
    sql: string;
    params: unknown[];
    countSql?: { sql: string; params: unknown[] };
  } {
    const t = ident(this.table);
    const p = new Params();
    const ret =
      this.returning !== null ? ` returning ${columnList(this.returning)}` : "";

    if (this.mode === "select") {
      const tail =
        (this.orders.length ? ` order by ${this.orders.join(", ")}` : "") +
        (this.limitN !== null ? ` limit ${this.limitN}` : "");
      let countSql: { sql: string; params: unknown[] } | undefined;
      if (this.countMode) {
        const cp = new Params();
        countSql = {
          sql: `select count(*)::int as count from ${t}${this.where(cp)}`,
          params: cp.values,
        };
      }
      return {
        sql: `select ${columnList(this.cols)} from ${t}${this.where(p)}${tail}`,
        params: p.values,
        countSql,
      };
    }

    if (this.mode === "insert" || this.mode === "upsert") {
      const keys = [...new Set(this.payload.flatMap((r) => Object.keys(r)))];
      if (!keys.length) throw new Error("Nothing to insert");
      const cols = keys.map(ident).join(", ");
      const rows = this.payload
        .map(
          (r) =>
            `(${keys.map((k) => (k in r ? p.add(toParam(r[k])) : "default")).join(", ")})`,
        )
        .join(", ");
      let conflict = "";
      if (this.mode === "upsert" && this.conflict) {
        const target = this.conflict.cols.map(ident).join(", ");
        const updates = keys.filter((k) => !this.conflict!.cols.includes(k));
        conflict =
          this.conflict.ignore || !updates.length
            ? ` on conflict (${target}) do nothing`
            : ` on conflict (${target}) do update set ${updates
                .map((k) => `${ident(k)} = excluded.${ident(k)}`)
                .join(", ")}`;
      }
      return {
        sql: `insert into ${t} (${cols}) values ${rows}${conflict}${ret}`,
        params: p.values,
      };
    }

    if (this.mode === "update") {
      const entries = Object.entries(this.payload[0]).filter(
        ([, v]) => v !== undefined,
      );
      if (!entries.length) throw new Error("Nothing to update");
      const set = entries
        .map(([k, v]) => `${ident(k)} = ${p.add(toParam(v))}`)
        .join(", ");
      return {
        sql: `update ${t} set ${set}${this.where(p)}${ret}`,
        params: p.values,
      };
    }

    return { sql: `delete from ${t}${this.where(p)}${ret}`, params: p.values };
  }

  private async execute(): Promise<DbResult> {
    try {
      if (
        this.mode !== "select" &&
        this.mode !== "insert" &&
        this.mode !== "upsert" &&
        !this.filters.length
      ) {
        throw new Error(`Refusing ${this.mode} without a filter`);
      }
      const { sql, params, countSql } = this.toSql();
      let count: number | null = null;
      if (countSql) {
        const [c] = await this.run(countSql.sql, countSql.params);
        count = Number(c?.count ?? 0);
        if (this.countMode?.head) return { data: null, error: null, count };
      }
      const rows = await this.run(sql, params);
      const returnsRows = this.mode === "select" || this.returning !== null;
      if (!returnsRows) return { data: null, error: null, count };
      if (this.expect === "many") return { data: rows, error: null, count };
      if (rows.length > 1) {
        return {
          data: null,
          error: { message: "More than one row returned", code: "PGRST116" },
          count,
        };
      }
      if (rows.length === 0 && this.expect === "single") {
        return {
          data: null,
          error: { message: "No rows returned", code: "PGRST116" },
          count,
        };
      }
      return { data: rows[0] ?? null, error: null, count };
    } catch (err) {
      return { data: null, error: toError(err), count: null };
    }
  }

  then<A = DbResult<T>, B = never>(
    onfulfilled?: ((value: DbResult<T>) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return (this.execute() as Promise<DbResult<T>>).then(
      onfulfilled,
      onrejected,
    );
  }
}

/** Calls a database function with named arguments, like supabase.rpc(). */
export async function callFunction(
  run: Runner,
  fn: string,
  args: Record<string, unknown>,
): Promise<DbResult> {
  try {
    const p = new Params();
    const named = Object.entries(args)
      .map(([k, v]) => `${ident(k)} => ${p.add(toParam(v))}`)
      .join(", ");
    const rows = await run(
      `select public.${ident(fn)}(${named}) as result`,
      p.values,
    );
    return { data: rows[0]?.result ?? null, error: null, count: null };
  } catch (err) {
    return { data: null, error: toError(err), count: null };
  }
}
