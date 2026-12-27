-- Row Level Security for the cleanvit_user role, which the API switches to for signed-in requests.
-- The table owner is exempt (login, timers and migrations keep working).
-- Needs CREATEROLE. Without it, first run as an admin:
--   CREATE ROLE cleanvit_user NOLOGIN; GRANT cleanvit_user TO <the API's database user>;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cleanvit_user') THEN
    CREATE ROLE cleanvit_user NOLOGIN;
  END IF;
  -- Lets this user SET ROLE to it.
  IF NOT pg_has_role(current_user, 'cleanvit_user', 'MEMBER') OR current_setting('server_version_num')::int >= 160000 THEN
    EXECUTE format('GRANT cleanvit_user TO %I', current_user);
  END IF;
END $$;

DO $$ DECLARE r record; BEGIN
  -- Replaces any earlier policies for this role.
  FOR r IN SELECT policyname, tablename FROM pg_policies WHERE schemaname = current_schema() AND 'cleanvit_user' = ANY(roles) LOOP
    EXECUTE format('DROP POLICY %I ON %I', r.policyname, r.tablename);
  END LOOP;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO cleanvit_user', current_schema());
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO cleanvit_user', r.tablename);
  END LOOP;
END $$;

-- Who is asking. SECURITY DEFINER reads past RLS, so policies cannot recurse.
CREATE OR REPLACE FUNCTION app_user_id() RETURNS text LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '') $$;
CREATE OR REPLACE FUNCTION app_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ SELECT role::text FROM "User" WHERE id = app_user_id() AND "isActive" $$;
CREATE OR REPLACE FUNCTION app_is_admin() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT COALESCE(app_role() IN ('ADMIN', 'SUPERADMIN'), false) $$;
CREATE OR REPLACE FUNCTION app_room() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ SELECT "roomId" FROM "StudentProfile" WHERE "userId" = app_user_id() $$;
-- A supervisor's blocks (empty for everyone else).
CREATE OR REPLACE FUNCTION app_blocks() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ SELECT COALESCE(array_agg(b), '{}') FROM (
    SELECT "blockId" AS b FROM "User" WHERE id = app_user_id() AND "blockId" IS NOT NULL
    UNION SELECT "blockId" FROM "SupervisorBlock" WHERE "userId" = app_user_id()
  ) x WHERE app_role() = 'SUPERVISOR' $$;
CREATE OR REPLACE FUNCTION app_manages_room(room text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ SELECT EXISTS (SELECT 1 FROM "Room" WHERE id = room AND "blockId" = ANY(app_blocks())) $$;
-- A person a supervisor looks after: living in, moving into, working in, or booking in their block.
CREATE OR REPLACE FUNCTION app_manages_user(uid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ SELECT cardinality(app_blocks()) > 0 AND (
    EXISTS (SELECT 1 FROM "User" WHERE id = uid AND "blockId" = ANY(app_blocks()))
    OR EXISTS (SELECT 1 FROM "StudentProfile" WHERE "userId" = uid AND app_manages_room("roomId"))
    OR EXISTS (SELECT 1 FROM "RoomChangeRequest" WHERE "userId" = uid AND app_manages_room("requestedRoomId"))
    OR EXISTS (SELECT 1 FROM "Request" WHERE "createdById" = uid AND "blockId" = ANY(app_blocks()))) $$;
CREATE OR REPLACE FUNCTION app_request_row(creator text, room text, block text, cleaner text) RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT COALESCE(app_is_admin() OR creator = app_user_id() OR cleaner = app_user_id()
    OR room = app_room() OR block = ANY(app_blocks()) OR app_manages_room(room), false) $$;
CREATE OR REPLACE FUNCTION app_request(rid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT
  AS $$ SELECT EXISTS (SELECT 1 FROM "Request" r WHERE r.id = rid
    AND app_request_row(r."createdById", r."roomId", r."blockId", r."assignedCleanerId")) $$;

-- Admins and Superadmin: everything.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' LOOP
    EXECUTE format('CREATE POLICY admin_all ON %I TO cleanvit_user USING (app_is_admin()) WITH CHECK (app_is_admin())', r.tablename);
  END LOOP;
END $$;

-- Campus layout is shared by everyone. (Floor groups are created and locked as the owner.)
CREATE POLICY everyone_read ON "Block" FOR SELECT TO cleanvit_user USING (true);
CREATE POLICY everyone_read ON "Room" FOR SELECT TO cleanvit_user USING (true);
CREATE POLICY everyone_read ON "TimeSlotConfig" FOR SELECT TO cleanvit_user USING (true);
CREATE POLICY everyone_read ON "FloorGroup" FOR SELECT TO cleanvit_user USING (true);
-- Row locks (FOR SHARE/UPDATE) count as UPDATE: allow locking, never changing (WITH CHECK false).
CREATE POLICY lock_only ON "Block" FOR UPDATE TO cleanvit_user USING (app_user_id() IS NOT NULL) WITH CHECK (false);
CREATE POLICY lock_only ON "Room" FOR UPDATE TO cleanvit_user USING (app_user_id() IS NOT NULL) WITH CHECK (false);
CREATE POLICY supervisor_block ON "Block" FOR UPDATE TO cleanvit_user USING (id = ANY(app_blocks()));
CREATE POLICY supervisor_rooms ON "Room" TO cleanvit_user
  USING ("blockId" = ANY(app_blocks())) WITH CHECK ("blockId" = ANY(app_blocks()));

-- People.
CREATE POLICY own_row ON "User" TO cleanvit_user USING (id = app_user_id()) WITH CHECK (id = app_user_id());
CREATE POLICY supervisor_read ON "User" FOR SELECT TO cleanvit_user
  USING (cardinality(app_blocks()) > 0 AND (role::text <> 'STUDENT' OR "blockId" = ANY(app_blocks()) OR app_manages_user(id)));
CREATE POLICY supervisor_students ON "User" FOR UPDATE TO cleanvit_user
  USING (role::text IN ('STUDENT', 'CLEANER') AND app_manages_user(id));
CREATE POLICY supervisor_staff ON "User" FOR INSERT TO cleanvit_user
  WITH CHECK (role::text = 'CLEANER' AND "blockId" = ANY(app_blocks()));
CREATE POLICY own_row ON "SupervisorBlock" FOR SELECT TO cleanvit_user USING ("userId" = app_user_id());

-- A student reads their profile; changes go through the API's approval rules.
CREATE POLICY own_row ON "StudentProfile" FOR SELECT TO cleanvit_user USING ("userId" = app_user_id());
CREATE POLICY supervisor_block ON "StudentProfile" TO cleanvit_user
  USING (app_manages_room("roomId")) WITH CHECK (app_manages_room("roomId"));
CREATE POLICY own_read ON "RoomChangeRequest" FOR SELECT TO cleanvit_user USING ("userId" = app_user_id());
CREATE POLICY own_add ON "RoomChangeRequest" FOR INSERT TO cleanvit_user
  WITH CHECK ("userId" = app_user_id() AND status::text = 'PENDING');
CREATE POLICY supervisor_block ON "RoomChangeRequest" TO cleanvit_user
  USING (app_manages_room("requestedRoomId") OR app_manages_user("userId"))
  WITH CHECK (app_manages_room("requestedRoomId") OR app_manages_user("userId"));

-- Requests and their history. A student's are their own and their room's (roommates share them).
CREATE POLICY visible ON "Request" FOR SELECT TO cleanvit_user
  USING (app_request_row("createdById", "roomId", "blockId", "assignedCleanerId"));
CREATE POLICY book ON "Request" FOR INSERT TO cleanvit_user
  WITH CHECK (("createdById" = app_user_id() AND ("roomId" IS NULL OR "roomId" = app_room())) OR "blockId" = ANY(app_blocks()));
CREATE POLICY change ON "Request" FOR UPDATE TO cleanvit_user
  USING (app_request_row("createdById", "roomId", "blockId", "assignedCleanerId"));
CREATE POLICY visible ON "RequestEvent" FOR SELECT TO cleanvit_user USING (app_request("requestId"));
CREATE POLICY add ON "RequestEvent" FOR INSERT TO cleanvit_user WITH CHECK (app_request("requestId") AND "actorId" = app_user_id());
CREATE POLICY visible ON "AssignmentHistory" FOR SELECT TO cleanvit_user USING (app_request("requestId"));
CREATE POLICY change ON "AssignmentHistory" FOR UPDATE TO cleanvit_user USING (app_request("requestId"));
CREATE POLICY staff_add ON "AssignmentHistory" FOR INSERT TO cleanvit_user
  WITH CHECK (app_request("requestId") AND app_role() <> 'STUDENT');
CREATE POLICY visible ON "Feedback" FOR SELECT TO cleanvit_user USING (app_request("requestId"));
CREATE POLICY add ON "Feedback" FOR INSERT TO cleanvit_user
  WITH CHECK (app_request("requestId") AND "authorId" = app_user_id() AND "authorRole"::text = app_role());

-- Personal data.
CREATE POLICY own_row ON "Session" FOR SELECT TO cleanvit_user USING ("userId" = app_user_id());
CREATE POLICY own_end ON "Session" FOR UPDATE TO cleanvit_user USING ("userId" = app_user_id()) WITH CHECK ("userId" = app_user_id());
CREATE POLICY supervisor_end ON "Session" TO cleanvit_user USING (app_manages_user("userId"));
CREATE POLICY own_row ON "PushSubscription" TO cleanvit_user USING ("userId" = app_user_id()) WITH CHECK ("userId" = app_user_id());
CREATE POLICY own_row ON "StudentTimetable" TO cleanvit_user USING ("userId" = app_user_id()) WITH CHECK ("userId" = app_user_id());
CREATE POLICY supervisor_read ON "StudentTimetable" FOR SELECT TO cleanvit_user USING (app_manages_user("userId"));
CREATE POLICY own_row ON "TimetableEntry" TO cleanvit_user
  USING (EXISTS (SELECT 1 FROM "StudentTimetable" s WHERE s.id = "timetableId" AND s."userId" = app_user_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM "StudentTimetable" s WHERE s.id = "timetableId" AND s."userId" = app_user_id()));
CREATE POLICY supervisor_read ON "TimetableEntry" FOR SELECT TO cleanvit_user
  USING (EXISTS (SELECT 1 FROM "StudentTimetable" s WHERE s.id = "timetableId" AND app_manages_user(s."userId")));
CREATE POLICY own_add ON "AuditLog" FOR INSERT TO cleanvit_user WITH CHECK ("actorId" = app_user_id());
CREATE POLICY own_read ON "AuditLog" FOR SELECT TO cleanvit_user USING ("actorId" = app_user_id());

-- No self-promotion: only admins may change who someone is.
CREATE OR REPLACE FUNCTION app_guard_user() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF current_user = 'cleanvit_user' AND NOT app_is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role
      OR (app_role() = 'STUDENT' AND to_jsonb(NEW) - 'name' - 'language' IS DISTINCT FROM to_jsonb(OLD) - 'name' - 'language')
      OR (NEW.id = app_user_id() AND NEW."blockId" IS DISTINCT FROM OLD."blockId")
    THEN RAISE EXCEPTION 'not allowed to change this account field' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS app_guard_user ON "User";
CREATE TRIGGER app_guard_user BEFORE UPDATE ON "User" FOR EACH ROW EXECUTE FUNCTION app_guard_user();
