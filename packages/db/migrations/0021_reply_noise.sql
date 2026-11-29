-- the owner, 27 Sep: a typed reply that is only a link or only numbers ("786", a YouTube link) is
-- noise. It is kept, as the record that the person replied, but ignored: hidden from Replies and
-- never sent to the AI unsubscribe check. The live rule is isNoiseReply() in meta-webhooks/process.ts.
update inbound_messages
   set is_ignored = true,
       opt_out_check = case when opt_out_check in ('pending', 'unsure') then null else opt_out_check end,
       opt_out_reason = case when opt_out_check in ('pending', 'unsure') then 'Only a link or only numbers, so ignored' else opt_out_reason end
 where type = 'text' and text_body is not null and not is_ignored and not is_opt_out
   and (btrim(text_body) ~* '^((https?://|www\.)\S+)(\s+(https?://|www\.)\S+)*$'
        or btrim(text_body) ~ '^[0-9][0-9\s.,+#*-]*$');
