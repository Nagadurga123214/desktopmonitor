-- MySQL dump 10.13  Distrib 8.0.36, for Win64 (x86_64)
--
-- Host: localhost    Database: time_doctor_db
-- ------------------------------------------------------
-- Server version	8.0.37

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `app_usage`
--

DROP TABLE IF EXISTS `app_usage`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `app_usage` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `attendance_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `app_name` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `window_title` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `domain` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `started_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `duration_seconds` int NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_app_usage_user_id` (`user_id`),
  KEY `idx_app_usage_attendance_id` (`attendance_id`),
  KEY `idx_app_usage_started_at` (`started_at`),
  CONSTRAINT `fk_app_usage_attendance` FOREIGN KEY (`attendance_id`) REFERENCES `attendance_records` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_app_usage_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `app_usage`
--

LOCK TABLES `app_usage` WRITE;
/*!40000 ALTER TABLE `app_usage` DISABLE KEYS */;
/*!40000 ALTER TABLE `app_usage` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `attendance_corrections`
--

DROP TABLE IF EXISTS `attendance_corrections`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `attendance_corrections` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `attendance_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `action` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `old_status` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `old_clock_out` datetime(3) DEFAULT NULL,
  `new_clock_out` datetime(3) NOT NULL,
  `old_total_work_seconds` int DEFAULT NULL,
  `new_total_work_seconds` int DEFAULT NULL,
  `reason` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `performed_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_attendance_corrections_attendance_id` (`attendance_id`),
  KEY `idx_attendance_corrections_user_id` (`user_id`),
  KEY `idx_attendance_corrections_performed_by` (`performed_by`),
  CONSTRAINT `fk_attendance_corrections_attendance` FOREIGN KEY (`attendance_id`) REFERENCES `attendance_records` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_attendance_corrections_performed_by` FOREIGN KEY (`performed_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_attendance_corrections_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `attendance_corrections`
--

LOCK TABLES `attendance_corrections` WRITE;
/*!40000 ALTER TABLE `attendance_corrections` DISABLE KEYS */;
/*!40000 ALTER TABLE `attendance_corrections` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `attendance_records`
--

DROP TABLE IF EXISTS `attendance_records`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `attendance_records` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `work_date` date NOT NULL DEFAULT (curdate()),
  `status` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `clock_in` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `clock_out` datetime(3) DEFAULT NULL,
  `current_break_start` datetime(3) DEFAULT NULL,
  `total_break_seconds` int NOT NULL,
  `total_work_seconds` int DEFAULT NULL,
  `breaks` json NOT NULL DEFAULT (json_array()),
  `notes` text COLLATE utf8mb4_unicode_ci,
  `auto_closed` tinyint(1) NOT NULL,
  `close_type` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `corrected_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `corrected_at` datetime(3) DEFAULT NULL,
  `correction_reason` text COLLATE utf8mb4_unicode_ci,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `open_flag` tinyint DEFAULT NULL COMMENT 'PLACEHOLDER: generated expression not present in sql.csv; verify before production',
  PRIMARY KEY (`id`),
  KEY `idx_attendance_records_user_id` (`user_id`),
  KEY `idx_attendance_records_status` (`status`),
  KEY `idx_attendance_records_corrected_by` (`corrected_by`),
  CONSTRAINT `fk_attendance_records_corrected_by` FOREIGN KEY (`corrected_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_attendance_records_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `attendance_records`
--

LOCK TABLES `attendance_records` WRITE;
/*!40000 ALTER TABLE `attendance_records` DISABLE KEYS */;
INSERT INTO `attendance_records` VALUES ('889dab91-460c-4610-bc06-1a5212cf5bdb','37be2966-a3d1-48e4-a79c-84c77cb34c8e','2026-11-30','completed','2026-11-30 09:55:43.572','2026-11-30 10:05:26.473',NULL,93,489,'[{\"end\": \"2026-11-30T10:04:27.950425\", \"start\": \"2026-11-30T10:02:54.909000\", \"duration_seconds\": 93}]',NULL,0,'manual',NULL,NULL,NULL,'2026-11-30 09:55:43.572','2026-11-30 10:05:26.473',NULL);
/*!40000 ALTER TABLE `attendance_records` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `idle_approvals`
--

DROP TABLE IF EXISTS `idle_approvals`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `idle_approvals` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `idle_session_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `attendance_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `idle_start` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `idle_end` datetime(3) DEFAULT NULL,
  `idle_duration_seconds` int DEFAULT NULL,
  `required_approver_role` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `reviewed_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reviewed_at` datetime(3) DEFAULT NULL,
  `justification` text COLLATE utf8mb4_unicode_ci,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_idle_approvals_idle_session_id` (`idle_session_id`),
  KEY `idx_idle_approvals_user_id` (`user_id`),
  KEY `idx_idle_approvals_attendance_id` (`attendance_id`),
  KEY `idx_idle_approvals_reviewed_by` (`reviewed_by`),
  CONSTRAINT `fk_idle_approvals_attendance` FOREIGN KEY (`attendance_id`) REFERENCES `attendance_records` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_idle_approvals_idle_session` FOREIGN KEY (`idle_session_id`) REFERENCES `idle_sessions` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_idle_approvals_reviewed_by` FOREIGN KEY (`reviewed_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_idle_approvals_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `idle_approvals`
--

LOCK TABLES `idle_approvals` WRITE;
/*!40000 ALTER TABLE `idle_approvals` DISABLE KEYS */;
/*!40000 ALTER TABLE `idle_approvals` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `idle_sessions`
--

DROP TABLE IF EXISTS `idle_sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `idle_sessions` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `attendance_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `connectivity_state` varchar(15) COLLATE utf8mb4_unicode_ci NOT NULL,
  `idle_start` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `idle_end` datetime(3) DEFAULT NULL,
  `first_observed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `last_heartbeat_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `untrusted_initial_client_idle_seconds` int NOT NULL,
  `accumulated_idle_seconds` int NOT NULL,
  `last_reported_os_idle_seconds` int NOT NULL,
  `unverified_gap_seconds` int NOT NULL,
  `channel_progress` json NOT NULL DEFAULT (json_object()),
  `client_metadata` json NOT NULL DEFAULT (json_object()),
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `active_flag` tinyint DEFAULT NULL COMMENT 'PLACEHOLDER: generated expression not present in sql.csv; verify before production',
  PRIMARY KEY (`id`),
  KEY `idx_idle_sessions_user_id` (`user_id`),
  KEY `idx_idle_sessions_attendance_id` (`attendance_id`),
  KEY `idx_idle_sessions_status` (`status`),
  CONSTRAINT `fk_idle_sessions_attendance` FOREIGN KEY (`attendance_id`) REFERENCES `attendance_records` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_idle_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `idle_sessions`
--

LOCK TABLES `idle_sessions` WRITE;
/*!40000 ALTER TABLE `idle_sessions` DISABLE KEYS */;
/*!40000 ALTER TABLE `idle_sessions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `monitor_settings`
--

DROP TABLE IF EXISTS `monitor_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `monitor_settings` (
  `id` tinyint NOT NULL,
  `screenshot_interval_minutes` int NOT NULL,
  `idle_threshold_minutes` int NOT NULL,
  `idle_approval_required` tinyint(1) NOT NULL,
  `idle_approvers` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `stage1_alert_minutes` int NOT NULL,
  `stage2_alert_minutes` int NOT NULL,
  `stage2_notify_employee` tinyint(1) NOT NULL,
  `stage2_cc_manager` tinyint(1) NOT NULL,
  `stage2_cc_hr` tinyint(1) NOT NULL,
  `stage2_cc_admin` tinyint(1) NOT NULL,
  `app_tracking_enabled` tinyint(1) NOT NULL,
  `updated_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_monitor_settings_updated_by` (`updated_by`),
  CONSTRAINT `fk_monitor_settings_updated_by` FOREIGN KEY (`updated_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `monitor_settings`
--

LOCK TABLES `monitor_settings` WRITE;
/*!40000 ALTER TABLE `monitor_settings` DISABLE KEYS */;
/*!40000 ALTER TABLE `monitor_settings` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `monitor_settings_audit`
--

DROP TABLE IF EXISTS `monitor_settings_audit`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `monitor_settings_audit` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `changed_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `changed_by_email` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `action` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `old_settings` json DEFAULT NULL,
  `new_settings` json DEFAULT NULL,
  `changes_diff` json DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_monitor_settings_audit_changed_by` (`changed_by`),
  KEY `idx_monitor_settings_audit_created_at` (`created_at`),
  CONSTRAINT `fk_monitor_settings_audit_changed_by` FOREIGN KEY (`changed_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `monitor_settings_audit`
--

LOCK TABLES `monitor_settings_audit` WRITE;
/*!40000 ALTER TABLE `monitor_settings_audit` DISABLE KEYS */;
/*!40000 ALTER TABLE `monitor_settings_audit` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `screenshots`
--

DROP TABLE IF EXISTS `screenshots`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `screenshots` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `employee_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `file_path` varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL,
  `captured_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_screenshots_file_path` (`file_path`),
  KEY `idx_screenshots_employee_id` (`employee_id`),
  KEY `idx_screenshots_captured_at` (`captured_at`),
  CONSTRAINT `fk_screenshots_employee` FOREIGN KEY (`employee_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `screenshots`
--

LOCK TABLES `screenshots` WRITE;
/*!40000 ALTER TABLE `screenshots` DISABLE KEYS */;
/*!40000 ALTER TABLE `screenshots` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `system_alert_remediations`
--

DROP TABLE IF EXISTS `system_alert_remediations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `system_alert_remediations` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `alert_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `remediated_by` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `action` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `previous_status` varchar(25) COLLATE utf8mb4_unicode_ci NOT NULL,
  `new_status` varchar(25) COLLATE utf8mb4_unicode_ci NOT NULL,
  `reason` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_system_alert_remediations_alert_id` (`alert_id`),
  KEY `idx_system_alert_remediations_remediated_by` (`remediated_by`),
  CONSTRAINT `fk_system_alert_remediations_alert` FOREIGN KEY (`alert_id`) REFERENCES `system_alerts` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_system_alert_remediations_user` FOREIGN KEY (`remediated_by`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `system_alert_remediations`
--

LOCK TABLES `system_alert_remediations` WRITE;
/*!40000 ALTER TABLE `system_alert_remediations` DISABLE KEYS */;
/*!40000 ALTER TABLE `system_alert_remediations` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `system_alerts`
--

DROP TABLE IF EXISTS `system_alerts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `system_alerts` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `idle_session_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `level` tinyint NOT NULL,
  `escalation_channel` varchar(15) COLLATE utf8mb4_unicode_ci NOT NULL,
  `recipient_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `recipient_role` varchar(15) COLLATE utf8mb4_unicode_ci NOT NULL,
  `recipient_tier` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(25) COLLATE utf8mb4_unicode_ci NOT NULL,
  `delivery_status` varchar(15) COLLATE utf8mb4_unicode_ci NOT NULL,
  `delivered_at` datetime(3) DEFAULT NULL,
  `delivery_attempts` int NOT NULL,
  `last_delivery_attempt_at` datetime(3) DEFAULT NULL,
  `acknowledged_at` datetime(3) DEFAULT NULL,
  `acknowledged_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `resolved_at` datetime(3) DEFAULT NULL,
  `resolved_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `resolution_reason` text COLLATE utf8mb4_unicode_ci,
  `dismissed_at` datetime(3) DEFAULT NULL,
  `dismissed_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dismissal_reason` text COLLATE utf8mb4_unicode_ci,
  `metadata` json NOT NULL DEFAULT (json_object()),
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `live_flag` tinyint DEFAULT NULL COMMENT 'PLACEHOLDER: generated expression not present in sql.csv; verify before production',
  PRIMARY KEY (`id`),
  KEY `idx_system_alerts_idle_session_id` (`idle_session_id`),
  KEY `idx_system_alerts_user_id` (`user_id`),
  KEY `idx_system_alerts_recipient_id` (`recipient_id`),
  KEY `idx_system_alerts_delivery_status` (`delivery_status`),
  KEY `idx_system_alerts_acknowledged_by` (`acknowledged_by`),
  KEY `idx_system_alerts_resolved_by` (`resolved_by`),
  KEY `idx_system_alerts_dismissed_by` (`dismissed_by`),
  CONSTRAINT `fk_system_alerts_acknowledged_by` FOREIGN KEY (`acknowledged_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_system_alerts_dismissed_by` FOREIGN KEY (`dismissed_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_system_alerts_idle_session` FOREIGN KEY (`idle_session_id`) REFERENCES `idle_sessions` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_system_alerts_recipient` FOREIGN KEY (`recipient_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_system_alerts_resolved_by` FOREIGN KEY (`resolved_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_system_alerts_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `system_alerts`
--

LOCK TABLES `system_alerts` WRITE;
/*!40000 ALTER TABLE `system_alerts` DISABLE KEYS */;
/*!40000 ALTER TABLE `system_alerts` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `users`
--

DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `employee_code` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `full_name` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `avatar_url` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `designation` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `department` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `role` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `password_hash` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `must_change_password` tinyint(1) NOT NULL,
  `account_status` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `is_active` tinyint(1) NOT NULL,
  `approved_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `approved_at` datetime(3) DEFAULT NULL,
  `suspended_at` datetime(3) DEFAULT NULL,
  `suspended_until` datetime(3) DEFAULT NULL,
  `suspension_reason` varchar(300) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `suspended_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `last_login_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_email` (`email`),
  UNIQUE KEY `uq_users_employee_code` (`employee_code`),
  KEY `idx_users_role` (`role`),
  KEY `idx_users_account_status` (`account_status`),
  KEY `idx_users_approved_by` (`approved_by`),
  KEY `idx_users_suspended_by` (`suspended_by`),
  CONSTRAINT `fk_users_approved_by` FOREIGN KEY (`approved_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_users_suspended_by` FOREIGN KEY (`suspended_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `users`
--

LOCK TABLES `users` WRITE;
/*!40000 ALTER TABLE `users` DISABLE KEYS */;
INSERT INTO `users` VALUES ('37be2966-a3d1-48e4-a79c-84c77cb34c8e',NULL,'Test1 Employee','test.employee0222@example.com','9876543410',NULL,'QA','Development','employee','$2b$12$CzwOh.IDqgQaqsHbSIlMdOMGlaQzYaDfjc3CaTkkDXpLx50A0edvC',1,'approved',1,'5e2f5223-e409-429a-9525-659a685335ad','2026-11-28 06:26:10.464',NULL,NULL,NULL,NULL,'2026-11-30 10:13:07.000','2026-11-27 21:28:32.142','2026-11-30 10:13:07.868'),('3a31e0c6-d2a6-40c6-bdb2-7347baa60d09',NULL,'Test Employee','test.employee@example.com','9876543210',NULL,'Software Engineer','Development','employee','$2b$12$/Pb5dYSQ0EWr2YFydvC4y.mSdqMOM08CRmEoENGEdlHx6qaJQtaJK',1,'approved',1,'5e2f5223-e409-429a-9525-659a685335ad','2026-11-28 06:14:21.391',NULL,NULL,NULL,NULL,NULL,'2026-11-27 21:18:25.549','2026-11-28 11:44:21.429'),('5e2f5223-e409-429a-9525-659a685335ad','ADMIN001','System Admin','admin@technomold.com',NULL,NULL,'Administrator','Administration','admin','$2b$12$RZtLUEyeT7BbSxqwcMgueuHHkvwwy6Goh3qd8ZctuKTIJWkKPqIWG',0,'approved',1,NULL,NULL,NULL,NULL,NULL,NULL,'2026-11-28 11:55:18.000','2026-11-27 17:02:54.159','2026-11-28 11:55:18.770'),('737dd56f-3781-42bf-9cb1-f4dfb8f746a0',NULL,'Test Employee','test.employee02@example.com','9876543210',NULL,'Software Engineer','Development','employee','$2b$12$Ev5uWGZRpaUuA2EeJ2i8eu2n/iVTIbUoZqE/4aCGZcPXY17KfGJi6',1,'pending',0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2026-11-27 21:25:55.464','2026-11-27 21:25:55.464');
/*!40000 ALTER TABLE `users` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-11-30 11:01:00
