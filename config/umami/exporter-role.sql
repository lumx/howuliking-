-- Run inside the dedicated Umami database. The secret is supplied through the psql process environment.
\set ON_ERROR_STOP on
\getenv exporter_password RATING_PRODUCT_EXPORT_PASSWORD
begin;
select 'create role product_exporter login' where not exists(select 1 from pg_roles where rolname='product_exporter') \gexec
alter role product_exporter password :'exporter_password';
grant connect, temporary on database umami to product_exporter;
grant usage on schema public to product_exporter;
grant select(website_id,name,deleted_at) on website to product_exporter;
grant select,insert,delete on session,website_event to product_exporter;
grant update(created_at) on session to product_exporter;
commit;
