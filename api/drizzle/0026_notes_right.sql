INSERT OR IGNORE INTO `role_permissions` (`role_id`, `permission`) SELECT `id`, 'core.notes.manage' FROM `roles` WHERE `name` = 'Gérant';
