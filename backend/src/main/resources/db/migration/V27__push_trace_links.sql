-- Diagnostic context lives only as long as the outstanding notification work.
alter table notification_intents add column origin_trace_id varchar(32), add column origin_span_id varchar(16);
alter table push_deliveries add column origin_trace_id varchar(32), add column origin_span_id varchar(16);
