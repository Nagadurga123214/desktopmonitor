-- Additive migration: Same-day re-check-in HR approval workflow
-- Does not alter, drop, rename, or delete any existing tables or records.

CREATE TABLE IF NOT EXISTS `attendance_recheckin_requests` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid()),
  `employee_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `attendance_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `working_date` date NOT NULL,
  `previous_checkout_at` datetime(3) NOT NULL,
  `requested_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `status` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `reviewed_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reviewed_at` datetime(3) DEFAULT NULL,
  `rejection_reason` text COLLATE utf8mb4_unicode_ci,
  `consumed_attendance_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_recheckin_attendance_id` (`attendance_id`),
  KEY `idx_recheckin_emp_date_status` (`employee_id`, `working_date`, `status`),
  KEY `idx_recheckin_status_requested` (`status`, `requested_at`),
  KEY `idx_recheckin_reviewed_by` (`reviewed_by`),
  KEY `idx_recheckin_consumed_att` (`consumed_attendance_id`),
  CONSTRAINT `fk_recheckin_employee` FOREIGN KEY (`employee_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_recheckin_attendance` FOREIGN KEY (`attendance_id`) REFERENCES `attendance_records` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_recheckin_reviewed_by` FOREIGN KEY (`reviewed_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_recheckin_consumed_att` FOREIGN KEY (`consumed_attendance_id`) REFERENCES `attendance_records` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
