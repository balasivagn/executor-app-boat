CREATE TABLE `activity_log` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `sandbox_id` text,
  `sandbox_name` text,
  `action` text NOT NULL,
  `summary` text NOT NULL,
  `status` text NOT NULL,
  `created_at` integer NOT NULL
);
CREATE INDEX `activity_log_account_created` ON `activity_log` (`account_id`, `created_at` DESC);
CREATE INDEX `activity_log_account_sandbox` ON `activity_log` (`account_id`, `sandbox_id`, `created_at` DESC);
