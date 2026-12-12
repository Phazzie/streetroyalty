import { getSql, type Sql } from "../db.ts";
import {
  checkBio,
  checkDisplayName,
  checkHandle,
  handleCandidate,
  handleFromName,
  handleSkeleton,
  isHouseName,
  isReservedHandle,
  normalizeHandle,
  NAME_MAX,
} from "./handles.ts";
import { isFirstPage, type PageAsk } from "./paging.ts";
import { piecesFor } from "./rack.server.ts";
import { storeKit, storeOwner } from "../brand/store-kit.ts";
import { readStoreKit } from "../brand/store-kit.server.ts";
import type { StoreLook } from "../stores/look.ts";
import { storeFace, type StoreFace } from "./store-face.ts";
import type { MakerProfile, RackPiece } from "./types.ts";

export type ProfileRow = {
  user_id: string;
  handle: string;
  display_name: string;
  bio: string;
  created_at: string;
  /** When the handle last changed; null until the first rename. */
  handle_changed_at?: string | Date | null;
};

type ProfileStatsRow = ProfileRow & {
  pieces: number;
  followers: number;
  following: number;
  crowns: number;
  followed_by_me: boolean;
};

async function profileOf(sql: Sql, userId: string): Promise<ProfileRow | null> {
  const rows = await sql<ProfileRow>`select * from profiles where user_id = ${userId}`;
  return rows[0] ?? null;
}

/**
 * Every account gets a maker profile the first time one is needed. The handle comes
 * from the account's name, with digits added until it is free and not reserved.
 */
export async function ensureProfile(userId: string): Promise<ProfileRow> {
  const sql = await getSql();
  const existing = await profileOf(sql, userId);
  if (existing) return existing;

  const users = await sql<{ name: string | null; email: string | null }>`
    select "name", "email" from "user" where "id" = ${userId}
  `;
  const user = users[0];
  if (!user) throw new Error("That account does not exist.");
  const accountName = String(user.name ?? "").trim();
  // Sign-up falls back to the part of the email before the @ when no name is typed. That
  // is private, so it never becomes a public name or handle. The maker picks one on /me.
  const mailbox = String(user.email ?? "")
    .split("@")[0]
    ?.trim()
    .toLowerCase();
  const fromEmail =
    accountName.includes("@") || (Boolean(mailbox) && accountName.toLowerCase() === mailbox);
  const rawName = fromEmail ? "" : accountName;
  const named = checkDisplayName(rawName.slice(0, NAME_MAX));
  const displayName = named.ok ? named.value : "Maker";
  // An account called "Admin", "Shop" or "Street Royalty" does not get @admin2: it starts as a plain maker.
  const derived = handleFromName(rawName);
  const base = isHouseName(derived) || isReservedHandle(derived) ? "maker" : derived;

  for (let attempt = 0; attempt < 40; attempt += 1) {
    // The first tries count up (ada, ada2, ada3). After that the number is drawn at random,
    // so a crowded name like "maker" still lands in a try or two however many there are.
    const handle =
      attempt < 8
        ? handleCandidate(base, attempt)
        : handleCandidate(base, 99 + Math.floor(Math.random() * 999_900));
    if (isReservedHandle(handle) || isHouseName(handle)) continue;
    if (await lookAlikeTaken(sql, handleSkeleton(handle), userId)) continue;
    const made = await sql<ProfileRow>`
      insert into profiles (user_id, handle, display_name)
      values (${userId}, ${handle}, ${displayName})
      on conflict do nothing
      returning *
    `;
    if (made[0]) return made[0];
    // Nothing came back: either the handle is taken, or another request made this profile first.
    const raced = await profileOf(sql, userId);
    if (raced) return raced;
  }
  throw new Error("Could not find a free handle. Pick one on your maker page.");
}

async function profileStats(
  sql: Sql,
  viewerId: string | null,
  where: { handle: string } | { userId: string },
): Promise<ProfileStatsRow | null> {
  const viewer = viewerId ?? "";
  const handle = "handle" in where ? where.handle : "";
  const userId = "userId" in where ? where.userId : "";
  const rows = await sql<ProfileStatsRow>`
    select p.*,
      (select count(*) from designs d
        where d.user_id = p.user_id and d.status = 'published')::int as pieces,
      (select count(*) from follows f where f.maker_id = p.user_id)::int as followers,
      (select count(*) from follows f where f.follower_id = p.user_id)::int as following,
      (select count(*) from crowns c join designs d on d.id = c.design_id
        where d.user_id = p.user_id and d.status = 'published')::int as crowns,
      exists(
        select 1 from follows f where f.maker_id = p.user_id and f.follower_id = ${viewer}
      ) as followed_by_me
    from profiles p
    where (${handle}::text <> '' and p.handle = ${handle})
       or (${userId}::text <> '' and p.user_id = ${userId})
  `;
  return rows[0] ?? null;
}

function toProfile(row: ProfileStatsRow, viewerId: string | null): MakerProfile {
  return {
    handle: row.handle,
    name: row.display_name,
    bio: row.bio,
    joinedAt: String(row.created_at),
    pieces: Number(row.pieces),
    followers: Number(row.followers),
    following: Number(row.following),
    crowns: Number(row.crowns),
    followedByMe: Boolean(row.followed_by_me),
    isMe: viewerId != null && viewerId === row.user_id,
  };
}

/** The signed-in maker's own profile, made on first visit. */
export async function myProfile(userId: string): Promise<MakerProfile> {
  await ensureProfile(userId);
  const sql = await getSql();
  const row = await profileStats(sql, userId, { userId });
  if (!row) throw new Error("Your maker page did not load.");
  return toProfile(row, userId);
}

export type MakerShop = {
  maker: MakerProfile;
  /** One page of their pieces, newest first. */
  pieces: RackPiece[];
  /** More pieces after this page: ask again with `after: next`. */
  more: boolean;
  next: string | null;
  look: StoreLook;
  face: StoreFace;
};

/**
 * A maker's shop window: who they are and a page of what they have on the rack (48 unless
 * `limit` asks for fewer). A handle its maker left, while it is still held for them, answers
 * `{ moved }` with their handle today.
 */
export async function makerPage(
  viewerId: string | null,
  rawHandle: string,
  page: PageAsk = {},
): Promise<MakerShop | { moved: string }> {
  const handle = normalizeHandle(rawHandle);
  const first = isFirstPage(page);
  // The label's own shops are made on first visit, like the rack. Other makers don't wait on it.
  const { MAKERS } = await import("../label/launch.ts");
  if (first && Object.values(MAKERS).some((maker) => maker.handle === handle)) {
    const { ensureLabelStock } = await import("../label/stock.server.ts");
    await ensureLabelStock();
  }
  const sql = await getSql();
  const row = handle ? await profileStats(sql, viewerId, { handle }) : null;
  if (!row) {
    const moved = handle ? await movedTo(sql, handle) : null;
    if (moved) return { moved };
    throw new Error("No maker goes by that handle.");
  }
  const { pieces, more, next } = await piecesFor({
    ...page,
    viewerId,
    sort: "fresh",
    makerId: row.user_id,
  });
  // One read for the look and the kit. With no store yet a house shop still wears its file
  // kit, and anyone else the default face and the plain look.
  const store =
    (await readStoreKit(row.user_id)) ??
    storeKit(null, storeOwner(row.user_id, row.display_name, row));
  const look = store.look;
  // The window hangs pieces from this page only: the pages read the look from the first.
  const live = new Set(pieces.map((piece) => piece.id));
  return {
    maker: toProfile(row, viewerId),
    pieces,
    more,
    next,
    look: { ...look, lead: look.lead.filter((id) => live.has(id)) },
    face: storeFace(store.kit),
  };
}

function isUniqueViolation(reason: unknown): boolean {
  if (typeof reason !== "object" || reason === null) return false;
  const code = "code" in reason ? String(reason.code) : "";
  const message = "message" in reason ? String(reason.message) : "";
  return code === "23505" || /duplicate key|unique constraint/i.test(message);
}

type ProfileInput = { name?: unknown; handle?: unknown; bio?: unknown };

/** Change your own name, handle and bio. The row is always the caller's. */
export async function updateProfile(userId: string, input: ProfileInput): Promise<MakerProfile> {
  return saveProfileFrom(userId, await ensureProfile(userId), input);
}

/**
 * The save itself, from the row as the caller read it. Exported for tests, which pass a stale
 * read to stand in for two saves that overlap.
 */
export async function saveProfileFrom(
  userId: string,
  current: Awaited<ReturnType<typeof ensureProfile>>,
  input: ProfileInput,
): Promise<MakerProfile> {
  const name = checkDisplayName(String(input.name ?? current.display_name));
  if (!name.ok) throw new Error(name.error);
  const bio = checkBio(String(input.bio ?? current.bio));
  if (!bio.ok) throw new Error(bio.error);

  let handle = current.handle;
  const wanted = normalizeHandle(String(input.handle ?? current.handle));
  const renaming = wanted !== current.handle;
  if (renaming) {
    const checked = checkHandle(wanted);
    if (!checked.ok) throw new Error(checked.error);
    handle = checked.value;
  }

  const sql = await getSql();
  const taken = await sql<{ user_id: string }>`
    select user_id from profiles where handle = ${handle} and user_id <> ${userId}
  `;
  if (taken.length > 0) throw new Error("That handle is taken. Try another.");
  // Your own handle, or one held for you, may come back in any spelling.
  if (renaming && (await lookAlikeTaken(sql, handleSkeleton(handle), userId)))
    throw new Error("That handle is too close to one that's taken. Try another.");
  let saved: { user_id: string }[];
  try {
    // A new handle at most once a day, decided in the same statement so two saves can't both pass.
    saved = await sql<{ user_id: string }>`
      update profiles
      set handle = ${handle}, display_name = ${name.value}, bio = ${bio.value},
        handle_changed_at = case when ${renaming}::boolean then now() else handle_changed_at end
      where user_id = ${userId}
        -- Only over the handle this save read, so an overlapping rename is never undone and
        -- never skips its hold.
        and handle = ${current.handle}
        and (not ${renaming}::boolean
          or handle_changed_at is null
          or handle_changed_at <= now() - interval '1 day')
      returning user_id
    `;
  } catch (reason: unknown) {
    if (isUniqueViolation(reason)) throw new Error("That handle is taken. Try another.");
    throw reason;
  }
  if (saved.length === 0) {
    const now = await sql<{ handle: string }>`select handle from profiles where user_id = ${userId}`;
    if (now[0]?.handle !== current.handle)
      throw new Error("Your profile changed in another window. Reload and try again.");
    throw new Error("You can change your handle once a day. Try again tomorrow.");
  }
  if (renaming)
    await holdOldHandle(sql, userId, {
      old: current.handle,
      // Read back as a Date or as text depending on the driver; either goes back in as a param.
      takenAt: current.handle_changed_at ?? current.created_at,
      next: handle,
    });
  return myProfile(userId);
}

const HOLD_DAYS = 90;
const HOLDS_KEPT = 3;

/**
 * True when someone else has a handle that reads the same as this skeleton, or a live hold
 * on one. Two people choosing look-alikes in the same second can both land; that is accepted.
 */
async function lookAlikeTaken(sql: Sql, skeleton: string, userId: string): Promise<boolean> {
  const rows = await sql<{ hit: number }>`
    select 1 as hit from profiles where handle_skeleton = ${skeleton} and user_id <> ${userId}
    union all
    select 1 as hit from handle_holds
    where skeleton = ${skeleton} and user_id <> ${userId} and held_until > now()
    limit 1
  `;
  return rows.length > 0;
}

/**
 * Keep the handle a maker just left for them, so nobody else can pass for them under it:
 * 90 days, or for good when a piece went on the rack while that handle was theirs (printed
 * tags carry the handle, `?m=` on /tag). At most three of each kind: a fourth kept-for-good
 * hold turns the oldest one into a 90-day hold from now, and past three 90-day holds the one
 * running out first goes. Taking a held handle back ends its hold. Another maker's live hold
 * is never taken over. The rename already landed, so a failed write is logged, never thrown.
 */
async function holdOldHandle(
  sql: Sql,
  userId: string,
  { old, takenAt, next }: { old: string; takenAt: string | Date; next: string },
): Promise<void> {
  try {
    // A design's updated_at is set when it is published; a later edit can only move it on.
    const published = await sql<{ hit: number }>`
      select 1 as hit from designs
      where user_id = ${userId} and status = 'published' and updated_at >= ${takenAt}::timestamptz
      limit 1
    `;
    const forGood = published.length > 0;
    await sql`
      insert into handle_holds (handle, user_id, held_until)
      values (
        ${old},
        ${userId},
        case when ${forGood}::boolean then 'infinity'::timestamptz
          else now() + make_interval(days => ${HOLD_DAYS}::int) end
      )
      on conflict (handle) do update
      set user_id = excluded.user_id, held_until = excluded.held_until, created_at = now()
      where handle_holds.user_id = excluded.user_id or handle_holds.held_until <= now()
    `;
    await sql`delete from handle_holds where handle = ${next} and user_id = ${userId}`;
    await sql`
      update handle_holds set held_until = now() + make_interval(days => ${HOLD_DAYS}::int)
      where user_id = ${userId} and held_until = 'infinity'::timestamptz
        and handle not in (
          select handle from handle_holds
          where user_id = ${userId} and held_until = 'infinity'::timestamptz
          order by created_at desc, handle
          limit ${HOLDS_KEPT}::int
        )
    `;
    await sql`
      delete from handle_holds
      where user_id = ${userId} and held_until <> 'infinity'::timestamptz
        and handle not in (
          select handle from handle_holds
          where user_id = ${userId} and held_until <> 'infinity'::timestamptz
            and held_until > now()
          order by held_until desc, handle
          limit ${HOLDS_KEPT}::int
        )
    `;
  } catch (reason: unknown) {
    const code =
      typeof reason === "object" && reason !== null && "code" in reason
        ? String(reason.code)
        : "unknown";
    console.error(`[makers] an old handle's hold was not written (${code})`);
  }
}

/**
 * The handle today of whoever a live hold on this handle is kept for. A hold leads there
 * for its first 90 days only, kept-for-good ones too: after that it still keeps the handle
 * from anyone else, but a maker who moved on is no longer findable under it.
 */
async function movedTo(sql: Sql, handle: string): Promise<string | null> {
  const rows = await sql<{ handle: string }>`
    select p.handle from handle_holds h join profiles p on p.user_id = h.user_id
    where h.handle = ${handle} and h.held_until > now()
      and h.created_at > now() - make_interval(days => ${HOLD_DAYS}::int)
  `;
  const moved = rows[0]?.handle ?? null;
  return moved && moved !== handle ? moved : null;
}

/**
 * Follow or unfollow a maker. With `want` left out it flips; with it set, the call
 * lands on that state however many times it is sent.
 */
export async function toggleFollow(
  userId: string,
  rawHandle: string,
  want?: boolean,
): Promise<{ following: boolean; followers: number }> {
  const sql = await getSql();
  const handle = normalizeHandle(rawHandle);
  const makers = await sql<{ user_id: string }>`
    select user_id from profiles where handle = ${handle}
  `;
  const maker = makers[0];
  if (!maker) throw new Error("No maker goes by that handle.");
  if (maker.user_id === userId) throw new Error("You cannot follow yourself.");
  // A follow names you in the maker's activity, so you get a maker name of your own first.
  await ensureProfile(userId);

  const already = await sql<{ follower_id: string }>`
    select follower_id from follows where follower_id = ${userId} and maker_id = ${maker.user_id}
  `;
  const following = want ?? already.length === 0;
  if (following) {
    await sql`
      insert into follows (follower_id, maker_id) values (${userId}, ${maker.user_id})
      on conflict do nothing
    `;
  } else {
    await sql`delete from follows where follower_id = ${userId} and maker_id = ${maker.user_id}`;
  }
  const counts = await sql<{ count: number }>`
    select count(*)::int as count from follows where maker_id = ${maker.user_id}
  `;
  return { following, followers: Number(counts[0]?.count ?? 0) };
}
