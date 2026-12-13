CREATE TABLE `leaderboardBans` (
	`slack_id` text PRIMARY KEY NOT NULL,
	`banned_by` text NOT NULL,
	`reason` text,
	`banned_at` integer NOT NULL
);
