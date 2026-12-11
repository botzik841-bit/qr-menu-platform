-- Optional PREMIUM branding. Existing menus retain their original appearance.
ALTER TABLE restaurants ADD COLUMN brand_subtitle TEXT CHECK(brand_subtitle IS NULL OR length(brand_subtitle)<=80);
ALTER TABLE restaurants ADD COLUMN brand_accent TEXT CHECK(brand_accent IS NULL OR length(brand_accent)=7);
ALTER TABLE restaurants ADD COLUMN brand_logo TEXT CHECK(brand_logo IS NULL OR length(brand_logo)<=131094);
