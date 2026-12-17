alter table friend_requests add constraint friend_requests_status
    check (status in ('PENDING','ACCEPTED','DECLINED','BLOCKED','CANCELLED')) not valid;
alter table friend_requests validate constraint friend_requests_status;
