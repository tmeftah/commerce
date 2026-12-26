ALTER TABLE `stock_operation_lines` ADD `counted_after` integer;--> statement-breakpoint
-- counts still open: their quantities were entered at the latest when the draft was last saved
UPDATE `stock_operation_lines` SET `counted_after` = (
  SELECT coalesce(max(m.id), 0) FROM `stock_movements` m, `stock_operations` o
  WHERE o.id = `stock_operation_lines`.`operation_id` AND m.created_at <= o.updated_at
) WHERE `operation_id` IN (SELECT id FROM `stock_operations` WHERE type = 'count' AND status = 'draft');
