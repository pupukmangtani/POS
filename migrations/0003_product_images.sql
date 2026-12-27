-- Add product image support (stores compressed data URL or external image URL)
ALTER TABLE products ADD COLUMN image_url TEXT NOT NULL DEFAULT '';
