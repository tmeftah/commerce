-- The books are a module of their own: a role with the whole of « Comptabilité » keeps both.
INSERT INTO `role_permissions` (`role_id`, `permission`) SELECT `role_id`, 'ledger.*' FROM `role_permissions` WHERE `permission` = 'accounting.*' ON CONFLICT DO NOTHING;
