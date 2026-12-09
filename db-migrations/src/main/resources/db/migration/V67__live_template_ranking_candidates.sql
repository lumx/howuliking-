create index template_listed_rating_balance on templates(id) where listed and rating_count>0;
create index template_pending_ratings on template_stat_buckets(template_id) where ratings>0;
