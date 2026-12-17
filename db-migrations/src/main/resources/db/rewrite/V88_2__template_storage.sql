-- Only the isolated rewrite schema may replace the V88 relations.
do $$
begin
    if current_schema() <> 'howuliking_v2' then raise exception 'Expected the isolated rewrite schema'; end if;
    if exists (select from template_questions group by template_id
               having min(position)<>0 or max(position)<>count(*)-1) then
        raise exception 'Template question positions must be contiguous and zero-based';
    end if;
end $$;

create function valid_template_prompts(prompts text[]) returns boolean
language sql immutable strict parallel safe as $$
    select cardinality(prompts) between 1 and 10
        and array_ndims(prompts)=1 and array_lower(prompts,1)=1
        and not exists (select from unnest(prompts) p where p is null or length(p)>120
            or p !~ U&'[^[:space:]\0085\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]')
$$;
alter table templates add column prompts text[];
update templates t set prompts=array(select q.prompt::text from template_questions q
                                    where q.template_id=t.id order by q.position);
alter table templates alter column prompts set not null,
    add constraint template_prompt_bounds check(valid_template_prompts(prompts));
drop view moderation_visible_templates;
alter table templates drop column question_count;
alter table templates add column question_count integer generated always as (cardinality(prompts)) stored;
create view moderation_visible_templates as
select t.* from templates t where not exists(select from moderation_holds h where
    h.surface='TEMPLATE' and h.target_id=t.id and h.revision=t.edit_revision);

drop table template_questions;
create view template_questions as
select t.id as template_id,(q.ordinality-1)::integer as position,q.prompt
from templates t cross join lateral unnest(t.prompts) with ordinality q(prompt,ordinality);

create table template_interactions (
    account_id uuid not null references accounts(id) on delete cascade,
    template_id uuid not null references templates(id) on delete cascade,
    saved boolean not null default false,
    favourite boolean not null default false,
    stars smallint check (stars between 1 and 5),
    primary key(account_id,template_id),
    check (saved or favourite),
    check (saved or stars is null)
);
create index template_interactions_source on template_interactions(template_id);

-- V41 balances already include these receipts. Install the delta trigger after the copy.
insert into template_interactions(account_id,template_id,saved,favourite,stars)
select account_id,template_id,s.account_id is not null,f.account_id is not null,r.stars
from template_saves s full join template_favourites f using(account_id,template_id)
left join template_ratings r using(account_id,template_id);
drop table template_ratings,template_saves,template_favourites;
create view template_saves as select account_id,template_id from template_interactions where saved;
create view template_favourites as select account_id,template_id from template_interactions where favourite;
create view template_ratings as select account_id,template_id,stars from template_interactions where stars is not null;

create or replace function adjust_template_counts() returns trigger language plpgsql as $$
declare
    target uuid := coalesce(new.template_id,old.template_id);
    actor uuid;
    ratings integer := 0;
    stars bigint := 0;
    favourites integer := 0;
    uses bigint := 0;
begin
    case tg_table_name
    when 'template_interactions' then
        actor := coalesce(new.account_id,old.account_id);
        ratings := (new.stars is not null)::integer-(old.stars is not null)::integer;
        stars := coalesce(new.stars,0)-coalesce(old.stars,0);
        favourites := coalesce(new.favourite,false)::integer-coalesce(old.favourite,false)::integer;
    when 'template_use_contributions' then
        actor := coalesce(new.audience_id,old.audience_id);
        uses := coalesce(new.uses,0)-coalesce(old.uses,0);
    end case;
    if ratings=0 and stars=0 and favourites=0 and uses=0 then return null; end if;
    insert into template_stat_buckets as b(template_id,bucket,ratings,stars,favourites,uses)
        select t.id,get_byte(uuid_send(actor),15) & 31,ratings,stars,favourites,uses
        from templates t where t.id=target
    on conflict (template_id,bucket) do update set ratings=b.ratings+excluded.ratings,
        stars=b.stars+excluded.stars,favourites=b.favourites+excluded.favourites,uses=b.uses+excluded.uses;
    return null;
end $$;
create trigger count_template_interactions after insert or update or delete on template_interactions
    for each row execute function adjust_template_counts();
