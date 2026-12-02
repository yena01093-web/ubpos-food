# Super Crispy V2 — isolated server test
- Preview branch only; production checkout and PG sources are unchanged.
- Create a new dedicated PostgreSQL project/database, with no production data or credentials.
- Run `db/shuk-v2-test-fixtures.sql` in that database only. It refuses a non-empty public schema.
- Set branch-scoped Preview vars: SHUK_ADMIN_V2_TEST_DB_URL (sensitive), SHUK_ADMIN_V2_TEST_START (timestamp earlier than fixtures), SHUK_ADMIN_V2_TEST_ENABLED=true.
- Re-deploy preview; use existing authorized admin JWT (admin role for synthetic store ID) at /shuk-admin-v2.html?mode=test.
- #9001 must be accepted and tracked, #9002 unpaid must not be accepted, #9003 paid flag without approval log must go to review.
- Staff-generated tracking link can be opened in another authorized browser; fake phone only. No actual PG or messaging requests.
- Production menu management and real customer checkout remain unchanged. Do not promote this branch until the production integration has separate review and tests.
