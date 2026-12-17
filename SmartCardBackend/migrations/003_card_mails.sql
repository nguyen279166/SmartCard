-- Outbox for the card e-mails a background job sends after a card is issued or its PIN is reset.
-- The default PIN is kept only while the mail is PENDING, sealed with AES-256-GCM (iv || tag || data);
-- it is wiped as soon as the mail is sent or given up.
CREATE TABLE IF NOT EXISTS card_mails (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  card_id CHAR(17) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(254) NOT NULL,
  kind ENUM('ISSUED', 'PIN_RESET') NOT NULL,
  pin_sealed VARBINARY(64) NULL,
  status ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(300) NULL,
  next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT card_mails_card FOREIGN KEY (card_id) REFERENCES cards(id),
  CONSTRAINT card_mails_pin_only_while_pending CHECK ((status = 'PENDING') = (pin_sealed IS NOT NULL)),
  KEY card_mails_due (status, next_attempt_at),
  KEY card_mails_by_card (card_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
