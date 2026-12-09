# API Changes & Contract Notes for Frontend / Android Teams

The complete machine-readable contract is exported in `openapi.json` (and served live at `/docs` and `/openapi.json`).

## Clarifications & Minor Deviations from Initial Spec

1. **Role-mismatch error status (`404` vs `403`)**:
   - Endpoints restricted to a specific role (`/supervisor/*`, `/admin/*`) return `404 NOT_FOUND` when called by a user of another role, preventing endpoint/resource enumeration.
   - `403` is returned for: `CSRF_FAILED`, `PROFILE_NOT_VERIFIED`, `PASSWORD_CHANGE_REQUIRED`, `ACCOUNT_DISABLED`, `DOMAIN_NOT_ALLOWED`, and `REGNO_EMAIL_MISMATCH`.
2. **`POST /requests` 409 conflict payload**:
   - When an open request already exists for the room, the response is `409` with:
     ```json
     {
       "error": {
         "code": "OPEN_REQUEST_EXISTS",
         "message": "An open cleaning request already exists for this room",
         "details": { "existingRequestId": "<uuid>" }
       }
     }
     ```
3. **`POST /dev/login` (development only)**:
   - Only registered when `NODE_ENV=development` and `DEV_LOGIN_ENABLED=true`. Sets the session cookie AND returns `{ user, profileStatus, token }` so both web and Android dev clients can test without Google OAuth credentials.
4. **Pagination**:
   - All paginated endpoints accept `?page=1&pageSize=20` (max `100`) and return `{ items, page, pageSize, total }`.
