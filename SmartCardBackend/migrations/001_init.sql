-- Initial schema. Codes use ascii_bin so every comparison and CHECK is case-sensitive.
-- IF NOT EXISTS: MySQL commits each CREATE on its own, so a file that failed half-way can be rerun.

CREATE TABLE IF NOT EXISTS admins (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  must_change_password TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT admins_username_format CHECK (REGEXP_LIKE(username, '^[A-Za-z0-9_.-]{3,64}$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS students (
  code CHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT students_code_format CHECK (REGEXP_LIKE(code, '^(CT|DT|AT)[0-9]{6}$', 'c')),
  CONSTRAINT students_name_present CHECK (CHAR_LENGTH(TRIM(full_name)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cards (
  id CHAR(17) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  student_code CHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  instance_aid VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  public_key CHAR(130) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  counter INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('ACTIVE', 'DISABLED', 'REMOVED') NOT NULL DEFAULT 'DISABLED',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  removed_at DATETIME(3) NULL,
  -- At most one card that is not REMOVED per student.
  current_student CHAR(8) CHARACTER SET ascii COLLATE ascii_bin
    AS (IF(status <> 'REMOVED', student_code, NULL)) STORED UNIQUE,
  CONSTRAINT cards_student FOREIGN KEY (student_code) REFERENCES students(code),
  CONSTRAINT cards_removed_consistent CHECK ((status = 'REMOVED') = (removed_at IS NOT NULL)),
  -- Uncompressed P-256 point (04 || X || Y) and the card's 16-bit transaction counter.
  CONSTRAINT cards_public_key_format CHECK (REGEXP_LIKE(public_key, '^04[0-9a-f]{128}$', 'c')),
  CONSTRAINT cards_counter_range CHECK (counter <= 65535)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS devices (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  card_code CHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  total INT UNSIGNED NOT NULL,
  available INT UNSIGNED NOT NULL,
  archived_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT devices_code_format CHECK (REGEXP_LIKE(card_code, '^[A-Z0-9]{4}$', 'c')),
  CONSTRAINT devices_name_present CHECK (CHAR_LENGTH(TRIM(name)) > 0),
  CONSTRAINT devices_stock CHECK (available <= total)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS transactions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  card_id CHAR(17) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  student_code CHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  device_id INT UNSIGNED NOT NULL,
  action ENUM('BORROW', 'RETURN') NOT NULL,
  quantity TINYINT UNSIGNED NOT NULL DEFAULT 1,
  counter INT UNSIGNED NOT NULL,
  payload CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  signature VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  signature_valid TINYINT(1) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- A card counter value is used once: replaying a signed transaction fails here.
  UNIQUE KEY transactions_card_counter (card_id, counter),
  KEY transactions_student (student_code, created_at),
  KEY transactions_device (device_id, created_at),
  CONSTRAINT transactions_card FOREIGN KEY (card_id) REFERENCES cards(id),
  CONSTRAINT transactions_student FOREIGN KEY (student_code) REFERENCES students(code),
  CONSTRAINT transactions_device FOREIGN KEY (device_id) REFERENCES devices(id),
  CONSTRAINT transactions_quantity CHECK (quantity = 1),
  CONSTRAINT transactions_counter_range CHECK (counter BETWEEN 1 AND 65535),
  CONSTRAINT transactions_hex CHECK (REGEXP_LIKE(payload, '^[0-9a-f]{32}$', 'c') AND REGEXP_LIKE(signature, '^[0-9a-f]{16,160}$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Consecutive failed student logins, for any well-formed code (known or not). The card blocks
-- after 3 wrong PINs, so the backend stops at 2 and never spends the last try: a locked code
-- stays locked until a successful login, a new card or an admin unblock resets it.
CREATE TABLE IF NOT EXISTS login_attempts (
  student_code CHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  failed_count INT UNSIGNED NOT NULL DEFAULT 0,
  last_failed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;
