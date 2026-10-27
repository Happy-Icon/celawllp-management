
create policy "members read documents files" on storage.objects for select to authenticated using (bucket_id='documents' and public.is_firm_member(auth.uid()));
create policy "members upload documents files" on storage.objects for insert to authenticated with check (bucket_id='documents' and public.is_firm_member(auth.uid()));
create policy "admins delete documents files" on storage.objects for delete to authenticated using (bucket_id='documents' and public.has_role(auth.uid(),'admin'));
