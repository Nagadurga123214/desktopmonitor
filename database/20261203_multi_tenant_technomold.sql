-- ============================================================================
-- TIME DOCTOR - Multi-Tenant Organization Isolation Migration (TechnoMold-First)
-- Target Schema : time_doctor_db (MySQL 8.0+)
-- Execution Tool: MySQL Workbench / mysql CLI (supports DELIMITER $$ procedures)
-- Scope         : TechnoMold IT Solutions Pvt Ltd ONLY. Preserves all 28 tables,
--                 all 58 existing FKs, all user IDs, credentials, and history.
--
-- CRITICAL MYSQL TRANSACTION / DDL NOTICE:
--   MySQL InnoDB executes an IMPLICIT COMMIT before and after EVERY DDL
--   statement (CREATE TABLE, ALTER TABLE, CREATE INDEX, DROP INDEX,
--   CREATE PROCEDURE, DROP PROCEDURE). This script CANNOT run inside a single
--   atomic ROLLBACK transaction.
--   MANDATORY BEFORE EXECUTION:
--     1. Stop FastAPI / background agents briefly during migration.
--     2. Take a full verified backup:
--        mysqldump --single-transaction --routines --triggers --hex-blob \
--          time_doctor_db > time_doctor_db_pre_multitenant_backup.sql
--     3. Do NOT treat Section 8 rollback SQL as a substitute for a backup.
-- ============================================================================

USE `time_doctor_db`;

SET @TECHNO_ORG_DEFAULT_ID = '10000000-0000-4000-8000-000000000001';

-- ============================================================================
-- SECTION 0: TEMP AUDIT STORAGE & SAFETY VALIDATION STORED PROCEDURES
-- ============================================================================
DROP TEMPORARY TABLE IF EXISTS `tmp_mt_table_counts`;
CREATE TEMPORARY TABLE `tmp_mt_table_counts` (
  `seq_no` int NOT NULL,
  `table_name` varchar(80) COLLATE utf8mb4_unicode_ci NOT NULL,
  `table_category` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `before_rows` bigint NOT NULL DEFAULT 0,
  `after_rows` bigint DEFAULT NULL,
  `technomold_rows` bigint DEFAULT NULL,
  `null_org_rows` bigint DEFAULT NULL,
  PRIMARY KEY (`table_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP PROCEDURE IF EXISTS `sp_mt_assert`;
DROP PROCEDURE IF EXISTS `sp_mt_record_before_counts`;
DROP PROCEDURE IF EXISTS `sp_mt_check_orphans`;
DROP PROCEDURE IF EXISTS `sp_mt_check_unique_replacement_ready`;
DROP PROCEDURE IF EXISTS `sp_mt_verify_users_mapped`;
DROP PROCEDURE IF EXISTS `sp_mt_assert_not_null_ready`;
DROP PROCEDURE IF EXISTS `sp_mt_verify_cross_org_consistency`;
DROP PROCEDURE IF EXISTS `sp_mt_post_validation`;

DELIMITER $$

CREATE PROCEDURE `sp_mt_assert`(IN p_ok TINYINT(1), IN p_msg VARCHAR(255))
BEGIN
  IF p_ok IS NULL OR p_ok = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = p_msg;
  END IF;
END$$

CREATE PROCEDURE `sp_mt_record_before_counts`()
BEGIN
  DELETE FROM `tmp_mt_table_counts`;
  INSERT INTO `tmp_mt_table_counts` (`seq_no`, `table_name`, `table_category`, `before_rows`) VALUES
    (1,  'users',                         'tenant_required', (SELECT COUNT(*) FROM `users`)),
    (2,  'departments',                   'tenant_required', (SELECT COUNT(*) FROM `departments`)),
    (3,  'teams',                         'tenant_required', (SELECT COUNT(*) FROM `teams`)),
    (4,  'shifts',                        'tenant_required', (SELECT COUNT(*) FROM `shifts`)),
    (5,  'holidays',                      'tenant_required', (SELECT COUNT(*) FROM `holidays`)),
    (6,  'organization_settings',         'tenant_required', (SELECT COUNT(*) FROM `organization_settings`)),
    (7,  'monitor_settings',              'tenant_required', (SELECT COUNT(*) FROM `monitor_settings`)),
    (8,  'monitor_settings_audit',        'tenant_required', (SELECT COUNT(*) FROM `monitor_settings_audit`)),
    (9,  'attendance_records',            'tenant_required', (SELECT COUNT(*) FROM `attendance_records`)),
    (10, 'attendance_corrections',        'tenant_required', (SELECT COUNT(*) FROM `attendance_corrections`)),
    (11, 'attendance_recheckin_requests', 'tenant_required', (SELECT COUNT(*) FROM `attendance_recheckin_requests`)),
    (12, 'timesheets',                    'tenant_required', (SELECT COUNT(*) FROM `timesheets`)),
    (13, 'timesheet_adjustments',         'tenant_required', (SELECT COUNT(*) FROM `timesheet_adjustments`)),
    (14, 'app_usage',                     'tenant_required', (SELECT COUNT(*) FROM `app_usage`)),
    (15, 'screenshots',                   'tenant_required', (SELECT COUNT(*) FROM `screenshots`)),
    (16, 'screenshot_access_logs',        'tenant_required', (SELECT COUNT(*) FROM `screenshot_access_logs`)),
    (17, 'idle_sessions',                 'tenant_required', (SELECT COUNT(*) FROM `idle_sessions`)),
    (18, 'idle_approvals',                'tenant_required', (SELECT COUNT(*) FROM `idle_approvals`)),
    (19, 'system_alerts',                 'tenant_required', (SELECT COUNT(*) FROM `system_alerts`)),
    (20, 'system_alert_remediations',     'tenant_required', (SELECT COUNT(*) FROM `system_alert_remediations`)),
    (21, 'agent_devices',                 'tenant_required', (SELECT COUNT(*) FROM `agent_devices`)),
    (22, 'notifications',                 'tenant_required', (SELECT COUNT(*) FROM `notifications`)),
    (23, 'notification_reads',            'tenant_required', (SELECT COUNT(*) FROM `notification_reads`)),
    (24, 'application_categories',        'hybrid_nullable', (SELECT COUNT(*) FROM `application_categories`)),
    (25, 'audit_logs',                    'hybrid_nullable', (SELECT COUNT(*) FROM `audit_logs`)),
    (26, 'roles',                         'global_rbac',     (SELECT COUNT(*) FROM `roles`)),
    (27, 'permissions',                   'global_rbac',     (SELECT COUNT(*) FROM `permissions`)),
    (28, 'role_permissions',              'global_rbac',     (SELECT COUNT(*) FROM `role_permissions`));
END$$

CREATE PROCEDURE `sp_mt_check_orphans`()
BEGIN
  DECLARE v_app_usage BIGINT DEFAULT 0;
  DECLARE v_screenshots BIGINT DEFAULT 0;
  DECLARE v_agent_devices BIGINT DEFAULT 0;
  DECLARE v_att_corr BIGINT DEFAULT 0;
  DECLARE v_recheckin BIGINT DEFAULT 0;
  DECLARE v_timesheets BIGINT DEFAULT 0;
  DECLARE v_ts_adj BIGINT DEFAULT 0;
  DECLARE v_idle_sess BIGINT DEFAULT 0;
  DECLARE v_idle_app BIGINT DEFAULT 0;
  DECLARE v_sys_alerts BIGINT DEFAULT 0;
  DECLARE v_remed BIGINT DEFAULT 0;
  DECLARE v_notif BIGINT DEFAULT 0;
  DECLARE v_notif_reads BIGINT DEFAULT 0;
  DECLARE v_ss_logs_user BIGINT DEFAULT 0;
  DECLARE v_ss_logs_deleted_ss BIGINT DEFAULT 0;
  DECLARE v_msg VARCHAR(255);

  SELECT COUNT(*) INTO v_app_usage FROM `app_usage` au
    LEFT JOIN `users` u ON u.`id` = au.`user_id`
    LEFT JOIN `attendance_records` ar ON ar.`id` = au.`attendance_id`
    WHERE u.`id` IS NULL OR ar.`id` IS NULL;

  SELECT COUNT(*) INTO v_screenshots FROM `screenshots` ss
    LEFT JOIN `users` u ON u.`id` = ss.`employee_id`
    WHERE u.`id` IS NULL;

  SELECT COUNT(*) INTO v_agent_devices FROM `agent_devices` ad
    LEFT JOIN `users` u ON u.`id` = ad.`user_id`
    WHERE u.`id` IS NULL;

  SELECT COUNT(*) INTO v_att_corr FROM `attendance_corrections` ac
    LEFT JOIN `users` u ON u.`id` = ac.`user_id`
    LEFT JOIN `attendance_records` ar ON ar.`id` = ac.`attendance_id`
    LEFT JOIN `users` p ON p.`id` = ac.`performed_by`
    WHERE u.`id` IS NULL OR ar.`id` IS NULL OR (ac.`performed_by` IS NOT NULL AND p.`id` IS NULL);

  SELECT COUNT(*) INTO v_recheckin FROM `attendance_recheckin_requests` r
    LEFT JOIN `users` u ON u.`id` = r.`employee_id`
    LEFT JOIN `attendance_records` ar ON ar.`id` = r.`attendance_id`
    LEFT JOIN `users` rv ON rv.`id` = r.`reviewed_by`
    LEFT JOIN `attendance_records` ca ON ca.`id` = r.`consumed_attendance_id`
    WHERE u.`id` IS NULL OR ar.`id` IS NULL
       OR (r.`reviewed_by` IS NOT NULL AND rv.`id` IS NULL)
       OR (r.`consumed_attendance_id` IS NOT NULL AND ca.`id` IS NULL);

  SELECT COUNT(*) INTO v_timesheets FROM `timesheets` ts
    LEFT JOIN `users` u ON u.`id` = ts.`user_id`
    LEFT JOIN `users` rv ON rv.`id` = ts.`reviewed_by`
    WHERE u.`id` IS NULL OR (ts.`reviewed_by` IS NOT NULL AND rv.`id` IS NULL);

  SELECT COUNT(*) INTO v_ts_adj FROM `timesheet_adjustments` ta
    LEFT JOIN `users` u ON u.`id` = ta.`user_id`
    LEFT JOIN `users` rq ON rq.`id` = ta.`requested_by`
    LEFT JOIN `timesheets` ts ON ts.`id` = ta.`timesheet_id`
    LEFT JOIN `users` rv ON rv.`id` = ta.`reviewed_by`
    WHERE u.`id` IS NULL OR rq.`id` IS NULL
       OR (ta.`timesheet_id` IS NOT NULL AND ts.`id` IS NULL)
       OR (ta.`reviewed_by` IS NOT NULL AND rv.`id` IS NULL);

  SELECT COUNT(*) INTO v_idle_sess FROM `idle_sessions` i
    LEFT JOIN `users` u ON u.`id` = i.`user_id`
    LEFT JOIN `attendance_records` ar ON ar.`id` = i.`attendance_id`
    WHERE u.`id` IS NULL OR (i.`attendance_id` IS NOT NULL AND ar.`id` IS NULL);

  SELECT COUNT(*) INTO v_idle_app FROM `idle_approvals` ia
    LEFT JOIN `idle_sessions` i ON i.`id` = ia.`idle_session_id`
    LEFT JOIN `users` u ON u.`id` = ia.`user_id`
    LEFT JOIN `attendance_records` ar ON ar.`id` = ia.`attendance_id`
    LEFT JOIN `users` rv ON rv.`id` = ia.`reviewed_by`
    WHERE i.`id` IS NULL OR u.`id` IS NULL
       OR (ia.`attendance_id` IS NOT NULL AND ar.`id` IS NULL)
       OR (ia.`reviewed_by` IS NOT NULL AND rv.`id` IS NULL);

  SELECT COUNT(*) INTO v_sys_alerts FROM `system_alerts` sa
    LEFT JOIN `idle_sessions` i ON i.`id` = sa.`idle_session_id`
    LEFT JOIN `users` u ON u.`id` = sa.`user_id`
    LEFT JOIN `users` rcp ON rcp.`id` = sa.`recipient_id`
    WHERE i.`id` IS NULL OR u.`id` IS NULL OR rcp.`id` IS NULL;

  SELECT COUNT(*) INTO v_remed FROM `system_alert_remediations` sr
    LEFT JOIN `system_alerts` sa ON sa.`id` = sr.`alert_id`
    LEFT JOIN `users` u ON u.`id` = sr.`remediated_by`
    WHERE sa.`id` IS NULL OR u.`id` IS NULL;

  SELECT COUNT(*) INTO v_notif FROM `notifications` n
    LEFT JOIN `users` u ON u.`id` = n.`created_by`
    WHERE n.`created_by` IS NOT NULL AND u.`id` IS NULL;

  SELECT COUNT(*) INTO v_notif_reads FROM `notification_reads` nr
    LEFT JOIN `notifications` n ON n.`id` = nr.`notification_id`
    LEFT JOIN `users` u ON u.`id` = nr.`user_id`
    WHERE n.`id` IS NULL OR u.`id` IS NULL;

  -- screenshot_access_logs intentionally preserves logs after screenshot deletion,
  -- so check broken employee_id/accessed_by separately from deleted screenshot_id.
  SELECT COUNT(*) INTO v_ss_logs_user FROM `screenshot_access_logs` sal
    LEFT JOIN `users` emp ON emp.`id` = sal.`employee_id`
    LEFT JOIN `users` acc ON acc.`id` = sal.`accessed_by`
    WHERE emp.`id` IS NULL OR (sal.`accessed_by` IS NOT NULL AND acc.`id` IS NULL);

  SELECT COUNT(*) INTO v_ss_logs_deleted_ss FROM `screenshot_access_logs` sal
    LEFT JOIN `screenshots` ss ON ss.`id` = sal.`screenshot_id`
    WHERE ss.`id` IS NULL;

  SELECT
    v_app_usage AS orphan_app_usage,
    v_screenshots AS orphan_screenshots,
    v_agent_devices AS orphan_agent_devices,
    v_att_corr AS orphan_attendance_corrections,
    v_recheckin AS orphan_recheckin_requests,
    v_timesheets AS orphan_timesheets,
    v_ts_adj AS orphan_timesheet_adjustments,
    v_idle_sess AS orphan_idle_sessions,
    v_idle_app AS orphan_idle_approvals,
    v_sys_alerts AS orphan_system_alerts,
    v_remed AS orphan_system_alert_remediations,
    v_notif AS orphan_notifications,
    v_notif_reads AS orphan_notification_reads,
    v_ss_logs_user AS orphan_screenshot_access_logs_users,
    v_ss_logs_deleted_ss AS info_access_logs_for_purged_screenshots;

  IF (v_app_usage + v_screenshots + v_agent_devices + v_att_corr + v_recheckin +
      v_timesheets + v_ts_adj + v_idle_sess + v_idle_app + v_sys_alerts +
      v_remed + v_notif + v_notif_reads + v_ss_logs_user) > 0 THEN
    SET v_msg = CONCAT('ORPHAN CHECK FAILED: app_usage=', v_app_usage,
      ', screenshots=', v_screenshots, ', agent_devices=', v_agent_devices,
      ', att_corr=', v_att_corr, ', recheckin=', v_recheckin,
      ', timesheets=', v_timesheets, ', ts_adj=', v_ts_adj,
      ', idle_sess=', v_idle_sess, ', idle_app=', v_idle_app,
      ', sys_alerts=', v_sys_alerts, ', remed=', v_remed,
      ', notif=', v_notif, ', notif_reads=', v_notif_reads,
      ', ss_logs_user=', v_ss_logs_user);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

CREATE PROCEDURE `sp_mt_verify_users_mapped`(IN p_org_id CHAR(36))
BEGIN
  DECLARE v_null_users BIGINT DEFAULT 0;
  DECLARE v_non_techno BIGINT DEFAULT 0;
  DECLARE v_org_cnt BIGINT DEFAULT 0;
  DECLARE v_msg VARCHAR(255);

  SELECT `role`, `account_status`, COUNT(*) AS `total_users`,
         SUM(CASE WHEN `organization_id` = p_org_id THEN 1 ELSE 0 END) AS `mapped_to_technomold`
  FROM `users`
  GROUP BY `role`, `account_status`;

  SELECT COUNT(*) INTO v_org_cnt FROM `organizations`;
  IF v_org_cnt <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ORGANIZATION GATE FAILED: Expected exactly 1 organization (TechnoMold) during Phase 1 migration.';
  END IF;

  SELECT COUNT(*) INTO v_null_users FROM `users` WHERE `organization_id` IS NULL;
  SELECT COUNT(*) INTO v_non_techno FROM `users` WHERE `organization_id` <> p_org_id;
  IF v_null_users > 0 OR v_non_techno > 0 THEN
    SET v_msg = CONCAT('USER MAPPING GATE FAILED: null_org_users=', v_null_users, ', non_technomold_users=', v_non_techno);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

CREATE PROCEDURE `sp_mt_assert_not_null_ready`()
BEGIN
  DECLARE v_bad_table VARCHAR(80) DEFAULT NULL;
  DECLARE v_bad_cnt BIGINT DEFAULT 0;
  DECLARE v_msg VARCHAR(255);

  IF (SELECT COUNT(*) FROM `users` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'users', v_bad_cnt = (SELECT COUNT(*) FROM `users` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `departments` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'departments', v_bad_cnt = (SELECT COUNT(*) FROM `departments` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `teams` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'teams', v_bad_cnt = (SELECT COUNT(*) FROM `teams` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `shifts` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'shifts', v_bad_cnt = (SELECT COUNT(*) FROM `shifts` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `holidays` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'holidays', v_bad_cnt = (SELECT COUNT(*) FROM `holidays` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `organization_settings` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'organization_settings', v_bad_cnt = (SELECT COUNT(*) FROM `organization_settings` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `monitor_settings` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'monitor_settings', v_bad_cnt = (SELECT COUNT(*) FROM `monitor_settings` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `monitor_settings_audit` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'monitor_settings_audit', v_bad_cnt = (SELECT COUNT(*) FROM `monitor_settings_audit` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `attendance_records` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'attendance_records', v_bad_cnt = (SELECT COUNT(*) FROM `attendance_records` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `attendance_corrections` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'attendance_corrections', v_bad_cnt = (SELECT COUNT(*) FROM `attendance_corrections` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `attendance_recheckin_requests` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'attendance_recheckin_requests', v_bad_cnt = (SELECT COUNT(*) FROM `attendance_recheckin_requests` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `timesheets` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'timesheets', v_bad_cnt = (SELECT COUNT(*) FROM `timesheets` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `timesheet_adjustments` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'timesheet_adjustments', v_bad_cnt = (SELECT COUNT(*) FROM `timesheet_adjustments` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `app_usage` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'app_usage', v_bad_cnt = (SELECT COUNT(*) FROM `app_usage` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `screenshots` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'screenshots', v_bad_cnt = (SELECT COUNT(*) FROM `screenshots` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `screenshot_access_logs` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'screenshot_access_logs', v_bad_cnt = (SELECT COUNT(*) FROM `screenshot_access_logs` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `idle_sessions` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'idle_sessions', v_bad_cnt = (SELECT COUNT(*) FROM `idle_sessions` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `idle_approvals` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'idle_approvals', v_bad_cnt = (SELECT COUNT(*) FROM `idle_approvals` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `system_alerts` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'system_alerts', v_bad_cnt = (SELECT COUNT(*) FROM `system_alerts` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `system_alert_remediations` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'system_alert_remediations', v_bad_cnt = (SELECT COUNT(*) FROM `system_alert_remediations` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `agent_devices` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'agent_devices', v_bad_cnt = (SELECT COUNT(*) FROM `agent_devices` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `notifications` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'notifications', v_bad_cnt = (SELECT COUNT(*) FROM `notifications` WHERE `organization_id` IS NULL);
  ELSEIF (SELECT COUNT(*) FROM `notification_reads` WHERE `organization_id` IS NULL) > 0 THEN SET v_bad_table = 'notification_reads', v_bad_cnt = (SELECT COUNT(*) FROM `notification_reads` WHERE `organization_id` IS NULL);
  END IF;

  IF v_bad_table IS NOT NULL THEN
    SET v_msg = CONCAT('HARD NOT NULL GATE BLOCKED: Table `', v_bad_table, '` still contains ', v_bad_cnt, ' NULL organization_id row(s). Pause writes and backfill before retrying.');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

CREATE PROCEDURE `sp_mt_check_unique_replacement_ready`()
BEGIN
  DECLARE v_dup BIGINT DEFAULT 0;
  DECLARE v_idx_cnt BIGINT DEFAULT 0;
  DECLARE v_msg VARCHAR(255);

  -- 1. Check duplicate composite keys BEFORE attempting replacement UNIQUE index creation
  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `employee_code` FROM `users` WHERE `employee_code` IS NOT NULL GROUP BY `organization_id`, `employee_code` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, employee_code) in users.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `name` FROM `departments` GROUP BY `organization_id`, `name` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, name) in departments.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `code` FROM `departments` WHERE `code` IS NOT NULL GROUP BY `organization_id`, `code` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, code) in departments.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `department_id`, `name` FROM `teams` GROUP BY `organization_id`, `department_id`, `name` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, department_id, name) in teams.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `name` FROM `shifts` GROUP BY `organization_id`, `name` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, name) in shifts.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `code` FROM `shifts` WHERE `code` IS NOT NULL GROUP BY `organization_id`, `code` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, code) in shifts.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `holiday_date`, `name` FROM `holidays` GROUP BY `organization_id`, `holiday_date`, `name` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, holiday_date, name) in holidays.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id`, `match_type`, `pattern` FROM `application_categories` GROUP BY `organization_id`, `match_type`, `pattern` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Duplicate (organization_id, match_type, pattern) in application_categories.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id` FROM `organization_settings` GROUP BY `organization_id` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Multiple organization_settings rows map to same organization_id.'; END IF;

  SELECT COUNT(*) INTO v_dup FROM (SELECT `organization_id` FROM `monitor_settings` GROUP BY `organization_id` HAVING COUNT(*) > 1) x;
  IF v_dup > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UNIQUE CHECK FAILED: Multiple monitor_settings rows map to same organization_id.'; END IF;

  -- Ensure supporting index exists on teams.department_id before touching uq_teams_dept_name
  SELECT COUNT(*) INTO v_idx_cnt FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND INDEX_NAME = 'idx_teams_department_id';
  IF v_idx_cnt = 0 THEN
    SET v_msg = 'INDEX PRECHECK FAILED: idx_teams_department_id missing on teams; dropping uq_teams_dept_name would violate FK index requirements.';
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

CREATE PROCEDURE `sp_mt_verify_cross_org_consistency`()
BEGIN
  DECLARE v_mismatch BIGINT DEFAULT 0;
  DECLARE v_msg VARCHAR(255);

  SELECT
    (SELECT COUNT(*) FROM `teams` t JOIN `departments` d ON d.`id` = t.`department_id` WHERE t.`organization_id` <> d.`organization_id`) +
    (SELECT COUNT(*) FROM `teams` t JOIN `users` u ON u.`id` = t.`team_lead_id` WHERE t.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `holidays` h JOIN `departments` d ON d.`id` = h.`department_id` WHERE h.`organization_id` <> d.`organization_id`) +
    (SELECT COUNT(*) FROM `holidays` h JOIN `users` u ON u.`id` = h.`created_by` WHERE h.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `departments` d JOIN `users` u ON u.`id` = d.`head_user_id` WHERE d.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `departments` d ON d.`id` = u.`department_id` WHERE u.`organization_id` <> d.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `teams` t ON t.`id` = u.`team_id` WHERE u.`organization_id` <> t.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `shifts` s ON s.`id` = u.`shift_id` WHERE u.`organization_id` <> s.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `users` m ON m.`id` = u.`reporting_manager_id` WHERE u.`organization_id` <> m.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `users` h ON h.`id` = u.`hr_id` WHERE u.`organization_id` <> h.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `users` tl ON tl.`id` = u.`team_lead_id` WHERE u.`organization_id` <> tl.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `users` ap ON ap.`id` = u.`approved_by` WHERE u.`organization_id` <> ap.`organization_id`) +
    (SELECT COUNT(*) FROM `users` u JOIN `users` sp ON sp.`id` = u.`suspended_by` WHERE u.`organization_id` <> sp.`organization_id`) +
    (SELECT COUNT(*) FROM `agent_devices` ad JOIN `users` u ON u.`id` = ad.`user_id` WHERE ad.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_records` ar JOIN `users` u ON u.`id` = ar.`user_id` WHERE ar.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_records` ar JOIN `users` cb ON cb.`id` = ar.`corrected_by` WHERE ar.`organization_id` <> cb.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_corrections` ac JOIN `attendance_records` ar ON ar.`id` = ac.`attendance_id` WHERE ac.`organization_id` <> ar.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_corrections` ac JOIN `users` u ON u.`id` = ac.`user_id` WHERE ac.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_corrections` ac JOIN `users` pb ON pb.`id` = ac.`performed_by` WHERE ac.`organization_id` <> pb.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_recheckin_requests` rr JOIN `attendance_records` ar ON ar.`id` = rr.`attendance_id` WHERE rr.`organization_id` <> ar.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_recheckin_requests` rr JOIN `users` u ON u.`id` = rr.`employee_id` WHERE rr.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_recheckin_requests` rr JOIN `users` rv ON rv.`id` = rr.`reviewed_by` WHERE rr.`organization_id` <> rv.`organization_id`) +
    (SELECT COUNT(*) FROM `attendance_recheckin_requests` rr JOIN `attendance_records` ca ON ca.`id` = rr.`consumed_attendance_id` WHERE rr.`organization_id` <> ca.`organization_id`) +
    (SELECT COUNT(*) FROM `timesheets` ts JOIN `users` u ON u.`id` = ts.`user_id` WHERE ts.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `timesheets` ts JOIN `users` rv ON rv.`id` = ts.`reviewed_by` WHERE ts.`organization_id` <> rv.`organization_id`) +
    (SELECT COUNT(*) FROM `timesheet_adjustments` ta JOIN `users` u ON u.`id` = ta.`user_id` WHERE ta.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `timesheet_adjustments` ta JOIN `timesheets` ts ON ts.`id` = ta.`timesheet_id` WHERE ta.`organization_id` <> ts.`organization_id`) +
    (SELECT COUNT(*) FROM `timesheet_adjustments` ta JOIN `users` rq ON rq.`id` = ta.`requested_by` WHERE ta.`organization_id` <> rq.`organization_id`) +
    (SELECT COUNT(*) FROM `timesheet_adjustments` ta JOIN `users` rv ON rv.`id` = ta.`reviewed_by` WHERE ta.`organization_id` <> rv.`organization_id`) +
    (SELECT COUNT(*) FROM `app_usage` au JOIN `users` u ON u.`id` = au.`user_id` WHERE au.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `app_usage` au JOIN `attendance_records` ar ON ar.`id` = au.`attendance_id` WHERE au.`organization_id` <> ar.`organization_id`) +
    (SELECT COUNT(*) FROM `screenshots` ss JOIN `users` u ON u.`id` = ss.`employee_id` WHERE ss.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `screenshot_access_logs` sal JOIN `screenshots` ss ON ss.`id` = sal.`screenshot_id` WHERE sal.`organization_id` <> ss.`organization_id`) +
    (SELECT COUNT(*) FROM `screenshot_access_logs` sal JOIN `users` emp ON emp.`id` = sal.`employee_id` WHERE sal.`organization_id` <> emp.`organization_id`) +
    (SELECT COUNT(*) FROM `screenshot_access_logs` sal JOIN `users` acc ON acc.`id` = sal.`accessed_by` WHERE sal.`organization_id` <> acc.`organization_id`) +
    (SELECT COUNT(*) FROM `idle_sessions` i JOIN `users` u ON u.`id` = i.`user_id` WHERE i.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `idle_sessions` i JOIN `attendance_records` ar ON ar.`id` = i.`attendance_id` WHERE i.`organization_id` <> ar.`organization_id`) +
    (SELECT COUNT(*) FROM `idle_approvals` ia JOIN `idle_sessions` i ON i.`id` = ia.`idle_session_id` WHERE ia.`organization_id` <> i.`organization_id`) +
    (SELECT COUNT(*) FROM `idle_approvals` ia JOIN `users` u ON u.`id` = ia.`user_id` WHERE ia.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `idle_approvals` ia JOIN `attendance_records` ar ON ar.`id` = ia.`attendance_id` WHERE ia.`organization_id` <> ar.`organization_id`) +
    (SELECT COUNT(*) FROM `idle_approvals` ia JOIN `users` rv ON rv.`id` = ia.`reviewed_by` WHERE ia.`organization_id` <> rv.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alerts` sa JOIN `idle_sessions` i ON i.`id` = sa.`idle_session_id` WHERE sa.`organization_id` <> i.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alerts` sa JOIN `users` u ON u.`id` = sa.`user_id` WHERE sa.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alerts` sa JOIN `users` rcp ON rcp.`id` = sa.`recipient_id` WHERE sa.`organization_id` <> rcp.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alerts` sa JOIN `users` ab ON ab.`id` = sa.`acknowledged_by` WHERE sa.`organization_id` <> ab.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alerts` sa JOIN `users` rb ON rb.`id` = sa.`resolved_by` WHERE sa.`organization_id` <> rb.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alerts` sa JOIN `users` db ON db.`id` = sa.`dismissed_by` WHERE sa.`organization_id` <> db.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alert_remediations` sr JOIN `system_alerts` sa ON sa.`id` = sr.`alert_id` WHERE sr.`organization_id` <> sa.`organization_id`) +
    (SELECT COUNT(*) FROM `system_alert_remediations` sr JOIN `users` u ON u.`id` = sr.`remediated_by` WHERE sr.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `notifications` n JOIN `users` u ON u.`id` = n.`created_by` WHERE n.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `notification_reads` nr JOIN `notifications` n ON n.`id` = nr.`notification_id` WHERE nr.`organization_id` <> n.`organization_id`) +
    (SELECT COUNT(*) FROM `notification_reads` nr JOIN `users` u ON u.`id` = nr.`user_id` WHERE nr.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `monitor_settings` ms JOIN `users` u ON u.`id` = ms.`updated_by` WHERE ms.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `organization_settings` os JOIN `users` u ON u.`id` = os.`updated_by` WHERE os.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `monitor_settings_audit` msa JOIN `users` u ON u.`id` = msa.`changed_by` WHERE msa.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `application_categories` ac JOIN `users` u ON u.`id` = ac.`updated_by` WHERE ac.`organization_id` IS NOT NULL AND ac.`organization_id` <> u.`organization_id`) +
    (SELECT COUNT(*) FROM `audit_logs` al JOIN `users` u ON u.`id` = al.`actor_id` WHERE al.`organization_id` IS NOT NULL AND al.`organization_id` <> u.`organization_id`)
  INTO v_mismatch;

  SELECT v_mismatch AS cross_org_parent_child_mismatches;
  IF v_mismatch > 0 THEN
    SET v_msg = CONCAT('CROSS-ORG CONSISTENCY FAILED: Detected ', v_mismatch, ' mismatched parent-child organization_id relationship(s).');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$

CREATE PROCEDURE `sp_mt_post_validation`(IN p_org_id CHAR(36))
BEGIN
  DECLARE v_org_cnt BIGINT DEFAULT 0;
  DECLARE v_org_fk_cnt BIGINT DEFAULT 0;
  DECLARE v_comp_fk_cnt BIGINT DEFAULT 0;
  DECLARE v_total_fk_cnt BIGINT DEFAULT 0;
  DECLARE v_req_uniq_cnt BIGINT DEFAULT 0;
  DECLARE v_req_idx_cnt BIGINT DEFAULT 0;
  DECLARE v_loss_cnt BIGINT DEFAULT 0;
  DECLARE v_msg VARCHAR(255);

  -- 1. Exactly 1 TechnoMold organization
  SELECT COUNT(*) INTO v_org_cnt FROM `organizations` WHERE `slug` = 'technomold' AND `status` = 'active';
  IF v_org_cnt <> 1 OR (SELECT COUNT(*) FROM `organizations`) <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'POST-CHECK FAILED: Expected exactly 1 active organization (technomold).';
  END IF;

  -- 2. Populate after_rows, technomold_rows, and null_org_rows across all 28 tables + organizations
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `users`), `technomold_rows` = (SELECT COUNT(*) FROM `users` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `users` WHERE `organization_id` IS NULL) WHERE `table_name` = 'users';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `departments`), `technomold_rows` = (SELECT COUNT(*) FROM `departments` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `departments` WHERE `organization_id` IS NULL) WHERE `table_name` = 'departments';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `teams`), `technomold_rows` = (SELECT COUNT(*) FROM `teams` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `teams` WHERE `organization_id` IS NULL) WHERE `table_name` = 'teams';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `shifts`), `technomold_rows` = (SELECT COUNT(*) FROM `shifts` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `shifts` WHERE `organization_id` IS NULL) WHERE `table_name` = 'shifts';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `holidays`), `technomold_rows` = (SELECT COUNT(*) FROM `holidays` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `holidays` WHERE `organization_id` IS NULL) WHERE `table_name` = 'holidays';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `organization_settings`), `technomold_rows` = (SELECT COUNT(*) FROM `organization_settings` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `organization_settings` WHERE `organization_id` IS NULL) WHERE `table_name` = 'organization_settings';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `monitor_settings`), `technomold_rows` = (SELECT COUNT(*) FROM `monitor_settings` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `monitor_settings` WHERE `organization_id` IS NULL) WHERE `table_name` = 'monitor_settings';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `monitor_settings_audit`), `technomold_rows` = (SELECT COUNT(*) FROM `monitor_settings_audit` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `monitor_settings_audit` WHERE `organization_id` IS NULL) WHERE `table_name` = 'monitor_settings_audit';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `attendance_records`), `technomold_rows` = (SELECT COUNT(*) FROM `attendance_records` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `attendance_records` WHERE `organization_id` IS NULL) WHERE `table_name` = 'attendance_records';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `attendance_corrections`), `technomold_rows` = (SELECT COUNT(*) FROM `attendance_corrections` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `attendance_corrections` WHERE `organization_id` IS NULL) WHERE `table_name` = 'attendance_corrections';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `attendance_recheckin_requests`), `technomold_rows` = (SELECT COUNT(*) FROM `attendance_recheckin_requests` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `attendance_recheckin_requests` WHERE `organization_id` IS NULL) WHERE `table_name` = 'attendance_recheckin_requests';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `timesheets`), `technomold_rows` = (SELECT COUNT(*) FROM `timesheets` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `timesheets` WHERE `organization_id` IS NULL) WHERE `table_name` = 'timesheets';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `timesheet_adjustments`), `technomold_rows` = (SELECT COUNT(*) FROM `timesheet_adjustments` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `timesheet_adjustments` WHERE `organization_id` IS NULL) WHERE `table_name` = 'timesheet_adjustments';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `app_usage`), `technomold_rows` = (SELECT COUNT(*) FROM `app_usage` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `app_usage` WHERE `organization_id` IS NULL) WHERE `table_name` = 'app_usage';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `screenshots`), `technomold_rows` = (SELECT COUNT(*) FROM `screenshots` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `screenshots` WHERE `organization_id` IS NULL) WHERE `table_name` = 'screenshots';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `screenshot_access_logs`), `technomold_rows` = (SELECT COUNT(*) FROM `screenshot_access_logs` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `screenshot_access_logs` WHERE `organization_id` IS NULL) WHERE `table_name` = 'screenshot_access_logs';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `idle_sessions`), `technomold_rows` = (SELECT COUNT(*) FROM `idle_sessions` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `idle_sessions` WHERE `organization_id` IS NULL) WHERE `table_name` = 'idle_sessions';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `idle_approvals`), `technomold_rows` = (SELECT COUNT(*) FROM `idle_approvals` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `idle_approvals` WHERE `organization_id` IS NULL) WHERE `table_name` = 'idle_approvals';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `system_alerts`), `technomold_rows` = (SELECT COUNT(*) FROM `system_alerts` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `system_alerts` WHERE `organization_id` IS NULL) WHERE `table_name` = 'system_alerts';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `system_alert_remediations`), `technomold_rows` = (SELECT COUNT(*) FROM `system_alert_remediations` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `system_alert_remediations` WHERE `organization_id` IS NULL) WHERE `table_name` = 'system_alert_remediations';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `agent_devices`), `technomold_rows` = (SELECT COUNT(*) FROM `agent_devices` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `agent_devices` WHERE `organization_id` IS NULL) WHERE `table_name` = 'agent_devices';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `notifications`), `technomold_rows` = (SELECT COUNT(*) FROM `notifications` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `notifications` WHERE `organization_id` IS NULL) WHERE `table_name` = 'notifications';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `notification_reads`), `technomold_rows` = (SELECT COUNT(*) FROM `notification_reads` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `notification_reads` WHERE `organization_id` IS NULL) WHERE `table_name` = 'notification_reads';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `application_categories`), `technomold_rows` = (SELECT COUNT(*) FROM `application_categories` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `application_categories` WHERE `organization_id` IS NULL) WHERE `table_name` = 'application_categories';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `audit_logs`), `technomold_rows` = (SELECT COUNT(*) FROM `audit_logs` WHERE `organization_id` = p_org_id), `null_org_rows` = (SELECT COUNT(*) FROM `audit_logs` WHERE `organization_id` IS NULL) WHERE `table_name` = 'audit_logs';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `roles`), `technomold_rows` = NULL, `null_org_rows` = NULL WHERE `table_name` = 'roles';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `permissions`), `technomold_rows` = NULL, `null_org_rows` = NULL WHERE `table_name` = 'permissions';
  UPDATE `tmp_mt_table_counts` SET `after_rows` = (SELECT COUNT(*) FROM `role_permissions`), `technomold_rows` = NULL, `null_org_rows` = NULL WHERE `table_name` = 'role_permissions';

  -- Print exact before vs after comparison across all 28 tables
  SELECT `seq_no`, `table_name`, `table_category`, `before_rows`, `after_rows`,
         (`after_rows` - `before_rows`) AS `row_delta`, `technomold_rows`, `null_org_rows`
  FROM `tmp_mt_table_counts`
  ORDER BY `seq_no`;

  SELECT COUNT(*) INTO v_loss_cnt FROM `tmp_mt_table_counts` WHERE `after_rows` < `before_rows`;
  IF v_loss_cnt > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'POST-CHECK FAILED: Row count decreased in one or more existing tables.';
  END IF;

  -- 3. Verify 0 unmapped tenant-owned records AND NOT NULL metadata on all 23 tenant-owned tables
  CALL `sp_mt_assert_not_null_ready`();
  IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'organization_id' AND IS_NULLABLE = 'NO') <> 23 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'POST-CHECK FAILED: Expected exactly 23 tables with NOT NULL organization_id.';
  END IF;

  -- 4. Verify 0 cross-org parent-child mismatches
  CALL `sp_mt_verify_cross_org_consistency`();

  -- 5. Verify all 25 organization FKs + 23 composite FKs + all 58 original FKs (>= 106 total FKs)
  SELECT COUNT(*) INTO v_org_fk_cnt FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'FOREIGN KEY'
    AND CONSTRAINT_NAME IN (
      'fk_users_organization','fk_departments_organization','fk_teams_organization','fk_shifts_organization',
      'fk_holidays_organization','fk_organization_settings_organization','fk_monitor_settings_organization',
      'fk_monitor_settings_audit_organization','fk_application_categories_organization','fk_attendance_records_organization',
      'fk_attendance_corrections_organization','fk_attendance_recheckin_organization','fk_timesheets_organization',
      'fk_timesheet_adjustments_organization','fk_app_usage_organization','fk_screenshots_organization',
      'fk_screenshot_access_logs_organization','fk_idle_sessions_organization','fk_idle_approvals_organization',
      'fk_system_alerts_organization','fk_alert_remediations_organization','fk_agent_devices_organization',
      'fk_notifications_organization','fk_notification_reads_organization','fk_audit_logs_organization'
    );
  IF v_org_fk_cnt <> 25 THEN
    SET v_msg = CONCAT('POST-CHECK FAILED: Expected 25 fk_<table>_organization FKs, found ', v_org_fk_cnt);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  SELECT COUNT(*) INTO v_comp_fk_cnt FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'FOREIGN KEY'
    AND CONSTRAINT_NAME IN (
      'fk_teams_org_department','fk_att_records_org_user','fk_att_corr_org_att','fk_att_corr_org_user',
      'fk_recheckin_org_emp','fk_recheckin_org_att','fk_timesheets_org_user','fk_ts_adj_org_user',
      'fk_ts_adj_org_req_by','fk_app_usage_org_user','fk_app_usage_org_att','fk_screenshots_org_emp',
      'fk_idle_sess_org_user','fk_idle_app_org_sess','fk_idle_app_org_user','fk_sys_alerts_org_sess',
      'fk_sys_alerts_org_user','fk_sys_alerts_org_recip','fk_alert_remed_org_alert','fk_alert_remed_org_user',
      'fk_agent_dev_org_user','fk_notif_reads_org_notif','fk_notif_reads_org_user'
    );
  IF v_comp_fk_cnt <> 23 THEN
    SET v_msg = CONCAT('POST-CHECK FAILED: Expected 23 composite organization consistency FKs, found ', v_comp_fk_cnt);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  SELECT COUNT(*) INTO v_total_fk_cnt FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'FOREIGN KEY';
  IF (v_total_fk_cnt - v_org_fk_cnt - v_comp_fk_cnt) < 58 THEN
    SET v_msg = CONCAT('POST-CHECK FAILED: Expected all 58 existing FKs preserved, found only ', (v_total_fk_cnt - v_org_fk_cnt - v_comp_fk_cnt));
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- 6. Verify all expected replacement/parent unique indexes (16 new unique keys) & 18 perf indexes
  SELECT COUNT(DISTINCT CONCAT(TABLE_NAME, '.', INDEX_NAME)) INTO v_req_uniq_cnt FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND NON_UNIQUE = 0
    AND (TABLE_NAME, INDEX_NAME) IN (
      ('organizations','uq_organizations_slug'), ('organizations','uq_organizations_name'),
      ('organization_settings','uq_org_settings_organization_id'), ('monitor_settings','uq_monitor_settings_organization_id'),
      ('users','uq_users_org_employee_code'), ('users','uq_users_org_id'),
      ('departments','uq_departments_org_name'), ('departments','uq_departments_org_code'), ('departments','uq_departments_org_id'),
      ('teams','uq_teams_org_dept_name'),
      ('shifts','uq_shifts_org_name'), ('shifts','uq_shifts_org_code'),
      ('holidays','uq_holidays_org_date_name'),
      ('application_categories','uq_app_cat_org_match'),
      ('attendance_records','uq_attendance_records_org_id'),
      ('idle_sessions','uq_idle_sessions_org_id'),
      ('system_alerts','uq_system_alerts_org_id'),
      ('notifications','uq_notifications_org_id')
    );
  IF v_req_uniq_cnt <> 18 THEN
    SET v_msg = CONCAT('POST-CHECK FAILED: Expected 18 multi-tenant unique keys, found ', v_req_uniq_cnt);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  SELECT COUNT(DISTINCT CONCAT(TABLE_NAME, '.', INDEX_NAME)) INTO v_req_idx_cnt FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND (TABLE_NAME, INDEX_NAME) IN (
      ('users','idx_users_org_status'),
      ('attendance_records','idx_att_records_org_work_date'),
      ('attendance_corrections','idx_att_corrections_org'),
      ('attendance_recheckin_requests','idx_att_recheckin_org_date'),
      ('timesheets','idx_timesheets_org_period'),
      ('timesheet_adjustments','idx_timesheet_adj_org'),
      ('app_usage','idx_app_usage_org_started'),
      ('screenshots','idx_screenshots_org_captured'),
      ('screenshot_access_logs','idx_ss_access_logs_org'),
      ('idle_sessions','idx_idle_sessions_org_status'),
      ('idle_approvals','idx_idle_approvals_org_status'),
      ('system_alerts','idx_system_alerts_org_status'),
      ('system_alert_remediations','idx_alert_remediations_org'),
      ('agent_devices','idx_agent_devices_org_status'),
      ('monitor_settings_audit','idx_monitor_settings_audit_org'),
      ('notifications','idx_notifications_org_active'),
      ('notification_reads','idx_notification_reads_org'),
      ('audit_logs','idx_audit_logs_org_created')
    );
  IF v_req_idx_cnt <> 18 THEN
    SET v_msg = CONCAT('POST-CHECK FAILED: Expected 18 performance indexes on organization_id, found ', v_req_idx_cnt);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- Verify settings PK widening + auto_increment
  IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME IN ('organization_settings', 'monitor_settings')
        AND COLUMN_NAME = 'id' AND DATA_TYPE = 'int' AND EXTRA LIKE '%auto_increment%') <> 2 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'POST-CHECK FAILED: Settings id PK widening to INT AUTO_INCREMENT did not complete.';
  END IF;

  SELECT
    v_org_cnt AS technomold_orgs,
    v_org_fk_cnt AS org_fks_present,
    v_comp_fk_cnt AS composite_fks_present,
    v_total_fk_cnt AS total_fks_present,
    v_req_uniq_cnt AS tenant_unique_keys_present,
    v_req_idx_cnt AS tenant_perf_indexes_present;
END$$

DELIMITER ;

-- ============================================================================
-- SECTION 1: PRE-MIGRATION SNAPSHOT & ORPHAN / FK PRECHECKS
-- ============================================================================
SELECT DATABASE() AS active_schema, VERSION() AS mysql_version;

CALL `sp_mt_record_before_counts`();
CALL `sp_mt_check_orphans`();

-- Verify zero existing FKs reference organization_settings.id or monitor_settings.id before PK widening
SELECT COUNT(*) INTO @settings_in_fk FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IN ('organization_settings', 'monitor_settings');
CALL `sp_mt_assert`(@settings_in_fk = 0, 'PRECHECK FAILED: Unexpected incoming FK references settings table before PK widening.');

-- ============================================================================
-- SECTION 2: CREATE `organizations` TABLE & SEED TECHNOMOLD ONLY
-- ============================================================================
CREATE TABLE IF NOT EXISTS `organizations` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `name` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `slug` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `primary_domain` varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `employee_limit` int DEFAULT NULL,
  `suspended_at` datetime(3) DEFAULT NULL,
  `suspension_reason` varchar(300) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_organizations_slug` (`slug`),
  UNIQUE KEY `uq_organizations_name` (`name`),
  KEY `idx_organizations_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `organizations` (`id`, `name`, `slug`, `status`)
SELECT
  @TECHNO_ORG_DEFAULT_ID,
  'TechnoMold IT Solutions Pvt Ltd',
  'technomold',
  'active'
FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM `organizations` WHERE `slug` = 'technomold'
);

SET @technomold_org_id = (
  SELECT `id` FROM `organizations` WHERE `slug` = 'technomold' LIMIT 1
);
CALL `sp_mt_assert`(@technomold_org_id IS NOT NULL, 'ORGANIZATION SEED FAILED: Could not resolve @technomold_org_id.');

-- ============================================================================
-- SECTION 3: ADD NULLABLE `organization_id` TO ALL 25 TENANT / HYBRID TABLES
-- ============================================================================
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `users` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `departments` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `teams` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `shifts` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'holidays' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `holidays` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organization_settings' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `organization_settings` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `monitor_settings` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings_audit' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `monitor_settings_audit` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'application_categories' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `application_categories` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `attendance_records` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_corrections' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `attendance_corrections` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_recheckin_requests' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `attendance_recheckin_requests` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `timesheets` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_adjustments' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `timesheet_adjustments` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_usage' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `app_usage` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshots' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `screenshots` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshot_access_logs' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `screenshot_access_logs` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_sessions' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `idle_sessions` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_approvals' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `idle_approvals` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `system_alerts` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alert_remediations' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `system_alert_remediations` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_devices' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `agent_devices` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `notifications` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification_reads' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `notification_reads` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'organization_id') = 0,
  'ALTER TABLE `audit_logs` ADD COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `id`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ============================================================================
-- SECTION 4: PARENT-FIRST DETERMINISTIC DATA BACKFILL & CONSISTENCY CHECKS
-- ============================================================================

-- Tier 1: Root organizational configuration & lookups
UPDATE `organization_settings` SET `organization_id` = @technomold_org_id WHERE `organization_id` IS NULL;
UPDATE `monitor_settings`       SET `organization_id` = @technomold_org_id WHERE `organization_id` IS NULL;
UPDATE `departments`            SET `organization_id` = @technomold_org_id WHERE `organization_id` IS NULL;
UPDATE `shifts`                 SET `organization_id` = @technomold_org_id WHERE `organization_id` IS NULL;
UPDATE `application_categories` SET `organization_id` = @technomold_org_id WHERE `organization_id` IS NULL;

-- Tier 2: Sub-org & Staff (Admin, HR, Super Admin, Manager, Team Lead, Employee)
UPDATE `teams` t
LEFT JOIN `departments` d ON d.`id` = t.`department_id`
SET t.`organization_id` = COALESCE(d.`organization_id`, @technomold_org_id)
WHERE t.`organization_id` IS NULL;

UPDATE `holidays` h
LEFT JOIN `departments` d ON d.`id` = h.`department_id`
SET h.`organization_id` = COALESCE(d.`organization_id`, @technomold_org_id)
WHERE h.`organization_id` IS NULL;

UPDATE `users` u
LEFT JOIN `departments` d ON d.`id` = u.`department_id`
LEFT JOIN `shifts` s ON s.`id` = u.`shift_id`
SET u.`organization_id` = COALESCE(d.`organization_id`, s.`organization_id`, @technomold_org_id)
WHERE u.`organization_id` IS NULL;

-- Verify every existing employee/admin/HR/super_admin is mapped cleanly to TechnoMold
CALL `sp_mt_verify_users_mapped`(@technomold_org_id);

UPDATE `agent_devices` ad
JOIN `users` u ON u.`id` = ad.`user_id`
SET ad.`organization_id` = u.`organization_id`
WHERE ad.`organization_id` IS NULL;

-- Tier 3: Attendance & Timesheets
UPDATE `attendance_records` ar
JOIN `users` u ON u.`id` = ar.`user_id`
SET ar.`organization_id` = u.`organization_id`
WHERE ar.`organization_id` IS NULL;

UPDATE `attendance_corrections` ac
JOIN `attendance_records` ar ON ar.`id` = ac.`attendance_id`
SET ac.`organization_id` = ar.`organization_id`
WHERE ac.`organization_id` IS NULL;

UPDATE `attendance_recheckin_requests` rr
JOIN `attendance_records` ar ON ar.`id` = rr.`attendance_id`
SET rr.`organization_id` = ar.`organization_id`
WHERE rr.`organization_id` IS NULL;

UPDATE `timesheets` ts
JOIN `users` u ON u.`id` = ts.`user_id`
SET ts.`organization_id` = u.`organization_id`
WHERE ts.`organization_id` IS NULL;

UPDATE `timesheet_adjustments` ta
LEFT JOIN `timesheets` ts ON ts.`id` = ta.`timesheet_id`
JOIN `users` u ON u.`id` = ta.`user_id`
SET ta.`organization_id` = COALESCE(ts.`organization_id`, u.`organization_id`)
WHERE ta.`organization_id` IS NULL;

-- Tier 4: Telemetry, Screenshots, Idle & Alerts
UPDATE `app_usage` au
JOIN `attendance_records` ar ON ar.`id` = au.`attendance_id`
SET au.`organization_id` = ar.`organization_id`
WHERE au.`organization_id` IS NULL;

UPDATE `screenshots` ss
JOIN `users` u ON u.`id` = ss.`employee_id`
SET ss.`organization_id` = u.`organization_id`
WHERE ss.`organization_id` IS NULL;

UPDATE `screenshot_access_logs` sal
LEFT JOIN `screenshots` ss ON ss.`id` = sal.`screenshot_id`
LEFT JOIN `users` emp ON emp.`id` = sal.`employee_id`
LEFT JOIN `users` acc ON acc.`id` = sal.`accessed_by`
SET sal.`organization_id` = COALESCE(ss.`organization_id`, emp.`organization_id`, acc.`organization_id`, @technomold_org_id)
WHERE sal.`organization_id` IS NULL;

UPDATE `idle_sessions` i
LEFT JOIN `attendance_records` ar ON ar.`id` = i.`attendance_id`
JOIN `users` u ON u.`id` = i.`user_id`
SET i.`organization_id` = COALESCE(ar.`organization_id`, u.`organization_id`)
WHERE i.`organization_id` IS NULL;

UPDATE `idle_approvals` ia
JOIN `idle_sessions` i ON i.`id` = ia.`idle_session_id`
SET ia.`organization_id` = i.`organization_id`
WHERE ia.`organization_id` IS NULL;

UPDATE `system_alerts` sa
JOIN `idle_sessions` i ON i.`id` = sa.`idle_session_id`
SET sa.`organization_id` = i.`organization_id`
WHERE sa.`organization_id` IS NULL;

UPDATE `system_alert_remediations` sr
JOIN `system_alerts` sa ON sa.`id` = sr.`alert_id`
SET sr.`organization_id` = sa.`organization_id`
WHERE sr.`organization_id` IS NULL;

-- Tier 5: Notifications & Audit History
UPDATE `notifications` n
LEFT JOIN `users` u ON u.`id` = n.`created_by`
SET n.`organization_id` = COALESCE(u.`organization_id`, @technomold_org_id)
WHERE n.`organization_id` IS NULL;

UPDATE `notification_reads` nr
JOIN `notifications` n ON n.`id` = nr.`notification_id`
SET nr.`organization_id` = n.`organization_id`
WHERE nr.`organization_id` IS NULL;

UPDATE `monitor_settings_audit` msa
LEFT JOIN `users` u ON u.`id` = msa.`changed_by`
SET msa.`organization_id` = COALESCE(u.`organization_id`, @technomold_org_id)
WHERE msa.`organization_id` IS NULL;

UPDATE `audit_logs` al
LEFT JOIN `users` u ON u.`id` = al.`actor_id`
SET al.`organization_id` = COALESCE(u.`organization_id`, @technomold_org_id)
WHERE al.`organization_id` IS NULL;

-- ============================================================================
-- SECTION 5: HARD VALIDATION GATES (STOP ON ANY NULL OR CROSS-ORG MISMATCH)
-- ============================================================================
CALL `sp_mt_assert_not_null_ready`();
CALL `sp_mt_verify_cross_org_consistency`();

-- Only reached when 0 NULLs exist across all 23 tenant-owned tables.
SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `users` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `departments` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `teams` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `shifts` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'holidays' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `holidays` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organization_settings' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `organization_settings` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `monitor_settings` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings_audit' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `monitor_settings_audit` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `attendance_records` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_corrections' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `attendance_corrections` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_recheckin_requests' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `attendance_recheckin_requests` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `timesheets` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_adjustments' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `timesheet_adjustments` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_usage' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `app_usage` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshots' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `screenshots` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshot_access_logs' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `screenshot_access_logs` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_sessions' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `idle_sessions` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_approvals' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `idle_approvals` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `system_alerts` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alert_remediations' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `system_alert_remediations` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_devices' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `agent_devices` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `notifications` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification_reads' AND COLUMN_NAME = 'organization_id') = 'YES',
  'ALTER TABLE `notification_reads` MODIFY COLUMN `organization_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ============================================================================
-- SECTION 6: SETTINGS PK WIDENING, SAFE CREATE-BEFORE-DROP UNIQUES & FKS
-- ============================================================================

-- 6.1 Widen organization_settings & monitor_settings `id` PK (`TINYINT` -> `INT NOT NULL AUTO_INCREMENT`)
-- Preserves existing `id = 1` row and PRIMARY KEY, sets next AUTO_INCREMENT cleanly.
SET @s = IF((SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organization_settings' AND COLUMN_NAME = 'id') = 'tinyint',
  'ALTER TABLE `organization_settings` MODIFY COLUMN `id` int NOT NULL AUTO_INCREMENT', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings' AND COLUMN_NAME = 'id') = 'tinyint',
  'ALTER TABLE `monitor_settings` MODIFY COLUMN `id` int NOT NULL AUTO_INCREMENT', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6.2 Check duplicate composite keys & supporting indexes BEFORE adding/dropping unique indexes
CALL `sp_mt_check_unique_replacement_ready`();

-- 6.3 Add replacement composite unique keys FIRST, assert present, ONLY THEN drop legacy single-column unique keys
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organization_settings' AND INDEX_NAME = 'uq_org_settings_organization_id') = 0,
  'ALTER TABLE `organization_settings` ADD UNIQUE KEY `uq_org_settings_organization_id` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings' AND INDEX_NAME = 'uq_monitor_settings_organization_id') = 0,
  'ALTER TABLE `monitor_settings` ADD UNIQUE KEY `uq_monitor_settings_organization_id` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- users: uq_users_org_employee_code -> verify -> drop uq_users_employee_code
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'uq_users_org_employee_code') = 0,
  'ALTER TABLE `users` ADD UNIQUE KEY `uq_users_org_employee_code` (`organization_id`, `employee_code`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'uq_users_org_employee_code') > 0,
  'REPLACEMENT INDEX MISSING: uq_users_org_employee_code; aborting drop of uq_users_employee_code.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'uq_users_employee_code') > 0,
  'ALTER TABLE `users` DROP INDEX `uq_users_employee_code`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- departments: uq_departments_org_name / uq_departments_org_code -> verify -> drop old
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND INDEX_NAME = 'uq_departments_org_name') = 0,
  'ALTER TABLE `departments` ADD UNIQUE KEY `uq_departments_org_name` (`organization_id`, `name`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND INDEX_NAME = 'uq_departments_org_name') > 0,
  'REPLACEMENT INDEX MISSING: uq_departments_org_name; aborting drop of uq_departments_name.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND INDEX_NAME = 'uq_departments_name') > 0,
  'ALTER TABLE `departments` DROP INDEX `uq_departments_name`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND INDEX_NAME = 'uq_departments_org_code') = 0,
  'ALTER TABLE `departments` ADD UNIQUE KEY `uq_departments_org_code` (`organization_id`, `code`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND INDEX_NAME = 'uq_departments_org_code') > 0,
  'REPLACEMENT INDEX MISSING: uq_departments_org_code; aborting drop of uq_departments_code.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND INDEX_NAME = 'uq_departments_code') > 0,
  'ALTER TABLE `departments` DROP INDEX `uq_departments_code`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- teams: uq_teams_org_dept_name -> verify -> drop uq_teams_dept_name
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND INDEX_NAME = 'uq_teams_org_dept_name') = 0,
  'ALTER TABLE `teams` ADD UNIQUE KEY `uq_teams_org_dept_name` (`organization_id`, `department_id`, `name`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND INDEX_NAME = 'uq_teams_org_dept_name') > 0,
  'REPLACEMENT INDEX MISSING: uq_teams_org_dept_name; aborting drop of uq_teams_dept_name.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND INDEX_NAME = 'uq_teams_dept_name') > 0,
  'ALTER TABLE `teams` DROP INDEX `uq_teams_dept_name`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- shifts: uq_shifts_org_name / uq_shifts_org_code -> verify -> drop old
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND INDEX_NAME = 'uq_shifts_org_name') = 0,
  'ALTER TABLE `shifts` ADD UNIQUE KEY `uq_shifts_org_name` (`organization_id`, `name`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND INDEX_NAME = 'uq_shifts_org_name') > 0,
  'REPLACEMENT INDEX MISSING: uq_shifts_org_name; aborting drop of uq_shifts_name.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND INDEX_NAME = 'uq_shifts_name') > 0,
  'ALTER TABLE `shifts` DROP INDEX `uq_shifts_name`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND INDEX_NAME = 'uq_shifts_org_code') = 0,
  'ALTER TABLE `shifts` ADD UNIQUE KEY `uq_shifts_org_code` (`organization_id`, `code`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND INDEX_NAME = 'uq_shifts_org_code') > 0,
  'REPLACEMENT INDEX MISSING: uq_shifts_org_code; aborting drop of uq_shifts_code.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND INDEX_NAME = 'uq_shifts_code') > 0,
  'ALTER TABLE `shifts` DROP INDEX `uq_shifts_code`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- holidays: uq_holidays_org_date_name -> verify -> drop uq_holiday_date_name
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'holidays' AND INDEX_NAME = 'uq_holidays_org_date_name') = 0,
  'ALTER TABLE `holidays` ADD UNIQUE KEY `uq_holidays_org_date_name` (`organization_id`, `holiday_date`, `name`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'holidays' AND INDEX_NAME = 'uq_holidays_org_date_name') > 0,
  'REPLACEMENT INDEX MISSING: uq_holidays_org_date_name; aborting drop of uq_holiday_date_name.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'holidays' AND INDEX_NAME = 'uq_holiday_date_name') > 0,
  'ALTER TABLE `holidays` DROP INDEX `uq_holiday_date_name`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- application_categories: uq_app_cat_org_match -> verify -> drop uq_app_cat_match
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'application_categories' AND INDEX_NAME = 'uq_app_cat_org_match') = 0,
  'ALTER TABLE `application_categories` ADD UNIQUE KEY `uq_app_cat_org_match` (`organization_id`, `match_type`, `pattern`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;
CALL `sp_mt_assert`((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'application_categories' AND INDEX_NAME = 'uq_app_cat_org_match') > 0,
  'REPLACEMENT INDEX MISSING: uq_app_cat_org_match; aborting drop of uq_app_cat_match.');
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'application_categories' AND INDEX_NAME = 'uq_app_cat_match') > 0,
  'ALTER TABLE `application_categories` DROP INDEX `uq_app_cat_match`', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6.4 Parent (organization_id, id) Unique Keys Supporting Composite Tenant Consistency FKs
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'uq_users_org_id') = 0,
  'ALTER TABLE `users` ADD UNIQUE KEY `uq_users_org_id` (`organization_id`, `id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND INDEX_NAME = 'uq_departments_org_id') = 0,
  'ALTER TABLE `departments` ADD UNIQUE KEY `uq_departments_org_id` (`organization_id`, `id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_records' AND INDEX_NAME = 'uq_attendance_records_org_id') = 0,
  'ALTER TABLE `attendance_records` ADD UNIQUE KEY `uq_attendance_records_org_id` (`organization_id`, `id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_sessions' AND INDEX_NAME = 'uq_idle_sessions_org_id') = 0,
  'ALTER TABLE `idle_sessions` ADD UNIQUE KEY `uq_idle_sessions_org_id` (`organization_id`, `id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND INDEX_NAME = 'uq_system_alerts_org_id') = 0,
  'ALTER TABLE `system_alerts` ADD UNIQUE KEY `uq_system_alerts_org_id` (`organization_id`, `id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND INDEX_NAME = 'uq_notifications_org_id') = 0,
  'ALTER TABLE `notifications` ADD UNIQUE KEY `uq_notifications_org_id` (`organization_id`, `id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6.5 Performance Indexes Across All Tenant Query Paths (18 indexes)
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_org_status') = 0,
  'CREATE INDEX `idx_users_org_status` ON `users` (`organization_id`, `account_status`, `is_active`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_records' AND INDEX_NAME = 'idx_att_records_org_work_date') = 0,
  'CREATE INDEX `idx_att_records_org_work_date` ON `attendance_records` (`organization_id`, `work_date`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_corrections' AND INDEX_NAME = 'idx_att_corrections_org') = 0,
  'CREATE INDEX `idx_att_corrections_org` ON `attendance_corrections` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_recheckin_requests' AND INDEX_NAME = 'idx_att_recheckin_org_date') = 0,
  'CREATE INDEX `idx_att_recheckin_org_date` ON `attendance_recheckin_requests` (`organization_id`, `working_date`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND INDEX_NAME = 'idx_timesheets_org_period') = 0,
  'CREATE INDEX `idx_timesheets_org_period` ON `timesheets` (`organization_id`, `period_start`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_adjustments' AND INDEX_NAME = 'idx_timesheet_adj_org') = 0,
  'CREATE INDEX `idx_timesheet_adj_org` ON `timesheet_adjustments` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_usage' AND INDEX_NAME = 'idx_app_usage_org_started') = 0,
  'CREATE INDEX `idx_app_usage_org_started` ON `app_usage` (`organization_id`, `started_at`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshots' AND INDEX_NAME = 'idx_screenshots_org_captured') = 0,
  'CREATE INDEX `idx_screenshots_org_captured` ON `screenshots` (`organization_id`, `captured_at`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshot_access_logs' AND INDEX_NAME = 'idx_ss_access_logs_org') = 0,
  'CREATE INDEX `idx_ss_access_logs_org` ON `screenshot_access_logs` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_sessions' AND INDEX_NAME = 'idx_idle_sessions_org_status') = 0,
  'CREATE INDEX `idx_idle_sessions_org_status` ON `idle_sessions` (`organization_id`, `status`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_approvals' AND INDEX_NAME = 'idx_idle_approvals_org_status') = 0,
  'CREATE INDEX `idx_idle_approvals_org_status` ON `idle_approvals` (`organization_id`, `status`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND INDEX_NAME = 'idx_system_alerts_org_status') = 0,
  'CREATE INDEX `idx_system_alerts_org_status` ON `system_alerts` (`organization_id`, `status`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alert_remediations' AND INDEX_NAME = 'idx_alert_remediations_org') = 0,
  'CREATE INDEX `idx_alert_remediations_org` ON `system_alert_remediations` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_devices' AND INDEX_NAME = 'idx_agent_devices_org_status') = 0,
  'CREATE INDEX `idx_agent_devices_org_status` ON `agent_devices` (`organization_id`, `status`, `is_revoked`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings_audit' AND INDEX_NAME = 'idx_monitor_settings_audit_org') = 0,
  'CREATE INDEX `idx_monitor_settings_audit_org` ON `monitor_settings_audit` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND INDEX_NAME = 'idx_notifications_org_active') = 0,
  'CREATE INDEX `idx_notifications_org_active` ON `notifications` (`organization_id`, `is_active`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification_reads' AND INDEX_NAME = 'idx_notification_reads_org') = 0,
  'CREATE INDEX `idx_notification_reads_org` ON `notification_reads` (`organization_id`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs' AND INDEX_NAME = 'idx_audit_logs_org_created') = 0,
  'CREATE INDEX `idx_audit_logs_org_created` ON `audit_logs` (`organization_id`, `created_at`)', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6.6 Organization Foreign Keys (25 constraints referencing `organizations.id`)
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND CONSTRAINT_NAME = 'fk_users_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `users` ADD CONSTRAINT `fk_users_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'departments' AND CONSTRAINT_NAME = 'fk_departments_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `departments` ADD CONSTRAINT `fk_departments_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND CONSTRAINT_NAME = 'fk_teams_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `teams` ADD CONSTRAINT `fk_teams_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'shifts' AND CONSTRAINT_NAME = 'fk_shifts_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `shifts` ADD CONSTRAINT `fk_shifts_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'holidays' AND CONSTRAINT_NAME = 'fk_holidays_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `holidays` ADD CONSTRAINT `fk_holidays_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organization_settings' AND CONSTRAINT_NAME = 'fk_organization_settings_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `organization_settings` ADD CONSTRAINT `fk_organization_settings_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings' AND CONSTRAINT_NAME = 'fk_monitor_settings_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `monitor_settings` ADD CONSTRAINT `fk_monitor_settings_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_settings_audit' AND CONSTRAINT_NAME = 'fk_monitor_settings_audit_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `monitor_settings_audit` ADD CONSTRAINT `fk_monitor_settings_audit_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'application_categories' AND CONSTRAINT_NAME = 'fk_application_categories_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `application_categories` ADD CONSTRAINT `fk_application_categories_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_records' AND CONSTRAINT_NAME = 'fk_attendance_records_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_records` ADD CONSTRAINT `fk_attendance_records_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_corrections' AND CONSTRAINT_NAME = 'fk_attendance_corrections_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_corrections` ADD CONSTRAINT `fk_attendance_corrections_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_recheckin_requests' AND CONSTRAINT_NAME = 'fk_attendance_recheckin_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_recheckin_requests` ADD CONSTRAINT `fk_attendance_recheckin_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND CONSTRAINT_NAME = 'fk_timesheets_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `timesheets` ADD CONSTRAINT `fk_timesheets_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_adjustments' AND CONSTRAINT_NAME = 'fk_timesheet_adjustments_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `timesheet_adjustments` ADD CONSTRAINT `fk_timesheet_adjustments_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_usage' AND CONSTRAINT_NAME = 'fk_app_usage_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `app_usage` ADD CONSTRAINT `fk_app_usage_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshots' AND CONSTRAINT_NAME = 'fk_screenshots_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `screenshots` ADD CONSTRAINT `fk_screenshots_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshot_access_logs' AND CONSTRAINT_NAME = 'fk_screenshot_access_logs_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `screenshot_access_logs` ADD CONSTRAINT `fk_screenshot_access_logs_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_sessions' AND CONSTRAINT_NAME = 'fk_idle_sessions_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `idle_sessions` ADD CONSTRAINT `fk_idle_sessions_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_approvals' AND CONSTRAINT_NAME = 'fk_idle_approvals_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `idle_approvals` ADD CONSTRAINT `fk_idle_approvals_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND CONSTRAINT_NAME = 'fk_system_alerts_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `system_alerts` ADD CONSTRAINT `fk_system_alerts_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alert_remediations' AND CONSTRAINT_NAME = 'fk_alert_remediations_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `system_alert_remediations` ADD CONSTRAINT `fk_alert_remediations_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_devices' AND CONSTRAINT_NAME = 'fk_agent_devices_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `agent_devices` ADD CONSTRAINT `fk_agent_devices_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND CONSTRAINT_NAME = 'fk_notifications_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `notifications` ADD CONSTRAINT `fk_notifications_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification_reads' AND CONSTRAINT_NAME = 'fk_notification_reads_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `notification_reads` ADD CONSTRAINT `fk_notification_reads_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs' AND CONSTRAINT_NAME = 'fk_audit_logs_organization' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `audit_logs` ADD CONSTRAINT `fk_audit_logs_organization` FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6.7 Additive Composite Consistency Foreign Keys on All 23 Non-Null Parent-Child Edges
-- Enforces MySQL InnoDB database-level prevention of cross-organization linking while
-- preserving all 58 existing single-column foreign keys untouched.
-- (Nullable ON DELETE SET NULL relationships cannot use composite NOT NULL FKs in MySQL.)
SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'teams' AND CONSTRAINT_NAME = 'fk_teams_org_department' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `teams` ADD CONSTRAINT `fk_teams_org_department` FOREIGN KEY (`organization_id`, `department_id`) REFERENCES `departments` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_records' AND CONSTRAINT_NAME = 'fk_att_records_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_records` ADD CONSTRAINT `fk_att_records_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_corrections' AND CONSTRAINT_NAME = 'fk_att_corr_org_att' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_corrections` ADD CONSTRAINT `fk_att_corr_org_att` FOREIGN KEY (`organization_id`, `attendance_id`) REFERENCES `attendance_records` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_corrections' AND CONSTRAINT_NAME = 'fk_att_corr_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_corrections` ADD CONSTRAINT `fk_att_corr_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_recheckin_requests' AND CONSTRAINT_NAME = 'fk_recheckin_org_emp' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_recheckin_requests` ADD CONSTRAINT `fk_recheckin_org_emp` FOREIGN KEY (`organization_id`, `employee_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_recheckin_requests' AND CONSTRAINT_NAME = 'fk_recheckin_org_att' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `attendance_recheckin_requests` ADD CONSTRAINT `fk_recheckin_org_att` FOREIGN KEY (`organization_id`, `attendance_id`) REFERENCES `attendance_records` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheets' AND CONSTRAINT_NAME = 'fk_timesheets_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `timesheets` ADD CONSTRAINT `fk_timesheets_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_adjustments' AND CONSTRAINT_NAME = 'fk_ts_adj_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `timesheet_adjustments` ADD CONSTRAINT `fk_ts_adj_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'timesheet_adjustments' AND CONSTRAINT_NAME = 'fk_ts_adj_org_req_by' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `timesheet_adjustments` ADD CONSTRAINT `fk_ts_adj_org_req_by` FOREIGN KEY (`organization_id`, `requested_by`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_usage' AND CONSTRAINT_NAME = 'fk_app_usage_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `app_usage` ADD CONSTRAINT `fk_app_usage_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_usage' AND CONSTRAINT_NAME = 'fk_app_usage_org_att' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `app_usage` ADD CONSTRAINT `fk_app_usage_org_att` FOREIGN KEY (`organization_id`, `attendance_id`) REFERENCES `attendance_records` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'screenshots' AND CONSTRAINT_NAME = 'fk_screenshots_org_emp' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `screenshots` ADD CONSTRAINT `fk_screenshots_org_emp` FOREIGN KEY (`organization_id`, `employee_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_sessions' AND CONSTRAINT_NAME = 'fk_idle_sess_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `idle_sessions` ADD CONSTRAINT `fk_idle_sess_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_approvals' AND CONSTRAINT_NAME = 'fk_idle_app_org_sess' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `idle_approvals` ADD CONSTRAINT `fk_idle_app_org_sess` FOREIGN KEY (`organization_id`, `idle_session_id`) REFERENCES `idle_sessions` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idle_approvals' AND CONSTRAINT_NAME = 'fk_idle_app_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `idle_approvals` ADD CONSTRAINT `fk_idle_app_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND CONSTRAINT_NAME = 'fk_sys_alerts_org_sess' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `system_alerts` ADD CONSTRAINT `fk_sys_alerts_org_sess` FOREIGN KEY (`organization_id`, `idle_session_id`) REFERENCES `idle_sessions` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND CONSTRAINT_NAME = 'fk_sys_alerts_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `system_alerts` ADD CONSTRAINT `fk_sys_alerts_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alerts' AND CONSTRAINT_NAME = 'fk_sys_alerts_org_recip' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `system_alerts` ADD CONSTRAINT `fk_sys_alerts_org_recip` FOREIGN KEY (`organization_id`, `recipient_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alert_remediations' AND CONSTRAINT_NAME = 'fk_alert_remed_org_alert' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `system_alert_remediations` ADD CONSTRAINT `fk_alert_remed_org_alert` FOREIGN KEY (`organization_id`, `alert_id`) REFERENCES `system_alerts` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'system_alert_remediations' AND CONSTRAINT_NAME = 'fk_alert_remed_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `system_alert_remediations` ADD CONSTRAINT `fk_alert_remed_org_user` FOREIGN KEY (`organization_id`, `remediated_by`) REFERENCES `users` (`organization_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_devices' AND CONSTRAINT_NAME = 'fk_agent_dev_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `agent_devices` ADD CONSTRAINT `fk_agent_dev_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification_reads' AND CONSTRAINT_NAME = 'fk_notif_reads_org_notif' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `notification_reads` ADD CONSTRAINT `fk_notif_reads_org_notif` FOREIGN KEY (`organization_id`, `notification_id`) REFERENCES `notifications` (`organization_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @s = IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification_reads' AND CONSTRAINT_NAME = 'fk_notif_reads_org_user' AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0,
  'ALTER TABLE `notification_reads` ADD CONSTRAINT `fk_notif_reads_org_user` FOREIGN KEY (`organization_id`, `user_id`) REFERENCES `users` (`organization_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ============================================================================
-- SECTION 7: POST-MIGRATION VALIDATION & HELPER CLEANUP
-- ============================================================================
CALL `sp_mt_post_validation`(@technomold_org_id);
SELECT `id`, `name`, `slug`, `status`, `created_at` FROM `organizations`;

DROP PROCEDURE IF EXISTS `sp_mt_post_validation`;
DROP PROCEDURE IF EXISTS `sp_mt_verify_cross_org_consistency`;
DROP PROCEDURE IF EXISTS `sp_mt_assert_not_null_ready`;
DROP PROCEDURE IF EXISTS `sp_mt_verify_users_mapped`;
DROP PROCEDURE IF EXISTS `sp_mt_check_unique_replacement_ready`;
DROP PROCEDURE IF EXISTS `sp_mt_check_orphans`;
DROP PROCEDURE IF EXISTS `sp_mt_record_before_counts`;
DROP PROCEDURE IF EXISTS `sp_mt_assert`;
DROP TEMPORARY TABLE IF EXISTS `tmp_mt_table_counts`;

-- ============================================================================
-- SECTION 8: ROLLBACK STRATEGY (REFERENCE ONLY - NOT A BACKUP SUBSTITUTE)
-- IMPORTANT:
--   1. Every DDL statement in Sections 2-6 commits implicitly in MySQL InnoDB.
--   2. If an error occurs midway, DO NOT rely solely on reverse DDL — restore
--      your pre-migration mysqldump snapshot for guaranteed atomic recovery.
--   3. This reverse DDL ONLY succeeds while TechnoMold is the sole company
--      (before duplicate department/shift/employee codes exist across orgs)
--      and requires stopping tenant-aware backend services first.
-- ============================================================================
/*
-- Step 1: Drop 23 composite cross-org Foreign Keys
ALTER TABLE `notification_reads` DROP FOREIGN KEY `fk_notif_reads_org_user`;
ALTER TABLE `notification_reads` DROP FOREIGN KEY `fk_notif_reads_org_notif`;
ALTER TABLE `agent_devices` DROP FOREIGN KEY `fk_agent_dev_org_user`;
ALTER TABLE `system_alert_remediations` DROP FOREIGN KEY `fk_alert_remed_org_user`;
ALTER TABLE `system_alert_remediations` DROP FOREIGN KEY `fk_alert_remed_org_alert`;
ALTER TABLE `system_alerts` DROP FOREIGN KEY `fk_sys_alerts_org_recip`;
ALTER TABLE `system_alerts` DROP FOREIGN KEY `fk_sys_alerts_org_user`;
ALTER TABLE `system_alerts` DROP FOREIGN KEY `fk_sys_alerts_org_sess`;
ALTER TABLE `idle_approvals` DROP FOREIGN KEY `fk_idle_app_org_user`;
ALTER TABLE `idle_approvals` DROP FOREIGN KEY `fk_idle_app_org_sess`;
ALTER TABLE `idle_sessions` DROP FOREIGN KEY `fk_idle_sess_org_user`;
ALTER TABLE `screenshots` DROP FOREIGN KEY `fk_screenshots_org_emp`;
ALTER TABLE `app_usage` DROP FOREIGN KEY `fk_app_usage_org_att`;
ALTER TABLE `app_usage` DROP FOREIGN KEY `fk_app_usage_org_user`;
ALTER TABLE `timesheet_adjustments` DROP FOREIGN KEY `fk_ts_adj_org_req_by`;
ALTER TABLE `timesheet_adjustments` DROP FOREIGN KEY `fk_ts_adj_org_user`;
ALTER TABLE `timesheets` DROP FOREIGN KEY `fk_timesheets_org_user`;
ALTER TABLE `attendance_recheckin_requests` DROP FOREIGN KEY `fk_recheckin_org_att`;
ALTER TABLE `attendance_recheckin_requests` DROP FOREIGN KEY `fk_recheckin_org_emp`;
ALTER TABLE `attendance_corrections` DROP FOREIGN KEY `fk_att_corr_org_user`;
ALTER TABLE `attendance_corrections` DROP FOREIGN KEY `fk_att_corr_org_att`;
ALTER TABLE `attendance_records` DROP FOREIGN KEY `fk_att_records_org_user`;
ALTER TABLE `teams` DROP FOREIGN KEY `fk_teams_org_department`;

-- Step 2: Drop 25 `fk_<table>_organization` Foreign Keys
ALTER TABLE `audit_logs` DROP FOREIGN KEY `fk_audit_logs_organization`;
ALTER TABLE `notification_reads` DROP FOREIGN KEY `fk_notification_reads_organization`;
ALTER TABLE `notifications` DROP FOREIGN KEY `fk_notifications_organization`;
ALTER TABLE `agent_devices` DROP FOREIGN KEY `fk_agent_devices_organization`;
ALTER TABLE `system_alert_remediations` DROP FOREIGN KEY `fk_alert_remediations_organization`;
ALTER TABLE `system_alerts` DROP FOREIGN KEY `fk_system_alerts_organization`;
ALTER TABLE `idle_approvals` DROP FOREIGN KEY `fk_idle_approvals_organization`;
ALTER TABLE `idle_sessions` DROP FOREIGN KEY `fk_idle_sessions_organization`;
ALTER TABLE `screenshot_access_logs` DROP FOREIGN KEY `fk_screenshot_access_logs_organization`;
ALTER TABLE `screenshots` DROP FOREIGN KEY `fk_screenshots_organization`;
ALTER TABLE `app_usage` DROP FOREIGN KEY `fk_app_usage_organization`;
ALTER TABLE `timesheet_adjustments` DROP FOREIGN KEY `fk_timesheet_adjustments_organization`;
ALTER TABLE `timesheets` DROP FOREIGN KEY `fk_timesheets_organization`;
ALTER TABLE `attendance_recheckin_requests` DROP FOREIGN KEY `fk_attendance_recheckin_organization`;
ALTER TABLE `attendance_corrections` DROP FOREIGN KEY `fk_attendance_corrections_organization`;
ALTER TABLE `attendance_records` DROP FOREIGN KEY `fk_attendance_records_organization`;
ALTER TABLE `application_categories` DROP FOREIGN KEY `fk_application_categories_organization`;
ALTER TABLE `monitor_settings_audit` DROP FOREIGN KEY `fk_monitor_settings_audit_organization`;
ALTER TABLE `monitor_settings` DROP FOREIGN KEY `fk_monitor_settings_organization`;
ALTER TABLE `organization_settings` DROP FOREIGN KEY `fk_organization_settings_organization`;
ALTER TABLE `holidays` DROP FOREIGN KEY `fk_holidays_organization`;
ALTER TABLE `shifts` DROP FOREIGN KEY `fk_shifts_organization`;
ALTER TABLE `teams` DROP FOREIGN KEY `fk_teams_organization`;
ALTER TABLE `departments` DROP FOREIGN KEY `fk_departments_organization`;
ALTER TABLE `users` DROP FOREIGN KEY `fk_users_organization`;

-- Step 3: Drop `(organization_id, id)` parent unique keys & restore legacy unique keys
ALTER TABLE `notifications` DROP INDEX `uq_notifications_org_id`;
ALTER TABLE `system_alerts` DROP INDEX `uq_system_alerts_org_id`;
ALTER TABLE `idle_sessions` DROP INDEX `uq_idle_sessions_org_id`;
ALTER TABLE `attendance_records` DROP INDEX `uq_attendance_records_org_id`;
ALTER TABLE `departments` DROP INDEX `uq_departments_org_id`;
ALTER TABLE `users` DROP INDEX `uq_users_org_id`;

ALTER TABLE `application_categories` DROP INDEX `uq_app_cat_org_match`, ADD UNIQUE KEY `uq_app_cat_match` (`match_type`, `pattern`);
ALTER TABLE `holidays` DROP INDEX `uq_holidays_org_date_name`, ADD UNIQUE KEY `uq_holiday_date_name` (`holiday_date`, `name`);
ALTER TABLE `shifts` DROP INDEX `uq_shifts_org_code`, ADD UNIQUE KEY `uq_shifts_code` (`code`);
ALTER TABLE `shifts` DROP INDEX `uq_shifts_org_name`, ADD UNIQUE KEY `uq_shifts_name` (`name`);
ALTER TABLE `teams` DROP INDEX `uq_teams_org_dept_name`, ADD UNIQUE KEY `uq_teams_dept_name` (`department_id`, `name`);
ALTER TABLE `departments` DROP INDEX `uq_departments_org_code`, ADD UNIQUE KEY `uq_departments_code` (`code`);
ALTER TABLE `departments` DROP INDEX `uq_departments_org_name`, ADD UNIQUE KEY `uq_departments_name` (`name`);
ALTER TABLE `users` DROP INDEX `uq_users_org_employee_code`, ADD UNIQUE KEY `uq_users_employee_code` (`employee_code`);
ALTER TABLE `organization_settings` DROP INDEX `uq_org_settings_organization_id`;
ALTER TABLE `monitor_settings` DROP INDEX `uq_monitor_settings_organization_id`;

-- Step 4: Drop tenant performance indexes & `organization_id` columns
ALTER TABLE `users` DROP INDEX `idx_users_org_status`, DROP COLUMN `organization_id`;
ALTER TABLE `departments` DROP COLUMN `organization_id`;
ALTER TABLE `teams` DROP COLUMN `organization_id`;
ALTER TABLE `shifts` DROP COLUMN `organization_id`;
ALTER TABLE `holidays` DROP COLUMN `organization_id`;
ALTER TABLE `organization_settings` DROP COLUMN `organization_id`;
ALTER TABLE `monitor_settings` DROP COLUMN `organization_id`;
ALTER TABLE `monitor_settings_audit` DROP INDEX `idx_monitor_settings_audit_org`, DROP COLUMN `organization_id`;
ALTER TABLE `application_categories` DROP COLUMN `organization_id`;
ALTER TABLE `attendance_records` DROP INDEX `idx_att_records_org_work_date`, DROP COLUMN `organization_id`;
ALTER TABLE `attendance_corrections` DROP INDEX `idx_att_corrections_org`, DROP COLUMN `organization_id`;
ALTER TABLE `attendance_recheckin_requests` DROP INDEX `idx_att_recheckin_org_date`, DROP COLUMN `organization_id`;
ALTER TABLE `timesheets` DROP INDEX `idx_timesheets_org_period`, DROP COLUMN `organization_id`;
ALTER TABLE `timesheet_adjustments` DROP INDEX `idx_timesheet_adj_org`, DROP COLUMN `organization_id`;
ALTER TABLE `app_usage` DROP INDEX `idx_app_usage_org_started`, DROP COLUMN `organization_id`;
ALTER TABLE `screenshots` DROP INDEX `idx_screenshots_org_captured`, DROP COLUMN `organization_id`;
ALTER TABLE `screenshot_access_logs` DROP INDEX `idx_ss_access_logs_org`, DROP COLUMN `organization_id`;
ALTER TABLE `idle_sessions` DROP INDEX `idx_idle_sessions_org_status`, DROP COLUMN `organization_id`;
ALTER TABLE `idle_approvals` DROP INDEX `idx_idle_approvals_org_status`, DROP COLUMN `organization_id`;
ALTER TABLE `system_alerts` DROP INDEX `idx_system_alerts_org_status`, DROP COLUMN `organization_id`;
ALTER TABLE `system_alert_remediations` DROP INDEX `idx_alert_remediations_org`, DROP COLUMN `organization_id`;
ALTER TABLE `agent_devices` DROP INDEX `idx_agent_devices_org_status`, DROP COLUMN `organization_id`;
ALTER TABLE `notifications` DROP INDEX `idx_notifications_org_active`, DROP COLUMN `organization_id`;
ALTER TABLE `notification_reads` DROP INDEX `idx_notification_reads_org`, DROP COLUMN `organization_id`;
ALTER TABLE `audit_logs` DROP INDEX `idx_audit_logs_org_created`, DROP COLUMN `organization_id`;

-- Step 5: Drop `organizations`
DROP TABLE IF EXISTS `organizations`;
-- Note: Shrinking organization_settings.id / monitor_settings.id back from INT AUTO_INCREMENT to TINYINT
-- is intentionally omitted unless verified MAX(id) <= 127.
*/
