alter table data_exports add column download_token_hash char(64);

-- Ready exports from the earlier flow need a replacement email containing the secret.
update data_exports
set email_sent_at=null, email_after=now(), recipient_email=null
where state='READY' and expires_at>now();

update data_exports set recipient_email=null where state='REVIEW';
