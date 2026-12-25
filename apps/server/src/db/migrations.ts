export interface Migration {
  id: string;
  sql: string;
}

// Expand then contract: the old container keeps serving during a redeploy, so a release may only add
// to the schema. Removing a column or table waits for a later release. Never edit an applied migration.
export const MIGRATIONS: Migration[] = [
  {
    id: '001_accounts_and_results',
    sql: `
create table users (
  id uuid primary key default gen_random_uuid(),
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table identities (
  provider text not null check (provider = 'google'),
  provider_user_id text not null,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (provider, provider_user_id)
);

create table sessions (
  token_hash bytea primary key,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user_id_idx on sessions(user_id);
create index sessions_expires_at_idx on sessions(expires_at);

create table game_results (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  game_id text not null,
  mode text not null check (mode in ('solitaire','multiplayer')),
  outcome text not null check (outcome in ('won','lost','abandoned')),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_ms int not null,
  turns int not null,
  player_count int not null,
  cards_total int not null,
  cards_left int not null,
  my_cards_played int not null,
  my_total_movement int not null,
  my_special_plays int not null,
  my_nas_cheats int not null,
  hand_size int not null,
  min_cards_per_turn int not null,
  max_card int not null,
  settings jsonb not null,
  unique (user_id, game_id)
);
create index game_results_user_ended_idx on game_results(user_id, ended_at desc);
`
  },
  {
    // Whether the player chose their name (typed one, or accepted the suggestion) rather than being handed a random one.
    // Existing accounts start false, so they are asked once.
    id: '002_name_confirmed',
    sql: `alter table users add column name_confirmed boolean not null default false;`
  },
  {
    // Cheats used in a game, by kind. my_nas_cheats keeps the count from before: it is the old card swap, which is a
    // trade, so reads add the two. Defaults of 0 let a container from before this keep inserting while this one is live.
    id: '003_cheats_in_results',
    sql: `
alter table game_results
  add column my_skips int not null default 0,
  add column my_trades int not null default 0,
  add column my_lookups int not null default 0,
  add column my_hints int not null default 0;
`
  },
  {
    // Games being played, saved so they survive a restart. Rejoin tokens are kept only as hashes. A row is deleted when its
    // game ends or is abandoned, and anything untouched for a day is purged.
    id: '004_live_games',
    sql: `
create table live_games (
  game_id text primary key,
  state jsonb not null,
  seat_users jsonb not null,
  token_hashes jsonb not null,
  run_id text,
  version int not null,
  updated_at timestamptz not null
);
create index live_games_updated_idx on live_games(updated_at);
`
  },
  {
    // Facts the profile page and its badges need. Nullable and without defaults: a row written before this has no such
    // fact, which is different from a fact that is zero. The old container names its columns, so it keeps inserting.
    id: '005_profile_facts',
    sql: `
alter table game_results
  add column robot_count smallint,
  add column my_undos int,
  add column my_reactions int,
  add column played_last_card boolean;
`
  },
  {
    // Lifelines and mark follows, counted from this release on. Nullable: a row from before has no count, which is unknown, not zero.
    id: '006_lifelines_and_follows',
    sql: `
alter table game_results
  add column my_lifelines int,
  add column my_mark_follows int;
`
  },
  {
    // The Daily Deal: one score per account per day, kept without names so the day's spread can be shown to everyone.
    id: '007_daily_results',
    sql: `
create table daily_results (
  day date not null,
  user_id uuid not null references users(id) on delete cascade,
  score int not null check (score between 0 and 100),
  created_at timestamptz not null default now(),
  primary key (day, user_id)
);
`
  },
  {
    // What the table robot remembers of a game being played: the moves and marks since the deal. Nullable: a game without it is played on by the
    // older robot. A container from before this names its columns and leaves this one as it was, so on loading it is checked against the state.
    id: '008_live_robot_log',
    sql: 'alter table live_games add column robot_log jsonb;'
  },
  {
    // Last Ten, the daily puzzle: totals per day and finishing times per puzzle. Nothing in them is about a person.
    id: '009_last_ten_counts',
    sql: `
create table last_ten_counts (
  day date not null,
  puzzle_no int not null check (puzzle_no > 0),
  event text not null check (event in ('start','finish','share','visit','nextDay','nextWeek')),
  place text not null check (place in ('site','embed','reddit')),
  n bigint not null,
  primary key (day, puzzle_no, event, place)
);

create table last_ten_times (
  puzzle_no int not null check (puzzle_no > 0),
  band smallint not null check (band between 0 and 7),
  n bigint not null,
  primary key (puzzle_no, band)
);
`
  },
  {
    // Last Ten by player: one row for each browser (a random number it made up) at each puzzle, joined to an account when its
    // owner signs in. took_ms is the server's own measure from start to finish, for the board; seconds is the player's clock,
    // which stops while the page is out of view. bar says why a play cannot be on the board. imported: a result made before
    // the server was told of plays, kept for the owner's calendar only.
    // An address is kept only as a keyed hash that is different for every puzzle, and for two days.
    id: '010_last_ten_plays',
    sql: `
create table last_ten_plays (
  puzzle_no int not null check (puzzle_no > 0),
  player uuid not null,
  user_id uuid references users(id) on delete cascade,
  place text not null check (place in ('site','embed')),
  started_at timestamptz not null,
  finished_at timestamptz,
  took_ms int,
  seconds int,
  backs int,
  checks int,
  wrong text,
  bar text check (bar in ('address','again','late','begun','quick')),
  imported boolean not null default false,
  primary key (puzzle_no, player)
);
create index last_ten_plays_user_idx on last_ten_plays(user_id, puzzle_no) where user_id is not null;
create index last_ten_plays_player_idx on last_ten_plays(player);

create table last_ten_addresses (
  puzzle_no int not null,
  address_hash bytea not null,
  primary key (puzzle_no, address_hash)
);
`
  },
  {
    // Set on the site owner's account once Google has confirmed its address: a keyed hash, never the address.
    id: '011_owner_mark',
    sql: `alter table users add column owner_mark bytea;`
  },
  {
    // Games played in the full game: totals per day, by kind of game, never who. players and robots are 0 for solitaire. signed_in: whether anyone at
    // the game was. Kinds and levels are listed in shared-types (play-counts.ts) and checked there, so a new one needs no migration.
    id: '012_play_counts',
    sql: `
create table play_counts (
  day date not null,
  kind text not null,
  event text not null check (event in ('start','won','lost')),
  level text not null,
  players smallint not null,
  robots smallint not null,
  signed_in boolean not null,
  n bigint not null,
  primary key (day, kind, event, level, players, robots, signed_in)
);
create index game_results_ended_idx on game_results(ended_at);
`
  }
];
