import { getSql } from "../db.ts";
import { PRINT_GRACE_HOURS, SWEEP_REMOVES } from "./limits.ts";
import { removeFile, type RemoveGuard } from "./store.server.ts";

/**
 * The daily cleanup of print files. A file is free when all of these hold:
 *   1. it is a finished print file, not already removed, made over a day ago;
 *   2. no piece names it, as its main file or in any spot, whoever made the piece;
 *   3. no order line carried it (order_files);
 *   4. no older order line without order_files rows names a piece by the file's maker while
 *      the file is no newer than that order. Orders from before order_files, practice and
 *      refunded ones too, so keep every older file of their maker.
 * A free file is marked on one run and its bytes go on a run at least a day later, only if it
 * is free still. A file that stops being free loses its mark, and a save that names a file
 * again takes its mark off at once (claimLiveFile). Two runs a day apart cover a checkout
 * that read a file just before its piece was saved again, before its order row was written.
 * While SWEEP_REMOVES is off a run marks and reports, and removes nothing.
 */

export type Tally = { count: number; bytes: number; oldestId: string | null };

export type SweepReport = {
  removes: boolean;
  /** Finished print files not removed. */
  live: Tally;
  /** Live files each rule keeps. One file can be kept by more than one rule. */
  kept: { young: Tally; named: Tally; ordered: Tally; legacy: Tally };
  /** Free files this run marked for the first time. */
  marked: Tally;
  /** Marks taken off files that are no longer free. */
  unmarked: number;
  /** Free files marked over a day ago: what this run removes, or would if it removed. */
  wouldRemove: Tally;
  removed: Tally;
  /** Files whose store failed to delete the bytes. Their rows are as they were. */
  failed: number;
  error?: string;
};

type Candidate = {
  id: string;
  bytes: number;
  marked: boolean;
  ripe: boolean;
  young: boolean;
  named: boolean;
  ordered: boolean;
  legacy: boolean;
};

const grace = `${PRINT_GRACE_HOURS} hours`;

/**
 * Every live print file with the rules that keep it, in one statement. The ids pieces name and
 * the makers older orders protect are each built once, then joined, never searched per file.
 */
const CANDIDATES = `
  with named as materialized (
    select print_file_id as id from designs where print_file_id is not null
    union
    select s.spot ->> 'printFileId'
    from designs d
    cross join lateral json_array_elements(
      case when d.spots_json like '[%' then d.spots_json::json else '[]'::json end
    ) as s(spot)
  ),
  lines as (
    select order_id, design_id, maker_id as owner_id from sale_splits
    union
    select o.id, d.id, d.user_id
    from orders o
    cross join lateral json_array_elements(
      case when o.items_json like '[%' then o.items_json::json else '[]'::json end
    ) as i(item)
    join designs d on d.id = i.item ->> 'designId'
  ),
  legacy as materialized (
    select l.owner_id, max(o.created_at) as until
    from lines l
    join orders o on o.id = l.order_id
    where not exists (
      select 1 from order_files x where x.order_id = l.order_id and x.design_id = l.design_id
    )
    group by l.owner_id
  )
  select f.id,
    coalesce(f.byte_size, octet_length(f.data_base64) * 3 / 4) as bytes,
    f.sweep_marked_at is not null as marked,
    coalesce(f.sweep_marked_at < now() - $1::interval, false) as ripe,
    f.created_at > now() - $1::interval as young,
    f.id in (select id from named where id is not null) as named,
    f.id in (select print_file_id from order_files) as ordered,
    exists (select 1 from legacy g where g.owner_id = f.user_id and f.created_at <= g.until) as legacy
  from print_files f
  where f.deleted_at is null and f.kind = 'print' and not f.upload_pending
  order by f.created_at, f.id
`;

/**
 * Checked again for one file in the statement that removes it: the mark is still a day old and
 * nothing came to name it since the run began. $2 is when the run read the names, $3 the grace.
 */
const STILL_FREE = `
  f.kind = 'print' and not f.upload_pending
  and f.created_at < now() - $3::interval
  and f.sweep_marked_at < now() - $3::interval
  and not exists (select 1 from designs d where d.print_file_id = f.id)
  and not exists (
    select 1 from designs d where d.updated_at >= $2::timestamptz and strpos(coalesce(d.spots_json, ''), f.id) > 0
  )
  and not exists (select 1 from order_files x where x.print_file_id = f.id)
  and not exists (
    select 1 from sale_splits s join orders o on o.id = s.order_id
    where s.maker_id = f.user_id and f.created_at <= o.created_at
      and not exists (select 1 from order_files x where x.order_id = s.order_id and x.design_id = s.design_id)
  )
`;

/** The removal guard for a run that read the names at `at`. */
export function stillFree(at: string): RemoveGuard {
  return { where: STILL_FREE, params: [at, grace] };
}

const empty = (): Tally => ({ count: 0, bytes: 0, oldestId: null });

/** Rows come oldest first, so the first one counted is the oldest. */
function add(tally: Tally, file: Candidate) {
  tally.count += 1;
  tally.bytes += Number(file.bytes) || 0;
  tally.oldestId ??= file.id;
}

const idList = (files: Candidate[]) => files.map((file) => file.id).join(",");

export async function sweepFiles(options: { limit: number; deadline: number }): Promise<SweepReport> {
  const report: SweepReport = {
    removes: SWEEP_REMOVES,
    live: empty(),
    kept: { young: empty(), named: empty(), ordered: empty(), legacy: empty() },
    marked: empty(),
    unmarked: 0,
    wouldRemove: empty(),
    removed: empty(),
    failed: 0,
  };
  try {
    const sql = await getSql();
    const [{ at } = { at: "" }] = await sql<{ at: string }>`select now()::text as at`;
    const files = await sql.query<Candidate>(CANDIDATES, [grace]);
    const unmark: Candidate[] = [];
    const mark: Candidate[] = [];
    const ripe: Candidate[] = [];
    for (const file of files) {
      add(report.live, file);
      if (file.young) add(report.kept.young, file);
      if (file.named) add(report.kept.named, file);
      if (file.ordered) add(report.kept.ordered, file);
      if (file.legacy) add(report.kept.legacy, file);
      const free = !file.young && !file.named && !file.ordered && !file.legacy;
      if (!free) {
        if (file.marked) unmark.push(file);
      } else if (!file.marked) {
        mark.push(file);
        add(report.marked, file);
      } else if (file.ripe) {
        ripe.push(file);
        add(report.wouldRemove, file);
      }
    }
    if (unmark.length > 0) {
      await sql`update print_files set sweep_marked_at = null where id = any(string_to_array(${idList(unmark)}, ','))`;
      report.unmarked = unmark.length;
    }
    if (mark.length > 0) {
      await sql`
        update print_files set sweep_marked_at = now()
        where id = any(string_to_array(${idList(mark)}, ',')) and sweep_marked_at is null and deleted_at is null
      `;
    }
    if (!SWEEP_REMOVES) return report;
    for (const file of ripe.slice(0, options.limit)) {
      if (Date.now() > options.deadline) break;
      try {
        if (await removeFile(file.id, stillFree(at))) add(report.removed, file);
      } catch (error) {
        report.failed += 1;
        console.error("file sweep", { id: file.id, error: error instanceof Error ? error.message : String(error) });
      }
    }
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    console.error("file sweep", { error: report.error });
  }
  return report;
}
