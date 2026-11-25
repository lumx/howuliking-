-- Use the same word boundaries for indexing and query construction.
create function template_title_text(value text) returns text
    language sql immutable strict parallel safe
    return btrim(regexp_replace(value, '[^[:alnum:]]+', ' ', 'g'));

create index template_title_keywords on templates using gin
    (to_tsvector('simple', template_title_text(name))) where listed;
create index template_title_exact on templates(lower(name), id desc) where listed;
drop index template_title_words;

-- The first request key is already stored on the template. Keep subsequent
-- successful copy keys until the saved copy itself is deleted.
create table template_copy_replays (
    owner_id uuid not null references accounts on delete cascade,
    request_key text not null,
    fingerprint text not null,
    copy_id uuid not null references templates on delete cascade,
    primary key(owner_id, request_key)
);
create index template_copy_replays_copy on template_copy_replays(copy_id);

create table template_ranking_refresh (
    singleton boolean primary key check (singleton),
    due_at timestamptz not null
);
insert into template_ranking_refresh values (true, now());
