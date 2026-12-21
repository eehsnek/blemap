1. add the admin/security-related schema
    ✅ 1.1 the current roles are: user, guest
    ✅ 1.2 Admin authentication/authorization
    ✅ 1.3 submission review state
    ✅ 1.4 Case moderation
    ├── ✅ Define the four fields of moderation
    ├── ✅ Establish the moderation lifecycle: visible, under_review, removed
    └── ✅ Define the admin actions: flag for review, restore, remove
    1.5 `content_reports` in case the users/admin are doing problematic content
        ✅ Database Schema (`content_reports`)
        🟧 Backend Routes (User Route, Admin Routes, see Linear)
        🟧 Backend Service/Repository
        🟧 Frontend
        🟧 Test
    1.6 `admin_actions` as the audit trail
        id, actor_id, action, target_type, target_id, before_data, after_data, reason, created_at
2. ??