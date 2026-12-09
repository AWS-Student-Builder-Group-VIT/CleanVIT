# CleanVIT Backend Assumptions

1. **Unauthorized role responses**: When an authenticated user calls an endpoint belonging to another role (e.g., a student calling `/supervisor/*` or `/admin/*`), the API returns `404` instead of `403` to avoid leaking endpoint/resource existence, matching Rule 2 and Section 15.
2. **Prisma `RoomChangeRequest` relations**: Added foreign-key relations from `RoomChangeRequest` to `User` (`userId`) and `Room` (`requestedRoomId`) in `prisma/schema.prisma` so PostgreSQL enforces referential integrity and admin endpoints can join student/room details cleanly.
3. **CSRF Origin check**: Cookie-authenticated state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) require `Content-Type: application/json` and an `Origin` header present in `CORS_ORIGINS`. Bearer-authenticated Android requests do not require `Origin`.
4. **Reopen state reset**: Reopening a `CLEANING_DONE` request clears `closedAt`, `assignedAt`, and `assignedNote` so the request re-enters the `PENDING` queue cleanly.
5. **Supervisor request sorting**: `GET /supervisor/requests` sorts `PENDING` requests first (oldest `createdAt` first), followed by all other statuses (newest `createdAt` first), then applies pagination.
