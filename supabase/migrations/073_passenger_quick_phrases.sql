-- 073: one-tap phrases on the passenger's phone (talk.html): "Stop here", "Turn left", "Help!"… Already translated on
-- the phone, so no translation service is used. pax_msgs.quick says which phrase it was (the tablet shows "help" in red).
-- Same rules as 072: carries its company, server only. Safe to run more than once.
alter table pax_msgs add column if not exists quick text check (quick ~ '^[a-z]{1,20}$');
