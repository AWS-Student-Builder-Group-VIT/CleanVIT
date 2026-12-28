-- The same access rules as 20261227010000_rls_policies, written so they stay fast with 30,000 students.
-- (SELECT f()) is worked out once per query; a bare f() is worked out again for every row.

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT policyname, tablename FROM pg_policies WHERE schemaname = current_schema() AND 'cleanvit_user' = ANY(roles) LOOP
    EXECUTE format('DROP POLICY %I ON %I', r.policyname, r.tablename);
  END LOOP;
END $$;
DROP FUNCTION app_request(text);
DROP FUNCTION app_request_row(text, text, text, text);
DROP FUNCTION app_manages_user(text);
DROP FUNCTION app_manages_room(text);

-- Rooms in a supervisor's blocks (none for everyone else).
CREATE FUNCTION app_managed_rooms() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ SELECT id FROM "Room" WHERE "blockId" = ANY((SELECT app_blocks())::text[]) $$;
-- People a supervisor looks after: living in, moving into, working in, or booking in their block.
CREATE FUNCTION app_managed_users() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ WITH mine AS MATERIALIZED (SELECT app_blocks() AS blocks),
    rooms AS MATERIALIZED (SELECT id FROM "Room" WHERE "blockId" = ANY((SELECT blocks FROM mine)::text[]))
    SELECT id FROM "User" WHERE "blockId" = ANY((SELECT blocks FROM mine)::text[])
    UNION SELECT "userId" FROM "StudentProfile" WHERE "roomId" IN (SELECT id FROM rooms)
    UNION SELECT "userId" FROM "RoomChangeRequest" WHERE "requestedRoomId" IN (SELECT id FROM rooms)
    UNION SELECT "createdById" FROM "Request" WHERE "createdById" IS NOT NULL AND "blockId" = ANY((SELECT blocks FROM mine)::text[]) $$;

-- Admins and Superadmin: everything.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' LOOP
    EXECUTE format('CREATE POLICY admin_all ON %I TO cleanvit_user USING ((SELECT app_is_admin())) WITH CHECK ((SELECT app_is_admin()))', r.tablename);
  END LOOP;
END $$;

-- Campus layout is shared by everyone. (Floor groups are created and locked as the owner.)
CREATE POLICY everyone_read ON "Block" FOR SELECT TO cleanvit_user USING (true);
CREATE POLICY everyone_read ON "Room" FOR SELECT TO cleanvit_user USING (true);
CREATE POLICY everyone_read ON "TimeSlotConfig" FOR SELECT TO cleanvit_user USING (true);
CREATE POLICY everyone_read ON "FloorGroup" FOR SELECT TO cleanvit_user USING (true);
-- Row locks (FOR SHARE/UPDATE) count as UPDATE: allow locking, never changing (WITH CHECK false).
CREATE POLICY lock_only ON "Block" FOR UPDATE TO cleanvit_user USING ((SELECT app_user_id()) IS NOT NULL) WITH CHECK (false);
CREATE POLICY lock_only ON "Room" FOR UPDATE TO cleanvit_user USING ((SELECT app_user_id()) IS NOT NULL) WITH CHECK (false);
CREATE POLICY supervisor_block ON "Block" FOR UPDATE TO cleanvit_user USING (id = ANY((SELECT app_blocks())::text[]));
CREATE POLICY supervisor_rooms ON "Room" TO cleanvit_user
  USING ("blockId" = ANY((SELECT app_blocks())::text[])) WITH CHECK ("blockId" = ANY((SELECT app_blocks())::text[]));

-- People.
CREATE POLICY own_row ON "User" TO cleanvit_user USING (id = (SELECT app_user_id())) WITH CHECK (id = (SELECT app_user_id()));
CREATE POLICY supervisor_read ON "User" FOR SELECT TO cleanvit_user
  USING (cardinality((SELECT app_blocks())) > 0 AND (role::text <> 'STUDENT' OR "blockId" = ANY((SELECT app_blocks())::text[]) OR id IN (SELECT app_managed_users())));
CREATE POLICY supervisor_students ON "User" FOR UPDATE TO cleanvit_user
  USING (role::text IN ('STUDENT', 'CLEANER') AND id IN (SELECT app_managed_users()));
CREATE POLICY supervisor_staff ON "User" FOR INSERT TO cleanvit_user
  WITH CHECK (role::text = 'CLEANER' AND "blockId" = ANY((SELECT app_blocks())::text[]));
CREATE POLICY own_row ON "SupervisorBlock" FOR SELECT TO cleanvit_user USING ("userId" = (SELECT app_user_id()));

-- A student reads their profile; changes go through the API's approval rules.
CREATE POLICY own_row ON "StudentProfile" FOR SELECT TO cleanvit_user USING ("userId" = (SELECT app_user_id()));
CREATE POLICY supervisor_block ON "StudentProfile" TO cleanvit_user
  USING ("roomId" IN (SELECT app_managed_rooms())) WITH CHECK ("roomId" IN (SELECT app_managed_rooms()));
CREATE POLICY own_read ON "RoomChangeRequest" FOR SELECT TO cleanvit_user USING ("userId" = (SELECT app_user_id()));
CREATE POLICY own_add ON "RoomChangeRequest" FOR INSERT TO cleanvit_user
  WITH CHECK ("userId" = (SELECT app_user_id()) AND status::text = 'PENDING');
CREATE POLICY supervisor_block ON "RoomChangeRequest" TO cleanvit_user
  USING ("requestedRoomId" IN (SELECT app_managed_rooms()) OR "userId" IN (SELECT app_managed_users()))
  WITH CHECK ("requestedRoomId" IN (SELECT app_managed_rooms()) OR "userId" IN (SELECT app_managed_users()));

-- Requests and their history. A student's are their own and their room's (roommates share them).
CREATE POLICY visible ON "Request" FOR SELECT TO cleanvit_user
  USING ((SELECT app_is_admin()) OR "createdById" = (SELECT app_user_id()) OR "assignedCleanerId" = (SELECT app_user_id())
    OR "roomId" = (SELECT app_room()) OR "blockId" = ANY((SELECT app_blocks())::text[]) OR "roomId" IN (SELECT app_managed_rooms()));
CREATE POLICY book ON "Request" FOR INSERT TO cleanvit_user
  WITH CHECK (("createdById" = (SELECT app_user_id()) AND ("roomId" IS NULL OR "roomId" = (SELECT app_room()))) OR "blockId" = ANY((SELECT app_blocks())::text[]));
CREATE POLICY change ON "Request" FOR UPDATE TO cleanvit_user
  USING ((SELECT app_is_admin()) OR "createdById" = (SELECT app_user_id()) OR "assignedCleanerId" = (SELECT app_user_id())
    OR "roomId" = (SELECT app_room()) OR "blockId" = ANY((SELECT app_blocks())::text[]) OR "roomId" IN (SELECT app_managed_rooms()));
CREATE POLICY visible ON "RequestEvent" FOR SELECT TO cleanvit_user USING (EXISTS (SELECT 1 FROM "Request" r WHERE r.id = "requestId"));
CREATE POLICY add ON "RequestEvent" FOR INSERT TO cleanvit_user WITH CHECK (EXISTS (SELECT 1 FROM "Request" r WHERE r.id = "requestId") AND "actorId" = (SELECT app_user_id()));
CREATE POLICY visible ON "AssignmentHistory" FOR SELECT TO cleanvit_user USING (EXISTS (SELECT 1 FROM "Request" r WHERE r.id = "requestId"));
CREATE POLICY change ON "AssignmentHistory" FOR UPDATE TO cleanvit_user USING (EXISTS (SELECT 1 FROM "Request" r WHERE r.id = "requestId"));
CREATE POLICY staff_add ON "AssignmentHistory" FOR INSERT TO cleanvit_user
  WITH CHECK (EXISTS (SELECT 1 FROM "Request" r WHERE r.id = "requestId") AND (SELECT app_role()) <> 'STUDENT');
CREATE POLICY visible ON "Feedback" FOR SELECT TO cleanvit_user USING (EXISTS (SELECT 1 FROM "Request" r WHERE r.id = "requestId"));
CREATE POLICY add ON "Feedback" FOR INSERT TO cleanvit_user
  WITH CHECK (EXISTS (SELECT 1 FROM "Request" r WHERE r.id = "requestId") AND "authorId" = (SELECT app_user_id()) AND "authorRole"::text = (SELECT app_role()));

-- Personal data.
CREATE POLICY own_row ON "Session" FOR SELECT TO cleanvit_user USING ("userId" = (SELECT app_user_id()));
CREATE POLICY own_end ON "Session" FOR UPDATE TO cleanvit_user USING ("userId" = (SELECT app_user_id())) WITH CHECK ("userId" = (SELECT app_user_id()));
CREATE POLICY supervisor_end ON "Session" TO cleanvit_user USING ("userId" IN (SELECT app_managed_users()));
CREATE POLICY own_row ON "PushSubscription" TO cleanvit_user USING ("userId" = (SELECT app_user_id())) WITH CHECK ("userId" = (SELECT app_user_id()));
CREATE POLICY own_row ON "StudentTimetable" TO cleanvit_user USING ("userId" = (SELECT app_user_id())) WITH CHECK ("userId" = (SELECT app_user_id()));
CREATE POLICY supervisor_read ON "StudentTimetable" FOR SELECT TO cleanvit_user USING ("userId" IN (SELECT app_managed_users()));
CREATE POLICY own_row ON "TimetableEntry" TO cleanvit_user
  USING (EXISTS (SELECT 1 FROM "StudentTimetable" s WHERE s.id = "timetableId" AND s."userId" = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM "StudentTimetable" s WHERE s.id = "timetableId" AND s."userId" = (SELECT app_user_id())));
CREATE POLICY supervisor_read ON "TimetableEntry" FOR SELECT TO cleanvit_user
  USING (EXISTS (SELECT 1 FROM "StudentTimetable" s WHERE s.id = "timetableId" AND s."userId" IN (SELECT app_managed_users())));
CREATE POLICY own_add ON "AuditLog" FOR INSERT TO cleanvit_user WITH CHECK ("actorId" = (SELECT app_user_id()));
CREATE POLICY own_read ON "AuditLog" FOR SELECT TO cleanvit_user USING ("actorId" = (SELECT app_user_id()));
