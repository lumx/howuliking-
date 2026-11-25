alter table templates add column edit_revision bigint not null default 1;

-- Content edits set updated_at even when only questions or tags change.
-- Counter triggers do not update any of these columns.
create function advance_template_edit_revision() returns trigger language plpgsql as $$
begin
    new.edit_revision = old.edit_revision + 1;
    return new;
end $$;
create trigger advance_template_edit_revision before update of updated_at,listed,visibility,public_token on templates
    for each row execute function advance_template_edit_revision();

-- Hard deletion locks the edition before cascading to its use contributions.
-- Take the same locks in deterministic order before withdrawing a grant.
create or replace function clear_template_measurement() returns trigger language plpgsql as $$
begin
    perform t.id from templates t join template_use_contributions c on c.template_id=t.id
        where c.audience_id=old.audience_id order by t.id for no key update of t;
    delete from template_use_contributions where audience_id=old.audience_id;
    if tg_op='DELETE' then return old; end if;
    return new;
end $$;
create trigger clear_deleted_template_measurement before delete on product_consent
    for each row execute function clear_template_measurement();
