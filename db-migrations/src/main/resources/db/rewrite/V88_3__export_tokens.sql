-- V2 issues every link into the same revocable set, including retries after ambiguous delivery.
do $$
begin
    if current_schema() is distinct from 'howuliking_v2' then raise exception 'Expected the isolated rewrite schema'; end if;
end $$;
insert into data_export_download_tokens(export_id,token_hash)
select id,download_token_hash from data_exports
where download_token_hash is not null and state='READY' and expires_at>now()
on conflict do nothing;
alter table data_exports drop column download_token_hash;
